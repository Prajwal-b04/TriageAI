# TriageAI — Autonomous Product & Engineering Agent

A working implementation of the assignment: an AI-native platform that takes an ambiguous business/ops request, gathers the missing context through conversation, classifies it, and then **takes the appropriate path to closure**:

- **Bug** → investigates logs, DB records and code in a sandbox, reproduces, finds root cause, writes a fix, runs tests, opens a PR, creates a review ticket, follows up and asks the requester to validate.
- **Product requirement** → behaves like a PM: asks about the business problem, users and success metric, considers alternatives, drafts a versioned PRD with assumptions/open questions, requests approval, then creates tickets.
- **Configuration/compliance** → investigates before "fixing"; recognises intentional policy restrictions and requests the right approval instead of changing production behaviour.
- **Duplicate** → links to the existing ticket instead of creating noise.
- **Unresolvable bug** → tries fixes, validates them, and escalates with the full evidence trail instead of filing a speculative PR.

Everything runs with **zero external dependencies** on Node 18+.

## Run it

```bash
npm start
# open http://localhost:3000
```

Optional environment variables (`.env.example`):

```bash
PORT=3000
# Optional: polish agent prose with an OpenAI-compatible model.
# Decision-making stays deterministic either way.
LLM_ENABLED=false
OPENAI_API_KEY=
LLM_MODEL=gpt-4o-mini
```

Reset demo state (clears conversations/tickets, keeps seeded knowledge):

```bash
npm run reset      # or POST /api/reset as admin
npm run eval       # 36-check scenario + RBAC evaluation
```

## Five-minute demo

Use the **Demo scenarios** buttons in the left sidebar. They create a conversation with the exact problem statement; answer the agent's follow-up questions in the chat.

1. **Ambiguous bug** — "The collection dashboard is showing incorrect numbers."
   Answer that the total is wrong for all agents since yesterday's release. Watch it retrieve a similar historical bug, inspect logs/DB/code, reproduce ₹1,06,400 vs ₹76,000, filter reversed settlements, run tests, open a PR and create a review ticket.
2. **Ambiguous requirement** — "We need AI to improve agent productivity."
   Answer the three discovery questions. It produces a versioned PRD with business problem, alternatives, assumptions, open questions, metrics and acceptance criteria. Switch role to **Product manager** and approve to create tickets.
3. **Incorrect initial classification** — "The system is not allowing agents to call customers after 7 PM."
   It starts as a bug, then finds the OFF_HOURS/RBI policy, explicitly reclassifies to configuration and requests **admin** approval for the compliance change. Nothing is changed before approval.
4. **Conflicting information** — start the report-download scenario, answer the questions, then send:
   > Update from ops: they actually need real-time supervisor alerts instead of the daily summary download. Please replace that requirement.
   Switch to **Product manager** to resolve. The old requirement is preserved in the conflict record and changelog; the PRD is bumped to v2.
5. **Failed autonomous resolution** — "Customers are not receiving WhatsApp messages."
   Two fix attempts both fail tests. The agent explains why, re-examines its assumption (external DLT approval), escalates with evidence, and does **not** open a PR.

Other things to try:

- Click **Run follow-up cycle** after a PR is filed: first cycle pings the reviewer, second moves it to requester validation.
- Reply **"fixed"** to close the ticket; **"still broken"** to reopen and escalate.
- Switch to **Requester** and try approving: the UI/API blocks it (RBAC).
- The **Audit** tab shows per-conversation and org-level actions (engineer/PM/admin only for the org feed).

## Architecture

```
Browser (vanilla SPA)
   │  JSON over fetch, role in body
   ▼
server.js  — zero-dep HTTP router, static + API, role-based endpoint guards
   │
   ├── src/agent.js      planner: gathering → classification → action → follow-up
   ├── src/knowledge.js  lexical retrieval + duplicate detection
   ├── src/sandbox.js    simulated CollectCRM app: logs, DB, config, code, tests
   ├── src/store.js      atomic JSON persistence (data/db.json)
   ├── src/seed.js       org knowledge, compliance rules, historical bugs/PRD
   └── src/llm.js        optional prose polishing; never owns decisions
```

