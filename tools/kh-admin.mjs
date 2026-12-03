#!/usr/bin/env node
// Admin tasks run from this Mac with the Firebase service-account key (never committed).
//
//   node tools/kh-admin.mjs rules                         deploy firestore.rules
//   node tools/kh-admin.mjs member <email> <role> [name]  add or change someone without an invite email
//   node tools/kh-admin.mjs push <studio> <posts.json>    upsert posts ({id: post, ...}) into a studio
//   node tools/kh-admin.mjs upload <studio> <file> [id]   add one photo; prints its id
//   node tools/kh-admin.mjs import <studio> <posts.json> [photo dir]   photos (named <id>.<ext>) + posts
//   node tools/kh-admin.mjs pull <studio> [out.json]      export a studio's posts
//
// The Content hub (/desk/): every new carousel and quote card goes there first; Joseph or the content
// lead approves it on the site, and that makes the studio draft. The content heads use these instead
// of `push`, with the same copy file and the same checks as tools/desk.py (house repo):
//   node tools/kh-admin.mjs desk <studio> <copy.json> [--by <name>]   add (or update, same "id") a hub item
//   node tools/kh-admin.mjs desk-get <studio> <id> [out.json]         one item, to revise it, then `desk` it back
//   node tools/kh-admin.mjs desk-list [studio] [--all]                what's waiting on the hub
//
// Key: $KH_SA_KEY, or ../.secrets/firebase-admin.json next to the repo.
import admin from "firebase-admin";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(here);
const keyPath = process.env.KH_SA_KEY || path.join(repo, "..", ".secrets", "firebase-admin.json");
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(fs.readFileSync(keyPath, "utf8"))) });
const db = admin.firestore();

const STUDIOS = ["kmp", "unbroken"];
const ROLES = ["admin", "lead", "designer", "smm", "poster", "contributor", "viewer"];
const CHUNK = 900 * 1024;
const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

function studioArg(s) { if (!STUDIOS.includes(s)) die(`studio must be one of ${STUDIOS.join(", ")}`); return s; }
function die(m) { console.error(m); process.exit(1); }

export async function uploadAsset(studio, file, id, by = "claude-code") {
  const buf = fs.readFileSync(file);
  id = id || crypto.randomUUID().replace(/-/g, "");
  const base = db.collection("studios").doc(studio).collection("assets").doc(id);
  const n = Math.ceil(buf.length / CHUNK);
  for (let i = 0; i < n; i++) await base.collection("chunks").doc(String(i)).set({ d: buf.subarray(i * CHUNK, (i + 1) * CHUNK) });
  await base.set({ name: path.basename(file), type: TYPES[path.extname(file).toLowerCase()] || "image/jpeg", size: buf.length, chunks: n, by, createdAt: Date.now() });
  return id;
}

export async function pushPosts(studio, posts) {
  const col = db.collection("studios").doc(studio).collection("posts");
  let n = 0;
  for (const [id, p] of Object.entries(posts)) {
    const data = JSON.parse(JSON.stringify(p));
    delete data.id;
    data.updatedAt = Date.now();
    await col.doc(id).set(data);
    n++;
  }
  return n;
}

