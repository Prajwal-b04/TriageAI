// Simulated application sandbox that the agent investigates.
// Deterministic fixtures so investigations are reproducible.

const db = {
  collections: [
    { id: 'PAY-901', agent: 'A-12', amount: 12500, status: 'settled', settledAt: '2026-12-10' },
    { id: 'PAY-902', agent: 'A-12', amount: 8000, status: 'settled', settledAt: '2026-12-10' },
    { id: 'PAY-903', agent: 'A-14', amount: 15200, status: 'reversed', settledAt: '2026-12-10' },
    { id: 'PAY-904', agent: 'A-14', amount: 6100, status: 'settled', settledAt: '2026-12-10' },
    { id: 'PAY-905', agent: 'A-19', amount: 24000, status: 'settled', settledAt: '2026-12-10' },
    { id: 'PAY-906', agent: 'A-19', amount: 15200, status: 'reversed', settledAt: '2026-12-10' },
    { id: 'PAY-907', agent: 'A-22', amount: 4300, status: 'pending', settledAt: null },
    { id: 'PAY-908', agent: 'A-12', amount: 9700, status: 'settled', settledAt: '2026-12-11' },
    { id: 'PAY-909', agent: 'A-14', amount: 10200, status: 'settled', settledAt: '2026-12-11' },
    { id: 'PAY-910', agent: 'A-19', amount: 5500, status: 'settled', settledAt: '2026-12-11' },
  ],
  agents: [
    { id: 'A-12', name: 'Ravi', active: true },
    { id: 'A-14', name: 'Sneha', active: true },
    { id: 'A-19', name: 'Imran', active: true },
    { id: 'A-22', name: 'Divya', active: true },
  ],
  calls: [
    { id: 'C-501', agent: 'A-12', customer: 'C-77', startedAt: '2026-12-12T18:58:00+05:30', durationSec: 210, outcome: 'connected' },
    { id: 'C-502', agent: 'A-14', customer: 'C-88', startedAt: '2026-12-12T19:02:00+05:30', durationSec: 0, outcome: 'blocked_policy' },
    { id: 'C-503', agent: 'A-19', customer: 'C-91', startedAt: '2026-12-12T20:15:00+05:30', durationSec: 0, outcome: 'blocked_policy' },
    { id: 'C-504', agent: 'A-12', customer: 'C-77', startedAt: '2026-12-12T17:10:00+05:30', durationSec: 145, outcome: 'connected' },
  ],
};

const config = {
  calling_hours: {
    start: '09:00',
    end: '19:00',
    timezone: 'Asia/Kolkata',
    enforced: true,
    policy: 'RBI fair-practice-code',
    changeRequiresApproval: 'compliance',
  },
  whatsapp: {
    provider: 'gupshup',
    fallbackSms: false,
    templates: [
      { name: 'PAYMENT_REMINDER', status: 'approved' },
      { name: 'AGENT_CALLBACK', status: 'pending' },
      { name: 'SETTLEMENT_LINK', status: 'pending' },
    ],
  },
  reports: { exportRowLimit: 50000, selfServeDownload: false },
  dashboard: { cacheMinutes: 15, includeReversedSettlements: true },
};

