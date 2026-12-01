# Writing desk: design

Date: 2026-12-01. Status: approved by Joseph (2026-12-01).

## Intent

Harrison (content lead, `newton@konnectedhouse.com`) takes over writing the copy for carousels and quote cards, so Joseph can focus on design. Harrison writes by chatting with Claude Code on his own Windows PC, in his clone of the `konnected-house` repo, with the NotebookLM vaults linked to his own Google account. He needs one place on the studio site to read what Claude wrote, compare versions, approve one, and send it to Joseph's studio without anybody copying and pasting.

The whole pipeline after this change:

1. Harrison asks his Claude for copy (carousel or quote card). He decides how many versions he wants to compare: one, two, three or more.
2. His Claude saves them to the **Writing desk** on the site, signed in as Harrison.
3. Harrison reads them on the desk, drawn as real slides without photos. If something needs changing, he goes back to the chat; Claude updates the same desk item.
4. Harrison approves one version and confirms its date. The site creates the **draft post in the studio**, words already in the slides (carousel slides or the quote card).
5. Joseph designs it (photos, layout, look) and sets it **For review**.
6. Harrison approves the design in his existing review feed (**Ready**).
7. Nate downloads and posts it (**Posted**). Steps 5–7 exist today and do not change.

## Goals

- Claude on Harrison's PC can save, list, read and update desk items **using Harrison's own site login**. No service-account key on his PC and no access to the `konnected-house-studio` repo.
- The desk shows each version the way it will look as slides (text and brand colours, no photos), plus the caption.
- Approving turns the chosen version into a draft post in the right studio automatically.
- Works for both studios (KMP and Unbroken) and both formats (carousel, quote card).
- Works on Harrison's phone and laptop.

## Non-goals

- No chat or AI inside the website (no Claude API). Revisions happen in Claude Code on Harrison's PC.
- No change to Joseph's studio, the review feed or the poster feed beyond what is listed here.
- Reel covers are not part of the desk.
- No fixed number of versions. Harrison tells his Claude how many to write.

## Anti-goals (would make this a failure even if it works)

- Harrison's PC holding a key that can change roles, delete photos or edit Joseph's designs.
- Unapproved copy showing up in Joseph's studio.
- Approving overwriting a post Joseph is already designing.
- The desk's slide preview drawing differently from the studio.

## Constraints

