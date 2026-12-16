// Maata client. Rendering is split into regions and a region is only rewritten when its
// markup changes, so updates never steal focus, drop typed text or move the scroll position.
const root = document.querySelector('#app');
const $ = s => document.querySelector(s);
// Empty on the web (same origin). In the installed app the build writes the server address into a meta tag.
const server = $('meta[name=maata-server]')?.content || '';

let config = { inviteRequired: false };
let token = localStorage.getItem('maata.session') || '';
let me = null, state = null, history = [], initialized = false, expired = false, offline = false;
let tab = 'Discover', peer = null, search = '', joinError = '', sending = false;
let picked = null; // the one message whose delete option is showing
const drafts = new Map();

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Local history (IndexedDB), shared by every tab ---------- */
const db = await new Promise((resolve, reject) => {
  const r = indexedDB.open('maata-local', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('messages', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
function tx(mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction('messages', mode), req = fn(t.objectStore('messages'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('maata') : null;
async function load() {
  const all = await tx('readonly', s => s.getAll());
  history = all.filter(m => m.from === me?.id || m.to === me?.id);
}
async function saveMessages(list) {
  await tx('readwrite', s => { for (const m of list) s.put(m); });
  await load();
  tabs?.postMessage('history');
}
async function removeMessages(ids) {
  await tx('readwrite', s => { for (const id of ids) s.delete(id); });
  await load();
  tabs?.postMessage('history');
}
if (tabs) tabs.onmessage = async e => {
  if (e.data === 'session') location.reload();
  if (e.data === 'history' && me) { await load(); render(); }
};

/* ---------- Server ---------- */
async function api(path, data) {
  const r = await fetch(server + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
}

let socket = null, socketReady = false, reconnectTimer = null, refreshTimer = null, reconnectDelay = 1000;
const pending = new Map();
function scheduleRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 150); }
function connectSocket() {
  if (!token || expired || (socket && socket.readyState < 2)) return;
  clearTimeout(reconnectTimer);
  const url = new URL('/realtime', server || location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(url);
  socket = ws;
  socketReady = false;
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'ready') { socketReady = true; reconnectDelay = 1000; scheduleRefresh(); }
    if (m.type === 'changed') scheduleRefresh();
    if (m.type === 'result') {
      const x = pending.get(m.rid);
      if (!x) return;
      clearTimeout(x.timer);
      pending.delete(m.rid);
      if (m.status < 300) x.resolve(m.data);
      else x.reject(Object.assign(new Error(m.data.error || 'Send failed.'), { status: m.status }));
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socketReady = false;
    for (const x of pending.values()) { clearTimeout(x.timer); x.reject(new Error('Connection interrupted.')); }
    pending.clear();
    if (token && !expired) {
      reconnectTimer = setTimeout(connectSocket, reconnectDelay);
      reconnectDelay = Math.min(60000, reconnectDelay * 2);
    }
  };
  ws.onerror = () => {};
}
function socketSend(body) {
  return new Promise((resolve, reject) => {
    const rid = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(rid); reject(new Error('Timed out.')); }, 12000);
    pending.set(rid, { resolve, reject, timer });
    try { socket.send(JSON.stringify({ type: 'send', rid, body })); }
    catch (e) { clearTimeout(timer); pending.delete(rid); reject(e); }
  });
}
// Retrying over HTTP is safe: the server recognises the message id and will not deliver twice.
async function deliver(body) {
  if (socketReady && socket?.readyState === WebSocket.OPEN) {
    try { return await socketSend(body); } catch (e) { if (e.status) throw e; }
  }
  return api('send', body);
}

function network(text) { $('#network').textContent = text; }
async function pull() {
  const used = token;
  try {
    const s = await api('state');
    if (token !== used) return;
    state = s;
    offline = false;
    me = s.me;
    localStorage.setItem('maata.profile', JSON.stringify(me));
    if (!initialized) { await load(); initialized = true; }
    if (s.inbox.length) {
      await saveMessages(s.inbox);
      await api('ack', { ids: s.inbox.map(m => m.id) });
      const elsewhere = s.inbox.filter(m => m.from !== peer && m.from !== me.id);
      if (elsewhere.length && (peer || tab !== 'Chats')) toast(`New message from ${user(elsewhere.at(-1).from).name}`);
    }
    network(socketReady ? 'Realtime' : 'Polling');
  } catch (e) {
    if (token !== used) return;
    if (e.status === 401) {
      network('Signed out');
      if (me) { expired = true; socket?.close(); }
      else { token = ''; localStorage.removeItem('maata.session'); joinError = 'Your previous session has ended. Choose a username to start again.'; }
    } else network('Offline');
    offline = e.status !== 401;
  }
  render();
}
// Calls made during a refresh wait for one more pass, so actions never show stale state.
let current = null, again = false;
function refresh() {
  if (!token || expired) return Promise.resolve();
  if (current) { again = true; return current; }
  current = (async () => { do { again = false; await pull(); } while (again && token && !expired); })().finally(() => { current = null; });
  return current;
}

async function forget() {
  await removeMessages(history.map(m => m.id));
  for (const k of ['maata.session', 'maata.profile', 'maata.read']) localStorage.removeItem(k);
  token = '';
  socket?.close();
  clearTimeout(reconnectTimer);
  me = null; state = null; history = []; peer = null; initialized = false; expired = false; tab = 'Discover'; search = '';
  drafts.clear();
  network('Not signed in');
  tabs?.postMessage('session');
}

/* ---------- Derived data ---------- */
const requests = () => state?.requests || [];
const requestWith = id => requests().find(r => r.other.id === id);
const user = id => state?.people.find(x => x.id === id) || requestWith(id)?.other || state?.blocked.find(x => x.id === id) || { id, name: 'Unknown user' };
const convo = id => history.filter(m => m.from === id || m.to === id).sort((a, b) => a.time - b.time);
const accepted = id => requestWith(id)?.status === 'accepted';
const isBlocked = id => Boolean(state?.blocked.some(x => x.id === id));
const isDeleted = p => p.name === 'Deleted user';
const restricted = () => me.strikes >= 3 || me.until > Date.now();
// Mirrors the server rule: a decline is final for the person who was declined.
const canAsk = id => { const r = requestWith(id); return !r || ['expired', 'cancelled', 'ended'].includes(r.status) || (r.status === 'declined' && r.to === me.id); };

const readMarks = () => { try { return JSON.parse(localStorage.getItem('maata.read')) || {}; } catch { return {}; } };
function markRead(id) {
  const last = convo(id).at(-1)?.time || 0, marks = readMarks();
  if (last > (marks[id] || 0)) { marks[id] = last; localStorage.setItem('maata.read', JSON.stringify(marks)); }
}
function unread() {
  const marks = readMarks(), counts = new Map();
  for (const m of history) if (m.from !== me.id && m.time > (marks[m.from] || 0)) counts.set(m.from, (counts.get(m.from) || 0) + 1);
  return counts;
}
window.addEventListener('storage', e => { if (e.key === 'maata.read' && me) render(); });

const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const when = t => new Date(t).toDateString() === new Date().toDateString() ? clock(t) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

/* ---------- Rendering ---------- */
const avatar = n => `<span class="avatar" aria-hidden="true">${esc([...(n || '?')][0].toUpperCase())}</span>`;
const btn = (label, action, id = '', cls = 'secondary') => `<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const badge = (n, what) => n ? ` <span class="badge" aria-label="${n} ${what}">${n}</span>` : '';

function patch(el, html) {
  if (el._html === html) return false;
  const a = el.contains(document.activeElement) ? document.activeElement : null;
  const key = a && (a.id ? '#' + CSS.escape(a.id) : a.dataset.action ? `[data-action="${a.dataset.action}"][data-id="${CSS.escape(a.dataset.id)}"]` : a.name ? `[name="${a.name}"]` : null);
  el.innerHTML = html;
  el._html = html;
  if (key) el.querySelector(key)?.focus({ preventScroll: true });
  return true;
}

let toastTimer;
function hideToast() { $('#toast').className = 'toast'; $('#toast').textContent = ''; }
function toast(text, kind = 'info') {
  const t = $('#toast');
  t.className = `toast show ${kind}`;
  t.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, kind === 'error' ? 8000 : 4000);
}
const friendly = e => e.status ? e.message : 'Could not reach the server. Check your connection and try again.';

function renderJoin() {
  document.body.classList.remove('signed-in', 'in-chat');
  document.title = 'Maata — say hello';
  patch(root, `<section class="card welcome stack"><span class="brand-mark large" aria-hidden="true">${$('.brand-mark').innerHTML}</span><h1>Every connection begins with hello.</h1><p>No email. No password. Just conversations.</p>${joinError ? `<div class="error" role="alert">${esc(joinError)}</div>` : ''}<form id="join" class="stack"><label>Username<input name="name" required minlength="2" maxlength="24" autocomplete="off" placeholder="e.g. BlueSky"></label>${config.inviteRequired ? '<label>Invitation code<input name="invite" required autocomplete="off" maxlength="256"></label>' : ''}<label class="check"><input type="checkbox" name="adult" required><span>I confirm I am 18 or older.</span></label><label class="check"><input type="checkbox" name="agree" required><span>I agree to the private test rules: respect others, no harassment, no sharing sensitive information. Messages are not end-to-end encrypted.</span></label><button>Get started</button></form><small>No identity recovery. Private engineering test.</small></section>`);
}

function bannerHtml() {
  if (expired) return `<div class="error row spread wrap" role="alert"><span>Your session has ended on the server. You can still read the history saved in this browser.</span>${btn('Start again', 'restart', '', 'danger')}</div>`;
  if (!restricted()) return '';
  const permanent = me.strikes >= 3;
  const review = { pending: 'Your review request is with a moderator.', upheld: 'A moderator reviewed this decision and kept it.' }[me.appeal?.status];
  return `<div class="error stack" role="alert"><div><b>Account restricted.</b> ${me.sanction ? `A moderator confirmed a report: ${esc(me.sanction.reason.toLowerCase())}. ` : ''}${permanent ? 'This restriction has no end date.' : `It ends ${esc(new Date(me.until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}.`} You can still read your history and submit reports.</div>${review ? `<div>${review}</div>` : `<div>${btn('Ask for a review', 'appeal')}</div>`}</div>`;
}

function personAction(p) {
  const r = requestWith(p.id);
  if (r?.status === 'accepted') return btn('Open chat', 'open', p.id);
  if (r?.status === 'pending') return r.from === me.id ? '<small class="status">Request sent</small>' : btn('View request', 'tab', 'Requests');
  if (restricted()) return '';
  return canAsk(p.id) ? btn('Say hello', 'request', p.id) : '<small class="status">Not available</small>';
}
function peopleHtml() {
  if (offline || expired) return `<div class="empty">${expired ? 'Start again to see who is online.' : 'You’re offline. People will appear when you reconnect.'}</div>`;
  const people = (state?.people || []).filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const none = search.trim() && state?.people.length ? 'No one online matches that name.' : 'No one available yet. Check back later.';
  return `<div class="row spread online-heading"><h2>Online now</h2><span class="dot">● ${people.length} ${people.length === 1 ? 'person' : 'people'} online</span></div>${people.map(p => `<div class="person">${avatar(p.name)}<div class="grow"><b>${esc(p.name)}</b><div class="dot">● Available</div></div>${personAction(p)}</div>`).join('') || `<div class="empty">${none}</div>`}`;
}
function contentHtml(open, counts) {
  if (tab === 'Discover') return `<h1>Say hello. 👋</h1><p>Good conversations begin with consent.</p><input id="search" type="search" aria-label="Search users" placeholder="Find someone to talk to" autocomplete="off"><div id="people"></div>`;
  if (tab === 'Requests') return `<h1>Requests</h1><p>Conversation begins with mutual consent.</p>${open.map(r => `<div class="person">${avatar(r.other.name)}<div class="grow"><b>${esc(r.other.name)}</b><p>${r.from === me.id ? 'Sent request' : 'Incoming request'}</p><div class="actions">${r.from === me.id ? btn('Cancel', 'cancel', r.other.id) : (restricted() ? '' : btn('Accept', 'accept', r.other.id, 'primary') + btn('Decline', 'decline', r.other.id)) + btn('Block', 'block', r.other.id, 'danger')}</div></div></div>`).join('') || '<div class="empty">No pending requests.</div>'}`;
  if (tab === 'Chats') {
    const chats = requests().filter(r => r.status === 'accepted' || convo(r.other.id).length)
      .map(r => ({ r, last: convo(r.other.id).at(-1) })).sort((a, b) => (b.last?.time || b.r.time) - (a.last?.time || a.r.time));
    return `<h1>Chats</h1><p>History stays in this browser.</p>${chats.map(({ r, last }) => `<div class="person ${peer === r.other.id ? 'current' : ''}">${avatar(r.other.name)}<div class="grow"><b>${esc(r.other.name)}</b>${badge(counts.get(r.other.id), 'unread')}<p class="preview">${esc(last ? (last.from === me.id ? 'You: ' : '') + last.text.slice(0, 80) : 'Start a conversation')}</p></div><div class="side">${last ? `<small>${esc(when(last.time))}</small>` : ''}${btn('Open', 'open', r.other.id)}</div></div>`).join('') || '<div class="empty">Accept a request to start chatting.</div>'}`;
  }
  return `<h1>Your profile</h1><div class="person">${avatar(me.name)}<div><b>${esc(me.name)}</b><p>Anonymous account</p></div></div><label>Availability<select id="visibility" ${restricted() || expired ? 'disabled' : ''}>${['available', 'busy', 'invisible'].map(x => `<option value="${x}" ${(me.visibility === 'offline' ? 'invisible' : me.visibility) === x ? 'selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select></label><p>Verified strikes: ${me.strikes || 0} / 3</p>${me.strikes === 1 && me.sanction ? `<div class="warning">Warning: a moderator confirmed a report (${esc(me.sanction.reason.toLowerCase())}). A second strike pauses your account for 24 hours.</div>` : ''}<p>Local messages: ${history.length}</p><h2>Blocked people</h2>${(state?.blocked || []).map(x => `<div class="person">${avatar(x.name)}<div class="grow"><b>${esc(x.name)}</b></div>${btn('Unblock', 'unblock', x.id)}</div>`).join('') || '<p>You haven’t blocked anyone.</p>'}<h2>Linked devices</h2><p>QR transfer is a planned feature; not implemented in this build.</p>${btn('Request persistent storage', 'persist')}${btn('Clear local history', 'clear', '', 'danger')}${btn('Delete account', 'delete', '', 'danger')}`;
}

function renderDetail() {
  const detail = $('#detail');
  if (!peer) {
    detail._peer = null;
    patch(detail, `<h2>Your space to talk</h2><p>Pick an accepted conversation. Your copy belongs to you.</p>`);
    return;
  }
  const p = user(peer), messages = convo(peer), live = accepted(peer), blocked = isBlocked(peer), fresh = detail._peer !== peer;
  if (fresh) {
    detail._html = null;
    patch(detail, '<div class="chat"><div id="chatHead" class="stack tight"></div><div class="thread-wrap"><div class="thread" id="thread" role="log" aria-live="polite" aria-label="Messages" tabindex="0"></div><button type="button" id="jump" data-action="jump" hidden>New messages ↓</button></div><div id="compose"></div></div>');
    detail._peer = peer;
    detail._last = undefined;
  }
  const gone = isDeleted(p);
  patch($('#chatHead'), `<div class="row"><button type="button" class="back secondary" data-action="back" data-id="" aria-label="Back to chats">←</button>${avatar(p.name)}<div class="grow"><b>${esc(p.name)}</b><p class="muted">${blocked ? 'Blocked' : live ? 'Conversation active' : 'Conversation ended'} · Not end-to-end encrypted</p></div></div><div class="actions">${btn('Report', 'report', peer)}${gone ? '' : blocked ? btn('Unblock', 'unblock', peer) : btn('Block', 'block', peer, 'danger')}${live ? btn('End chat', 'end', peer) : ''}${btn('Clear my copy', 'clear-peer', peer)}</div>`);

  const thread = $('#thread'), top = thread.scrollTop, atEnd = fresh || thread.scrollHeight - top - thread.clientHeight < 60;
  const last = messages.at(-1), isNew = last && last.id !== detail._last;
  patch(thread, messages.map(m => `<div class="bubble ${m.from === me.id ? 'mine' : ''} ${picked === m.id ? 'picked' : ''}" tabindex="0" data-action="pick" data-id="${esc(m.id)}">${esc(m.text)}<small><span>${esc(when(m.time) === clock(m.time) ? clock(m.time) : `${when(m.time)}, ${clock(m.time)}`)}</span>${picked === m.id ? `<button type="button" class="link" data-action="delete-msg" data-id="${esc(m.id)}">Delete for me</button>` : ''}</small></div>`).join('') || '<div class="empty">Say something kind.</div>');
  if (atEnd || (isNew && last.from === me.id)) { thread.scrollTop = thread.scrollHeight; $('#jump').hidden = true; }
  else { thread.scrollTop = top; if (isNew) $('#jump').hidden = false; }
  detail._last = last?.id;
  if (!document.hidden) markRead(peer);

  const usable = live && !blocked && !restricted() && !expired;
  const again = !live && !blocked && !restricted() && !expired && !gone && canAsk(peer) && state?.people.some(x => x.id === peer);
  if (patch($('#compose'), usable ? '<form id="send" class="composer"><input name="message" aria-label="Message" placeholder="Write a message…" maxlength="4000" autocomplete="off" required><button>Send</button></form>' : `<div class="row spread wrap"><p>${blocked ? 'You blocked this person.' : requestWith(peer)?.status === 'pending' ? 'Waiting for a reply to the request.' : 'Messaging unavailable.'}</p>${again ? btn('Say hello again', 'request', peer) : ''}</div>`) && usable)
    $('#send').elements.message.value = drafts.get(peer)?.text || '';
  composerState();
}
function composerState() {
  const f = $('#send');
  if (!f) return;
  f.elements.message.readOnly = sending;
  const b = f.querySelector('button');
  b.disabled = sending;
  b.textContent = sending ? 'Sending…' : 'Send';
}

function render() {
  if (!me) return renderJoin();
  if (!$('#nav')) {
    root._html = null;
    patch(root, '<div id="banner"></div><div class="layout"><nav id="nav" class="card nav" aria-label="Main navigation"></nav><section id="content" class="card stack"></section><section id="detail" class="card detail stack" aria-label="Conversation"></section></div>');
  }
  document.body.classList.add('signed-in');
  document.body.classList.toggle('in-chat', Boolean(peer));
  patch($('#banner'), bannerHtml());
  renderDetail(); // first, so an open chat counts as read below
  const open = requests().filter(r => r.status === 'pending'), incoming = open.filter(r => r.to === me.id).length;
  const counts = unread(), total = [...counts.values()].reduce((a, b) => a + b, 0);
  patch($('#nav'), ['Discover', 'Requests', 'Chats', 'Profile'].map(t => `<button type="button" data-action="tab" data-id="${t}" ${tab === t ? 'class="active" aria-current="page"' : ''}>${t}${t === 'Requests' ? badge(open.length, 'pending') : t === 'Chats' ? badge(total, 'unread') : ''}</button>`).join(''));
  if (patch($('#content'), contentHtml(open, counts)) && tab === 'Discover') $('#search').value = search;
  if (tab === 'Discover') patch($('#people'), peopleHtml());
  const alerts = incoming + total;
  $('#bell').classList.toggle('has-alerts', alerts > 0);
  $('#bell').setAttribute('aria-label', alerts ? `Activity: ${incoming} incoming requests, ${total} unread messages` : 'Activity: nothing new');
  document.title = alerts ? `(${alerts}) Maata` : 'Maata — say hello';
}

/* ---------- Dialogs ---------- */
function dialog(html, onSubmit) {
  const d = document.createElement('dialog');
  d.className = 'modal';
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.querySelector('[data-close]').onclick = () => d.close();
  const fail = text => { d.querySelector('.form-error').textContent = text; };
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const submit = d.querySelector('form button:not([type=button])');
    fail('');
    submit.disabled = true;
    try { await onSubmit(new FormData(e.target), fail, d); } catch (x) { fail(friendly(x)); } finally { submit.disabled = false; }
  };
  d.showModal();
  return d;
}
const reasons = ['Harassment', 'Unwanted sexual messages', 'Spam or scam', 'Threats', 'Suspected underage user', 'Other'];
function reportDialog(id) {
  const name = user(id).name, all = convo(id), already = isBlocked(id) || isDeleted(user(id));
  let blockedNow = false;
  const d = dialog(`<form id="reportForm" class="stack"><h2>Report ${esc(name)}</h2><p>Moderators will read only the messages you choose to share. They need at least one message sent by ${esc(name)} to issue a strike.</p><label>Reason<select name="reason">${reasons.map(x => `<option>${x}</option>`).join('')}</select></label><label>Evidence<select name="mode">${all.length ? '<option value="selected">Selected messages</option><option value="all">Entire conversation (up to 100)</option>' : ''}<option value="none">No messages</option></select></label><fieldset class="evidence-list stack" ${all.length ? '' : 'hidden'}><legend>Tick the messages to share</legend>${all.slice(-100).map(m => `<label class="evidence check"><input type="checkbox" name="evidence" value="${esc(m.id)}"><span><b>${m.from === me.id ? 'You' : esc(name)}:</b> ${esc(m.text)}</span></label>`).join('')}</fieldset>${already ? '' : '<label class="check"><input type="checkbox" name="block" checked><span>Block user immediately</span></label>'}<p class="form-error" role="alert"></p><div class="actions"><button>Submit report</button><button type="button" class="secondary" data-close>Cancel</button></div></form>`, async (f, fail, d) => {
    const mode = f.get('mode');
    const evidence = mode === 'none' ? [] : mode === 'all' ? all.slice(-100) : all.filter(m => f.getAll('evidence').includes(m.id));
    if (mode === 'selected' && !evidence.length) return fail('Tick at least one message, or choose “No messages”.');
    // Blocking comes first and on its own, so a problem with the report can never leave someone unblocked.
    if (f.has('block') && !blockedNow) { await api('block', { target: id }); blockedNow = true; }
    try { await api('report', { target: id, reason: f.get('reason'), evidence, block: false }); }
    catch (e) { refresh(); return fail(`${blockedNow ? `${name} is blocked, but the report wasn’t sent. ` : ''}${friendly(e)}`); }
    d.close();
    toast(blockedNow ? `Report sent and ${name} blocked. A moderator will review it.` : 'Report sent. A moderator will review it.');
    await refresh();
  });
  d.querySelector('[name=mode]').onchange = e => { d.querySelector('.evidence-list').hidden = e.target.value !== 'selected'; };
}
function appealDialog() {
  dialog('<form class="stack"><h2>Ask for a review</h2><p>Tell the moderator why this decision should change. You can ask once per decision.</p><label>Your message<textarea name="text" rows="5" minlength="10" maxlength="1000" required></textarea></label><p class="form-error" role="alert"></p><div class="actions"><button>Send</button><button type="button" class="secondary" data-close>Cancel</button></div></form>', async (f, fail, d) => {
    await api('appeal', { text: f.get('text') });
    d.close();
    toast('Review requested.');
    await refresh();
  });
}

/* ---------- Actions ---------- */
function go(next) { tab = next; peer = null; picked = null; render(); scrollTo(0, 0); }
const actions = {
  tab: go,
  open(id) { hideToast(); peer = id; tab = 'Chats'; render(); },
  back() { go('Chats'); },
  jump() { const t = $('#thread'); t.scrollTop = t.scrollHeight; $('#jump').hidden = true; },
  bell() { go(requests().some(r => r.status === 'pending' && r.to === me.id) || !unread().size ? 'Requests' : 'Chats'); },
  report: reportDialog,
  appeal: appealDialog,
  async request(id) { await api('request', { target: id }); toast(`Request sent to ${user(id).name}.`); await refresh(); },
  async accept(id) { await api('decision', { target: id, action: 'accept' }); peer = id; tab = 'Chats'; await refresh(); },
  async decline(id) { await api('decision', { target: id, action: 'decline' }); await refresh(); },
  async cancel(id) { await api('decision', { target: id, action: 'cancel' }); await refresh(); },
  async block(id) { if (confirm(`Block ${user(id).name}? They won’t be able to contact you.`)) { await api('block', { target: id }); await refresh(); } },
  async unblock(id) { await api('unblock', { target: id }); toast(`${user(id).name} unblocked. Either of you can say hello again.`); await refresh(); },
  async end(id) { if (confirm('End conversation?')) { await api('end', { target: id }); await refresh(); } },
  // Tap a message to show its delete option; tap again to hide it. Ignored while text is being selected.
  pick(id) { if (String(getSelection())) return; picked = picked === id ? null : id; render(); },
  async 'delete-msg'(id) { picked = null; await removeMessages([id]); render(); },
  async 'clear-peer'(id) { if (confirm('Delete your local copy? Other users keep theirs.')) { await removeMessages(convo(id).map(m => m.id)); render(); } },
  async clear() { if (confirm('Delete your local copy of every chat? Other users keep theirs.')) { await removeMessages(history.map(m => m.id)); render(); } },
  async persist() { toast(await navigator.storage?.persist?.() ? 'Persistent storage granted.' : 'Your browser did not grant persistent storage.'); },
  async restart() { if (confirm('Start again with a new username? This deletes the chat history saved in this browser.')) { await forget(); joinError = ''; render(); } },
  async delete() {
    if (expired) return actions.restart();
    if (!confirm('Permanently delete this account? No recovery.')) return;
    await api('delete', {});
    await forget();
    joinError = '';
    render();
  },
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-action]');
  if (!b || !me) return;
  try { await actions[b.dataset.action]?.(b.dataset.id); }
  catch (x) { toast(friendly(x), 'error'); refresh(); }
});

root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.action === 'pick') { e.preventDefault(); e.target.click(); } });