const logs = {
  collections: [
    { at: '2026-12-12T09:12:04', level: 'WARN', service: 'collections-api', message: 'aggregation cache hit age=12m source=daily_rollup' },
    { at: '2026-12-12T09:15:00', level: 'INFO', service: 'collections-api', message: 'dashboard total computed rows=10 filtered=0' },
    { at: '2026-12-12T09:15:01', level: 'WARN', service: 'collections-api', message: 'reversed settlement PAY-903 included in total (status filter missing)' },
    { at: '2026-12-12T09:16:30', level: 'ERROR', service: 'collections-api', message: 'cache invalidate event settlement.updated not handled' },
  ],
  whatsapp: [
    { at: '2026-12-12T10:01:11', level: 'INFO', service: 'messaging-worker', message: 'send template=AGENT_CALLBACK recipient=+91******221 queued' },
    { at: '2026-12-12T10:01:14', level: 'ERROR', service: 'messaging-worker', message: 'provider rejected template=AGENT_CALLBACK status=pending reason=DLT_NOT_APPROVED' },
    { at: '2026-12-12T10:01:14', level: 'WARN', service: 'messaging-worker', message: 'fallback_sms disabled config, dropping message' },
  ],
  dialer: [
    { at: '2026-12-12T11:20:00', level: 'WARN', service: 'dialer-api', message: 'queue fetch took 6420ms agents=487' },
    { at: '2026-12-12T11:20:06', level: 'WARN', service: 'dialer-api', message: 'N+1 queries detected leads_per_page=50 queries=51' },
    { at: '2026-12-12T11:21:00', level: 'ERROR', service: 'dialer-api', message: 'request timeout /v1/queue?agent=A-19' },
  ],
  calling_hours: [
    { at: '2026-12-12T19:02:00', level: 'INFO', service: 'dialer-api', message: 'call C-502 blocked policy=OFF_HOURS window=09:00-19:00' },
    { at: '2026-12-12T20:15:00', level: 'INFO', service: 'dialer-api', message: 'call C-503 blocked policy=OFF_HOURS window=09:00-19:00' },
  ],
  reports: [
    { at: '2026-12-12T12:00:00', level: 'INFO', service: 'reports-api', message: 'GET /reports/collections user=ops-team role=viewer result=403 export disabled' },
  ],
};

const code = {
  'collections.js': {
    path: 'services/collections/aggregate.js',
    language: 'js',
    lines: [
      'function dailyTotal(rows) {',
      '  // BUG: reversed settlements are included in the collected total',
      '  return rows.reduce((sum, r) => sum + r.amount, 0);',
      '}',
      '',
      'function agentTotals(rows) {',
      '  const out = {};',
      '  for (const r of rows) out[r.agent] = (out[r.agent] || 0) + r.amount;',
      '  return out;',
      '}',
    ],
  },
  'dialer.js': {
    path: 'services/dialer/queue.js',
    language: 'js',
    lines: [
      'async function getQueue(agentId) {',
      '  const leads = await db.query("select * from leads where agent = ?", [agentId]);',
      '  for (const lead of leads) {',
      '    lead.lastCall = await db.query("select * from calls where lead = ? order by id desc limit 1", [lead.id]);',
      '  }',
      '  return leads;',
      '}',
    ],
  },
  'calling-hours.js': {
    path: 'services/dialer/policy.js',
    language: 'js',
    lines: [
      'const WINDOW = { start: "09:00", end: "19:00", tz: "Asia/Kolkata" };',
      'function canCall(now, customer) {',
      '  if (customer.callbackRequested) return true;',
      '  return withinWindow(now, WINDOW);',
      '}',
    ],
  },
};

const fixes = {
  collections: {
    file: 'services/collections/aggregate.js',
    diff:
      ' function dailyTotal(rows) {\n' +
      '-  return rows.reduce((sum, r) => sum + r.amount, 0);\n' +
      '+  return rows\n' +
      "+    .filter((r) => r.status === 'settled')\n" +
      '+    .reduce((sum, r) => sum + r.amount, 0);\n' +
      ' }\n' +
      ' // cache invalidation: subscribe to settlement.updated\n' +
      "+eventBus.on('settlement.updated', () => cache.del('collections:total'));",
    explanation:
      'Filter reversed settlements out of all aggregation paths and invalidate the dashboard cache on settlement events.',
  },
  dialer: {
    file: 'services/dialer/queue.js',
    diff:
      ' async function getQueue(agentId) {\n' +
      '-  const leads = await db.query("select * from leads where agent = ?", [agentId]);\n' +
      '-  for (const lead of leads) lead.lastCall = await db.query(...);\n' +
      '+  const leads = await db.query("select l.*, c.started_at as lastCall from leads l left join lateral (select * from calls c where c.lead = l.id order by c.id desc limit 1) c on true where l.agent = $1", [agentId]);\n' +
      '+  return cache.getOrSet(`queue:${agentId}`, 5, () => leads);\n' +
      ' }',
    explanation: 'Replace the per-lead query loop with a single lateral join and a 5-second cache per agent.',
  },
};