- Firebase free tier: no Cloud Functions, so the copy-to-post step runs in the browser when Harrison clicks Approve, protected by `firestore.rules`.
- Sign-in is email + password (`signInWithEmailAndPassword` in `public/js/kh.js`). The web API key is public by design.
- Rules changes are deployed by Joseph himself: `node tools/kh-admin.mjs rules`.
- Every feed/site change covers both studios (Joseph's standing rule).
- Harrison is on Windows. Whatever runs on his PC must work there with no extra installs beyond `uv` (already installed by the NotebookLM setup guide).
- Copy rules stay as they are in the team memory: Ghanaian English, one story per carousel, guest names from the KMP guest index, exact YouTube titles on watchlist slides, short punchy quotes.

## Approaches considered

- **A. Writing desk (chosen by Joseph).** Separate desk collection and page; approval creates the post. Matches the whole workflow, keeps unapproved copy out of the studio. Most work: new page, rules change, a small CLI.
- **B. Straight to drafts.** Claude writes the chosen version directly into `posts` as a draft. Quick, but no place to compare versions and Joseph sees unfinished copy.
- **C. Hand-off file.** Copy saved as a file in the repo, Joseph's Claude pushes it. No site change, but Joseph is in the middle every time and Harrison gets no preview.

## Data

New collection per studio: `studios/{kmp|unbroken}/desk/{id}`. One document = one piece of content (one carousel or one quote card) with its versions.

```
{
  format: "carousel" | "quote",
  topic: "5 founders who lost millions and bounced back",   // working title shown on the desk
  date: "2026-12-04", day: "thu",        // proposed; Harrison can change it before approving
  label: "",                             // optional pillar-text override, as on posts (usually empty)
  guest: "",                             // optional, as on posts
  versions: [                            // 1..n, in the order Harrison asked for them
    { name: "A", title, caption, slides: [ ...same slide shape as posts... ], note: "why this angle" }
  ],
  status: "writing" | "approved" | "archived",
  chosen: null | index,                  // set on approve
  postId: null | "2026-12-04-thu",       // set on approve
  by: "newton@konnectedhouse.com", createdAt, updatedAt,
  approvedAt, approvedBy
}
```

- Version slides use **exactly the post slide fields** (layout, isCover, font, headline, sub, chip, tag, …) so the studio engine can draw them and approval can copy them as they are. No photo ids.
- Quote card versions have one slide each, in each studio's existing quote shape: KMP uses `chip.name` / `chip.title`; Unbroken uses `sub` ("- Name, title") and `tag`.
- Desk ids: `<date>-<format>-<4 random chars>` (e.g. `2026-12-04-carousel-k3f9`), so several items can exist for the same day.

## Approval: desk → studio

When Harrison clicks **Approve this version** (date confirmed), the page runs one `writeBatch`:

1. **Create** `studios/{s}/posts/{postId}` with: the version's `slides`, `title`, `caption`; the item's `date`, `day`, `label`, `guest`; `format`; `status: "draft"`; `photos: []`; `theme: {}`; `fromDesk: <desk id>`; `copyBy: <email>`; plus the defaults Claude uses today when pushing posts (see `Archive/new-2026-12-01/kmp.json` in the `konnected-house` repo for a real example).
   - `postId` follows the existing convention: carousel `<date>-<day>`, quote card `<date>-<day>-quote`.
2. **Update** the desk item: `status: "approved"`, `chosen`, `postId`, `approvedAt`, `approvedBy`.

**Checking the day is free (Claude's call).** Post ids don't reliably match dates (studio-made posts get a random suffix, and Home moves change only `date`). So before the batch, the page queries the studio's posts for the same `date` and `format`. If one exists, it shows the same choice Home's move dialog uses: **Pick another date** or **Keep both** (team rule is one carousel and one quote card a day, so Pick another date is the default button). The post id is the conventional one if free, otherwise the conventional one plus a 4-character suffix, like studio-made posts. The batch only ever *creates*, so it can never overwrite.

**Starting look (Claude's call).** The new post gets exactly what Joseph gets when he clicks New carousel / New quote card in the studio: the format's start template (for KMP quote cards that includes `qTheme`, `handle`, `hideLabel`, `coverArrow`, `fy`), then his saved look from `presets/{day}` or `presets/quote`, then Claude's words on top. Claude never writes style fields; the CLI rejects them. The desk preview builds the post the same way (through the studio engine), so what Harrison approves is what Joseph opens.

After approval the desk item is locked (read only). Changes after that go through the existing comment flow on the design, as today.

## Rules (`firestore.rules`)

- `desk/{id}`: read and write for `approves()` (admin, lead) only. Designers and others don't see the desk.
- `posts/{id}` create: additionally allow `lead` to **create** a post when `status == "draft"`, `format in ["carousel", "quote"]`, and `fromDesk` is set. Lead still can't update design fields or delete posts.
- Joseph deploys with `node tools/kh-admin.mjs rules`.

## The desk page (`/desk/`)

- Who: lead and admin. The lead is currently sent to `/feed/` from `/` and from the studios (`home.js`, `studio.js`); add a **Writing desk** tab/link in the feed header next to Review, and let `/desk/` load for lead/admin. Admins reach it from the avatar menu.
- Top: studio pills (KMP / Unbroken) and **Writing** / **Approved** tabs, matching the feed's look (Instagram tokens, light/dark).
- Writing list: one card per desk item: topic, format, proposed date, number of versions, last updated.
- Opening an item:
  - Versions side by side on a laptop; on a phone, version tabs (A, B, C…) with swipeable slides.
  - Each version drawn with the studio engine (`/kmp/?engine=1` hidden iframe, same as `feed.js`) with no photos, plus the caption under it and a plain-text toggle for easy reading.
  - A **Copy ID** button and the item id in small text, so Harrison can tell his Claude "change version B of `2026-12-04-carousel-k3f9`".
  - Footer: date picker (pre-filled), pillar, **Approve this version** per version, and **Archive** for an item he drops.
  - **Pillar = `day`, and it travels with the content (Joseph's decision).** In the studios `day` is the pillar *and* the look (colours, Thursday black-and-white, CTA). The content belongs to its pillar, so changing the date never changes the pillar: a Monday "Hard Truths" piece moved to Tuesday stays Hard Truths, with Monday's label and look, exactly like Home's moves (which change only `date`). The desk's pillar dropdown edits `day`, showing pillar names (e.g. "Mon · Hard Truths"); it is only changed on purpose. The post id uses the actual date's weekday. `label` is left alone.
- Live updates: the page subscribes to the desk collection, so when Claude saves a revision it appears without reloading.
- After approving: toast "Sent to the studio" with a link to the post in the feed.

## On Harrison's PC: the desk CLI

A single file in the **`konnected-house`** repo (which Harrison clones), e.g. `tools/desk.py`, standard library only, run with `uv run tools/desk.py …` on Windows or Mac.

- `login`: asks for the site email and password in the terminal (password hidden; Claude never sees it), signs in through Firebase Auth REST (`identitytoolkit … accounts:signInWithPassword` with the public web API key), saves only the **refresh token** to a git-ignored file (`.secrets/desk-login.json`). Later calls swap it for a fresh ID token (`securetoken … /token`).
- `push <studio> <file.json>`: creates or updates a desk item from JSON (one item, versions inside). Prints the id and the desk link.
- `list [studio]`, `get <studio> <id>`: so Claude can read back an item before revising it.
- Writes go through the Firestore REST API as Harrison, so `firestore.rules` apply. The CLI can't write anything the rules don't let the lead write.

## Claude's side (team memory and instructions)

- Update `CLAUDE.md` / team memory in `konnected-house`: Harrison's Claude writes copy and saves it with the desk CLI; how many versions is Harrison's call; each version follows the existing copy rules and the writer → QA agent loop.
- The current memory "Joseph sends copy, I push it as given" (`carousel-archive-and-fresh-start`) is replaced by this flow.
- Add the desk setup steps (login) to the Windows setup guide.

## Left to the builder

- Exact visual layout of the desk within the feed's existing style.
- How a photo-less slide looks in the engine (use the layout's empty-photo state; if it's ugly, a neutral brand-colour fill).
- Error and offline messages, following the feed's toasts.
- Local testing with the existing in-memory Firestore/Auth mock (`fdtest`), extended with the `desk` collection.

## Open decisions for Joseph

- **Date:** proposed: Claude fills the date and pillar from the weekly plan, Harrison can change it on the desk before approving, and Joseph can still move it later on Home. (Earlier open question: who picks the date.)
- **QA loop:** proposed: every version Harrison's Claude writes goes through the writer → QA agents before it reaches the desk.