root.addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (e.target.id === 'join') {
    const submit = e.target.querySelector('button');
    submit.disabled = true;
    try {
      const r = await api('register', { name: f.get('name'), adult: f.has('adult'), agree: f.has('agree'), invite: f.get('invite') });
      token = r.token; me = r.user; initialized = false; expired = false; joinError = '';
      localStorage.setItem('maata.session', token);
      tabs?.postMessage('session');
      connectSocket();
      await refresh();
    } catch (x) {
      // Keep what was typed: show the error without rebuilding the form.
      let box = root.querySelector('.error');
      if (!box) { box = document.createElement('div'); box.className = 'error'; box.setAttribute('role', 'alert'); e.target.before(box); }
      box.textContent = friendly(x);
    } finally { submit.disabled = false; }
  }
  if (e.target.id === 'send') {
    const target = peer, text = String(f.get('message') || '');
    if (sending || !text.trim()) return;
    const previous = drafts.get(target), draft = previous?.text === text ? previous : { text, id: crypto.randomUUID() };
    drafts.set(target, draft);
    sending = true;
    composerState();
    try {
      const r = await deliver({ target, text, id: draft.id });
      drafts.delete(target);
      if (peer === target && $('#send')) $('#send').elements.message.value = '';
      await saveMessages([r.message]);
    } catch (x) {
      toast(x.status ? x.message : 'Not sent. Your message is still in the box; press Send to try again.', 'error');
      if (x.status) refresh();
    } finally { sending = false; composerState(); }
    render();
    if (peer === target) $('#send')?.elements.message.focus({ preventScroll: true });
  }
});
root.addEventListener('change', async e => {
  if (e.target.id !== 'visibility') return;
  try { await api('visibility', { value: e.target.value }); await refresh(); }
  catch (x) { toast(friendly(x), 'error'); $('#content')._html = null; render(); }
});
root.addEventListener('input', e => {
  if (e.target.name === 'message' && peer) {
    const text = e.target.value;
    if (drafts.get(peer)?.text !== text) drafts.set(peer, { text, id: crypto.randomUUID() });
  }
  if (e.target.id === 'search') { search = e.target.value; patch($('#people'), peopleHtml()); }
});

