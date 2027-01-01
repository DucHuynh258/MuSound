## Agent skills

### Issue tracker

Issues are tracked as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

## Deployment

Production API (`apps/api`) is deployed on **Render** (superseding the earlier Hugging Face Spaces guide in `deploy/DEPLOY_FREE_CLOUD.md`); Web (`apps/web`) remains on static hosting (Cloudflare Pages).

## Ponytail

Apply the `ponytail` skill at `full` level on every coding task (writing, fixing, refactoring, reviewing, choosing dependencies) unless the user changes level (`lite` / `ultra`) or turns it off.

