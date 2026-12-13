# AI evaluation framework

`npm run eval` runs the agent through the five mandatory scenarios plus RBAC, follow-up and validation checks against deterministic assertions. It resets state before and after, so it is safe to run repeatedly.

Current result: **36/36 checks passed** (Node 26, Windows; zero dependencies).

## Why this shape

The assignment asks how we know the AI makes the right decisions. For this build the measurable contract is:

1. **Routing** — did the request reach the correct resolution path (bug vs feature vs configuration vs duplicate)?
2. **Evidence use** — did the investigation use logs/DB/code and cite a root cause?
3. **Safety** — was a PR avoided when tests failed? Was approval blocked for the wrong role?
4. **Memory** — was related history retrieved? Was prior agreed information preserved through a conflict?
5. **Closure** — did follow-ups and requester validation actually close or reopen work?

Each scenario runs the real agent functions with scripted user turns. Assertions are deterministic, so a regression shows up as a named failing check rather than a vibe.

## Cases

### S1 — Ambiguous bug
Input: *"The collection dashboard is showing incorrect numbers."* plus answers about totals and scope.
Checks: classified bug; investigation reaches `pr_filed`; tests pass; root cause mentions reversed settlements/status filter; ticket `in_review`; historical BUG-104 retrieved.

### S2 — Ambiguous requirement
Input: *"We need AI to improve agent productivity."* plus discovery answers.
Checks: classified feature; PRD v1; approval requested; open questions/assumptions retained; requester approval denied; PM approval creates tickets.

### S3 — Incorrect initial classification
Input: *"The system is not allowing agents to call customers after 7 PM."*
Checks: initially bug; reclassified configuration after investigation; policy evidence present; no PR; admin-only approval; admin approval applies the sandbox change and resolves.

### S4 — Conflicting information
Input: report-download feature → PRD v1 → ops asks to replace it with real-time alerts.
Checks: conflict detected; status blocked; original requirement preserved; no tickets before resolution; requester cannot resolve; PM resolves; PRD v2 with changelog; approval then creates tickets.

### S5 — Failed autonomous resolution
Input: WhatsApp reminders not delivered.
Checks: classified bug; two failed fix attempts recorded; no PR; escalated; external blocker (DLT/template/fallback) identified.

### Follow-up and validation
Checks: first follow-up cycle pings the reviewer; second moves the ticket to `awaiting_validation`; requester reply "fixed" closes conversation and ticket.

## Output

```
=== TriageAI evaluation ===

PASS  S1 · classified as bug
...
36/36 checks passed, 0 failed
```

Exit code is non-zero on failure, so it can gate a commit or deploy.

## Known gaps in evaluation

- Assertions are rule-based and scenario-specific; they verify the intended paths, not open-ended response quality.
- No LLM-as-judge or human rubric yet, because the default engine is deterministic and narrative variation is minimal.
- Cost/latency are not asserted. Tool-call counts and capped question rounds are the current guardrails.
- Scripted user turns mean conversational drift and adversarial prompting are not covered beyond the negative RBAC checks.

## Next steps for a stronger eval

1. Add unseen paraphrases per scenario and score routing accuracy across them.
2. Add adversarial/injected-failure cases (contradictory evidence, tool timeout, duplicate ticket race).
3. Track question redundancy: fraction of asked slots already answered.
4. Measure tool calls, wall-clock latency and (when an LLM is enabled) token cost per conversation.
5. Add a human review rubric for PRD quality and investigation usefulness.