/* ---------- Start ---------- */
// Keep the full-screen mobile chat above the on-screen keyboard.
// iPhones do two things when it opens: shrink the visible area and slide the page up. Follow both.
function fit() {
  const v = window.visualViewport, t = $('#thread'), atEnd = t && t.scrollHeight - t.scrollTop - t.clientHeight < 60;
  document.documentElement.style.setProperty('--visible-height', `${v.height}px`);
  document.documentElement.style.setProperty('--visible-top', `${Math.max(0, v.offsetTop)}px`);
  if (atEnd) t.scrollTop = t.scrollHeight;
}
if (window.visualViewport) { fit(); for (const e of ['resize', 'scroll']) visualViewport.addEventListener(e, fit); }

try { config = await api('config'); } catch {}
if (token) {
  try { me = JSON.parse(localStorage.getItem('maata.profile')); if (me) { await load(); initialized = true; } } catch { me = null; }
  await refresh();
}
render();
connectSocket();
let lastRefresh = Date.now();
setInterval(() => {
  if (Date.now() - lastRefresh >= (socketReady ? 25000 : 5000)) { lastRefresh = Date.now(); refresh(); }
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { connectSocket(); refresh(); } });
window.addEventListener('online', () => { connectSocket(); refresh(); });

// Installed app only: Android back button, and reconnecting when the app returns to the foreground.
const native = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.App : null;
native?.addListener('backButton', () => {
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (open) open.close();
  else if (me && peer) go('Chats');
  else if (me && tab !== 'Discover') go('Discover');
  else native.minimizeApp();
});
native?.addListener('resume', () => { connectSocket(); refresh(); });

if (!server && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
