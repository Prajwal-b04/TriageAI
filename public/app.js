let state = null;
let activeId = null;
let busy = false;

const $ = (sel) => document.querySelector(sel);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function md(str) {
  return esc(str)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a class="link" href="$1" target="_blank" rel="noreferrer">$1</a>')
    .replace(/\n/g, '<br/>');
}

function role() {
  return $('#roleSelect').value;
}

function showError(msg) {
  const el = $('#errorBanner');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showError._t);
  showError._t = setTimeout(() => el.classList.add('hidden'), 6000);
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3800);
}

async function api(path, opts = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const url = path + sep + 'role=' + encodeURIComponent(role()) + (activeId ? '&conv=' + encodeURIComponent(activeId) : '');
  const init = { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' } };
  if (opts.body) init.body = JSON.stringify({ role: role(), name: 'Himanshu', ...opts.body });
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    showError(data.error || 'Request failed');
    if (data.conversations) {
      state = data;
      if (data.active) activeId = data.active.id;
      render();
    }
    throw new Error(data.error || 'request failed');
  }
  return data;
}

async function loadState(convId) {
  const q = '/api/state?role=' + encodeURIComponent(role()) + (convId ? '&conv=' + encodeURIComponent(convId) : '');
  const res = await fetch(q);
  state = await res.json();
  if (state.active) activeId = state.active.id;
  render();
}

async function send(text) {
  if (busy || !text.trim()) return;
  busy = true;
  try {
    let data;
    if (!activeId) {
      data = await api('/api/conversations', { method: 'POST', body: { text: text.trim() } });
    } else {
      data = await api('/api/conversations/' + activeId + '/messages', { method: 'POST', body: { text: text.trim() } });
    }
    state = data;
    if (state.active) activeId = state.active.id;
    $('#input').value = '';
    autoSize();
    render();
    scrollChat();
  } catch (e) {
    /* error shown */
  } finally {
    busy = false;
  }
}

async function approval(decision) {
  if (!activeId) return;
  const note = decision === 'reject' ? prompt('Reason for rejecting (optional):') || '' : '';
  try {
    const data = await api('/api/conversations/' + activeId + '/approval', { method: 'POST', body: { decision, note } });
    state = data;
    toast(decision === 'approve' ? 'Approval recorded' : 'Approval rejected');
    render();
  } catch (e) {}
}

async function resolveConflict(resolution) {
  if (!activeId) return;
  try {
    const data = await api('/api/conversations/' + activeId + '/conflict', { method: 'POST', body: { resolution } });
    state = data;
    toast('Conflict resolved; PRD versioned');
    render();
  } catch (e) {}
}

async function runFollowups() {
  try {
    const data = await api('/api/followups', { method: 'POST' });
    state = data;
    if (state.active) activeId = state.active.id;
    toast(data.changes?.length ? `Follow-up cycle: ${data.changes.length} ticket update(s)` : 'No active tickets needed follow-up');
    render();
  } catch (e) {}
}

async function setTicketStatus(ticketId, status) {
  try {
    const data = await api('/api/tickets/' + ticketId, { method: 'POST', body: { status } });
    state = data;
    if (state.active) activeId = state.active.id;
    toast('Ticket updated');
    render();
  } catch (e) {}
}

function statusChip(status) {
  const labels = {
    gathering: 'Gathering context',
    investigating: 'Investigating',
    awaiting_approval: 'Awaiting approval',
    blocked: 'Blocked — conflict',
    prd_ready: 'PRD ready',
    in_review: 'PR in review',
    in_progress: 'Tickets in progress',
    awaiting_validation: 'Awaiting validation',
    escalated: 'Escalated',
    resolved: 'Resolved',
    duplicate: 'Duplicate',
  };
  return `<span id="statusChip" class="chip ${esc(status)}">${esc(labels[status] || status)}</span>`;
}

function render() {
  renderConversations();
  renderChat();
  renderContext();
  renderWork();
  renderTickets();
  renderAudit();
  renderApprovalChip();
}

function renderApprovalChip() {
  const el = $('#chatMeta');
  if (!state?.active) {
    el.textContent = 'Describe an issue or a product need in plain language.';
    return;
  }
  const c = state.active;
  const type = c.classification ? c.classification.label : 'Not classified yet';
  el.textContent = `${c.requester} · ${type} · ${c.slots?.area || 'area pending'}`;
}

function renderConversations() {
  const list = $('#conversationList');
  if (!state?.conversations?.length) {
    list.innerHTML = '<div class="muted" style="font-size:12px">No conversations yet.</div>';
    return;
  }
  list.innerHTML = state.conversations
    .map(
      (c) => `<button class="conv-item ${c.id === activeId ? 'active' : ''}" data-id="${c.id}">
        <span class="t">${esc(c.title)}</span>
        <span class="s">${esc(c.status)} · ${esc(c.type || 'unclassified')} · ${c.messages} msg</span>
      </button>`
    )
    .join('');
  list.querySelectorAll('.conv-item').forEach((el) => {
    el.addEventListener('click', () => {
      activeId = el.dataset.id;
      loadState(activeId);
    });
  });
}

