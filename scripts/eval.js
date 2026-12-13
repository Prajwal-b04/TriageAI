// Deterministic evaluation harness for the five mandatory scenarios plus RBAC.
// Run: npm run eval
const agent = require('../src/agent');
const store = require('../src/store');

let passed = 0;
let failed = 0;
const results = [];

function check(name, cond, detail) {
  if (cond) {
    passed++;
    results.push({ name, ok: true, detail });
  } else {
    failed++;
    results.push({ name, ok: false, detail });
  }
}

function start(text, role = 'requester') {
  return agent.createConversation({ text, requester: 'Himanshu', role });
}
function say(conv, text, role = 'requester', name = 'Himanshu') {
  return agent.handleMessage(conv, text, { name, role });
}

function scenario1() {
  const c = start('The collection dashboard is showing incorrect numbers.');
  say(c, 'The total collected shows 1,24,500 but finance says it should be around 76,000. It affects all agents since yesterday’s release.');
  say(c, 'It is wrong for every agent and all date ranges. Ops reconciles payments daily and wrong numbers risk incorrect collection targets.');
  check('S1 · classified as bug', c.classification.type === 'bug', c.classification.type);
  check('S1 · investigation filed a PR', c.investigation?.status === 'pr_filed' && !!c.investigation?.pullRequest, c.investigation?.status);
  check('S1 · tests passed', c.investigation?.tests?.passed === true, c.investigation?.tests?.output?.slice(0, 60));
  check('S1 · root cause found', /reversed|status filter/i.test(c.investigation?.rootCause || ''), c.investigation?.rootCause?.slice(0, 80));
  check('S1 · ticket in review', c.investigation?.pullRequest && ticketById(c.investigation.pullRequest.ticketId)?.status === 'in_review', c.investigation?.pullRequest?.ticketId);
  check('S1 · related history referenced', (c.investigation?.related || []).some((r) => r.id === 'BUG-104'), 'BUG-104');
}

function scenario2() {
  const c = start('We need AI to improve agent productivity.');
  say(c, 'Agents spend about 25 minutes after every call writing summaries and planning follow-ups. Team leads want more connected calls per agent per day.');
  say(c, 'Pilot with 20 agents first. Success means average handle time down 15% and follow-up completion up 10 points.');
  check('S2 · classified as feature', c.classification.type === 'feature', c.classification.type);
  check('S2 · PRD generated', !!c.prd && c.prd.version === 1, c.prd?.id);
  check('S2 · approval requested', c.pendingApproval?.type === 'prd', c.pendingApproval?.summary);
  check('S2 · assumptions/uncertainty flagged', (c.prd?.openQuestions || []).length > 0, (c.prd?.openQuestions || []).join(' | ').slice(0, 80));
  const denied = agent.decideApproval(c, 'approve', { name: 'Requester', role: 'requester' });
  check('S2 · requester cannot approve', !!denied.error, denied.error);
  const ok = agent.decideApproval(c, 'approve', { name: 'PM', role: 'product_manager' });
  check('S2 · PM approval creates tickets', ok.ok && c.ticketIds.length > 0, `${c.ticketIds.length} tickets`);
}

function scenario3() {
  const c = start('The system is not allowing agents to call customers after 7 PM. Please fix this.');
  say(c, 'The dialer shows a blocked-call message at 19:02. Sales wants calls until 21:00 for month-end recovery.');
  say(c, 'All agents making outbound calls are affected. Nothing changed recently; this is the first time we need the extension.');
  check('S3 · initially read as bug', c.classificationHistory[0]?.type === 'bug', c.classificationHistory[0]?.type);
  check('S3 · reclassified to configuration', c.classification.type === 'configuration', c.classification.type);
  check('S3 · policy evidence found', /OFF_HOURS|compliance|RBI/i.test(c.investigation?.rootCause || ''), c.investigation?.rootCause?.slice(0, 70));
  check('S3 · no PR filed', !c.investigation?.pullRequest, c.investigation?.status);
  check('S3 · compliance approval required', c.pendingApproval?.type === 'config_change', c.pendingApproval?.summary);
  const denied = agent.decideApproval(c, 'approve', { name: 'PM', role: 'product_manager' });
  check('S3 · non-admin cannot approve config', !!denied.error, denied.error);
  const ok = agent.decideApproval(c, 'approve', { name: 'Admin', role: 'admin' });
  check('S3 · admin approval applied change', ok.ok && c.status === 'resolved', c.status);
}

