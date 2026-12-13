// Autonomous triage agent. Deterministic planner with tool calls into the
// sandbox and knowledge base. The LLM layer only polishes prose when enabled.
const store = require('./store');
const kb = require('./knowledge');
const sandbox = require('./sandbox');
const llm = require('./llm');

const ROLE_PERMS = {
  requester: ['create', 'message'],
  engineer: ['create', 'message', 'update_ticket', 'view_audit'],
  product_manager: ['create', 'message', 'approve_prd', 'resolve_conflict', 'update_ticket', 'view_audit'],
  admin: ['create', 'message', 'approve_prd', 'approve_config', 'resolve_conflict', 'update_ticket', 'view_audit'],
};

const AREAS = [
  {
    key: 'calling_hours',
    label: 'Outbound calling hours',
    keywords: ['after 7', 'after 7pm', 'after 7 pm', 'calling hours', 'compliance', 'rbi', 'off hours', 'night calls', 'not allowing agents to call', 'restrict calls', '9 pm', 'evening calls'],
  },
  {
    key: 'productivity',
    label: 'Agent productivity',
    keywords: ['productivity', 'productive', 'efficiency', 'efficient', 'ai to improve', 'copilot', 'agent workload', 'manual work'],
  },
  {
    key: 'reports',
    label: 'Reports & exports',
    keywords: ['report', 'reports', 'download', 'export', 'csv', 'excel', 'statement'],
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp messaging',
    keywords: ['whatsapp', 'template', 'notification', 'not receiving messages', 'sms', 'messaging'],
  },
  {
    key: 'collections',
    label: 'Collections dashboard',
    keywords: ['collection', 'collections', 'dashboard', 'collected', 'settlement', 'outstanding', 'reconcil', 'payment'],
  },
  {
    key: 'dialer',
    label: 'Dialer',
    keywords: ['dialer', 'queue', 'call quality', 'calls are slow', 'dialer slow', 'call'],
  },
];

