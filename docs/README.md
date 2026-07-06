# docs/

SDLC artifacts, one file per feature (same kebab-case slug across folders):

- `requirements/` — requirements docs written by the `requirements-analyst` subagent (phase 1)
- `qa/` — QA verification reports written by the `qa-verifier` subagent (phase 4)

Implementation plans live separately in `plans/` at the repo root (phase 2).
Run the whole cycle with the `/sdlc` skill.