function renderChat() {
  const wrap = $('#messages');
  const c = state?.active;
  if (!c) {
    $('#chatTitle').textContent = 'New request';
    $('#statusChip').outerHTML = statusChip('gathering');
    wrap.innerHTML = `<div class="empty-state">
      <h2>What's broken, or what do you need?</h2>
      <p>Describe it the way you'd tell a colleague. The agent will ask for what's missing, classify the request, investigate or write a PRD, and follow it through.</p>
    </div>`;
    return;
  }
  $('#chatTitle').textContent = c.title;
  const chip = $('#statusChip');
  const tmp = document.createElement('div');
  tmp.innerHTML = statusChip(c.status);
  chip.replaceWith(tmp.firstElementChild);

  wrap.innerHTML = c.messages
    .map((m) => {
      if (m.role === 'user') {
        return `<div class="msg user"><div class="bubble">${md(m.text)}</div></div>`;
      }
      const kind = m.meta?.kind ? `<span class="kind">${esc(m.meta.kind.replace(/_/g, ' '))}</span><br/>` : '';
      return `<div class="msg ${m.role === 'system' ? 'system' : 'agent'}"><div class="bubble">${kind}${md(m.text)}</div></div>`;
    })
    .join('');
  scrollChat();
}

function scrollChat() {
  const wrap = $('#messages');
  wrap.scrollTop = wrap.scrollHeight;
}

function renderContext() {
  const el = $('#panel-context');
  const c = state?.active;
  if (!c) {
    el.innerHTML = '<div class="muted">Start a conversation to see the agent\'s working state.</div>';
    return;
  }
  const cls = c.classification;
  let html = `<div class="card">
    <h3>Classification</h3>
    ${cls ? `<p><strong>${esc(cls.label)}</strong> <span class="muted">(${Math.round(cls.confidence * 100)}% confidence)</span></p>
      <ul class="tight">${cls.rationale.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : '<p class="muted">Not classified yet — still gathering context.</p>'}
    ${c.classificationHistory?.length > 1 ? `<p class="muted" style="margin-top:6px">Revised ${c.classificationHistory.length - 1} time(s) as new evidence arrived.</p>` : ''}
  </div>`;

  const slotRows = Object.entries(c.slots || {})
    .map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(String(v).slice(0, 220))}</dd>`)
    .join('');
  html += `<div class="card"><h3>Requirement memory</h3>${
    slotRows ? `<dl class="kv">${slotRows}</dl>` : '<p class="muted">No structured facts captured yet.</p>'
  }</div>`;

  if (c.pendingQuestions?.length) {
    html += `<div class="card"><h3>Waiting on you</h3><ul class="tight">${c.pendingQuestions
      .map((q) => `<li>${esc(q.q)}</li>`)
      .join('')}</ul></div>`;
  }

  if (c.assumptions?.length) {
    html += `<div class="card"><h3>Assumptions flagged</h3><ul class="tight">${c.assumptions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>`;
  }

  if (c.investigation?.related?.length) {
    html += `<div class="card"><h3>Related history used</h3><ul class="tight">${c.investigation.related
      .map((r) => `<li>${esc(r.id)} — ${esc(r.title)}</li>`)
      .join('')}</ul></div>`;
  }

  if (c.pendingApproval) {
    const perm = state.permissions || [];
    const can = c.pendingApproval.type === 'config_change' ? state.role === 'admin' : perm.includes('approve_prd');
    html += `<div class="card" style="border-color:#5a452a">
      <h3>Human approval required</h3>
      <p>${esc(c.pendingApproval.summary)}</p>
      <p class="muted">Requires: ${esc(c.pendingApproval.requiredRole)}</p>
      <div class="actions">
        <button class="btn primary small" id="approveBtn" ${can ? '' : 'disabled title="Switch role to approve"'}>Approve</button>
        <button class="btn danger small" id="rejectBtn" ${can ? '' : 'disabled'}>Reject</button>
      </div>
      ${can ? '' : '<p class="muted" style="margin-top:6px">Your current role cannot approve this. Use the role selector.</p>'}
    </div>`;
  }

  if (c.pendingConflict) {
    const cf = c.conflicts.find((x) => x.id === c.pendingConflict);
    const can = (state.permissions || []).includes('resolve_conflict');
    html += `<div class="card" style="border-color:#73303a">
      <h3>Conflicting requirements</h3>
      <p><strong>Original:</strong> ${esc(cf?.previous)}</p>
      <p><strong>New:</strong> ${esc(cf?.incoming)}</p>
      <div class="actions">
        <button class="btn small" data-conflict="Keep the original requirement" ${can ? '' : 'disabled'}>Keep original</button>
        <button class="btn primary small" data-conflict="Adopt the new requirement" ${can ? '' : 'disabled'}>Adopt new</button>
      </div>
      ${can ? '' : '<p class="muted">Product manager or admin role required to resolve.</p>'}
    </div>`;
  }

  if (c.conflicts?.length) {
    html += `<div class="card"><h3>Decision history</h3><ul class="tight">${c.conflicts
      .map((cf) => `<li>${esc(cf.id)} — ${esc(cf.status)}${cf.resolution ? ` (${esc(cf.resolution)}, by ${esc(cf.resolvedBy)})` : ''}</li>`)
      .join('')}</ul></div>`;
  }

  el.innerHTML = html;
  const ab = $('#approveBtn');
  if (ab) ab.addEventListener('click', () => approval('approve'));
  const rb = $('#rejectBtn');
  if (rb) rb.addEventListener('click', () => approval('reject'));
  el.querySelectorAll('[data-conflict]').forEach((b) =>
    b.addEventListener('click', () => resolveConflict(b.dataset.conflict))
  );
}