function scenario4() {
  const c = start("We need a self-serve download option for the collections report so team leads don't have to ask ops every day.");
  say(c, 'Team leads need a CSV of daily collections; today they request it from ops by email and wait a day.');
  say(c, 'Weekly exports for the 20-person pilot are enough. CSV is fine; exports stay under 50k rows.');
  check('S4 · PRD v1 created', c.prd?.version === 1, c.prd?.id);
  say(c, 'Update from ops: they actually need real-time supervisor alerts instead of the daily summary download. Please replace that requirement.', 'product_manager', 'Ops lead');
  check('S4 · conflict detected', !!c.pendingConflict, c.pendingConflict);
  check('S4 · status blocked, not overwritten', c.status === 'blocked' && c.conflicts[0]?.previous?.length > 0, c.status);
  check('S4 · tickets not created', c.ticketIds.length === 0, String(c.ticketIds.length));
  const denied = agent.resolveConflict(c, 'Adopt the new requirement', { name: 'Requester', role: 'requester' });
  check('S4 · requester cannot resolve conflict', !!denied.error, denied.error);
  const ok = agent.resolveConflict(c, 'Adopt the new requirement', { name: 'PM', role: 'product_manager' });
  check('S4 · conflict resolved by PM', ok.ok, ok.error || 'ok');
  check('S4 · PRD versioned, old position retained', c.prd?.version === 2 && c.prd.changelog.length >= 2 && c.conflicts[0]?.previous?.length > 0, `v${c.prd?.version}, ${c.prd?.changelog?.length} changelog entries`);
  agent.decideApproval(c, 'approve', { name: 'PM', role: 'product_manager' });
  check('S4 · v2 approved -> tickets', c.ticketIds.length > 0, `${c.ticketIds.length} tickets`);
}

function scenario5() {
  const c = start('Customers are not receiving WhatsApp messages for payment reminders.');
  say(c, 'All payment reminder templates are affected. Messages show queued then rejected; delivery last worked three days ago.');
  say(c, 'The AGENT_CALLBACK template was updated last week. About 4,000 reminders are stuck and collections follow-up is at risk.');
  check('S5 · classified as bug', c.classification.type === 'bug', c.classification.type);
  check('S5 · two fix attempts recorded', c.investigation?.attempts?.length === 2, String(c.investigation?.attempts?.length));
  check('S5 · both attempts failed', c.investigation?.attempts?.every((a) => !a.passed), c.investigation?.attempts?.map((a) => a.passed).join(','));
  check('S5 · escalated instead of silent PR', c.status === 'escalated' && !c.investigation?.pullRequest, c.status);
  check('S5 · external blocker identified', /DLT|template|fallback/i.test(c.investigation?.rootCause || ''), c.investigation?.rootCause?.slice(0, 80));
}

function followupCheck() {
  const c = store.load().conversations.find((x) => x.investigation?.status === 'pr_filed');
  if (!c) return check('Follow-up cycle', false, 'no in-review conversation');
  const before = c.messages.length;
  const changes = agent.runFollowUps();
  const afterFirst = c.messages.length;
  agent.runFollowUps();
  check('Follow-up · first cycle pings reviewer', changes.length > 0 && afterFirst >= before, `${changes.length} updates`);
  check('Follow-up · second cycle requests requester validation', c.status === 'awaiting_validation', c.status);
  const ticket = store.load().tickets.find((t) => t.id === c.investigation.pullRequest.ticketId);
  check('Follow-up · ticket awaiting validation', ticket?.status === 'awaiting_validation', ticket?.status);
  agent.handleMessage(c, 'Yes, fixed — numbers match finance now.', { name: 'Himanshu', role: 'requester' });
  check('Validation · closes conversation and ticket', c.status === 'resolved' && store.load().tickets.find((t) => t.id === ticket.id)?.status === 'closed', c.status);
}

function ticketById(id) {
  return store.load().tickets.find((t) => t.id === id);
}

store.reset();
scenario1();
scenario2();
scenario3();
scenario4();
scenario5();
followupCheck();

console.log('\n=== TriageAI evaluation ===\n');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '  -> ' + r.detail}`);
}
console.log(`\n${passed}/${passed + failed} checks passed, ${failed} failed\n`);
store.reset();
process.exit(failed ? 1 : 0);
