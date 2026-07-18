---
name: sdlc
description: Run a feature through the full SDLC cycle using the project subagents — requirements → plan → implementation → QA. Use when the user asks to build a non-trivial feature "through the SDLC", "with the full cycle", or invokes /sdlc <feature description>.
---

# SDLC cycle

Run the feature described in the arguments through these phases **in order**, using the Agent tool
with the named subagent. Each phase's artifact lives in a separate folder and is the next phase's
input. Do not skip phases; do not blend their responsibilities.

| Phase | Subagent | Artifact |
|---|---|---|
| 1. Requirements | `requirements-analyst` | `docs/requirements/<feature>.md` |
| 2. Design | `solution-architect` | `plans/<feature>.md` |
| 3. Implementation | `implementer` | code + Deviations section in the plan |
| 4. QA | `qa-verifier` | `docs/qa/<feature>.md` |

Committing and releasing is not part of this cycle — stop after QA and let the user decide when
and how to commit/release.

Rules:
- Derive one kebab-case `<feature>` slug up front and pass it to every agent so artifacts line up.
- Run agents **synchronously** (`run_in_background: false`) — every phase depends on the previous
  artifact.
- **User gates:** after phase 1, surface any open questions to the user before designing. After
  phase 2, present the plan summary for approval before implementing. Stop and report if QA's
  verdict is "fix first" — loop the defect list back to `implementer` (max 2 loops, then escalate
  to the user).
- Pass paths, not content: each agent reads its own inputs from `docs/` and `plans/`.
- For a trivial change (typo, copy tweak, one-liner), say so and skip the cycle — do it directly.