/* ---------- the Content hub ---------- */
const SITE = process.env.KH_SITE || "https://kh-design-studio.vercel.app";
const DESK_PY = path.join(repo, "..", "tools", "desk.py");
const hubUrl = (studio, id) => `${SITE}/desk/#${studio}` + (id ? "/" + encodeURIComponent(id) : "");
// The same checks as desk.py (it is the one source of the rules): returns a list of problems.
export function checkCopy(file) {
  if (!fs.existsSync(DESK_PY)) die(`Can't find ${DESK_PY} (the copy checker in the konnected-house repo).`);
  const r = spawnSync("python3", [DESK_PY, "check", file], { encoding: "utf8" });
  if (r.error) die(`Couldn't run python3 for the copy check: ${r.error.message}`);
  if (r.status === 0) return [];
  const out = (r.stdout + r.stderr).trim();
  return out.split("\n").map(l => l.replace(/^\s*- /, "").trim()).filter(l => l && l !== "Not ready:");
}
// Writes one hub item in the shape desk.py writes. Never over an approved item, and never over a newer
// edit: an update must carry the updatedAt it was fetched with (desk-get), like desk.py push.
export async function putOnHub(studio, item, by, store = db) {
  item = JSON.parse(JSON.stringify(item));
  delete item.studio;
  let id = item.id; delete item.id;
  const seen = item.updatedAt; delete item.updatedAt;
  const col = store.collection("studios").doc(studio).collection("desk"), given = !!id;
  if (!id) id = `${item.date}-${item.format}-` + Array.from({ length: 4 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[crypto.randomInt(36)]).join("");
  const ref = col.doc(id);
  return store.runTransaction(async tx => {
    const snap = await tx.get(ref), old = snap.exists ? snap.data() : null;
    if (given && !old) throw new Error(`No hub item "${id}" in ${studio}. Leave "id" and "updatedAt" out to add a new one.`);
    if (!given && old) throw new Error(`New item id "${id}" is taken; run it again.`);
    if (old && seen !== old.updatedAt) {
      const who = old.updatedBy || old.by || "someone";
      throw new Error(`"${id}" changed on the hub since this file was fetched (last saved by ${who}). Fetch it again with: node tools/kh-admin.mjs desk-get ${studio} ${id} <file.json>, make the change in that file, then desk it again.`);
    }
    if (old && old.status === "approved")
      throw new Error(`"${id}" was already approved and sent to the studio. Changes now go through comments on the design, or put it on the hub as a new item without "id".`);
    const now = Date.now();
    const data = { label: "", guest: "", ...item, status: "writing", by: (old && old.by) || by,
      createdAt: (old && old.createdAt) || now, updatedAt: now, updatedBy: by };
    tx.set(ref, data);
    return { id, updated: !!old, data };
  });
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "rules") {
  const src = fs.readFileSync(path.join(repo, "firestore.rules"), "utf8");
  const r = await admin.securityRules().releaseFirestoreRulesetFromSource(src);
  console.log("rules deployed:", r.name);
} else if (cmd === "member") {
  const [emailRaw, role, ...name] = args;
  const email = String(emailRaw || "").trim().toLowerCase();
  if (!email || !ROLES.includes(role)) die(`usage: member <email> <${ROLES.join("|")}> [name]`);
  try { await admin.auth().getUserByEmail(email); }
  catch (e) { await admin.auth().createUser({ email }); console.log("created login for", email, "(no password yet: use “First time here?” on the sign-in page)"); }
  await db.collection("members").doc(email).set({ role, name: name.join(" ") || email.split("@")[0], addedBy: "claude-code", addedAt: Date.now() }, { merge: true });
  console.log(`${email} → ${role}`);
} else if (cmd === "push") {
  const [studio, file] = args;
  const n = await pushPosts(studioArg(studio), JSON.parse(fs.readFileSync(file, "utf8")));
  console.log(`pushed ${n} post(s) to ${studio}`);
} else if (cmd === "upload") {
  const [studio, file, id] = args;
  console.log(await uploadAsset(studioArg(studio), file, id));
} else if (cmd === "import") {
  // Photos named <id>.<ext> keep their id, so posts that already point at them still work.
  const [studio, postsFile, photoDir] = args;
  studioArg(studio);
  if (photoDir) for (const f of fs.readdirSync(photoDir).filter(f => TYPES[path.extname(f).toLowerCase()])) {
    const id = path.basename(f, path.extname(f));
    await uploadAsset(studio, path.join(photoDir, f), id, "import");
    console.log("photo", id);
  }
  console.log(`pushed ${await pushPosts(studio, JSON.parse(fs.readFileSync(postsFile, "utf8")))} post(s) to ${studio}`);
} else if (cmd === "pull") {
  const [studio, out] = args;
  const snap = await db.collection("studios").doc(studioArg(studio)).collection("posts").get();
  const posts = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
  const json = JSON.stringify(posts, null, 2);
  if (out) { fs.writeFileSync(out, json); console.log(`wrote ${snap.size} post(s) to ${out}`); } else console.log(json);
} else if (cmd === "desk") {
  const [studio, file, ...rest] = args;
  studioArg(studio);
  if (!file) die("usage: desk <kmp|unbroken> <copy.json> [--by <name>]");
  const bi = rest.indexOf("--by"), by = bi >= 0 && rest[bi + 1] ? rest[bi + 1] : `${studio}-content-head`;
  const problems = checkCopy(file);
  if (problems.length) die("The copy file isn't ready:\n  - " + problems.join("\n  - "));
  const item = JSON.parse(fs.readFileSync(file, "utf8"));
  if (item.id && item.updatedAt === undefined) die(`"${item.id}" has no updatedAt. Start from: node tools/kh-admin.mjs desk-get ${studio} ${item.id} <file.json>`);
  try {
    const r = await putOnHub(studio, item, by), n = (item.versions || []).length;
    console.log(`${r.updated ? "Updated" : "Added"} "${item.topic}" (${n} version${n === 1 ? "" : "s"}) on the ${studio.toUpperCase()} Content hub, by ${by}.`);
    console.log(`ID:   ${r.id}`);
    console.log(`Open: ${hubUrl(studio, r.id)}`);
  } catch (e) { die(e.message); }
} else if (cmd === "desk-get") {
  const [studio, id, out] = args;
  studioArg(studio); if (!id) die("usage: desk-get <kmp|unbroken> <id> [out.json]");
  const snap = await db.collection("studios").doc(studio).collection("desk").doc(id).get();
  if (!snap.exists) die(`No hub item "${id}" in ${studio}.`);
  const x = { id, ...snap.data() };
  // updatedAt stays: desk uses it to make sure nobody changed the item in between
  for (const k of ["status", "chosen", "postId", "by", "createdAt", "updatedBy", "approvedAt", "approvedBy"]) delete x[k];
  const text = JSON.stringify(x, null, 2);
  if (out) { fs.writeFileSync(out, text + "\n"); console.log(`Saved to ${out}. Edit it, then: node tools/kh-admin.mjs desk ${studio} ${out}`); }
  else console.log(text);
} else if (cmd === "desk-list") {
  const all = args.includes("--all"), which = args.filter(a => STUDIOS.includes(a));
  for (const st of which.length ? which : STUDIOS) {
    const snap = await db.collection("studios").doc(st).collection("desk").get();
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => all || (x.status || "writing") === "writing")
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || a.id.localeCompare(b.id));
    console.log(`${st.toUpperCase()} Content hub: ${rows.length} item${rows.length === 1 ? "" : "s"}${all ? "" : " waiting"}`);
    for (const x of rows) console.log(`  ${x.id}  ${x.date || ""}  ${x.format || ""}  ${(x.versions || []).length}v  ${x.topic || ""}  by ${x.by || "?"}${all ? `  [${x.status || "writing"}]` : ""}`);
  }
} else if (cmd) {
  die(`unknown command ${cmd}`);
}
if (cmd) process.exit(0);