### How decisions are made

1. **Context gathering** — each turn merges new facts into structured slots tied to the area (collections, WhatsApp, dialer, calling hours, reports, productivity). The agent asks only for unanswered slots, caps itself at two rounds, and records assumptions when the requester cannot answer. Area anchors after the first strong signal so boilerplate ("call", "payment") cannot silently derail the investigation.
2. **Classification** — bug / feature / enhancement / configuration / duplicate, with a rationale and confidence. The classification is recomputed as evidence arrives and every revision is announced and audited. A policy finding can override the original reading.
3. **Resolution path** — chosen from the current classification and evidence, not a hardcoded per-request script. Bugs enter a tool loop (knowledge search, logs, DB, code, reproduce, tests); features enter PRD drafting; config requests produce an approval-gated change.
4. **Ownership** — tickets carry status, assignee, follow-up count and history. Follow-up cycles ping reviewers/owners, move work to validation, and requester feedback closes or reopens the ticket.
5. **Memory** — the knowledge base holds docs, resolved bugs, historical PRDs and business rules. Retrieval surfaces related history (e.g. the old double-counting bug) and feeds the fix/PRD. Duplicate detection only triggers against open tickets.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/state?role=&conv=` | conversations, active conversation, tickets, audit, permissions |
| POST | `/api/conversations` | `{text, name, role}` start a conversation |
| POST | `/api/conversations/:id/messages` | `{text, name, role}` continue |
| POST | `/api/conversations/:id/approval` | `{decision: approve\|reject, role, note}` |
| POST | `/api/conversations/:id/conflict` | `{resolution, role}` |
| POST | `/api/followups` | run one follow-up cycle |
| POST | `/api/tickets/:id` | `{status, role}` engineer/PM/admin only |
| POST | `/api/reset` | admin only |
| GET | `/api/health` | health + LLM mode |

### Roles

| Role | Capabilities |
| --- | --- |
| Requester | create/continue requests, validate fixes |
| Engineer | + view org audit, update ticket status |
| Product manager | + approve PRDs, resolve conflicting requirements |
| Admin | + approve compliance/config changes, reset state |

## Evaluation

`npm run eval` runs 36 deterministic checks across the five mandatory scenarios plus RBAC, follow-up and validation. Current result: **36/36 passing**. See [EVALUATION.md](EVALUATION.md).

## Known limitations

- **The AI is a deterministic planner, not an LLM-driven agent.** This was deliberate so the demo is reproducible and runs without keys. It recognises domains and policies but will not generalise to arbitrary novel requests the way a real model would. `src/llm.js` is a thin optional narrative layer, not a reasoning engine.
- **The "application" under investigation is a sandbox** (`src/sandbox.js`). Logs, code, DB, tests and PR URLs are fixtures. No real GitHub, Jira, Slack or database integration exists.
- **Duplicate detection is lexical**, not semantic/embedding-based. It only compares against open tickets and deliberately errs toward "related history" rather than false duplicates.
- **Follow-ups are manual/deterministic** (button or script), not a scheduler. There is no background ticker, email or Slack delivery.
- **Gathering quality depends on phrasing.** Two rounds of questions work well for the seeded domains; a genuinely new problem may hit the generic escalation path.
- **No auth.** Role switching is a demo control, not authentication. Server-side permission checks are real but identity is not verified.
- **PRD approval is single-step**; there is no multi-stakeholder sign-off, and config "approval" mutates only the sandbox.
- **Everything is single-process JSON storage.** Fine for a demo, not concurrent-safe at scale.
- **Latency/cost awareness is structural** (no external model calls by default, capped question rounds, bounded tool calls), not measured with real token accounting.

## What I would do next

- Replace the rule planner with a model+tools loop while keeping the same tool contracts and evals as guardrails.
- Add embedding-based memory and semantic duplicate detection.
- Real integrations behind the sandbox interface (GitHub PR, log provider, SQL read replica).
- Background follow-up scheduler and notification channels.
- Langfuse-style tracing plus cost/latency dashboards per conversation.
