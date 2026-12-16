const root = document.querySelector('#reports'), token = document.querySelector('#token'), status = document.querySelector('#status');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const decisions = { pending: 'Waiting for review', dismiss: 'Dismissed', strike: 'Strike issued', emergency: 'Emergency suspension' };
async function api(p, data) {
  const r = await fetch('/api/admin/' + p, { method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token.value, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
  const j = await r.json();
  if (!r.ok) throw Error(j.error);
  return j;
}
const strikes = n => `${n} of 3 strikes`;
function reportHtml(r) {
  const past = (r.targetPast || []).map(p => `${esc(p.reason)} (${p.status === 'emergency' ? 'emergency suspension' : 'strike'}${p.reviewed ? ', ' + new Date(p.reviewed).toLocaleDateString() : ''})`).join('; ');
  const actionable = r.evidence.some(m => m.from === r.target);
  return `<article class="card stack"><h2>${esc(r.reason)} · ${esc(decisions[r.status] || r.status)}</h2><p><b>${esc(r.targetName || 'Unknown user')}</b>, reported by <b>${esc(r.reporterName || 'Unknown user')}</b> on ${new Date(r.time).toLocaleString()}</p><p>${esc(r.targetName || 'This user')} has ${strikes(r.targetStrikes || 0)}. ${past ? `Earlier decisions: ${past}.` : 'No earlier decisions.'}</p>${r.targetInvitedBy || r.targetInvited?.length ? `<p>${r.targetInvitedBy ? `Invited by ${esc(r.targetInvitedBy)}. ` : ''}${r.targetInvited?.length ? `Invited ${r.targetInvited.map(x => `${esc(x.name)} (${x.strikes} ${x.strikes === 1 ? 'strike' : 'strikes'})`).join(', ')}.` : ''}</p>` : ''}${r.evidence.map(m => `<div class="evidence"><b>${m.from === r.target ? `${esc(r.targetName || 'Reported user')} (reported)` : `${esc(r.reporterName || 'Reporter')} (reporter)`}</b><p>${esc(m.text)}</p><small>${new Date(m.at).toLocaleString()}</small></div>`).join('') || '<p>No messages attached.</p>'}${r.evidence.length ? '<small>Signatures prove who wrote each message. They don’t prove that the reporter’s own messages were delivered, or that the conversation is complete.</small>' : ''}${r.status === 'pending' ? `<form class="stack" data-id="${esc(r.id)}"><label>Decision<select name="action"><option value="dismiss">Dismiss</option>${actionable ? '<option value="strike">Issue verified strike</option><option value="emergency">Emergency suspension</option>' : ''}</select></label>${actionable ? '' : '<small>A strike needs a message written by the reported user, so this report can only be dismissed.</small>'}<label>Review reason<textarea name="note" maxlength="500"></textarea></label><p class="form-error" role="alert"></p><button>Record decision</button></form>` : r.note ? `<p>Moderator note: ${esc(r.note)}</p>` : ''}<details><summary>Account IDs</summary><small>Reporter ${esc(r.reporter)}<br>Reported ${esc(r.target)}</small></details></article>`;
}
const appealHtml = a => `<article class="card stack"><h2>Review request · ${esc(a.name)}</h2><p>${strikes(a.strikes)}${a.reason ? `. Latest reason: ${esc(a.reason)}` : ''}</p><div class="evidence">${esc(a.text)}</div><form class="stack" data-user="${esc(a.user)}"><label>Decision<select name="action"><option value="uphold">Keep the restriction</option><option value="lift">Lift the restriction and remove the strike</option></select></label><label>Review reason<textarea name="note" maxlength="500" required minlength="5"></textarea></label><p class="form-error" role="alert"></p><button>Record decision</button></form></article>`;
async function load(message = '') {
  status.textContent = '';
  try {
    const { reports, appeals = [] } = await api('reports');
    root.innerHTML = (appeals.map(appealHtml).join('') + reports.map(reportHtml).join('')) || '<p>No reports yet.</p>';
    status.textContent = message;
  } catch (e) { root.textContent = ''; status.textContent = e.message; }
}
document.querySelector('#load').onclick = () => load();
token.addEventListener('keydown', e => { if (e.key === 'Enter') load(); });
root.addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target), { id, user } = e.target.dataset;
  try {
    await api(user ? 'appeal' : 'resolve', { ...(user ? { user } : { id }), action: f.get('action'), note: f.get('note') });
    await load('Decision recorded.');
  } catch (x) { e.target.querySelector('.form-error').textContent = x.message; }
});
document.querySelector('#invites').addEventListener('submit', async e => {
  e.preventDefault();
  const box = document.querySelector('#newLinks');
  try {
    const { codes } = await api('invites', { count: Number(new FormData(e.target).get('count')) });
    box.innerHTML = `<p>Each link works once, for 7 days. Copy them now: they are not shown again.</p>${codes.map(c => `<code>${esc(location.origin)}/#invite=${esc(c)}</code>`).join('')}`;
  } catch (x) { box.textContent = x.message; }
});