function queryDb(dataset) {
  return db[dataset] || [];
}

function getConfig(key) {
  return key ? config[key] : config;
}

function getLogs(area) {
  return logs[area] || [];
}

function readCode(name) {
  return code[name] || null;
}

function getFix(area) {
  return fixes[area] || null;
}

function reproduce(area) {
  if (area === 'collections') {
    const rows = db.collections;
    const wrong = rows.reduce((s, r) => s + r.amount, 0);
    const expected = rows.filter((r) => r.status === 'settled').reduce((s, r) => s + r.amount, 0);
    return {
      ok: true,
      summary: `Dashboard renders ₹${wrong.toLocaleString('en-IN')} against expected ₹${expected.toLocaleString('en-IN')} for 10 payments`,
      observed: wrong,
      expected,
      delta: wrong - expected,
      steps: [
        'Open Collections > Daily Summary with date 2026-12-12',
        'Total collected shows reversed payments PAY-903 and PAY-906 as collected',
        'Agent-wise split overstates A-14 by ₹15,200 and A-19 by ₹15,200',
      ],
    };
  }
  if (area === 'dialer') {
    return {
      ok: true,
      summary: 'Queue endpoint takes 6.4s at 487 agents; 51 queries per page load',
      observed: 6420,
      expected: 800,
      steps: ['Seed 487 concurrent agent sessions', 'Load My Queue page', 'Observe 6.4s p95 and 51 SQL queries'],
    };
  }
  if (area === 'whatsapp') {
    return {
      ok: true,
      summary: 'Template AGENT_CALLBACK is rejected by provider with DLT_NOT_APPROVED; SMS fallback disabled',
      observed: 'rejected',
      expected: 'delivered',
      steps: ['Trigger callback reminder campaign', 'Worker queues template AGENT_CALLBACK', 'Provider rejects, no fallback configured'],
    };
  }
  if (area === 'calling_hours') {
    return {
      ok: true,
      summary: 'Calls after 19:00 IST are blocked by policy OFF_HOURS, not by an application error',
      observed: 'blocked', expected: 'blocked_by_design',
      steps: ['Attempt outbound call at 19:02 IST', 'Dialer returns policy=OFF_HOURS', 'No exceptions logged'],
    };
  }
  return { ok: false, summary: 'Could not reproduce without more environment detail' };
}

function runTests(area, attempt = 1) {
  if (area === 'whatsapp') {
    return {
      passed: false,
      total: 5,
      failed: 3,
      output:
        attempt === 1
          ? 'FAIL delivery: template AGENT_CALLBACK still DLT_NOT_APPROVED\nFAIL fallback: fallback_sms disabled\nPASS queue: message enqueued'
          : 'FAIL delivery: provider status still pending for UTILITY_AGENT_REMINDER\nFAIL fallback: sms provider not configured in sandbox\nPASS queue: message enqueued',
    };
  }
  if (area === 'collections' || area === 'dialer') {
    return {
      passed: true,
      total: area === 'collections' ? 6 : 4,
      failed: 0,
      output: 'All aggregation/regression tests passed. Reversed settlements excluded; cache invalidation covered.',
    };
  }
  return { passed: false, total: 0, failed: 0, output: 'No test suite registered for this area' };
}

module.exports = { db, config, logs, code, fixes, queryDb, getConfig, getLogs, readCode, getFix, reproduce, runTests };
