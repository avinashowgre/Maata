import * as secure from '/secure.js';
import { homeHtml, startHome } from '/home.js';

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

/* ---------- Invite links ---------- */
// The code sits after the # so that it is never sent to the server just by opening the link.
const codeFrom = text => (String(text || '').match(/invite=([\w-]+)/)?.[1] || String(text || '')).trim();
const inviteLink = code => `${server || location.origin}/#invite=${code}`;
let invited = /^#invite=/.test(location.hash) ? codeFrom(location.hash) : '';
function takeInvite() {
  if (!/^#invite=/.test(location.hash)) return;
  invited = codeFrom(location.hash);
  clearAddress(me ? '' : '#join');
  if (me) toast('You already have an account here. This link is for someone new.');
  else { root._html = null; renderJoin(); }
}
const clearAddress = (hash = '') => window.history.replaceState(null, '', location.pathname + hash);
// Visitors on the website start at the homepage. Invite links, the installed app and the Home Screen icon go straight to joining.
const installed = server || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const atHome = () => !installed && !joinError && location.hash !== '#join';
window.addEventListener('hashchange', () => { takeInvite(); if (!me) { renderJoin(); scrollTo(0, 0); } });
async function share(code) {
  const data = { title: 'Maata', text: 'Join me on Maata. This link works once, for 7 days.', url: inviteLink(code) };
  if (navigator.share) { try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') throw e; } return; }
  await navigator.clipboard.writeText(data.url);
  toast('Link copied.');
}
// On iPhone, Safari and the Home Screen icon keep separate accounts.
const iphoneBrowser = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone && !server;

/* ---------- Appearance ---------- */
const darkPhone = matchMedia('(prefers-color-scheme: dark)');
const theme = () => localStorage.getItem('maata.theme') || 'light';
function applyTheme() {
  const dark = theme() === 'dark' || (theme() === 'system' && darkPhone.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name=theme-color]').content = dark ? '#081722' : '#f0f9ff';
}
applyTheme();
darkPhone.addEventListener?.('change', applyTheme);

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Local history (IndexedDB), shared by every tab ---------- */
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('maata') : null;
async function load() {
  const all = await secure.allMessages();
  history = all.filter(m => m.from === me?.id || m.to === me?.id);
}
async function historyChanged() {
  await load();
  tabs?.postMessage('history');
}
async function removeMessages(ids) {
  await secure.removeMessages(ids);
  await historyChanged();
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
    if (m.type === 'typing') setTyping(m.from, m.on);
    if (m.type === 'result') {
      const x = pending.get(m.rid);
      if (!x) return;
      clearTimeout(x.timer);
      pending.delete(m.rid);
      if (m.status < 300) x.resolve(m.data);
      else x.reject(Object.assign(new Error(m.data.error || 'Send failed.'), { status: m.status }));
    }
  };
  ws.onclose = e => {
    if (socket !== ws) return;
    socketReady = false;
    for (const x of pending.values()) { clearTimeout(x.timer); x.reject(new Error('Connection interrupted.')); }
    pending.clear();
    // 4000: this account is open in newer tabs. Reconnect when this one is looked at again.
    if (token && !expired && e.code !== 4000) {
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

/* Typing: sent at most every 2.5 seconds, only inside an open accepted chat, and forgotten after 5. */
const typing = new Map();
function setTyping(from, on) {
  clearTimeout(typing.get(from));
  if (on) typing.set(from, setTimeout(() => { typing.delete(from); render(); }, 5000));
  else typing.delete(from);
  if (me) render();
}
let typingSent = { to: null, at: 0 };
function sendTyping(on) {
  if (on ? typingSent.to === peer && Date.now() - typingSent.at < 2500 : !typingSent.to) return;
  const target = on ? peer : typingSent.to;
  typingSent = on ? { to: peer, at: Date.now() } : { to: null, at: 0 };
  if (target && socketReady && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing', target, on }));
}
// Retrying over HTTP is safe: the server recognises the message id and will not deliver twice.
async function deliver(body) { // body is always ciphertext from secure.lock()
  if (socketReady && socket?.readyState === WebSocket.OPEN) {
    try { return await socketSend(body); } catch (e) { if (e.status) throw e; }
  }
  return api('send', body);
}

function network(text) { $('#network').textContent = text; $('#network').dataset.state = text.toLowerCase().replace(' ', '-'); }
// Messages locked just before a crash or lost connection are sent once the app is back.
let flushed = false;
async function flush() {
  for (const packet of await secure.unsent(me.id)) {
    try { await secure.sent(packet.id, (await deliver(packet)).message.time); await historyChanged(); }
    catch (e) { if (!e.status) { flushed = false; return; } await secure.discard(packet.id); toast(`A message to ${user(packet.target).name} could not be sent.`, 'error'); }
  }
}
// Per person: whether their keys are still the ones we know, and whether the safety code was compared.
const trust = new Map();
async function checkPeople(list) {
  for (const { other } of list) if (other.keys) trust.set(other.id, { concern: await secure.concern(other), checked: await secure.isChecked(other.id) });
}
async function pull() {
  const used = token;
  try {
    const s = await api('state');
    if (token !== used) return;
    const joined = s.requests.find(r => r.status === 'accepted' && r.from === s.me.id && state?.requests.some(o => o.other.id === r.other.id && o.status === 'pending'));
    state = s;
    offline = false;
    me = s.me;
    localStorage.setItem('maata.profile', JSON.stringify(me));
    if (!initialized) { await load(); initialized = true; }
    if (!await secure.hasDevice()) { expired = 'keys'; network('Signed out'); socket?.close(); return render(); }
    await checkPeople(s.requests);
    if (s.inbox.length) {
      for (const m of s.inbox) { clearTimeout(typing.get(m.from)); typing.delete(m.from); }
      const { done, fresh } = await secure.receive(me, new Map(s.requests.map(r => [r.other.id, r.other])), s.inbox);
      if (fresh.length) await historyChanged();
      if (done.length) await api('ack', { ids: done });
      const elsewhere = fresh.filter(m => m.from !== peer);
      if (elsewhere.length && (peer || tab !== 'Chats')) toast(`New message from ${user(elsewhere.at(-1).from).name}`);
    }
    if (!restricted()) {
      if (me.oneTimeLeft < 20) await secure.topUp(oneTime => api('keys', { oneTime }));
      if (!flushed) { flushed = true; await flush(); }
    }
    if (joined) toast(`${joined.other.name} said yes. You can chat now.`);
    network(socketReady ? 'Online' : 'Connecting');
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
  await secure.wipe();
  trust.clear();
  flushed = false;
  for (const k of ['maata.session', 'maata.profile', 'maata.read']) localStorage.removeItem(k);
  token = '';
  socket?.close();
  clearTimeout(reconnectTimer);
  me = null; state = null; history = []; peer = null; initialized = false; expired = false; tab = 'Discover'; search = '';
  drafts.clear();
  network('Not signed in');
  clearAddress('#join');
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
// One colour per name, so a person looks the same everywhere.
const tint = n => [...(n || '?')].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % 4;
const avatar = n => `<span class="avatar" data-tint="${tint(n)}" aria-hidden="true">${esc([...(n || '?')][0].toUpperCase())}</span>`;
const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const icons = {
  Discover: icon('<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>'),
  Requests: icon('<path d="M9 11.5V5.8a1.6 1.6 0 0 1 3.2 0V11m0-1.5V4.6a1.6 1.6 0 0 1 3.2 0V11m0-3.5a1.6 1.6 0 0 1 3.2 0V14a7 7 0 0 1-7 7c-3 0-4.7-1.5-6.1-3.9L3.6 13.8a1.6 1.6 0 0 1 2.7-1.7L9 15V9"/>'),
  Chats: icon('<path d="M3.5 5h12v9H8l-4.5 3.5z"/><path d="M18.5 9h2v11l-3.5-3h-6.5v-.5"/>'),
  Profile: icon('<circle cx="12" cy="8" r="3.6"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/>'),
  send: icon('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  more: icon('<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>'),
  back: icon('<path d="m14.5 5-7 7 7 7"/>'),
};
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

// Rewrites only the rows that changed. Rows that are new since the last update get `enter`, which animates them in.
function patchList(el, rows, empty) {
  if (!rows.length) { patch(el, empty); el._rows = null; return; }
  const first = !el._rows, old = el._rows || new Map(), next = new Map();
  if (first) { el.textContent = ''; el._html = null; }
  let at = el.firstElementChild;
  for (const { key, html } of rows) {
    const was = old.get(key);
    let node = was?.node;
    if (!was || was.html !== html) {
      const t = document.createElement('template');
      t.innerHTML = html;
      node = t.content.firstElementChild;
      if (was) {
        const a = was.node.contains(document.activeElement) ? document.activeElement : null;
        if (at === was.node) at = node;
        was.node.replaceWith(node);
        if (a) (a.dataset.action ? [node, ...node.querySelectorAll('[data-action]')].find(x => x.dataset.action === a.dataset.action) : node)?.focus({ preventScroll: true });
      } else if (!first) node.classList.add('enter');
    }
    if (node === at) at = at.nextElementSibling;
    else el.insertBefore(node, at);
    next.set(key, { html, node });
  }
  for (const [key, { node }] of old) if (!next.has(key)) node.remove();
  el._rows = next;
}
function play(el, name) {
  el.classList.remove('from-left', 'from-right', 'push-in', 'ring', 'wave');
  void el.offsetWidth;
  el.classList.add(name);
}

let toastTimer;
function hideToast() { $('#toast').classList.remove('show'); }
function toast(text, kind = 'info') {
  const t = $('#toast');
  t.textContent = text;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, kind === 'error' ? 8000 : 4000);
}
const friendly = e => e.status || e.code ? e.message : 'Could not reach the server. Check your connection and try again.';

function renderJoin() {
  document.body.classList.remove('signed-in', 'in-chat');
  document.body.classList.toggle('at-home', atHome());
  if (atHome()) {
    document.title = 'Maata: text chat that starts with yes';
    if (patch(root, homeHtml)) startHome(root);
    return;
  }
  secure.warm();
  document.title = 'Maata — say hello';
  const fresh = patch(root, `<section class="welcome stack"><span class="brand-mark large" aria-hidden="true">${$('.brand-mark').innerHTML}</span><h1>Every connection begins with hello.</h1><p class="lead">No email. No password. Just conversations.</p>${joinError ? `<div class="error" role="alert">${esc(joinError)}</div>` : ''}<form id="join" class="stack card"><label>Username<input name="name" required minlength="2" maxlength="24" autocomplete="off" placeholder="e.g. BlueSky"></label>${config.inviteRequired ? '<label>Invitation code or link<input name="invite" required autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="256"></label>' + (invited && iphoneBrowser ? `<div class="hint"><b>Want Maata on your Home Screen?</b> Do that first: tap Share, then Add to Home Screen. Copy your code, open Maata from the new icon and paste it there.<button type="button" class="secondary" id="copyCode">Copy my code</button></div>` : '') : ''}<label class="check"><input type="checkbox" name="adult" required><span>I confirm I am 18 or older.</span></label><label class="check"><input type="checkbox" name="agree" required><span>I agree to the private test rules: respect others, no harassment, no sharing sensitive information. Encryption is new and hasn’t been independently reviewed.</span></label><button>Get started</button></form><p class="after">Your account lives on this device only. There is no password and no way to recover it.${installed ? '' : ' <a href="#">What is Maata?</a>'}</p></section>`);
  const field = root.querySelector('[name=invite]');
  if (fresh && field && invited) field.value = invited;
  const copy = $('#copyCode');
  if (copy) copy.onclick = async () => { await navigator.clipboard.writeText(invited); copy.textContent = 'Copied'; };
}

function bannerHtml() {
  if (expired) return `<div class="error row spread wrap" role="alert"><span>${expired === 'keys' ? 'This device no longer has the keys for this account, so it can’t read or send messages.' : 'Your session has ended on the server. You can still read the history saved on this device.'}</span>${btn('Start again', 'restart', '', 'danger')}</div>`;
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
  return canAsk(p.id) ? btn('Say hello', 'request', p.id, 'secondary hello') : '<small class="status">Not available</small>';
}
function renderPeople() {
  if (offline || expired) { patch($('#peopleHead'), ''); return patchList($('#people'), [], `<div class="empty">${expired ? 'Start again to see who is online.' : 'You’re offline. People will appear when you reconnect.'}</div>`); }
  const people = (state?.people || []).filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const none = search.trim() && state?.people.length ? 'No one online matches that name.' : 'No one available yet. Check back later.';
  patch($('#peopleHead'), `<h2>Online now</h2><span class="dot">${people.length} ${people.length === 1 ? 'person' : 'people'} online</span>`);
  patchList($('#people'), people.map(p => ({ key: p.id, html: `<div class="person">${avatar(p.name)}<div class="grow"><b>${esc(p.name)}</b><div class="dot">Available</div></div>${personAction(p)}</div>` })), `<div class="empty">${none}</div>`);
}
function contentHtml(open, counts) {
  if (tab === 'Discover') return `<h1>Say hello. <span class="hand">👋</span></h1><p>Good conversations begin with consent.</p><input id="search" type="search" aria-label="Search users" placeholder="Find someone to talk to" autocomplete="off"><div id="peopleHead" class="row spread online-heading"></div><div id="people" class="list"></div>`;
  if (tab === 'Requests') return `<h1>Requests</h1><p>Conversation begins with mutual consent.</p>${open.map(r => `<div class="person">${avatar(r.other.name)}<div class="grow"><b>${esc(r.other.name)}</b><p>${r.from === me.id ? 'Sent request' : 'Incoming request'}</p><div class="actions">${r.from === me.id ? btn('Cancel', 'cancel', r.other.id) : (restricted() ? '' : btn('Accept', 'accept', r.other.id, 'primary') + btn('Decline', 'decline', r.other.id)) + btn('Block', 'block', r.other.id, 'danger')}</div></div></div>`).join('') || '<div class="empty">No pending requests.</div>'}`;
  if (tab === 'Chats') {
    const chats = requests().filter(r => r.status === 'accepted' || convo(r.other.id).length)
      .map(r => ({ r, last: convo(r.other.id).at(-1) })).sort((a, b) => (b.last?.time || b.r.time) - (a.last?.time || a.r.time));
    return `<h1>Chats</h1><p>History stays in this browser.</p>${chats.map(({ r, last }) => `<div class="person ${peer === r.other.id ? 'current' : ''}">${avatar(r.other.name)}<div class="grow"><b>${esc(r.other.name)}</b>${badge(counts.get(r.other.id), 'unread')}<p class="preview">${typing.has(r.other.id) ? '<span class="is-typing">typing…</span>' : esc(last ? (last.from === me.id ? 'You: ' : '') + (last.locked ? 'Message couldn’t be unlocked' : last.text.slice(0, 80)) : 'Start a conversation')}</p></div><div class="side">${last ? `<small>${esc(when(last.time))}</small>` : ''}${btn('Open', 'open', r.other.id)}</div></div>`).join('') || '<div class="empty">Accept a request to start chatting.</div>'}`;
  }
  const choice = (name, value, options, off) => `<div class="segmented" role="radiogroup" aria-label="${name === 'visibility' ? 'Availability' : 'Appearance'}">${options.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''} ${off ? 'disabled' : ''}><span>${label}</span></label>`).join('')}</div>`;
  const strikes = me.strikes || 0;
  return `<h1>Your profile</h1><div class="identity">${avatar(me.name)}<div><b>${esc(me.name)}</b><p>Anonymous account</p></div></div>
    <div class="group"><h2>Availability</h2>${choice('visibility', me.visibility === 'offline' ? 'invisible' : me.visibility, [['available', 'Available'], ['busy', 'Busy'], ['invisible', 'Invisible']], restricted() || expired)}</div>
    <div class="group"><h2>Appearance</h2>${choice('theme', theme(), [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match phone']])}</div>
    ${invitesHtml()}
    <div class="group"><div class="row spread"><h2>Strikes</h2><span class="strikes" role="img" aria-label="${strikes} of 3 strikes">${[0, 1, 2].map(i => `<i ${i < strikes ? 'class="on"' : ''}></i>`).join('')}</span></div><p>${strikes ? `${strikes} of 3. Three strikes closes the account.` : 'None. Moderators add one only after confirming a report.'}</p>${strikes === 1 && me.sanction ? `<div class="warning">A moderator confirmed a report: ${esc(me.sanction.reason.toLowerCase())}. A second strike pauses your account for 24 hours.</div>` : ''}</div>
    <div class="group"><h2>Blocked people</h2>${(state?.blocked || []).map(x => `<div class="person flat">${avatar(x.name)}<div class="grow"><b>${esc(x.name)}</b></div>${btn('Unblock', 'unblock', x.id)}</div>`).join('') || '<p>You haven’t blocked anyone.</p>'}</div>
    <div class="group"><h2>Chat history</h2><p>${history.length} ${history.length === 1 ? 'message' : 'messages'} saved on this device only.</p><div class="actions">${btn('Keep it on this device', 'persist')}${btn('Clear history', 'clear', '', 'danger')}</div></div>
    ${btn('Delete account', 'delete', '', 'danger')}`;
}

// When the keyboard or the typing dots take space, stay on the newest message unless the reader scrolled up.
let threadSize;
function keepAtEnd(t) {
  let pinned = true;
  t.onscroll = () => { pinned = t.scrollHeight - t.scrollTop - t.clientHeight < 60; };
  threadSize?.disconnect();
  threadSize = new ResizeObserver(() => { if (pinned) t.scrollTop = t.scrollHeight; });
  threadSize.observe(t);
}
const days = t => { const n = Math.ceil((t - Date.now()) / 86400000); return n <= 1 ? 'Works until tomorrow' : `Works for ${n} more days`; };
function invitesHtml() {
  const i = me.invites;
  if (!config.inviteRequired || !i || restricted() || expired) return '';
  const waiting = i.from > Date.now();
  const note = waiting ? `You can invite people from ${when(i.from)}, ${clock(i.from)}.` : i.left ? `You can invite ${i.left} more ${i.left === 1 ? 'person' : 'people'}. Each link works once, for 7 days.` : i.open.length ? 'Share the links below, or cancel one to make another.' : 'You have used all your invitations.';
  return `<div class="group"><h2>Invite people</h2><p>${note}</p>${i.open.map(x => `<div class="person flat"><div class="grow"><b>Invite link</b><p class="muted">${days(x.until)}</p></div>${btn('Share', 'share', x.code)}${btn('Cancel', 'uninvite', x.code, 'link')}</div>`).join('')}${i.joined ? `<p class="muted">${i.joined} ${i.joined === 1 ? 'person has' : 'people have'} joined through you. Moderators can see who invited whom.</p>` : ''}${!waiting && i.left ? btn('Create invite link', 'invite', '', 'primary') : ''}</div>`;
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
    patch(detail, '<div class="chat"><div id="chatHead" class="stack tight"></div><div class="thread-wrap"><div class="thread" id="thread" role="log" aria-live="polite" aria-label="Messages" tabindex="0"></div><button type="button" id="jump" data-action="jump" hidden>New messages</button></div><div id="typing" aria-hidden="true"><div><span class="dots"><i></i><i></i><i></i></span></div></div><div id="compose"></div></div>');
    detail._peer = peer;
    keepAtEnd($('#thread'));
    detail._last = undefined;
  }
  const gone = isDeleted(p);
  const isTyping = typing.has(peer) && live && !blocked;
  patch($('#chatHead'), `<button type="button" class="back icon" data-action="back" data-id="" aria-label="Back to chats">${icons.back}</button>${avatar(p.name)}<div class="grow"><b>${esc(p.name)}</b><p class="muted" id="chatStatus"></p></div><button type="button" class="icon" data-action="menu" data-id="" aria-label="Chat options" aria-haspopup="true">${icons.more}</button><div id="chatMenu" class="menu" popover>${live ? btn('Safety code', 'safety', peer, 'item') : ''}${live ? btn('End chat', 'end', peer, 'item') : ''}${btn('Clear my copy', 'clear-peer', peer, 'item')}${btn('Report', 'report', peer, 'item')}${gone ? '' : blocked ? btn('Unblock', 'unblock', peer, 'item') : btn('Block', 'block', peer, 'item warn')}</div>`);
  patch($('#chatStatus'), isTyping ? '<span class="is-typing">typing…</span>' : blocked ? 'Blocked' : !live ? 'Chat ended' : trust.get(peer)?.concern ? 'Security warning' : trust.get(peer)?.checked ? 'Encrypted, safety code checked' : 'Encrypted');

  const thread = $('#thread'), top = thread.scrollTop, atEnd = fresh || thread.scrollHeight - top - thread.clientHeight < 60;
  const last = messages.at(-1), isNew = last && last.id !== detail._last;
  // Messages from one person within five minutes form a group; only the last shows its time.
  const near = (a, b) => a && b && a.from === b.from && Math.abs(a.time - b.time) < 300000;
  const stamp = t => when(t) === clock(t) ? clock(t) : `${when(t)}, ${clock(t)}`;
  patchList(thread, messages.map((m, i) => {
    const ends = !near(m, messages[i + 1]), on = picked === m.id;
    return { key: m.id, html: `<div class="bubble ${m.from === me.id ? 'mine' : ''} ${near(messages[i - 1], m) ? '' : 'starts'} ${ends ? 'ends' : ''} ${on ? 'picked' : ''}" tabindex="0" data-action="pick" data-id="${esc(m.id)}"><span class="text${m.locked ? ' locked' : ''}">${m.locked ? 'This message couldn’t be unlocked on this device.' : esc(m.text)}</span>${ends || on ? `<small><span>${esc(stamp(m.time))}</span>${on ? `<button type="button" class="link" data-action="delete-msg" data-id="${esc(m.id)}">Delete for me</button>` : ''}</small>` : ''}</div>` };
  }), live ? `<div class="joined"><div class="pair">${avatar(me.name)}${avatar(p.name)}</div><b>You both said yes</b><p>Say something kind to ${esc(p.name)}.</p></div>` : '<div class="empty">No messages here.</div>');
  $('#typing').classList.toggle('on', isTyping);
  if (atEnd || (isNew && last.from === me.id)) { thread.scrollTop = thread.scrollHeight; $('#jump').hidden = true; }
  else { thread.scrollTop = top; if (isNew) $('#jump').hidden = false; }
  detail._last = last?.id;
  if (!document.hidden) markRead(peer);

  const concern = live && trust.get(peer)?.concern;
  const usable = live && !blocked && !restricted() && !expired && !concern;
  const again = !live && !blocked && !restricted() && !expired && !gone && canAsk(peer) && state?.people.some(x => x.id === peer);
  if (patch($('#compose'), usable ? `<form id="send" class="composer"><input name="message" aria-label="Message" placeholder="Write a message…" maxlength="4000" autocomplete="off" enterkeyhint="send" required><button aria-label="Send">${icons.send}</button></form>` : concern ? `<div class="error" role="alert">${esc(concern)}</div>` : `<div class="row spread wrap"><p>${blocked ? 'You blocked this person.' : requestWith(peer)?.status === 'pending' ? 'Waiting for a reply to the request.' : 'Messaging unavailable.'}</p>${again ? btn('Say hello again', 'request', peer) : ''}</div>`) && usable)
    $('#send').elements.message.value = drafts.get(peer)?.text || '';
  composerState();
}
function composerState() {
  const f = $('#send');
  if (!f) return;
  f.elements.message.readOnly = sending;
  const b = f.querySelector('button');
  b.disabled = sending;
  f.classList.toggle('sending', sending);
  f.classList.toggle('ready', Boolean(f.elements.message.value.trim()));
}

const tabNames = ['Discover', 'Requests', 'Chats', 'Profile'];
let shown = {};
function render() {
  if (!me) return renderJoin();
  if (!$('#nav')) {
    root._html = null;
    patch(root, `<div id="banner"></div><div class="layout"><nav id="nav" class="nav" aria-label="Main navigation"><span class="nav-pill" aria-hidden="true"></span>${tabNames.map(t => `<button type="button" data-action="tab" data-id="${t}">${icons[t]}<span>${t}</span><span class="count"></span></button>`).join('')}</nav><section id="content" class="card stack"></section><section id="detail" class="card detail stack" aria-label="Conversation"></section></div>`);
  }
  document.body.classList.remove('at-home');
  document.body.classList.add('signed-in');
  document.body.classList.toggle('in-chat', Boolean(peer));
  patch($('#banner'), bannerHtml());
  renderDetail(); // first, so an open chat counts as read below
  const open = requests().filter(r => r.status === 'pending'), incoming = open.filter(r => r.to === me.id).length;
  const counts = unread(), total = [...counts.values()].reduce((a, b) => a + b, 0);
  const nav = $('#nav');
  for (const b of nav.querySelectorAll('button')) {
    const t = b.dataset.id, on = t === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    patch(b.querySelector('.count'), t === 'Requests' ? badge(open.length, 'pending') : t === 'Chats' ? badge(total, 'unread') : '');
  }
  nav.style.setProperty('--at', tabNames.indexOf(tab));
  if (patch($('#content'), contentHtml(open, counts)) && tab === 'Discover') $('#search').value = search;
  if (tab === 'Discover') renderPeople();
  // Movement follows direction: tabs slide the way you moved, a chat pushes in and slides back out.
  const before = shown;
  shown = { tab, peer, alerts: incoming + total };
  if (peer && peer !== before.peer) play($('#detail'), 'push-in');
  else if (!peer && before.peer) play($('#content'), 'from-left');
  else if (before.tab && tab !== before.tab) play($('#content'), tabNames.indexOf(tab) > tabNames.indexOf(before.tab) ? 'from-right' : 'from-left');
  if (tab === 'Discover' && before.tab !== 'Discover') play($('.hand'), 'wave');
  if (shown.alerts > (before.alerts ?? shown.alerts)) play($('#bell'), 'ring');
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
// Replaces the browser's confirm box.
function ask(title, text, yes, danger = true) {
  return new Promise(resolve => {
    let ok = false;
    const d = dialog(`<form class="stack"><h2>${esc(title)}</h2><p>${esc(text)}</p><p class="form-error" role="alert"></p><div class="actions"><button ${danger ? 'class="danger"' : ''}>${esc(yes)}</button><button type="button" class="secondary" data-close>Cancel</button></div></form>`, (f, fail, d) => { ok = true; d.close(); });
    d.classList.add('confirm');
    d.addEventListener('close', () => resolve(ok));
  });
}
const reasons = ['Harassment', 'Unwanted sexual messages', 'Spam or scam', 'Threats', 'Suspected underage user', 'Other'];
function reportDialog(id) {
  const name = user(id).name, all = convo(id).filter(m => m.signature), already = isBlocked(id) || isDeleted(user(id));
  let blockedNow = false;
  const d = dialog(`<form id="reportForm" class="stack"><h2>Report ${esc(name)}</h2><p>Moderators will read only the messages you choose to share. The signature on each message proves who wrote it. They need at least one message from ${esc(name)} to issue a strike.</p><label>Reason<select name="reason">${reasons.map(x => `<option>${x}</option>`).join('')}</select></label><label>Evidence<select name="mode">${all.length ? '<option value="selected">Selected messages</option><option value="all">Entire conversation (up to 100)</option>' : ''}<option value="none">No messages</option></select></label><fieldset class="evidence-list stack" ${all.length ? '' : 'hidden'}><legend>Tick the messages to share</legend>${all.slice(-100).map(m => `<label class="evidence check"><input type="checkbox" name="evidence" value="${esc(m.id)}"><span><b>${m.from === me.id ? 'You' : esc(name)}:</b> ${esc(m.text)}</span></label>`).join('')}</fieldset>${already ? '' : '<label class="check"><input type="checkbox" name="block" checked><span>Block user immediately</span></label>'}<p class="form-error" role="alert"></p><div class="actions"><button>Submit report</button><button type="button" class="secondary" data-close>Cancel</button></div></form>`, async (f, fail, d) => {
    const mode = f.get('mode');
    const evidence = mode === 'none' ? [] : mode === 'all' ? all.slice(-100) : all.filter(m => f.getAll('evidence').includes(m.id));
    if (mode === 'selected' && !evidence.length) return fail('Tick at least one message, or choose “No messages”.');
    // Blocking comes first and on its own, so a problem with the report can never leave someone unblocked.
    if (f.has('block') && !blockedNow) { await api('block', { target: id }); blockedNow = true; }
    try { await api('report', { target: id, reason: f.get('reason'), evidence: evidence.map(m => ({ id: m.ref, from: m.from, to: m.to, text: m.text, at: m.at, signature: m.signature })), block: false }); }
    catch (e) { refresh(); return fail(`${blockedNow ? `${name} is blocked, but the report wasn’t sent. ` : ''}${friendly(e)}`); }
    d.close();
    toast(blockedNow ? `Report sent and ${name} blocked. A moderator will review it.` : 'Report sent. A moderator will review it.');
    await refresh();
  });
  d.querySelector('[name=mode]').onchange = e => { d.querySelector('.evidence-list').hidden = e.target.value !== 'selected'; };
}
async function safetyDialog(id) {
  const name = user(id).name, { groups, checked } = await secure.safetyCode(me, requestWith(id).other);
  dialog(`<form class="stack"><h2>Safety code</h2><p>Compare this with ${esc(name)} in person or on a call, not in this chat. If both phones show the same numbers, nobody is in between.</p><div class="code" aria-label="${groups.join(' ')}">${groups.map(g => `<span>${g}</span>`).join('')}</div><p class="form-error" role="alert"></p><div class="actions"><button>${checked ? 'Remove check' : 'The codes match'}</button><button type="button" class="secondary" data-close>Close</button></div></form>`, async (f, fail, d) => {
    await secure.markChecked(id, !checked);
    trust.set(id, { ...trust.get(id), checked: !checked });
    d.close();
    render();
  });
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
function go(next) { sendTyping(false); tab = next; peer = null; picked = null; render(); scrollTo(0, 0); }
const actions = {
  tab: go,
  open(id) { hideToast(); sendTyping(false); peer = id; tab = 'Chats'; render(); },
  back() { go('Chats'); },
  jump() { const t = $('#thread'); t.scrollTop = t.scrollHeight; $('#jump').hidden = true; },
  bell() { go(requests().some(r => r.status === 'pending' && r.to === me.id) || !unread().size ? 'Requests' : 'Chats'); },
  menu() {
    const m = $('#chatMenu'), at = $('[data-action=menu]').getBoundingClientRect();
    m.style.top = `${at.bottom + 6}px`;
    m.style.right = `${document.documentElement.clientWidth - at.right}px`;
    m.togglePopover?.();
  },
  report: reportDialog,
  appeal: appealDialog,
  safety: safetyDialog,
  async request(id) { await api('request', { target: id }); toast(`Request sent to ${user(id).name}.`); await refresh(); },
  async accept(id) { await api('decision', { target: id, action: 'accept' }); peer = id; tab = 'Chats'; await refresh(); },
  async decline(id) { await api('decision', { target: id, action: 'decline' }); await refresh(); },
  async cancel(id) { await api('decision', { target: id, action: 'cancel' }); await refresh(); },
  async block(id) { if (await ask(`Block ${user(id).name}?`, 'They won’t be able to contact you. You can unblock them in your profile.', 'Block')) { await api('block', { target: id }); await refresh(); } },
  async unblock(id) { await api('unblock', { target: id }); toast(`${user(id).name} unblocked. Either of you can say hello again.`); await refresh(); },
  async end(id) { if (await ask('End this chat?', 'Neither of you can send more messages unless you say hello again and it’s accepted.', 'End chat')) { await api('end', { target: id }); await refresh(); } },
  // Tap a message to show its delete option; tap again to hide it. Ignored while text is being selected.
  pick(id) { if (String(getSelection())) return; picked = picked === id ? null : id; render(); },
  async 'delete-msg'(id) { picked = null; await removeMessages([id]); render(); },
  async 'clear-peer'(id) { if (await ask('Clear your copy?', `This removes the messages from this device. ${user(id).name} keeps their copy.`, 'Clear my copy')) { await removeMessages(convo(id).map(m => m.id)); render(); } },
  async clear() { if (await ask('Clear all chat history?', 'This removes every message from this device. Other people keep their copies.', 'Clear history')) { await removeMessages(history.map(m => m.id)); render(); } },
  async invite() { const { code } = await api('invite', {}); await refresh(); await share(code).catch(() => toast('Link created. Tap Share to send it.')); },
  share,
  async uninvite(code) { if (await ask('Cancel this link?', 'It will stop working. You can make a new one.', 'Cancel link')) { await api('uninvite', { code }); await refresh(); } },
  async persist() { toast(await navigator.storage?.persist?.() ? 'Done. Your browser will try to keep your chats.' : 'Your browser didn’t allow it. It may clear chats if space runs low.'); },
  async restart() { if (await ask('Start again?', 'You’ll choose a new username. Chat history saved on this device is deleted.', 'Delete history and start')) { if (expired === 'keys') await api('delete', {}).catch(() => {}); await forget(); joinError = ''; render(); } },
  async delete() {
    if (expired) return actions.restart();
    if (!await ask('Delete your account?', 'This can’t be undone. Your username, requests and history on this device are removed.', 'Delete account')) return;
    await api('delete', {});
    await forget();
    joinError = '';
    render();
  },
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-action]');
  if (!b || !me) return;
  if (b.closest('.menu')) b.closest('.menu').hidePopover?.();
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
      const r = await secure.createDevice(device => api('register', { name: f.get('name'), adult: f.has('adult'), agree: f.has('agree'), invite: codeFrom(f.get('invite')), ...device }));
      token = r.token; me = r.user; initialized = false; expired = false; joinError = '';
      localStorage.setItem('maata.session', token);
      invited = '';
      clearAddress();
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
    typingSent = { to: null, at: 0 }; // the message itself ends the typing state for the other person
    composerState();
    try {
      const packet = await secure.lock(me, requestWith(target).other, draft, () => api('claim', { target }));
      const r = await deliver(packet);
      drafts.delete(target);
      if (peer === target && $('#send')) $('#send').elements.message.value = '';
      await secure.sent(draft.id, r.message.time);
      await historyChanged();
    } catch (x) {
      toast(x.status || x.code ? x.message : 'Not sent. Your message is still in the box; press Send to try again.', 'error');
      if (x.status) refresh();
    } finally { sending = false; composerState(); }
    render();
    if (peer === target) $('#send')?.elements.message.focus({ preventScroll: true });
  }
});
root.addEventListener('change', async e => {
  if (e.target.name === 'theme') { localStorage.setItem('maata.theme', e.target.value); applyTheme(); }
  if (e.target.name !== 'visibility') return;
  try { await api('visibility', { value: e.target.value }); await refresh(); }
  catch (x) { toast(friendly(x), 'error'); $('#content')._html = null; render(); }
});
root.addEventListener('input', e => {
  if (e.target.name === 'message' && peer) {
    const text = e.target.value;
    if (drafts.has(peer) && drafts.get(peer).text !== text) secure.discard(drafts.get(peer).id);
    if (drafts.get(peer)?.text !== text) drafts.set(peer, { text, id: crypto.randomUUID() });
    composerState();
    sendTyping(Boolean(text.trim()));
  }
  if (e.target.id === 'search') { search = e.target.value; renderPeople(); }
});

/* ---------- Start ---------- */
// Keep the full-screen mobile chat above the on-screen keyboard.
// iPhones do two things when it opens: shrink the visible area and slide the page up. Follow both.
function fit() {
  const v = window.visualViewport;
  document.documentElement.style.setProperty('--visible-height', `${v.height}px`);
  document.documentElement.style.setProperty('--visible-top', `${Math.max(0, v.offsetTop)}px`);
}
if (window.visualViewport) { fit(); for (const e of ['resize', 'scroll']) visualViewport.addEventListener(e, fit); }

if (invited) clearAddress('#join');
try { config = await api('config'); } catch {}
if (token) {
  try { me = JSON.parse(localStorage.getItem('maata.profile')); if (me) { await load(); initialized = true; } } catch { me = null; }
  await refresh();
}
render();
if (invited && me) { invited = ''; clearAddress(); toast('You already have an account here. This link is for someone new.'); }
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
  const open = [...document.querySelectorAll('dialog[open]')].at(-1), menu = $('#chatMenu');
  if (open) open.close();
  else if (menu?.matches(':popover-open')) menu.hidePopover();
  else if (me && peer) go('Chats');
  else if (me && tab !== 'Discover') go('Discover');
  else native.minimizeApp();
});
native?.addListener('resume', () => { connectSocket(); refresh(); });

if (!server && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
