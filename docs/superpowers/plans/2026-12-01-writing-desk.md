# Writing desk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harrison's Claude saves copy (1..n versions) to a Writing desk on the site; Harrison approves one and the site creates the draft post in the studio.

**Architecture:** New Firestore collection `studios/{s}/desk`. A new page `/desk/` (vanilla JS module, same patterns as `feed.js`) draws versions with the studio engine in a hidden iframe, and on approve builds the post through a new engine method so it starts exactly like a studio "New" post. A standard-library Python CLI in the `konnected-house` repo signs in as the user via Firebase Auth REST and writes desk items via Firestore REST.

**Tech Stack:** Firebase JS SDK 12.19.0 (gstatic imports), Firestore rules v2, Python 3.11+ stdlib, `tools/port.py` string patches.

**Spec:** `docs/superpowers/specs/2026-12-01-writing-desk-design.md`

## Global Constraints

- Every change covers both studios (kmp, unbroken).
- Never change the artwork: the engine method only assembles post data; drawing code is untouched.
- Claude writes only words: allowed slide keys `layout, isCover, tag, headline, sub, chip, chip1, tag2, text2, num, badge`.
- Pillar = `day`, chosen on purpose; changing the date never changes `day` (Joseph, 2026-12-01).
- Approval only ever *creates* a post (`status: "draft"`, `fromDesk`, `copyBy`).
- No secrets in either repo; the CLI keeps only a refresh token in `.secrets/desk-login.json` (git-ignored).
- The working tree has other sessions' uncommitted feed/Unbroken changes: commit only this plan's files, never theirs.

## Review Focus

- A date that already has a post of the same format (under any id) → Pick another date / Keep both, never overwrite.
- A desk item revised by Claude while Harrison has it open → the page updates live; Approve uses the latest version.
- A version with zero slides or unknown layout → shown as "No slides yet", Approve disabled.
- Engine iframe slow or failing → text view still works; Approve still works (draft built from engine once loaded; button waits).
- Phone width (375 px) → versions as tabs, no horizontal page scroll.

---

### Task 1: Rules
**Files:** Modify `firestore.rules`
- [ ] Add `match /desk/{id} { allow read, write: if approves(); }` inside `studios/{studio}`.
- [ ] Posts create: also allow `member() && role() == 'lead' && stOf(request.resource.data) == 'draft' && fmt(request.resource.data) in ['carousel','quote'] && request.resource.data.fromDesk is string`.
- [ ] Mirror in `public/js/kh.js`: `can.desk = role => APPROVERS.includes(role)`.

### Task 2: Engine `draft`
**Files:** Modify `tools/port.py` (engine block), regenerate `public/kmp/index.html`, `public/unbroken/index.html`
- **Produces:** `__studio.engine.draft(item: {format, day, date, label, guest}, version: {title, caption, slides}) -> post data` (normalized, no id), `__studio.engine.pillars -> [{key, short, pillar}]`.
- [ ] Build like the studio's New form: quote → `templateFor(day,"quote")[0]` merged with each copy slide's word keys; carousel → `S(words)`; then `state.presets[format==="carousel"?day:format]` look; `showCounter: format==="carousel" && day==="sun"`; title defaults to `"<pillar> · <date>"`.
- [ ] Verify in the browser: engine.draft output draws via `engine.slide`.

### Task 3: Desk page
**Files:** Create `public/desk/index.html`, `public/js/desk.js`, `public/css/desk.css`; modify `public/js/feed.js` (Writing desk link for lead/admin)
- [ ] Writing / Approved tabs per studio; item view with versions (columns ≥ 900 px, tabs below), slide images from the engine, caption, plain-text toggle, Copy ID, date + pillar controls saved to the item, Approve with the clash check and one `writeBatch` (create post + update item), Drop (status archived).
- [ ] Verify with the local mock as `harrison@test`: screenshots of list, item (laptop + phone), clash dialog, approved state, and the new draft in the studio as `joseph@test`.

### Task 4: Desk CLI
**Files:** Create `KONNECTED HOUSE/tools/desk.py`; modify `KONNECTED HOUSE/.gitignore` (already ignores `.secrets/`)
- **Produces:** `login`, `push <studio> <file.json>`, `list [studio]`, `get <studio> <id>`, `logout`.
- [ ] `push` validates: format, day key, ≥1 version, each with ≥1 slide, only word keys (reject others with a message naming them); sets `by`, `createdAt`/`updatedAt`, `status:"writing"`; new id `<date>-<format>-<4 chars>` unless the JSON has `id`.
- [ ] Verify offline: `python3 tools/desk.py check <file.json>` validation passes/fails as expected.

### Task 5: Team docs
**Files:** `KONNECTED HOUSE/CLAUDE.md`, `.claude/memory/` (+ local memory), `NotebookLM MCP Setup (Windows).md` (desk login step), new `.claude/memory/writing-desk.md`; replace the "Joseph sends copy" rule.