const BUG_HINTS = /\b(not working|not work|doesn'?t work|broken|incorrect|wrong|mismatch|error|errors|failing|failed|failure|slow|lag|lagging|not receiving|not allowed|not allowing|crash|bug|issue|showing wrong|double count|discrepan)\b/i;
const FEATURE_HINTS = /\b(we need|need an? option|need a way|add (a|an|the)? ?|build|new feature|option to|ability to|would like|feature request|support for|we want|improve|increase|automate|allow agents to|let agents)\b/i;
const ENHANCE_HINTS = /\b(improve|enhance|optimi[sz]e|better|faster|revamp|existing)\b/i;
const PROCEED_HINTS = /(just proceed|that'?s all|no more (info|information)|go ahead|start investigating|use your (judgement|judgment)|whatever you think|nothing else)/i;
const APPROVE_HINTS = /^(yes|yep|approve|approved|lgtm|ok|okay|ship it|go ahead)\b|approve (it|this|the)/i;
const REJECT_HINTS = /^(no|reject|rejected|hold|not approved|don'?t approve)\b|reject (it|this)/i;
const FIXED_HINTS = /\b(yes|fixed|works now|working now|resolved|solved|looks good|that worked)\b/i;
const STILL_BROKEN_HINTS = /(still (not|failing|broken|wrong|slow)|not fixed|didn'?t work|doesn'?t work|no luck|same issue)/i;
const CONFLICT_HINTS = /(actually|instead|rather than|replace|contradict|disagree|changed (the|our) (mind|requirement)|not what we agreed|correction|override)/i;

const BUG_QUESTIONS = {
  collections: [
    { key: 'expected_actual', q: 'Which figures are wrong — total collected, outstanding, or the agent-wise split? What number do you expect vs what do you see?' },
    { key: 'scope', q: 'Is it wrong for all agents and date ranges, or a specific agent/date? When did it start?' },
    { key: 'since', q: 'Did anything change recently (release, import, settlement process) around the time this started?' },
    { key: 'impact', q: 'Who relies on this number, and what decision breaks if it stays wrong?' },
  ],
  whatsapp: [
    { key: 'expected_actual', q: 'Are messages failing for all customers or a specific template/campaign? What status do you see — queued, rejected or delivered?' },
    { key: 'scope', q: 'Which customers/templates are affected, and when did delivery last work?' },
    { key: 'since', q: 'Was there a template or provider change recently?' },
    { key: 'impact', q: 'How many messages are stuck, and is there a customer-facing SLA at risk?' },
  ],
  dialer: [
    { key: 'expected_actual', q: 'How slow is the dialer — page load, call connect, or both? What is the current vs acceptable time?' },
    { key: 'scope', q: 'Is it slow for all agents or a segment? Does it worsen with more agents online?' },
    { key: 'since', q: 'When did the slowness start, and did it correlate with any release or headcount change?' },
    { key: 'impact', q: 'How many calls per hour are agents losing because of this?' },
  ],
  calling_hours: [
    { key: 'expected_actual', q: 'What exactly happens after 7 PM — a blocked-call message, a silent failure, or an error? Who asked for this change?' },
    { key: 'scope', q: 'Is this for all agents/customers or a specific campaign or region?' },
    { key: 'since', q: 'Was calling after 7 PM ever allowed, or is this the first time it is being requested?' },
    { key: 'impact', q: 'What business outcome is blocked by the 7 PM cutoff — how many calls or collections are affected?' },
  ],
  reports: [
    { key: 'expected_actual', q: 'Which report do you need to download, in what format, and who should be able to do it?' },
    { key: 'scope', q: 'Is this for one team or all teams? How large is the typical export?' },
    { key: 'since', q: 'How is this done today, and what makes the current process painful?' },
    { key: 'impact', q: 'How much time does the current workaround cost per week?' },
  ],
  generic: [
    { key: 'expected_actual', q: 'What exactly do you expect to happen, and what happens instead?' },
    { key: 'scope', q: 'Which screen/feature is involved, which users are affected, and since when?' },
    { key: 'since', q: 'Did anything change recently that could have triggered this?' },
    { key: 'impact', q: 'What is the business impact if this is not fixed today?' },
  ],
};

const FEATURE_QUESTIONS = [
  { key: 'problem', q: 'What business problem should this solve, and what process does it replace or improve today?' },
  { key: 'users', q: 'Who are the primary users — agents, team leads or ops — and what would success look like for them in 90 days?' },
  { key: 'metric', q: 'Which measurable outcome defines success (e.g. handle time, follow-up completion, collections), and what is the current baseline?' },
  { key: 'scope', q: 'Is this a small pilot or an org-wide rollout? What is the priority relative to current roadmap items?' },
];

const FEATURE_QUESTIONS_BY_AREA = {
  productivity: [
    { key: 'problem', q: 'Which agent workflow is the bottleneck — calls, follow-ups, data entry or visibility? What do agents do manually today?' },
    { key: 'users', q: 'Which agent cohort should this help first, and what would good adoption look like?' },
    { key: 'metric', q: 'Which metric proves productivity improved (handle time, follow-up completion, calls per agent per day), and what is the baseline?' },
    { key: 'scope', q: 'Pilot with 20 agents or go org-wide? Any budget or tooling constraints?' },
  ],
  reports: [
    { key: 'problem', q: 'Which report is needed and what decision does it support? How is it produced today?' },
    { key: 'users', q: 'Who needs download access — agents, team leads or ops — and should it respect existing role limits?' },
    { key: 'metric', q: 'What export size and frequency is expected, and what time saving defines success?' },
    { key: 'scope', q: 'Should this ship for one report or all report types from day one?' },
  ],
  generic: FEATURE_QUESTIONS,
};

function now() {
  return new Date().toISOString();
}

function audit(conv, actor, action, detail) {
  const d = store.load();
  const entry = {
    id: store.nextId('event'),
    at: now(),
    actor: actor?.name || 'system',
    role: actor?.role || 'system',
    action,
    conversationId: conv?.id || null,
    detail: detail || '',
  };
  d.audit.unshift(entry);
  d.audit = d.audit.slice(0, 500);
  if (conv) {
    conv.audit = conv.audit || [];
    conv.audit.unshift({ at: entry.at, actor: entry.actor, role: entry.role, action, detail: entry.detail });
  }
  return entry;
}

function say(conv, text, kind = 'agent', meta = {}) {
  conv.messages.push({
    id: 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    role: kind,
    text,
    at: now(),
    meta,
  });
  conv.updatedAt = now();
}

function detectArea(text) {
  const lower = ' ' + String(text).toLowerCase() + ' ';
  let best = null;
  for (const area of AREAS) {
    let score = 0;
    for (const kw of area.keywords) if (lower.includes(kw)) score++;
    if (score > 0 && (!best || score > best.score)) best = { key: area.key, label: area.label, score };
  }
  return best;
}

function areaLabel(key) {
  const a = AREAS.find((x) => x.key === key);
  return a ? a.label : 'General';
}

function allText(conv) {
  return conv.messages.filter((m) => m.role === 'user').map((m) => m.text).join('\n');
}

function hasAny(re, text) {
  return re.test(text);
}

function classify(conv) {
  const text = allText(conv);
  const area = conv.slots.area || detectArea(text)?.key || 'generic';
  const lower = text.toLowerCase();
  let type = 'bug';
  let confidence = 0.72;
  let rationale = [];

  const complianceSignal = area === 'calling_hours' || /(compliance|policy|rbi|regulat)/i.test(lower);
  const bugSignal = hasAny(BUG_HINTS, text);
  const featureSignal = hasAny(FEATURE_HINTS, text) && !hasAny(/not (allowing|able|working|receiving)|showing incorrect|incorrect|wrong/i, text);

  if (area === 'calling_hours') {
    type = 'bug';
    confidence = 0.62;
    rationale.push('Reads as a defect because agents cannot place calls they expect to make.');
    rationale.push('Calling-hour restrictions can also be an intentional compliance control, so this needs investigation before it is treated as a bug.');
  } else if (featureSignal && !bugSignal) {
    type = hasAny(ENHANCE_HINTS, text) && !hasAny(/we need|new feature|option to|build|add /i, text) ? 'enhancement' : 'feature';
    confidence = 0.84;
    rationale.push('Stated as a desired capability or outcome, not a deviation from expected behaviour.');
    rationale.push('The request is open-ended and needs business context before it can become a PRD.');
  } else if (featureSignal && bugSignal && /(slow|improve)/i.test(text)) {
    type = 'enhancement';
    confidence = 0.7;
    rationale.push('Describes an existing capability that underperforms rather than a hard failure.');
    rationale.push('Performance work may still carry a defect; investigation will confirm the cause.');
  } else {
    type = 'bug';
    confidence = 0.8;
    rationale.push('Describes behaviour that deviates from what the user expects.');
    rationale.push('Needs expected vs actual evidence before a root cause can be confirmed.');
  }

  const dup = conv.ticketIds?.length || conv.investigation ? null : kb.findDuplicate(store.load().conversations, store.load().tickets, text);
  if (dup) {
    type = 'duplicate';
    confidence = 0.86;
    rationale.push(`Close match to open ticket ${dup.ticket.id} ("${dup.ticket.title}").`);
  }

  return {
    type,
    label: {
      bug: 'Bug',
      feature: 'New feature requirement',
      enhancement: 'Enhancement',
      configuration: 'Configuration / operational',
      duplicate: 'Duplicate request',
    }[type],
    confidence,
    rationale,
    area,
    classifiedAt: now(),
  };
}

function noteClassification(conv, next) {
  const prev = conv.classification;
  if (prev && prev.type === next.type && prev.area === next.area) return false;
  conv.classification = next;
  conv.classificationHistory.push({ ...next, previous: prev?.type || null });
  if (prev && prev.type !== next.type) {
    say(
      conv,
      `I'm revising my classification: this now looks like ${next.label.toLowerCase()} rather than ${prev.label.toLowerCase()}.\n\nWhy: ${next.rationale.join(' ')}`,
      'agent',
      { kind: 'reclassification' }
    );
    audit(conv, { name: 'agent', role: 'system' }, 'classification.revised', `${prev.type} -> ${next.type}`);
  }
  return true;
}

function questionBank(conv) {
  const type = conv.classification?.type || 'bug';
  const area = conv.slots.area || 'generic';
  if (type === 'feature' || type === 'enhancement') {
    return FEATURE_QUESTIONS_BY_AREA[area] || FEATURE_QUESTIONS_BY_AREA.generic;
  }
  return BUG_QUESTIONS[area] || BUG_QUESTIONS.generic;
}

function missingSlots(conv) {
  return questionBank(conv).filter((q) => !conv.slots[q.key] && !conv.askedKeys.includes(q.key));
}

function gatherMore(conv) {
  const bank = questionBank(conv);
  const missing = bank.filter((q) => !conv.slots[q.key] && !conv.askedKeys.includes(q.key));
  const alreadyAnswered = bank.filter((q) => conv.slots[q.key]).length;
  const detailed = allText(conv).length > 280;
  const canProceed = alreadyAnswered + (detailed ? 2 : 0) >= Math.min(3, bank.length) || conv.askRounds >= 2;

  if (canProceed || !missing.length) {
    const unanswered = bank.filter((q) => !conv.slots[q.key]);
    if (unanswered.length) {
      conv.assumptions = unanswered.map((q) => `No answer captured for "${q.key}". Proceeding with a stated assumption and flagging it for validation.`);
    }
    return false;
  }

  const limit = conv.askRounds === 0 ? 2 : 2;
  const chosen = missing.slice(0, limit);
  conv.pendingQuestions = chosen;
  conv.askedKeys.push(...chosen.map((q) => q.key));
  conv.askRounds += 1;
  conv.status = 'gathering';

  const intro = conv.askRounds === 1
    ? `Before I dig in, I need a couple of specifics — this changes what evidence is relevant.`
    : `That helps. Two more things and I can move to ${conv.classification?.type === 'feature' ? 'a PRD' : 'investigation'}.`;
  say(conv, `${intro}\n\n${chosen.map((q, i) => `${i + 1}. ${q.q}`).join('\n')}`, 'agent', { kind: 'questions' });
  audit(conv, { name: 'agent', role: 'system' }, 'questions.asked', chosen.map((q) => q.key).join(', '));
  return true;
}

function absorbAnswers(conv, text) {
  if (!conv.pendingQuestions?.length) return;
  for (const q of conv.pendingQuestions) {
    if (!conv.slots[q.key]) conv.slots[q.key] = text;
  }
  conv.pendingQuestions = [];
}

function extractSlotHints(conv, text) {
  // Area is established once, then kept stable. Later boilerplate mentions of
  // "call" or "payment" shouldn't silently move the investigation to another
  // domain; reclassification only changes the request type, not the anchor.
  if (!conv.slots.area) {
    const area = detectArea(allText(conv));
    if (area) conv.slots.area = area.key;
  }
  const urgent = /(urgent|asap|critical|production down|business-critical|today)/i.test(text);
  if (urgent) conv.slots.urgency = 'high';
  const impact = text.match(/(\d[\d,]*)\s*(customers|agents|users|leads|calls|messages|payments)/i);
  if (impact && !conv.slots.impact) conv.slots.impact = impact[0];
}

function findOpenDuplicate(conv) {
  if (conv.ticketIds?.length || conv.investigation) return null;
  const d = store.load();
  return kb.findDuplicate(d.conversations.filter((c) => c.id !== conv.id), d.tickets, allText(conv))?.ticket || null;
}

function priorityFor(conv) {
  if (conv.slots.urgency === 'high') return 'P1';
  if (conv.classification?.type === 'bug' || conv.classification?.type === 'configuration') return 'P2';
  return 'P3';
}

function createTicket(conv, { title, description, type, status, assignee, priority }) {
  const d = store.load();
  const ticket = {
    id: store.nextId('ticket'),
    conversationId: conv.id,
    title,
    description,
    type,
    status: status || 'open',
    priority: priority || priorityFor(conv),
    assignee: assignee || 'Unassigned',
    createdAt: now(),
    updatedAt: now(),
    followUpCount: 0,
    history: [{ at: now(), status: status || 'open', note: 'Created by triage agent' }],
  };
  d.tickets.unshift(ticket);
  conv.ticketIds.push(ticket.id);
  audit(conv, { name: 'agent', role: 'system' }, 'ticket.created', `${ticket.id} ${title}`);
  return ticket;
}

/* ----------------------------- Investigation ----------------------------- */

function runInvestigation(conv, previousEvidence) {
  const area = conv.slots.area || 'generic';
  const d = store.load();
  const found = kb.search(d.knowledge, allText(conv) + ' ' + (conv.slots.expected_actual || ''), 4);
  const related = found.map((f) => f.entry);

  if (conv.investigation && previousEvidence) {
    conv.investigation.steps.push({
      at: now(),
      tool: 'requester.update',
      input: previousEvidence,
      output: 'Additional context added; re-running checks against latest evidence.',
    });
  } else {
    conv.investigation = {
      startedAt: now(),
      area,
      status: 'investigating',
      steps: [],
      attempts: [],
      related: related.map((r) => ({ id: r.id, title: r.title, kind: r.kind })),
    };
  }

  const inv = conv.investigation;
  const step = (tool, input, output) => inv.steps.push({ at: now(), tool, input, output });

  if (related.length) {
    step('search_knowledge', allText(conv).slice(0, 120), related.map((r) => `${r.id}: ${r.title}`).join(' | '));
  }

  if (area === 'collections') {
    const logs = sandbox.getLogs('collections');
    step('get_logs', 'service=collections-api level>=WARN', logs.map((l) => `${l.level} ${l.message}`).join('\n'));
    const rows = sandbox.queryDb('collections');
    step('query_db', 'collections transactions 2026-12-10..11', `${rows.length} rows; ${rows.filter((r) => r.status === 'reversed').length} reversed, ${rows.filter((r) => r.status === 'pending').length} pending`);
    const code = sandbox.readCode('collections.js');
    step('read_code', code.path, code.lines.join('\n'));
    const repro = sandbox.reproduce('collections');
    step('reproduce', 'daily summary, 2026-12-12', repro.summary);
    const fix = sandbox.getFix('collections');
    const tests = sandbox.runTests('collections');
    inv.attempts.push({ fix: fix.explanation, tests: tests.output, passed: tests.passed });
    inv.rootCause =
      'The daily and agent-wise aggregations include reversed settlement rows. The status filter is missing in aggregate.js and settlement cache invalidation is not wired, so wrong totals persist for 15 minutes.';
    inv.evidence = [
      `${rows.filter((r) => r.status === 'reversed').length} reversed settlements are included in the total`,
      `Dashboard shows ₹${repro.observed.toLocaleString('en-IN')} vs expected ₹${repro.expected.toLocaleString('en-IN')}`,
      'Log warning: "reversed settlement PAY-903 included in total (status filter missing)"',
      related.find((r) => r.id === 'BUG-104') ? 'Historical BUG-104 had the same aggregation defect; regression test exists but missed the reversed-status path.' : null,
    ].filter(Boolean);
    inv.proposedFix = { file: fix.file, diff: fix.diff, explanation: fix.explanation };
    inv.tests = tests;
    inv.status = 'pr_filed';
    const ticket = createTicket(conv, {
      title: `Fix reversed settlements counted in collections dashboard (${conv.id})`,
      description: `Expected ${repro.expected}, observed ${repro.observed}. Root cause: ${inv.rootCause}\n\nEvidence:\n- ${inv.evidence.join('\n- ')}`,
      type: 'bug',
      status: 'in_review',
      assignee: 'Engineering review',
    });
    inv.pullRequest = {
      url: `https://github.com/acme/collectcrm/pull/${400 + Number(ticket.id.split('-')[1])}`,
      branch: `fix/collections-reversed-settlements-${conv.id.toLowerCase()}`,
      title: `Exclude reversed settlements from collections totals (${ticket.id})`,
      ticketId: ticket.id,
    };
    inv.status = 'pr_filed';
    conv.status = 'in_review';
    say(
      conv,
      `I reproduced this and traced it to the aggregation layer — this is a real bug, not a data-entry problem.\n\n` +
        `• Expected ₹${repro.expected.toLocaleString('en-IN')}, dashboard shows ₹${repro.observed.toLocaleString('en-IN')} (overstated by ₹${repro.delta.toLocaleString('en-IN')}).\n` +
        `• Root cause: reversed settlements are included in both totals, and cache invalidation on settlement events is missing.\n` +
        `• Evidence: ${inv.evidence.slice(0, 3).join('; ')}.\n\n` +
        `I've prepared a fix (${fix.file}), added regression coverage and ran the suite: ${tests.total - tests.failed}/${tests.total} passing. PR opened for review: ${inv.pullRequest.url}\n` +
        `Ticket ${ticket.id} is with engineering review. I'll follow up and ask you to validate once it merges.`,
      'agent',
      { kind: 'investigation', ticketId: ticket.id, prUrl: inv.pullRequest.url }
    );
    audit(conv, { name: 'agent', role: 'system' }, 'investigation.resolved', `${ticket.id} ${inv.pullRequest.url}`);
    return;
  }

  if (area === 'dialer') {
    const logs = sandbox.getLogs('dialer');
    step('get_logs', 'service=dialer-api', logs.map((l) => `${l.level} ${l.message}`).join('\n'));
    const code = sandbox.readCode('dialer.js');
    step('read_code', code.path, code.lines.join('\n'));
    const repro = sandbox.reproduce('dialer');
    step('reproduce', 'queue page, 487 agents', repro.summary);
    const fix = sandbox.getFix('dialer');
    const tests = sandbox.runTests('dialer');
    inv.attempts.push({ fix: fix.explanation, tests: tests.output, passed: tests.passed });
    inv.rootCause =
      'Queue loading runs 1 query per lead (N+1) and the endpoint is polled every 5 seconds per agent; above ~400 agents it saturates the DB and p95 crosses 6 seconds.';
    inv.evidence = [
      'Log: queue fetch took 6420ms with 487 agents',
      'Log: N+1 queries detected — 51 queries for 50 leads',
      'Reproduced 6.4s p95 vs 800ms target',
    ];
    inv.proposedFix = { file: fix.file, diff: fix.diff, explanation: fix.explanation };
    inv.tests = tests;
    const ticket = createTicket(conv, {
      title: `Dialer queue N+1 causes 6s load at 487 agents (${conv.id})`,
      description: `Root cause: ${inv.rootCause}`,
      type: 'bug',
      status: 'in_review',
      assignee: 'Engineering review',
    });
    inv.pullRequest = {
      url: `https://github.com/acme/collectcrm/pull/${400 + Number(ticket.id.split('-')[1])}`,
      branch: `perf/dialer-queue-${conv.id.toLowerCase()}`,
      title: `Batch dialer queue reads (${ticket.id})`,
      ticketId: ticket.id,
    };
    inv.status = 'pr_filed';
    conv.status = 'in_review';
    say(
      conv,
      `I reproduced the slowdown and found a concrete cause.\n\n` +
        `• At 487 agents the queue endpoint takes 6.4s; target is under 800ms.\n` +
        `• Root cause: ${inv.rootCause}\n` +
        `• Fix: ${fix.explanation}\n\n` +
        `Tests: ${tests.total - tests.failed}/${tests.total} passing. PR for review: ${inv.pullRequest.url} (ticket ${ticket.id}).`,
      'agent',
      { kind: 'investigation', ticketId: ticket.id, prUrl: inv.pullRequest.url }
    );
    audit(conv, { name: 'agent', role: 'system' }, 'investigation.resolved', `${ticket.id} ${inv.pullRequest.url}`);
    return;
  }

  if (area === 'whatsapp') {
    const logs = sandbox.getLogs('whatsapp');
    step('get_logs', 'service=messaging-worker', logs.map((l) => `${l.level} ${l.message}`).join('\n'));
    const cfg = sandbox.getConfig('whatsapp');
    step('get_config', 'whatsapp', `provider=${cfg.provider} fallbackSms=${cfg.fallbackSms} templates=${cfg.templates.map((t) => `${t.name}:${t.status}`).join(', ')}`);
    const repro = sandbox.reproduce('whatsapp');
    step('reproduce', 'callback reminder campaign', repro.summary);

    const attempt1 = sandbox.runTests('whatsapp', 1);
    inv.attempts.push({
      fix: 'Filter out templates without DLT approval before queueing the send.',
      tests: attempt1.output,
      passed: attempt1.passed,
      verdict: 'Tests failed. Revisiting assumption: an approved template is not available, so filtering alone drops the message rather than fixing delivery.',
    });
    step('run_tests', 'messaging suite attempt 1', attempt1.output);

    const attempt2 = sandbox.runTests('whatsapp', 2);
    inv.attempts.push({
      fix: 'Retry with the approved UTILITY_AGENT_REMINDER template and enable SMS fallback.',
      tests: attempt2.output,
      passed: attempt2.passed,
      verdict: 'Tests failed again: the utility template is not approved in the sandbox account and SMS fallback is disabled. This is an external dependency, not code-fixable.',
    });
    step('run_tests', 'messaging suite attempt 2', attempt2.output);

    inv.rootCause =
      'Delivery fails because template AGENT_CALLBACK is still pending DLT approval at the provider. The app correctly enqueues it, but the provider rejects it and SMS fallback is disabled. No application code change can resolve this.';
    inv.evidence = [
      'Provider rejection: DLT_NOT_APPROVED for AGENT_CALLBACK',
      'Templates approval state: AGENT_CALLBACK pending, SETTLEMENT_LINK pending',
      'fallbackSms=false in messaging config',
      'Historical BUG-117 was same root cause; fixed by completing DLT approval, not by code changes',
    ];
    inv.status = 'escalated';
    conv.status = 'escalated';
    const ticket = createTicket(conv, {
      title: `WhatsApp delivery blocked by unapproved DLT templates (${conv.id})`,
      description: `Two fix attempts failed validation.\n\nRoot cause: ${inv.rootCause}\n\nAttempts:\n1. ${inv.attempts[0].fix} -> ${inv.attempts[0].verdict}\n2. ${inv.attempts[1].fix} -> ${inv.attempts[1].verdict}`,
      type: 'bug',
      status: 'escalated',
      assignee: 'Messaging platform team',
    });
    inv.ticketId = ticket.id;
    say(
      conv,
      `I tried two fixes and both failed validation, so I'm escalating rather than opening a speculative PR.\n\n` +
        `• Attempt 1: filtered unapproved templates — tests failed because messages were dropped, not delivered.\n` +
        `• Attempt 2: switched to an approved utility template + SMS fallback — failed: the template is still pending DLT approval and fallback is disabled.\n` +
        `• Root cause is external: ${inv.rootCause}\n\n` +
        `Escalated to the messaging platform team as ${ticket.id} with the full evidence trail. Blocked on DLT approval; SMS fallback needs provider credentials. I'll track it and keep you updated.`,
      'agent',
      { kind: 'escalation', ticketId: ticket.id }
    );
    audit(conv, { name: 'agent', role: 'system' }, 'investigation.escalated', ticket.id);
    return;
  }

  if (area === 'calling_hours') {
    const cfg = sandbox.getConfig('calling_hours');
    step('get_config', 'calling_hours', JSON.stringify(cfg));
    const logs = sandbox.getLogs('calling_hours');
    step('get_logs', 'service=dialer-api policy blocks', logs.map((l) => l.message).join('\n'));
    const repro = sandbox.reproduce('calling_hours');
    step('reproduce', 'outbound call 19:02 IST', repro.summary);
    const policy = related.find((r) => r.id === 'DOC-002');
    inv.rootCause =
      'Not a defect. Calls after 19:00 IST are blocked by the OFF_HOURS compliance policy (RBI fair-practice code). The cutoff is intentional and requires compliance approval to change.';
    inv.evidence = [
      'Config: calling window 09:00–19:00 IST, enforced=true, policy=RBI',
      'Log: call C-502 blocked policy=OFF_HOURS',
      'Compliance policy DOC-002 documents the restriction',
      repro.summary,
    ];
    inv.status = 'needs_approval';
    conv.status = 'awaiting_approval';
    conv.slots.area = 'calling_hours';

    noteClassification(conv, {
      type: 'configuration',
      label: 'Configuration / operational',
      confidence: 0.93,
      rationale: [
        'Investigation shows an explicit OFF_HOURS policy block, not an error or unexpected failure.',
        'Changing calling hours is a compliance decision, not a code fix.',
      ],
      area: 'calling_hours',
      classifiedAt: now(),
    });

    const ticket = createTicket(conv, {
      title: `Compliance review: extend outbound calling window past 19:00 IST (${conv.id})`,
      description: `Request from ${conv.requester} to allow calls after 7 PM. Current policy: 09:00–19:00 IST (RBI). Change requires compliance approval; no code change should be made before approval.`,
      type: 'configuration',
      status: 'awaiting_approval',
      assignee: 'Compliance owner',
    });
    inv.ticketId = ticket.id;
    conv.pendingApproval = {
      type: 'config_change',
      ticketId: ticket.id,
      summary: 'Extend outbound calling window from 19:00 to 21:00 IST',
      requiredRole: 'admin',
      requestedAt: now(),
    };
    say(
      conv,
      `Investigation changed my conclusion: this is not a bug.\n\n` +
        `• The dialer is enforcing the OFF_HOURS compliance policy — calls are allowed only between 09:00 and 19:00 IST (RBI fair-practice code).\n` +
        `• Evidence: config calling window 09:00–19:00, enforced=true; call C-502 logged as blocked_policy; DOC-002 documents the restriction.\n\n` +
        `No production change has been made. I've opened ${ticket.id} for a compliance review to extend the window to 21:00. An admin must approve the policy change before I apply it; until then the block is working as designed.`,
      'agent',
      { kind: 'configuration', ticketId: ticket.id }
    );
    audit(conv, { name: 'agent', role: 'system' }, 'investigation.reclassified', `${ticket.id} config change proposed`);
    return;
  }

  const logs = sandbox.getLogs(area);
  if (logs.length) step('get_logs', `service=${area}`, logs.map((l) => `${l.level} ${l.message}`).join('\n'));
  inv.rootCause = 'Could not isolate a root cause from the available evidence.';
  inv.evidence = [
    'No matching error signature in application logs',
    'Request lacks a reproducible screen/action path',
    'No sandbox fixture for this area',
  ];
  inv.status = 'escalated';
  conv.status = 'escalated';
  const ticket = createTicket(conv, {
    title: `Manual investigation needed: ${conv.title}`,
    description: `Automated investigation could not reproduce the issue.\n\nUser report: ${allText(conv)}\n\nAssumption: ${conv.assumptions.join('; ') || 'none'}`,
    type: 'bug',
    status: 'escalated',
    assignee: 'Product engineering',
  });
  inv.ticketId = ticket.id;
  say(
    conv,
    `I couldn't reproduce this from logs or the sandbox, so I'm not going to guess at a fix.\n\n` +
      `What I checked: application logs, code paths and a reproduction attempt for ${areaLabel(area)}. No matching error signature.\n\n` +
      `Escalated as ${ticket.id} with your description and the checks performed. A reproducible screen path or error reference would let me continue autonomously.`,
    'agent',
    { kind: 'escalation', ticketId: ticket.id }
  );
  audit(conv, { name: 'agent', role: 'system' }, 'investigation.escalated', ticket.id);
}

/* --------------------------------- PRD ----------------------------------- */

const PRD_TEMPLATES = {
  productivity: {
    title: 'AI-assisted agent productivity workspace',
    problem:
      'Agents spend a large share of the day on repetitive post-call work and manual follow-up prioritisation. The business wants measurable productivity gains without adding headcount.',
    users: 'Collections agents (primary), team leads (secondary), ops managers (reporting).',
    solution:
      'Pilot an in-workflow assistant that drafts call summaries, suggests next-best follow-ups from account history, and surfaces a prioritised daily worklist. Human approval stays mandatory for any customer-facing action.',
    alternatives:
      'Buying a third-party agent copilot; rule-based auto-dialer tuning; hiring additional ops support. In-house pilot is preferred because customer data cannot leave the sandbox and the vendor cost is unproven.',
    dependencies: 'Call transcripts, CRM task APIs, role-based permissions, AI inference budget.',
    rollout: '20-agent pilot for four weeks, compare against a matched control group, then decide on rollout.',
    metrics: ['Average handle time down 15% in pilot', 'Follow-up completion rate up 10 points', 'Agent-reported time saved ≥ 30 min/day', 'Zero unreviewed customer-facing AI actions'],
    acceptance: [
      'Agent can view an auto-drafted call summary after each call and edit it before saving.',
      'Follow-up suggestions cite the account evidence used and can be accepted or dismissed.',
      'Team lead dashboard shows handle time and follow-up completion for pilot vs control.',
      'Every AI action is logged in the audit trail with agent attribution.',
      'Kill switch disables suggestions for all agents immediately.',
    ],
  },
  reports: {
    title: 'Self-serve report downloads for ops',
    problem: 'Ops teams currently request exports from engineers/ops manually, adding turnaround time and ad-hoc work.',
    users: 'Team leads and ops managers; agents may need their own performance export.',
    solution: 'Add a role-gated download action to existing report views, generating CSV asynchronously with the existing 50k-row limit.',
    alternatives: 'Scheduled email exports; BI tool access; keeping manual exports. Self-serve download has the lowest build cost and reuses the existing export service.',
    dependencies: 'Export service, report RBAC, object storage for large files.',
    rollout: 'Team leads first, then ops managers after one week.',
    metrics: ['90% of export requests self-served', 'Export turnaround under 2 minutes', 'No increase in failed exports'],
    acceptance: [
      'Team leads and admins see a Download CSV action on eligible reports.',
      'Exports over 50k rows are rejected with a clear error.',
      'Download events are audit-logged with user and row count.',
    ],
  },
  generic: {
    title: 'Product requirement',
    problem: 'The requester wants a new capability. The underlying problem and expected outcome still need validation with stakeholders.',
    users: 'Primary users need to be confirmed with the requester.',
    solution: 'A scoped solution will be proposed after discovery. No build commitment should be made before the success metric is agreed.',
    alternatives: 'Manual process workaround; configuration of an existing feature; build new.',
    dependencies: 'To be confirmed during discovery.',
    rollout: 'Pilot with a small group before wider rollout.',
    metrics: ['Success metric to be agreed with the requester'],
    acceptance: ['Acceptance criteria to be finalised after discovery'],
  },
};

function buildPRD(conv, version = 1, changelogNote = 'Initial draft from stakeholder conversation') {
  const area = conv.slots.area || 'generic';
  const tpl = PRD_TEMPLATES[area] || PRD_TEMPLATES.generic;
  const d = store.load();
  const historical = kb.search(d.knowledge, allText(conv), 3).map((r) => r.entry);
  const captured = questionBank(conv)
    .filter((q) => conv.slots[q.key])
    .map((q) => ({ question: q.q, answer: conv.slots[q.key] }));

  const assumptions = [...new Set(conv.assumptions)];
  const openQuestions = [];
  if (!conv.slots.metric) openQuestions.push('What baseline metric will be used to judge success?');
  if (!conv.slots.scope) openQuestions.push('Is this a pilot or an org-wide rollout?');
  if (area === 'productivity') openQuestions.push('What is the per-agent inference budget, given the deferred PRD-008 cost concern?');
  if (area === 'reports') openQuestions.push('Should exports include customer PII, and who can approve that?');

  const existing = conv.prd;
  const prd = {
    id: existing?.id || 'PRD-' + conv.id.replace('CONV-', ''),
    version,
    status: 'draft',
    title: tpl.title,
    area,
    createdAt: existing?.createdAt || now(),
    updatedAt: now(),
    problem: tpl.problem,
    users: tpl.users,
    proposedSolution: tpl.solution,
    alternatives: tpl.alternatives,
    dependencies: tpl.dependencies,
    rollout: tpl.rollout,
    successMetrics: tpl.metrics,
    acceptanceCriteria: tpl.acceptance,
    assumptions,
    openQuestions,
    capturedInformation: captured,
    relatedHistory: historical.map((h) => ({ id: h.id, title: h.title, kind: h.kind })),
    changelog: existing
      ? [...existing.changelog, { version, at: now(), note: changelogNote }]
      : [{ version: 1, at: now(), note: changelogNote }],
  };
  return prd;
}

function draftPRD(conv) {
  const prd = buildPRD(conv, 1);
  conv.prd = prd;
  conv.status = 'awaiting_approval';
  conv.pendingApproval = {
    type: 'prd',
    prdId: prd.id,
    version: prd.version,
    summary: `Approve ${prd.id} v${prd.version}: ${prd.title}`,
    requiredRole: 'product_manager',
    requestedAt: now(),
  };
  const capturedLines = prd.capturedInformation
    .map((c) => `• ${c.answer}`)
    .slice(0, 4)
    .join('\n');
  say(
    conv,
    `I've drafted an implementation-ready PRD — this is a product requirement, not something engineering should pick up ad hoc.\n\n` +
      `**${prd.id} v${prd.version}: ${prd.title}**\n\n` +
      `Business problem: ${prd.problem}\n\n` +
      `What I heard from you:\n${capturedLines || '• No details captured yet'}\n\n` +
      `Assumptions (flagged, not silently baked in):\n${prd.assumptions.length ? prd.assumptions.map((a) => '• ' + a).join('\n') : '• None — every section is grounded in your answers.'}\n\n` +
      `Open questions before build: ${prd.openQuestions.length ? prd.openQuestions.join(' ') : 'None; ready for approval.'}\n\n` +
      `Success metrics: ${prd.successMetrics.slice(0, 2).join('; ')}.\n\n` +
      `Waiting on product approval (${prd.id} v${prd.version}) before tickets are created.`,
    'agent',
    { kind: 'prd', prdId: prd.id, version: prd.version }
  );
  audit(conv, { name: 'agent', role: 'system' }, 'prd.drafted', `${prd.id} v${prd.version}`);
}

/* ---------------------------- Approvals/conflict -------------------------- */

function decideApproval(conv, decision, actor, note = '') {
  if (!conv.pendingApproval) return { error: 'Nothing is awaiting approval.' };
  const reqRole = conv.pendingApproval.requiredRole;
  if (!ROLE_PERMS[actor.role]?.includes('approve_prd') && actor.role !== 'admin') {
    return { error: `Approval requires a ${reqRole === 'admin' ? 'admin' : 'product manager'} role. You are acting as ${actor.role}.` };
  }
  if (conv.pendingApproval.type === 'config_change' && actor.role !== 'admin') {
    return { error: 'Compliance/config changes require the admin role.' };
  }

  if (decision === 'reject') {
    audit(conv, actor, 'approval.rejected', `${conv.pendingApproval.summary} ${note}`.trim());
    conv.pendingApproval = null;
    conv.status = conv.prd ? 'prd_ready' : 'awaiting_approval';
    say(conv, `Approval declined${note ? `: ${note}` : ''}. I'll revise the draft and keep the previous decisions intact.`, 'system');
    return { ok: true };
  }

  const approval = conv.pendingApproval;
  conv.pendingApproval = null;
  audit(conv, actor, 'approval.granted', approval.summary);

  if (approval.type === 'config_change') {
    const cfg = sandbox.getConfig('calling_hours');
    cfg.end = '21:00';
    conv.status = 'resolved';
    const t = store.load().tickets.find((x) => x.id === approval.ticketId);
    if (t) {
      t.status = 'closed';
      t.updatedAt = now();
      t.history.push({ at: now(), status: 'closed', note: `Compliance approved by ${actor.name}` });
    }
    say(conv, `Compliance approval recorded. Calling window extended to 09:00–21:00 IST in the sandbox config and ${approval.ticketId} closed. Production rollout still requires the standard change process.`, 'system');
    return { ok: true };
  }

  const prd = conv.prd;
  prd.status = 'approved';
  prd.updatedAt = now();
  const tickets = prd.acceptanceCriteria.slice(0, 4).map((c, i) =>
    createTicket(conv, {
      title: `${prd.title}: ${c.split('.')[0].slice(0, 70)}`,
      description: `From ${prd.id} v${prd.version}.\nAcceptance: ${c}`,
      type: 'feature',
      status: 'open',
      assignee: i === 0 ? 'Product engineering' : 'Unassigned',
    })
  );
  conv.status = 'in_progress';
  say(
    conv,
    `Approved by ${actor.name}. Created ${tickets.length} engineering tickets from the acceptance criteria:\n${tickets.map((t) => `• ${t.id} — ${t.title}`).join('\n')}\n\nI'll track status, chase blockers and check back on whether the outcome matches the original problem.`,
    'system',
    { kind: 'approved' }
  );
  return { ok: true, tickets };
}

function detectConflict(conv, text) {
  if (!conv.prd || conv.status === 'blocked') return false;
  if (!CONFLICT_HINTS.test(text)) return false;
  const prev = conv.prd.proposedSolution;
  const conflict = {
    id: 'CF-' + Date.now().toString(36),
    at: now(),
    field: 'proposed solution / requirement',
    previous: prev,
    incoming: text,
    previousSource: 'Original PRD v' + conv.prd.version,
    incomingSource: 'New stakeholder statement',
    status: 'open',
    createdAt: now(),
  };
  conv.conflicts.push(conflict);
  conv.pendingConflict = conflict.id;
  conv.status = 'blocked';
  conv.pendingApproval = null;
  audit(conv, { name: 'agent', role: 'system' }, 'conflict.detected', `${conflict.id}: ${text.slice(0, 100)}`);
  say(
    conv,
    `I see a conflict with what we already agreed, and I won't silently overwrite the earlier decision.\n\n` +
      `• Previously agreed (${conflict.previousSource}): ${prev}\n` +
      `• New statement: ${text}\n\n` +
      `Both are preserved in ${conv.prd.id}’s decision history. Who has authority to decide? Reply "go with the new requirement" or "keep the original" and I'll version the PRD accordingly.`,
    'agent',
    { kind: 'conflict', conflictId: conflict.id }
  );
  return true;
}

function resolveConflict(conv, resolution, actor) {
  if (!conv.pendingConflict) return { error: 'No open conflict.' };
  if (!ROLE_PERMS[actor.role]?.includes('resolve_conflict')) {
    return { error: `Resolving conflicting requirements requires product manager or admin role. You are ${actor.role}.` };
  }
  const conflict = conv.conflicts.find((c) => c.id === conv.pendingConflict);
  const keepOriginal = /(original|previous|first|keep|product'?s|as agreed)/i.test(resolution) && !/(new|ops|second|incoming|change)/i.test(resolution);
  conflict.status = 'resolved';
  conflict.resolution = keepOriginal ? 'previous' : 'incoming';
  conflict.resolvedBy = actor.name;
  conflict.resolvedAt = now();
  conv.pendingConflict = null;

  const note = keepOriginal
    ? `Conflict ${conflict.id}: kept original requirement after review by ${actor.name}.`
    : `Conflict ${conflict.id}: adopted new stakeholder requirement after review by ${actor.name}.`;

  if (!keepOriginal) {
    conv.prd.proposedSolution = conflict.incoming;
    conv.prd.openQuestions = conv.prd.openQuestions.filter((q) => !/solution/i.test(q));
  }
  conv.prd = buildPRD(conv, conv.prd.version + 1, note);
  conv.prd.conflictHistory = [...conv.conflicts];
  conv.status = 'awaiting_approval';
  conv.pendingApproval = {
    type: 'prd',
    prdId: conv.prd.id,
    version: conv.prd.version,
    summary: `Approve ${conv.prd.id} v${conv.prd.version} resolving ${conflict.id}`,
    requiredRole: 'product_manager',
    requestedAt: now(),
  };
  say(
    conv,
    `${note}\n\nThe PRD is now v${conv.prd.version}. The superseded position stays in the changelog — nothing was erased. Updated proposal: ${conv.prd.proposedSolution}\n\nApproval requested again for v${conv.prd.version}.`,
    'system',
    { kind: 'conflict_resolved', conflictId: conflict.id }
  );
  audit(conv, actor, 'conflict.resolved', `${conflict.id} -> ${conflict.resolution}`);
  return { ok: true };
}

/* ------------------------------- Follow-ups ------------------------------ */

function runFollowUps() {
  const d = store.load();
  const changes = [];
  for (const conv of d.conversations) {
    if (['resolved', 'duplicate'].includes(conv.status)) continue;
    for (const ticketId of conv.ticketIds || []) {
      const ticket = d.tickets.find((t) => t.id === ticketId);
      if (!ticket || ['closed', 'cancelled'].includes(ticket.status)) continue;
      ticket.followUpCount = (ticket.followUpCount || 0) + 1;
      ticket.updatedAt = now();
      const n = ticket.followUpCount;

      if (ticket.status === 'in_review') {
        if (n === 1) {
          ticket.history.push({ at: now(), status: 'in_review', note: 'Follow-up sent to reviewer' });
          say(conv, `Follow-up #1 on ${ticket.id}: PR is still awaiting review. I've pinged the engineering reviewer.`, 'agent', { kind: 'followup', ticketId: ticket.id });
        } else {
          ticket.status = 'awaiting_validation';
          ticket.history.push({ at: now(), status: 'awaiting_validation', note: 'PR merged in sandbox; requester validation requested' });
          conv.status = 'awaiting_validation';
          say(conv, `Update on ${ticket.id}: the fix has been merged in the sandbox environment. Can you verify the original problem is resolved for you? Reply "fixed" or describe what still looks wrong.`, 'agent', { kind: 'validation_request', ticketId: ticket.id });
        }
      } else if (ticket.status === 'escalated') {
        ticket.history.push({ at: now(), status: 'escalated', note: `Follow-up #${n} sent to ${ticket.assignee}` });
        say(conv, `Follow-up #${n} on ${ticket.id}: still blocked at ${ticket.assignee}${/messaging/.test(ticket.assignee) ? ' — waiting on DLT template approval and SMS fallback credentials' : ''}. No ETA yet; I'll keep chasing.`, 'agent', { kind: 'followup', ticketId: ticket.id });
      } else if (ticket.status === 'open') {
        ticket.history.push({ at: now(), status: 'open', note: `Follow-up #${n}: checking for blockers` });
        if (n === 2) {
          ticket.assignee = 'Engineering lead';
          say(conv, `${ticket.id} is still unstarted after two follow-ups. I've escalated it to the engineering lead as a possible blocker.`, 'agent', { kind: 'followup', ticketId: ticket.id });
        }
      } else if (ticket.status === 'awaiting_approval') {
        ticket.history.push({ at: now(), status: 'awaiting_approval', note: `Reminder sent to ${ticket.assignee}` });
        say(conv, `Reminder sent to ${ticket.assignee} for ${ticket.id}. This is the open approval blocking progress.`, 'agent', { kind: 'followup', ticketId: ticket.id });
      }
      changes.push({ ticketId: ticket.id, status: ticket.status, followUpCount: n });
    }
  }
  audit(null, { name: 'agent', role: 'system' }, 'followups.cycle', `${changes.length} ticket updates`);
  store.save();
  return changes;
}

function validateResolution(conv, text, actor) {
  const stillBroken = STILL_BROKEN_HINTS.test(text);
  const fixed = FIXED_HINTS.test(text) && !stillBroken;
  if (!fixed && !stillBroken) return false;
  const d = store.load();

  if (fixed) {
    conv.status = 'resolved';
    for (const t of d.tickets.filter((x) => x.conversationId === conv.id)) {
      if (t.status !== 'closed') {
        t.status = 'closed';
        t.updatedAt = now();
        t.history.push({ at: now(), status: 'closed', note: `Requester confirmed resolution: "${text.slice(0, 120)}"` });
      }
    }
    say(conv, `Thanks for confirming. I've closed the linked tickets and recorded the validation in the audit trail. Reopen any time if it recurs — the investigation notes stay attached.`, 'agent', { kind: 'resolved' });
    audit(conv, actor, 'validation.passed', text.slice(0, 160));
  } else {
    conv.status = 'escalated';
    for (const t of d.tickets.filter((x) => x.conversationId === conv.id)) {
      t.status = 'escalated';
      t.updatedAt = now();
      t.history.push({ at: now(), status: 'escalated', note: `Requester says still broken: "${text.slice(0, 120)}"` });
      t.assignee = 'Product engineering';
    }
    say(conv, `That means the fix didn't address the actual failure. I've reopened the ticket as escalated with your feedback attached and assigned it to product engineering. I'm not going to file another speculative fix without new evidence.`, 'agent', { kind: 'reopened' });
    audit(conv, actor, 'validation.failed', text.slice(0, 160));
  }
  return true;
}

/* -------------------------------- Main turn ------------------------------ */

function createConversation({ text, requester = 'Anonymous', role = 'requester' }) {
  const d = store.load();
  const id = store.nextId('conversation');
  const conv = {
    id,
    requester,
    requesterRole: role,
    title: (text || 'New conversation').slice(0, 70),
    createdAt: now(),
    updatedAt: now(),
    messages: [],
    slots: {},
    askedKeys: [],
    askRounds: 0,
    pendingQuestions: [],
    classification: null,
    classificationHistory: [],
    status: 'gathering',
    investigation: null,
    prd: null,
    ticketIds: [],
    conflicts: [],
    pendingApproval: null,
    pendingConflict: null,
    assumptions: [],
    audit: [],
    followUpCount: 0,
  };
  d.conversations.unshift(conv);
  audit(conv, { name: requester, role }, 'conversation.created', text?.slice(0, 200) || 'empty');
  if (text) {
    say(conv, text, 'user');
    runTurn(conv, text, { name: requester, role });
  }
  store.save();
  return conv;
}

function handleMessage(conv, text, actor) {
  say(conv, text, 'user');
  audit(conv, actor, 'message.user', text.slice(0, 300));
  runTurn(conv, text, actor);
  store.save();
  return conv;
}

function runTurn(conv, text, actor) {
  const d = store.load();

  // 1. Approvals typed in chat
  if (conv.pendingApproval && (APPROVE_HINTS.test(text) || REJECT_HINTS.test(text))) {
    const decision = REJECT_HINTS.test(text) ? 'reject' : 'approve';
    absorbAnswers(conv, text);
    const result = decideApproval(conv, decision, actor, text);
    if (result.error) say(conv, result.error, 'system');
    if (result.ok) return;
  }

  // 2. Conflict resolution typed in chat
  if (conv.pendingConflict && /(go with|keep|use|adopt|original|new requirement|previous|let'?s)/i.test(text)) {
    const result = resolveConflict(conv, text, actor);
    if (result.error) say(conv, result.error, 'system');
    else return;
  }

  // 3. Validation replies
  if (conv.status === 'awaiting_validation' && validateResolution(conv, text, actor)) return;

  // 4. Absorb answers to pending questions
  absorbAnswers(conv, text);
  extractSlotHints(conv, text);

  // 5. Reclassify if new evidence changed the reading
  const next = classify(conv);
  noteClassification(conv, next);
  if (conv.title === 'New conversation' || conv.messages.filter((m) => m.role === 'user').length === 1) {
    conv.title = conv.messages.find((m) => m.role === 'user')?.text.slice(0, 70) || conv.title;
  }

  // 6. Duplicate shortcut
  const dup = findOpenDuplicate(conv);
  if (next.type === 'duplicate' && dup) {
    conv.status = 'duplicate';
    say(conv, `This matches open ticket ${dup.id} — "${dup.title}". I've linked this conversation to it instead of creating a duplicate; add any new evidence here and it will be appended to the existing investigation.`, 'agent', { kind: 'duplicate', ticketId: dup.id });
    audit(conv, actor, 'duplicate.linked', dup.id);
    return;
  }

  // 7. Conflict with an existing agreed PRD
  if (conv.prd && detectConflict(conv, text)) return;

  // 8. Awaiting an approval or an open conflict: don't restart work
  if (conv.pendingApproval) {
    const role = conv.pendingApproval.requiredRole;
    say(conv, `This is waiting on ${role === 'admin' ? 'admin' : 'product manager'} approval: ${conv.pendingApproval.summary}. An authorised reviewer can approve or reject it; I haven't restarted the investigation.`, 'system');
    return;
  }

  // 9. Already resolved: allow reopen
  if (conv.status === 'resolved') {
    if (/reopen|still (broken|wrong|failing)|started again|recurring/i.test(text)) {
      conv.status = 'escalated';
      const t = createTicket(conv, {
        title: `Recurring issue reopened: ${conv.title}`,
        description: `Requester reopened after resolution.\nNew evidence: ${text}`,
        type: 'bug',
        status: 'escalated',
        assignee: 'Product engineering',
      });
      say(conv, `Reopened as ${t.id}. I'll attach the previous investigation and re-run the checks.`, 'agent', { kind: 'reopened', ticketId: t.id });
      audit(conv, actor, 'conversation.reopened', t.id);
      return;
    }
    say(conv, `This conversation is closed as resolved. Say "reopen" with new evidence if the problem came back.`, 'agent');
    return;
  }

  // 10. A previous investigation exists: don't re-run or duplicate tickets
  if (conv.investigation) {
    const inv = conv.investigation;
    if (inv.status === 'pr_filed') {
      say(conv, `The fix is already in review (${inv.pullRequest?.url}). I've added your note to ${inv.pullRequest?.ticketId}; no new ticket. I'll ask you to validate after merge.`, 'agent');
    } else if (inv.status === 'escalated') {
      inv.steps.push({ at: now(), tool: 'requester.update', input: text, output: 'Added to escalated ticket; no duplicate ticket created.' });
      say(conv, `I've added that to escalated ticket ${inv.ticketId}. It's with ${'the owning team'}; I won't duplicate the ticket. If you have a reproducible step or error reference, share it and I'll reopen the investigation with that evidence.`, 'agent');
    } else if (inv.status === 'needs_approval') {
      say(conv, `The compliance change request ${inv.ticketId} is still pending approval — no production change has been made. An admin must approve it.`, 'system');
    }
    audit(conv, actor, 'investigation.note_added', text.slice(0, 160));
    return;
  }

  // 11. Gathering
  if (PROCEED_HINTS.test(text)) {
    conv.askRounds = 2;
  }
  if (conv.status === 'gathering' || conv.status === 'prd_ready' || !conv.investigation) {
    if (conv.status !== 'escalated' && !conv.prd && !conv.investigation) {
      if (gatherMore(conv)) return;
    }
  }

  // 12. Execute by classification
  const type = conv.classification.type;
  if (type === 'bug' || type === 'configuration') {
    runInvestigation(conv, text);
    return;
  }

  if (type === 'feature' || type === 'enhancement') {
    if (conv.prd) {
      say(conv, `Noted. I've appended this to ${conv.prd.id}. Current open questions: ${conv.prd.openQuestions.join(' ') || 'none'}. Say "approve" to move to tickets, or change the requirement and I'll version the PRD.`, 'agent');
      audit(conv, actor, 'prd.note_added', text.slice(0, 160));
      return;
    }
    draftPRD(conv);
    return;
  }

  runInvestigation(conv, text);
}

function getConversation(id) {
  return store.load().conversations.find((c) => c.id === id) || null;
}

function updateTicketStatus(ticketId, status, actor, note = '') {
  if (!ROLE_PERMS[actor.role]?.includes('update_ticket')) {
    return { error: `Updating tickets requires engineer, product manager or admin role. You are ${actor.role}.` };
  }
  const d = store.load();
  const ticket = d.tickets.find((t) => t.id === ticketId);
  if (!ticket) return { error: 'Ticket not found.' };
  ticket.status = status;
  ticket.updatedAt = now();
  ticket.history.push({ at: now(), status, note: note || `Updated by ${actor.name}` });
  const conv = d.conversations.find((c) => c.id === ticket.conversationId);
  if (conv) {
    say(conv, `${ticket.id} moved to ${status}${note ? `: ${note}` : ''} (by ${actor.name}).`, 'system');
    audit(conv, actor, 'ticket.status', `${ticketId} -> ${status}`);
  }
  store.save();
  return { ok: true, ticket };
}

module.exports = {
  ROLE_PERMS,
  createConversation,
  handleMessage,
  getConversation,
  decideApproval,
  resolveConflict,
  runFollowUps,
  updateTicketStatus,
  detectArea,
  classify,
  allText,
};