function renderWork() {
  const el = $('#panel-work');
  const c = state?.active;
  if (!c) {
    el.innerHTML = '<div class="muted">Investigation and PRD artifacts appear here.</div>';
    return;
  }
  let html = '';

  if (c.investigation) {
    const inv = c.investigation;
    html += `<div class="card">
      <h3>Investigation · ${esc(inv.status)}</h3>
      ${inv.rootCause ? `<p><strong>Root cause</strong></p><p>${esc(inv.rootCause)}</p>` : ''}
      ${inv.evidence?.length ? `<p><strong>Evidence</strong></p><ul class="tight">${inv.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    </div>`;

    if (inv.steps?.length) {
      html += `<div class="card"><h3>Tool trace (${inv.steps.length})</h3>${inv.steps
        .map((s) => `<div class="step"><div class="tool">${esc(s.tool)}(${esc(String(s.input).slice(0, 80))})</div><div class="out">${esc(String(s.output).slice(0, 700))}</div></div>`)
        .join('')}</div>`;
    }

    if (inv.attempts?.length) {
      html += `<div class="card"><h3>Fix attempts</h3>${inv.attempts
        .map(
          (a, i) => `<div class="step"><div class="tool">Attempt ${i + 1} ${a.passed ? '<span class="ok">PASS</span>' : '<span class="bad">FAIL</span>'}</div>
            <p>${esc(a.fix)}</p>
            ${a.verdict ? `<p class="warn">${esc(a.verdict)}</p>` : ''}
            <div class="mono">${esc(a.tests)}</div></div>`
        )
        .join('')}</div>`;
    }

    if (inv.proposedFix) {
      html += `<div class="card"><h3>Proposed fix · ${esc(inv.proposedFix.file)}</h3>
        <div class="diff">${esc(inv.proposedFix.diff)}</div>
        <p class="muted" style="margin-top:6px">${esc(inv.proposedFix.explanation)}</p></div>`;
    }

    if (inv.tests) {
      html += `<div class="card"><h3>Tests</h3><p class="${inv.tests.passed ? 'ok' : 'bad'}">${inv.tests.passed ? 'PASSED' : 'FAILED'} · ${inv.tests.total - inv.tests.failed}/${inv.tests.total}</p><div class="mono">${esc(inv.tests.output)}</div></div>`;
    }

    if (inv.pullRequest) {
      html += `<div class="card"><h3>Pull request</h3><p><a class="link" href="${esc(inv.pullRequest.url)}" target="_blank" rel="noreferrer">${esc(inv.pullRequest.url)}</a></p>
        <p class="muted">${esc(inv.pullRequest.branch)} · ${esc(inv.pullRequest.title)}</p></div>`;
    }
  }

  if (c.prd) {
    const p = c.prd;
    html += `<div class="card"><h3>${esc(p.id)} v${p.version} · ${esc(p.status)}</h3>
      <p><strong>${esc(p.title)}</strong></p>
      <p><strong>Problem</strong><br/>${esc(p.problem)}</p>
      <p><strong>Users</strong><br/>${esc(p.users)}</p>
      <p><strong>Proposed solution</strong><br/>${esc(p.proposedSolution)}</p>
      <p><strong>Alternatives considered</strong><br/>${esc(p.alternatives)}</p>
      <p><strong>Dependencies</strong><br/>${esc(p.dependencies)}</p>
      <p><strong>Rollout</strong><br/>${esc(p.rollout)}</p>
      <p><strong>Success metrics</strong></p><ul class="tight">${p.successMetrics.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
      <p><strong>Acceptance criteria</strong></p><ul class="tight">${p.acceptanceCriteria.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>
      ${p.openQuestions?.length ? `<p><strong>Open questions</strong></p><ul class="tight">${p.openQuestions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
      ${p.assumptions?.length ? `<p><strong>Assumptions</strong></p><ul class="tight">${p.assumptions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
    </div>`;
    html += `<div class="card"><h3>PRD changelog</h3><ul class="tight">${p.changelog
      .map((ch) => `<li>v${ch.version} — ${esc(ch.note)}</li>`)
      .join('')}</ul></div>`;
  }

  if (!html) html = '<div class="muted">No investigation or PRD yet. Finish the context questions first.</div>';
  el.innerHTML = html;
}

function renderTickets() {
  const el = $('#panel-tickets');
  if (!state?.tickets?.length) {
    el.innerHTML = '<div class="muted">No tickets created yet.</div>';
    return;
  }
  const can = (state.permissions || []).includes('update_ticket');
  el.innerHTML = state.tickets
    .map(
      (t) => `<div class="ticket-row">
        <div class="top"><span class="id">${esc(t.id)}</span><span class="status">${esc(t.status)}</span></div>
        <div>${esc(t.title)}</div>
        <div class="muted" style="margin-top:3px">${esc(t.assignee)} · ${esc(t.priority)} · follow-ups: ${t.followUpCount}</div>
        ${can ? `<div class="actions"><select data-ticket="${esc(t.id)}">
          ${['open', 'in_progress', 'in_review', 'escalated', 'closed']
            .map((s) => `<option value="${s}" ${s === t.status ? 'selected' : ''}>${s}</option>`)
            .join('')}
        </select></div>` : ''}
      </div>`
    )
    .join('');
  el.querySelectorAll('select[data-ticket]').forEach((sel) =>
    sel.addEventListener('change', () => setTicketStatus(sel.dataset.ticket, sel.value))
  );
}

function renderAudit() {
  const el = $('#panel-audit');
  const c = state?.active;
  const convAudit = c?.audit || [];
  const orgAudit = state?.audit || [];
  let html = '';
  if (convAudit.length) {
    html += `<div class="card"><h3>This conversation</h3>${convAudit
      .map(
        (a) => `<div class="audit-row"><div class="action">${esc(a.action)}</div><div>${esc(a.detail)}</div><div class="meta">${esc(a.actor)} (${esc(a.role)}) · ${new Date(a.at).toLocaleString()}</div></div>`
      )
      .join('')}</div>`;
  }
  if (orgAudit.length) {
    html += `<div class="card"><h3>Organisation audit (latest ${orgAudit.length})</h3>${orgAudit
      .slice(0, 40)
      .map(
        (a) => `<div class="audit-row"><div class="action">${esc(a.action)}</div><div>${esc(a.detail)}</div><div class="meta">${esc(a.actor)} (${esc(a.role)}) · ${esc(a.conversationId || '—')} · ${new Date(a.at).toLocaleString()}</div></div>`
      )
      .join('')}</div>`;
  }
  if (!html) html = '<div class="muted">The audit trail is visible to engineer, product manager and admin roles. Every agent action is still recorded.</div>';
  el.innerHTML = html;
}

function autoSize() {
  const ta = $('#input');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}

function renderAll() {
  render();
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  send($('#input').value);
});

$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send($('#input').value);
  }
});
$('#input').addEventListener('input', autoSize);

$('#newBtn').addEventListener('click', () => {
  activeId = null;
  $('#input').value = '';
  $('#input').focus();
  fetch('/api/state?role=' + encodeURIComponent(role()))
    .then((r) => r.json())
    .then((d) => {
      state = d;
      state.active = null;
      activeId = null;
      renderChatEmpty();
      render();
    });
});

function renderChatEmpty() {
  $('#chatTitle').textContent = 'New request';
  $('#chatMeta').textContent = 'Describe an issue or a product need in plain language.';
  $('#messages').innerHTML = `<div class="empty-state">
    <h2>What's broken, or what do you need?</h2>
    <p>Describe it the way you'd tell a colleague. The agent will ask for what's missing, classify the request, investigate or write a PRD, and follow it through.</p>
  </div>`;
}

document.querySelectorAll('.scenario').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (busy) return;
    activeId = null;
    toast('Scenario started — answer the agent\'s questions in the chat.');
    await send(btn.dataset.prompt);
  });
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    $('#panel-' + tab.dataset.tab).classList.remove('hidden');
  });
});

$('#roleSelect').addEventListener('change', () => loadState(activeId));
$('#followupBtn').addEventListener('click', runFollowups);

loadState();
