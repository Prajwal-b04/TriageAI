# Decision log

Decisions made while building, including options considered and rejected.

## D1. Deterministic planner instead of LLM-first orchestration
**Considered:** LangGraph/OpenAI agents with tool calling; a hosted agent framework; a deterministic planner with an optional LLM narrative layer.
**Chosen:** deterministic planner, optional LLM polish.
**Why:** the evaluation will include unseen inputs and injected failures, and a live demo cannot depend on an API key, network or a model's mood. A deterministic tool loop makes every decision inspectable and the five scenarios reproducible. The trade-off is generalisation — documented as a limitation, with the tool contracts and eval harness ready to sit behind a real model loop.
**Rejected:** a framework-heavy stack, because the assignment explicitly cares about problem solving rather than framework count and it would have added install/runtime risk for no demo benefit.

## D2. Zero dependencies, JSON persistence
**Considered:** Next.js + Prisma/Postgres, Express + SQLite, plain Node + JSON file.
**Chosen:** plain Node `http` + atomically-written JSON.
**Why:** no install step, runs offline on any Node 18 machine, state is human-readable for debugging and audit. Concurrency and scale are not the point of this build; the store is behind a small module so it can be swapped.
**Rejected:** SQLite native bindings (Windows build friction) and Postgres (setup burden for a reviewer).

## D3. Sandbox rather than mock-only text
**Considered:** agent narrating fake investigations; real integrations to a sample app.
**Chosen:** a reproducible simulated product (`src/sandbox.js`) with logs, transaction rows, config, source files and test results, plus explicit tool calls.
**Why:** the assignment asks for a sandbox for demonstrating bug investigation. Fixtures let the same evidence be shown in the UI tool trace, root cause and PR, and let tests genuinely fail in scenario 5.
**Rejected:** wiring real log/DB/GitHub services — credentials and safety make it unsuitable for a shared demo.

## D4. Rule-based question selection with slot memory
**Considered:** fixed questionnaire; free-form LLM questions; per-area question banks filtered by captured slots.
**Chosen:** per-area banks, only unanswered slots, max two rounds, assumptions recorded when skipped.
**Why:** demonstrates non-redundant, contextual follow-ups while staying predictable. The structured slots make "remember previous responses" and "know when enough is collected" testable.
**Known cost:** questions are tailored to six seeded domains; a truly novel request falls back to generic questions and then escalation.

## D5. Reclassify on evidence, not just on keywords
**Considered:** classify once up front; classify every turn; allow investigation findings to override.
**Chosen:** every turn recomputes, but the area anchor stays stable; an investigation can explicitly reclassify (calling-hours scenario).
**Why:** satisfies "capable of revisiting its decision when new information becomes available" and "explain its classification". Separating request type from area prevented later words like "payment"/"call" from moving a WhatsApp bug into the collections investigation.

## D6. Conflicts are preserved, never overwritten
**Considered:** latest message wins; ask immediately and discard the new input; store both statements with explicit resolution.
**Chosen:** store a conflict record with previous/incoming text, block the workflow, require PM/admin resolution, bump PRD version and keep the superseded position in the changelog.
**Why:** direct requirement of scenario 4. Silent overwrites destroy the auditability the assignment asks for.

## D7. Escalate when validation fails instead of looping on fixes
**Considered:** unlimited retries; silent ticket creation; two attempts then escalation with evidence.
**Chosen:** two concrete attempts, explicit assumption revision between them, then escalation with attempt logs and the external blocker.
**Why:** demonstrates failure handling and avoids the "ticket as default" anti-pattern while not burning credibility on speculative PRs. The WhatsApp path distinguishes code-fixable problems from provider/DLT dependencies.

## D8. Human approval gates on irreversible actions
**Considered:** auto-approve PRD changes; auto-apply config; approval only for config.
**Chosen:** PRD approval and compliance changes both require roles (`product_manager` / `admin`); PR creation is allowed as it is reviewable and non-production.
**Why:** assignment states the AI must not make unauthorised production changes. Approval, rejection and the actor are audited.

## D9. RBAC enforced server-side, demo role switching in UI
**Considered:** full login/session auth; header-only role; server-side permission checks with a selector for demonstration.
**Chosen:** permissions enforced in the API/agent, with an unauthenticated role selector for the demo.
**Why:** proves the access-control behaviour (including 403s) without spending the build on auth. The limitation is explicit: identity is not verified.

## D10. Minimal UI, state inspector as the primary proof
**Considered:** polished dashboard; chat-only interface.
**Chosen:** chat plus a live inspector for classification, slots, investigations, PRD, tickets and audit.
**Why:** evaluators need to see *why* the agent acted, not just the conversation. Styling stays deliberately modest so attention stays on decisions and evidence.
