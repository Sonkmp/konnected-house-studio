// The Content hub (formerly the Writing desk; the URL stays /desk/). Every new carousel and quote card
// lands here first: Claude on the content lead's computer (tools/desk.py in the konnected-house repo)
// and the content heads on Joseph's Mac (tools/kh-admin.mjs desk) save copy here, one or more versions
// each. Joseph (admin) and the content lead read the versions drawn as slides, copy the words, and
// approving one creates the draft post in the studio for the designer, already holding the words.
// Nothing reaches the studio as a design draft before it's approved here.
// Slides are drawn by the studio page in a hidden frame (studio.js ?engine=1), and the post is built
// there too (engine.draft: start template, then the saved look), so what's approved here is exactly
// what the designer opens.
import { db, requireMember, can, STUDIOS, ROLES, esc, initialsOf, logOut } from "./kh.js";
import {
  collection, query, where, onSnapshot, doc, getDoc, getDocs, updateDoc, writeBatch
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { timeAgo } from "./comments.js";
import { slideText, bySlide, copy as copyClip } from "./copytext.js";

const $ = q => document.querySelector(q);
const s = await requireMember();
if (!can.desk(s.role)) { location.replace("/"); await new Promise(() => {}); }

const keep = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* per-browser convenience only */ } }
};

const SHORT = { kmp: "KMP", unbroken: "Unbroken" };
const INK = { kmp: "#0A0D24", unbroken: "#FFFFFF" };
const FMT_ONE = { carousel: "Carousel", quote: "Quote card" };
const markOf = k => `/brand/${k}-mark.png`;
const LETTER = i => String.fromCharCode(65 + i);
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = iso(new Date());
const WEEKDAY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekdayOf = d => WEEKDAY[new Date(d + "T12:00:00").getDay()];
const dateLabel = d => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "No date";
// Claude's light markup: *word* and **word** are highlights, ==word== a boxed word
const rich = t => esc(t).replace(/==(.+?)==/g, "<mark>$1</mark>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>").replace(/\n/g, "<br>");

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  back: svg('<path d="M14.5 6l-6 6 6 6"/>'),
  prev: svg('<path d="M14.5 6l-6 6 6 6"/>'),
  next: svg('<path d="M9.5 6l6 6-6 6"/>'),
  chev: svg('<path d="M9.5 6l6 6-6 6"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>'),
  text: svg('<path d="M5 6h14M5 11h14M5 16h9"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  send: svg('<path d="M22 3L9.2 10.1M22 3l-7.3 18-3.5-8.9L2 8.7z"/>')
};

/* ---------- where we are: #kmp, #unbroken, #all (both studios' lists), #kmp/<hub id> ---------- */
// scope = the list being looked at (one studio or both); studio = the studio of the open item
const savedScope = keep.get("dk.scope") || keep.get("dk.studio");
let scope = savedScope === "all" || STUDIOS[savedScope] ? savedScope : "kmp";
let studio = scope === "all" ? "kmp" : scope, openId = null;
function readHash() {
  const m = location.hash.match(/^#(kmp|unbroken|all)(?:\/(.+))?$/);
  const at = m ? m[1] : scope;
  openId = m && m[2] && at !== "all" ? decodeURIComponent(m[2]) : null;
  if (openId) { studio = at; if (scope !== "all") scope = at; }
  else { scope = at; if (at !== "all") studio = at; }
}
readHash();
const TABS = [["writing", "Waiting"], ["approved", "Approved"], ["archived", "Dropped"]];
let tab = TABS.some(([t]) => t === keep.get("dk.tab")) ? keep.get("dk.tab") : "writing";
let who = keep.get("dk.who") || "";   // "" = everyone; else a writer (an email, or a content head's name)
const vOpen = new Map();      // hub id -> version shown
let order = keep.get("dk.order") === "new" ? "new" : "date";   // waiting copy: soonest post date, or newest first
const slideAt = new Map();    // "<id>/<version>" -> slide index
// Editing the words by hand (no Claude needed for small fixes): {k, id, vi, v: working copy, base: JSON of
// the version when editing began}. While it's open, live updates don't rebuild the form under his cursor.
let editing = null;

/* ---------- data ---------- */
const items = { kmp: new Map(), unbroken: new Map() };
const loaded = { kmp: false, unbroken: false };
let denied = false;
for (const k of Object.keys(STUDIOS)) {
  onSnapshot(collection(db, "studios", k, "desk"), snap => {
    items[k] = new Map(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]));
    loaded[k] = true; render();
  }, err => { denied = err && err.code === "permission-denied"; loaded[k] = true; render(); });
}
const scopeKeys = sc => sc === "all" ? Object.keys(STUDIOS) : [sc];
const isLoaded = sc => scopeKeys(sc).every(k => loaded[k]);
// the list for one studio or both: waiting copy by post date (soonest first), the rest newest first
const rowsOf = (sc, st) => scopeKeys(sc).flatMap(k => [...items[k].values()].filter(x => (x.status || "writing") === st).map(it => ({ k, it })))
  .sort(st === "writing" && order === "new" ? (a, b) => (b.it.updatedAt || b.it.createdAt || 0) - (a.it.updatedAt || a.it.createdAt || 0)
    : st === "writing" ? (a, b) => (a.it.date || "9").localeCompare(b.it.date || "9") || (b.it.updatedAt || 0) - (a.it.updatedAt || 0)
    : st === "approved" ? (a, b) => (b.it.approvedAt || 0) - (a.it.approvedAt || 0)
      : (a, b) => (b.it.updatedAt || 0) - (a.it.updatedAt || 0));
const listOf = (k, st) => rowsOf(k, st).map(r => r.it);
const versionsOf = it => Array.isArray(it.versions) ? it.versions : [];

/* ---------- who wrote it ---------- */
// by = the writer's email (desk.py, the site) or a content head's name (kh-admin.mjs desk on Joseph's Mac)
const names = new Map();
getDocs(collection(db, "members")).then(snap => { snap.docs.forEach(d => names.set(d.id, (d.data() || {}).name || "")); render(); }).catch(() => { /* emails stay as they are */ });
const HEADS = { "kmp-content-head": "KMP content head", "unbroken-content-head": "Unbroken content head" };
function whoName(by) {
  by = String(by || "").trim(); if (!by) return "";
  if (HEADS[by]) return HEADS[by];
  if (names.get(by)) return names.get(by);
  if (by.includes("@")) return by.split("@")[0].replace(/^\w/, c => c.toUpperCase());
  return by.replace(/[-_]+/g, " ").replace(/^\w/, c => c.toUpperCase());
}

/* ---------- the studio engine: builds each version as a post and draws its slides ---------- */
const engines = {}, eng = {};
function engine(k) {
  if (!engines[k]) engines[k] = new Promise((res, rej) => {
    const f = document.createElement("iframe");
    f.className = "fd-engine"; f.tabIndex = -1; f.title = ""; f.setAttribute("aria-hidden", "true");
    f.src = STUDIOS[k].path + "?engine=1";
    const t0 = Date.now();
    const poll = () => {
      const e = f.contentWindow && f.contentWindow.__studio && f.contentWindow.__studio.engine;
      if (e && e.draft) e.loaded.then(() => { eng[k] = e; res(e); render(); });
      else if (Date.now() - t0 > 60000) { delete engines[k]; f.remove(); rej(new Error("engine")); }
      else setTimeout(poll, 150);
    };
    f.addEventListener("load", poll, { once: true });
    document.body.appendChild(f);
  });
  return engines[k];
}
function hash(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = (h * 33 ^ str.charCodeAt(i)) >>> 0; return h.toString(36); }
// only what the slides are drawn from counts, so saving the date alone doesn't redraw
const verKey = (k, it, vi) => `${k}/${it.id}/${vi}@${hash(JSON.stringify([it.format, it.day, it.label, it.guest, versionsOf(it)[vi]]))}`;
const drafts = new Map();
function draftOf(k, it, vi) {
  const e = eng[k]; if (!e) return null;
  const key = verKey(k, it, vi);
  if (!drafts.has(key)) drafts.set(key, e.draft({ format: it.format, day: it.day, date: it.date, label: it.label, guest: it.guest }, versionsOf(it)[vi] || {}));
  return drafts.get(key);
}
const ratioOf = (k, it, vi) => { const e = eng[k], p = draftOf(k, it, vi); try { return e && p ? e.info("desk", p).ratio : 0.75; } catch (err) { return 0.75; } };
const imgs = new Map(), jobs = [];
let pumping = false;
function want(k, it, vi, j, urgent) {
  const key = `${verKey(k, it, vi)}#${j}`;
  if (imgs.has(key)) return key;
  const at = jobs.findIndex(x => x.key === key);
  if (at >= 0) { if (urgent && at > 0) jobs.unshift(jobs.splice(at, 1)[0]); return key; }
  const job = { key, k, id: it.id, vi, j };
  if (urgent) jobs.unshift(job); else jobs.push(job);
  pump(); return key;
}
async function pump() {
  if (pumping) return; pumping = true;
  while (jobs.length) {
    const x = jobs.shift(), it = items[x.k].get(x.id);
    if (!it || `${verKey(x.k, it, x.vi)}#${x.j}` !== x.key) continue;
    try {
      const e = await engine(x.k), p = draftOf(x.k, it, x.vi);
      imgs.set(x.key, URL.createObjectURL(await e.slide("desk", p, x.j, "image/jpeg", 0.88)));
    } catch (err) { imgs.set(x.key, ""); }
    paintImg(x.key);
  }
  pumping = false;
}
function paintImg(key) {
  const url = imgs.get(key);
  document.querySelectorAll("img[data-img]").forEach(im => {
    if (im.dataset.img !== key) return;
    const box = im.closest(".fd-slide, .fd-thb");
    if (url) { im.src = url; box && box.classList.remove("wait"); } else box && box.classList.add("fail");
  });
}
function img(k, it, vi, j, urgent) {
  if (!eng[k]) { engine(k).catch(() => {}); return `<img alt="" data-img="" draggable="false">`; }
  const key = want(k, it, vi, j, urgent), url = imgs.get(key);
  return `<img alt=""${url ? ` src="${url}"` : ""} data-img="${esc(key)}" draggable="false">`;
}

/* ---------- pillars (the studio's days) ---------- */
const pillarsOf = k => (eng[k] && eng[k].pillars) || [];
const pillarName = (k, day, label) => label || (pillarsOf(k).find(p => p.key === day) || {}).pillar || "";

/* ---------- render ---------- */
function render(force) {
  renderTop();
  if (editing && !force && editing.k === studio && editing.id === openId) return;
  const main = $("#dkMain");
  if (denied) { main.innerHTML = `<p class="fd-empty">You don't have access to the Content hub. Ask your admin.</p>`; return; }
  if (openId ? !loaded[studio] : !isLoaded(scope)) { main.innerHTML = `<p class="fd-empty">Loading…</p>`; return; }
  const it = openId && items[studio].get(openId), listView = `list:${scope}:${tab}:${who}:${order}`;
  const y = window.scrollY, same = main.dataset.view === (it ? "item:" + it.id : listView);
  main.innerHTML = it ? itemHTML(it) : openId ? goneHTML() : listHTML();
  main.dataset.view = it ? "item:" + it.id : listView;
  if (same) window.scrollTo(0, y);
  fitStage();
  // back to the slide each strip was on (by slide, since the preview's size can change)
  main.querySelectorAll("[data-track]").forEach(t => { const i = slideAt.get(t.dataset.track) || 0; if (i) t.scrollLeft = i * t.clientWidth; });
  main.querySelectorAll("[data-track]").forEach(t => markWords(t, slideAt.get(t.dataset.track) || 0, false));
}
// On a laptop the item view fills the window: the preview takes the height left under the header.
function fitStage() {
  const g = document.querySelector(".dk-stage"); if (!g) return;
  if (!matchMedia("(min-width: 900px)").matches) { g.style.height = ""; return; }
  const top = g.getBoundingClientRect().top + window.scrollY;
  g.style.height = Math.max(480, Math.min(1100, window.innerHeight - top - 18)) + "px";
}
window.addEventListener("resize", () => { clearTimeout(fitStage.t); fitStage.t = setTimeout(fitStage, 80); });

function renderTop() {
  const on = k => openId ? k === studio : k === scope;
  $("#dkStudios").innerHTML = Object.keys(STUDIOS).map(k => {
    const n = loaded[k] ? listOf(k, "writing").length : 0;
    return `<button type="button" class="fd-st" data-studio="${k}" aria-pressed="${on(k)}" style="--c:${STUDIOS[k].accent};--band:${STUDIOS[k].band};--ci:${INK[k]}">
      <img src="${markOf(k)}" alt=""><span>${SHORT[k]}</span>${n ? `<i class="n" aria-label="${n} waiting">${n}</i>` : ""}</button>`;
  }).join("") + (() => {
    const n = isLoaded("all") ? listOf("all", "writing").length : 0;
    return `<button type="button" class="fd-st dk-both" data-studio="all" aria-pressed="${!openId && scope === "all"}" title="Both studios in one list" style="--c:#8E8E93;--band:#1C1C1E;--ci:#FFFFFF">
      <span>Both</span>${n ? `<i class="n" aria-label="${n} waiting">${n}</i>` : ""}</button>`;
  })();
  const tabs = $("#dkTabs");
  tabs.hidden = !!openId;
  if (!openId) {
    const n = isLoaded(scope) ? listOf(scope, "writing").length : 0;
    tabs.innerHTML = TABS.map(([t, label]) => [t, label, t === "writing" ? n : 0]).map(([t, label, c]) =>
      `<button type="button" role="tab" data-tab="${t}" aria-selected="${t === tab}">${label}${c ? ` <span class="n">${c}</span>` : ""}</button>`).join("");
  }
  const me = $("#dkMe");
  if (!me.dataset.done) {
    me.dataset.done = "1";
    const role = ROLES[s.role] ? ROLES[s.role].label : s.role;
    me.innerHTML = `<button type="button" class="fd-avbtn" id="dkAv" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(s.name)}, ${esc(role)}. Account menu">${esc(initialsOf(s.name))}</button>
      <div class="fd-menu" id="dkMenu" role="menu" hidden>
        <div class="fd-mwho"><b>${esc(s.name)}</b><span>${esc(role)}</span></div>
        <a role="menuitem" href="/feed/">Review feed</a>
        ${s.role !== "lead" ? `<a role="menuitem" href="/">Home and studios</a>` : ""}
        <button type="button" role="menuitem" data-out>Sign out</button>
      </div>`;
  }
}

/* ----- the list: a grid of covers ----- */
function listHTML() {
  const all = rowsOf(scope, tab), show = scope === "all" ? "Konnected Minds or Unbroken" : STUDIOS[scope].show;
  // the writer filter lists whoever wrote something in this list (and keeps the current pick)
  const writers = [...new Set(all.map(r => String(r.it.by || "")).filter(Boolean))];
  if (who && !writers.includes(who)) writers.push(who);
  const list = who ? all.filter(r => r.it.by === who) : all;
  const filters = `<div class="dk-filters">
      ${writers.length > 1 || who ? `<label class="dk-sel"><span>Written by</span>
        <select id="dkWho"><option value="">Everyone</option>${writers.sort((a, b) => whoName(a).localeCompare(whoName(b)))
          .map(w => `<option value="${esc(w)}"${w === who ? " selected" : ""}>${esc(whoName(w))}</option>`).join("")}</select></label>` : ""}
      ${tab === "writing" ? `<label class="dk-sel"><span>Order</span><select id="dkOrder">
        <option value="date"${order === "date" ? " selected" : ""}>Soonest post date</option>
        <option value="new"${order === "new" ? " selected" : ""}>Newest first</option></select></label>` : ""}
      <span class="dk-count">${list.length} item${list.length === 1 ? "" : "s"}${scope === "all" ? " · both studios" : ` · ${esc(SHORT[scope])}`}</span></div>`;
  if (!list.length) return filters + (who ? `<div class="dk-empty"><b>Nothing from ${esc(whoName(who))} here</b><button type="button" class="fd-link" data-who-all>Show everyone's</button></div>`
    : tab === "writing"
    ? `<div class="dk-empty">${IC.pen}<b>Nothing waiting on the hub</b>
        <span>New ${esc(show)} copy lands here first, from the content heads or from Harrison's Claude. For example:</span>
        <q>Write 3 versions of Tuesday's carousel on money mistakes from the vault, and put them on the Content hub.</q></div>`
    : tab === "approved"
      ? `<div class="dk-empty">${IC.send}<b>Nothing approved yet</b><span>Copy you approve goes to the studio as a draft and shows up here.</span></div>`
      : `<div class="dk-empty"><b>Nothing dropped</b><span>Copy you drop waits here, in case you want it back.</span></div>`);
  if (tab !== "writing" || order !== "date") return `${filters}<div class="dk-grid">${list.map(r => card(r.k, r.it)).join("")}</div>`;
  // waiting copy by post date, one row of covers per date
  const groups = [];
  list.forEach(r => { const d = r.it.date || ""; if (!groups.length || groups[groups.length - 1].d !== d) groups.push({ d, rows: [] }); groups[groups.length - 1].rows.push(r); });
  return filters + `<div class="dk-groups">` + groups.map(g => `<section class="dk-group"><h2 class="dk-day">${esc(dateLabel(g.d))}${g.d && g.d < today ? ` <span class="fd-when late">Date passed</span>` : ""}</h2>
    <div class="dk-grid">${g.rows.map(r => card(r.k, r.it)).join("")}</div></section>`).join("") + `</div>`;
}
function card(k, it) {
  const vs = versionsOf(it), approved = it.status === "approved", archived = it.status === "archived", vi = approved ? it.chosen || 0 : 0;
  const thumb = vs.length && (vs[vi].slides || []).length ? `<span class="fd-thb dk-cthb wait" style="aspect-ratio:${ratioOf(k, it, vi)}">${img(k, it, vi, 0)}</span>` : `<span class="fd-thb dk-cthb none" style="aspect-ratio:.75"></span>`;
  const n = vs.length, slides = vs[vi] ? (vs[vi].slides || []).length : 0;
  const state = approved ? `<i class="dk-st ok">${IC.check}Approved</i>` : archived ? `<i class="dk-st off">Dropped</i>` : `<i class="dk-st wait">Waiting</i>`;
  return `<a class="dk-card" href="#${k}/${encodeURIComponent(it.id)}">
    <span class="dk-cimg">${thumb}${state}${n > 1 ? `<i class="dk-nv">${n} versions</i>` : ""}</span>
    <span class="dk-cbody">
      <b>${esc(it.topic || (vs[0] && vs[0].title) || "Untitled")}</b>
      <span class="dk-cmeta"><i class="dk-stp" style="--c:${STUDIOS[k].accent}">${SHORT[k]}</i>${esc(FMT_ONE[it.format] || "Carousel")}${it.format === "quote" ? "" : ` · ${slides} slide${slides === 1 ? "" : "s"}`} · ${esc(dateLabel(it.date))}</span>
      <span class="dk-cby">${it.by ? `By ${esc(whoName(it.by))} · ` : ""}${approved ? `approved${it.approvedBy ? ` by ${esc(whoName(it.approvedBy))}` : ""} ${esc(timeAgo(it.approvedAt))}` : `updated ${esc(timeAgo(it.updatedAt || it.createdAt))}`}</span>
    </span>
  </a>`;
}
function goneHTML() {
  return `<div class="dk-empty"><b>This copy isn't on the hub any more</b><span>Claude may have replaced it, or it was dropped.</span><a class="fd-link" href="#${scope}">Back to the Content hub</a></div>`;
}

/* ----- one piece of copy: the slides big on the left, every word on the right ----- */
function itemHTML(it) {
  const k = studio, vs = versionsOf(it), approved = it.status === "approved", archived = it.status === "archived";
  const locked = approved || archived, on = Math.min(vOpen.has(it.id) ? vOpen.get(it.id) : (approved ? it.chosen || 0 : 0), Math.max(0, vs.length - 1));
  const pills = pillarsOf(k);
  const pillarCtl = pills.length
    ? `<select id="dkDay" ${locked ? "disabled" : ""}>${pills.map(p => `<option value="${p.key}"${p.key === it.day ? " selected" : ""}>${esc(p.short)} · ${esc(p.pillar)}</option>`).join("")}</select>`
    : `<select id="dkDay" disabled><option>${esc(pillarName(k, it.day, it.label) || it.day || "")}</option></select>`;
  const ed = editing && editing.k === k && editing.id === it.id;
  return `<article class="dk-item" data-id="${esc(it.id)}">
    <div class="dk-head">
      <div class="dk-htitle">
        <a class="dk-back" href="#${scope}">${IC.back}<span>Content hub</span></a>
        <h1>${esc(it.topic || (vs[0] && vs[0].title) || "Untitled")}</h1>
        <p class="dk-meta"><i class="dk-stp" style="--c:${STUDIOS[k].accent}">${SHORT[k]}</i>${esc(FMT_ONE[it.format] || "Carousel")} · ${vs.length} version${vs.length === 1 ? "" : "s"}${it.by ? ` · by <b>${esc(whoName(it.by))}</b>` : ""} · updated ${esc(timeAgo(it.updatedAt || it.createdAt))}${it.updatedBy && it.updatedBy !== it.by ? ` by ${esc(whoName(it.updatedBy))}` : ""}</p>
      </div>
      <div class="dk-plan">
        <label class="dk-f"><span>Post date</span><input type="date" id="dkDate" value="${esc(it.date || "")}" ${locked ? "disabled" : ""}></label>
        <label class="dk-f"><span>Pillar (internal)</span>${pillarCtl}</label>
        <div class="dk-f dk-idf"><span>Ask Claude about it</span><button type="button" class="dk-id" data-copyid title="Copy this ID, then paste it to Claude with what to change">${IC.copy}<code>${esc(it.id)}</code></button></div>
      </div>
    </div>
    ${approved ? `<p class="dk-done">${IC.check}<span>Version ${LETTER(it.chosen || 0)} went to the studio ${esc(timeAgo(it.approvedAt))}${it.approvedBy ? ` (approved by ${esc(whoName(it.approvedBy))})` : ""} for ${esc(dateLabel(it.date))}. Changes now go through comments on the design.</span></p>` : ""}
    ${archived ? `<p class="dk-done off"><span>This copy was dropped.</span> <button type="button" class="fd-link" data-restore>Put it back on the hub</button></p>` : ""}
    ${!vs.length ? `<p class="fd-empty">No versions yet. Ask Claude to write some.</p>`
      : ed ? `<div class="dk-versions">${version(k, it, vs[editing.vi], editing.vi, on, locked)}</div>` : stage(k, it, vs, on, locked)}
    <div class="dk-foot">
      ${locked ? "" : `<p class="dk-hint">The pillar stays with the content when you change the date. To change a version, tell Claude what to change and paste the ID.</p>
      <p class="dk-drop"><button type="button" class="fd-link danger" data-drop>Drop this copy</button></p>`}
    </div>
  </article>`;
}
// what a slide says, as text: its role, the words with highlights marked, options, guest
function wordsHTML(it, sl) {
  const L = sl.layout || "photo";
  const chip = c => c && (c.name || c.title) ? `<span class="dk-chip">${esc(c.name || "")}${c.title ? `, ${esc(c.title)}` : ""}</span>` : "";
  const opts = String(sl.opts || "").split("\n").map(x => x.trim()).filter(Boolean);
  const optList = L === "trivia" && opts.length ? (sl.mc === "score"
    ? `<ul class="dk-opts score">${opts.map(o => `<li>${rich(o)}</li>`).join("")}</ul>`
    : `<ol class="dk-opts">${opts.map((o, x) => `<li${sl.ans === "ABCD"[x] ? ' class="ok" title="Right answer"' : ""}><b>${"ABCD"[x]}</b>${rich(o)}</li>`).join("")}</ol>`) : "";
  const ab = L === "quiz" && (sl.optA || sl.optB) ? `<p class="dk-sb">Options: ${esc(sl.optA || "True")} / ${esc(sl.optB || "False")}</p>` : "";
  // a chat reads as its messages, one per line, the speaker in bold
  const head = L === "chat" && sl.headline ? `<div class="dk-chat">${String(sl.headline).split("\n").filter(x => x.trim()).map(line => {
    const m = line.match(/^([^:]{1,24}):\s*(.*)$/); return `<p>${m ? `<b>${esc(m[1])}</b> ${rich(m[2])}` : rich(line)}</p>`; }).join("")}</div>`
    : sl.headline ? `<p class="dk-hl">${rich(sl.headline)}</p>` : "";
  const series = L === "trivia" && sl.mc === "title";
  return `${sl.badge || sl.tag || (series && sl.tag2) ? `<div class="dk-tags">${sl.badge ? `<span class="dk-tag pill">${esc(sl.badge)}</span>` : ""}${sl.tag ? `<span class="dk-tag">${esc(sl.tag)}</span>` : ""}${series && sl.tag2 ? `<span class="dk-tag">${esc(sl.tag2)}</span>` : ""}</div>` : ""}
    ${head}${optList}${ab}${sl.sub ? `<p class="dk-sb">${rich(sl.sub)}</p>` : ""}
    ${chip(sl.chip1)}${(sl.tag2 && !series) || sl.text2 ? `<div class="dk-two">${sl.tag2 && !series ? `<span class="dk-tag">${esc(sl.tag2)}</span>` : ""}${sl.text2 ? `<p class="dk-hl">${rich(sl.text2)}</p>` : ""}</div>` : ""}${chip(sl.chip)}
    ${L === "cta" && sl.design && sl.num ? `<p class="dk-sb">Length: ${esc(sl.num)}</p>` : ""}${sl.handle && (L === "cta" || sl.quiz === "answers" || sl.mc === "answers") ? `<p class="dk-sb">${esc(sl.handle)}</p>` : ""}`;
}
function stage(k, it, vs, on, locked) {
  const i = on, v = vs[i], key = `${it.id}/${i}`, n = (v.slides || []).length, approved = it.status === "approved", chosen = approved && i === it.chosen;
  const at = Math.min(slideAt.get(key) || 0, Math.max(0, n - 1)), r = ratioOf(k, it, i);
  const media = !n ? `<p class="dk-noslides">No slides in this version</p>` :
    `<div class="dk-pvbox" style="--r:${r}"><div class="fd-media" style="aspect-ratio:${r}">
      <div class="fd-track" data-track="${esc(key)}" tabindex="0" role="group" aria-roledescription="carousel" aria-label="Version ${LETTER(i)}, ${n} slide${n > 1 ? "s" : ""}">
        ${(v.slides || []).map((_, j) => `<figure class="fd-slide wait" role="group" aria-roledescription="slide" aria-label="Slide ${j + 1} of ${n}">${img(k, it, i, j, j <= at + 1)}</figure>`).join("")}
      </div>
      ${n > 1 ? `<button type="button" class="fd-arrow prev" data-step="-1" aria-label="Previous slide"${at === 0 ? " hidden" : ""}>${IC.prev}</button>
        <button type="button" class="fd-arrow next" data-step="1" aria-label="Next slide"${at === n - 1 ? " hidden" : ""}>${IC.next}</button>` : ""}
    </div></div>
    ${n > 1 ? `<div class="dk-pvfoot"><div class="dk-dots" aria-hidden="true">${(v.slides || []).map((_, j) => `<i${j === at ? ' class="on"' : ""}></i>`).join("")}</div><span class="dk-pvcount" aria-live="polite">Slide <b>${at + 1}</b> of ${n}</span></div>` : ""}`;
  const words = (v.slides || []).map((sl, j) => `<li class="dk-w${j === at ? " on" : ""}" data-goto="${j}" tabindex="0" aria-label="Slide ${j + 1}: show it">
      <span class="dk-tn">${j + 1}</span>
      <div class="dk-wb"><span class="dk-tw">${esc(kindName(it, sl) || `Slide ${j + 1}`)}</span>${wordsHTML(it, sl)}</div>
      <button type="button" class="dk-mini" data-copyslide="${j}" aria-label="Copy slide ${j + 1}" title="Copy this slide's words">${IC.copy}</button>
    </li>`).join("");
  return `<section class="dk-ver dk-stage on${chosen ? " chosen" : ""}" data-v="${i}" aria-label="Version ${LETTER(i)}">
    <div class="dk-pv">${media}</div>
    <aside class="dk-copy" aria-label="The words">
      <header class="dk-ctop">
        ${vs.length > 1 ? `<div class="dk-vpick" role="tablist" aria-label="Versions">${vs.map((x, j) =>
          `<button type="button" role="tab" data-vtab="${j}" aria-selected="${j === i}" title="${esc(x.title || "Version " + LETTER(j))}">${LETTER(j)}${approved && j === it.chosen ? IC.check : ""}</button>`).join("")}</div>` : ""}
        <div class="dk-vh">
          <span class="dk-vl">${LETTER(i)}</span>
          <div><b>${esc(v.title || "Version " + LETTER(i))}</b>${v.note ? `<span>${esc(v.note)}</span>` : ""}</div>
          ${n && !locked ? `<button type="button" class="dk-tgl" data-edit title="Change the words yourself">${IC.pen}<span>Edit</span></button>` : ""}
          ${n ? `<button type="button" class="dk-tgl" data-copytext title="All the words by slide or as paragraphs, to paste elsewhere">${IC.text}<span>Copy text</span></button>` : ""}
        </div>
      </header>
      <div class="dk-wscroll">
        <ol class="dk-words">${words}</ol>
        ${v.caption ? `<div class="dk-cap"><div class="dk-caph"><b>Caption</b><button type="button" class="dk-mini" data-copycap title="Copy the caption">${IC.copy}<span>Copy caption</span></button></div><p>${rich(v.caption)}</p></div>` : ""}
      </div>
      <footer class="dk-cfoot">
        ${n ? `<button type="button" class="fd-btn" data-copyall title="Every slide's words and the caption">${IC.copy}Copy all</button>` : ""}
        ${locked ? (chosen ? `<p class="dk-chosen">${IC.check}Approved</p>` : approved ? `<p class="dk-chosen off">Version ${LETTER(it.chosen || 0)} was approved</p>` : "")
          : `<button type="button" class="fd-btn primary" data-approve ${n ? "" : "disabled"}>${IC.check}Approve version ${LETTER(i)}</button>`}
      </footer>
    </aside>
  </section>`;
}
// the hand editor (one version at a time, as before)
function version(k, it, v, i, on, locked) {
  return `<section class="dk-ver on editing" data-v="${i}" aria-label="Editing version ${LETTER(i)}">
    <header class="dk-vh"><span class="dk-vl">${LETTER(i)}</span><div><b>Editing version ${LETTER(i)}</b><span>Fix the words here. For a rewrite, ask Claude.</span></div></header>
    ${editorHTML(k, it, editing.v)}
  </section>`;
}

/* ----- what each kind of slide is, and which words it shows (the studio's inspector, per layout) ----- */
const QUIZ_KIND = { title: "title", answers: "answers ask", "": "question" };
const MC_KIND = { title: "title", answers: "answers ask", reveal: "answers reveal", score: "score guide", "": "question" };
const MOCK = { youtube: "YouTube video", subscribe: "YouTube subscribe", follow: "Instagram follow", tiktok: "TikTok follow" };
function kindName(it, sl) {
  if (it.format === "quote") return "Quote card";
  const L = sl.layout || "photo";
  if (L === "quiz") return `True or false · ${QUIZ_KIND[sl.quiz || ""] || "question"}`;
  if (L === "trivia") return `Quiz game · ${MC_KIND[sl.mc || ""] || "question"}`;
  if (sl.isCover) return "Cover";
  if (L === "dodont") return "Do & Don't";
  if (L === "paper") return "Paper note";
  if (L === "chat") return sl.design === "lock" ? "Lock screen" : "Chat";
  if (L === "cta") return MOCK[sl.design] ? `Closing · ${MOCK[sl.design]}` : "Closing slide";
  if (L === "split") return "Two stills";
  if (L === "step") return `Step${sl.num ? " " + sl.num : ""}`;
  return "";
}
const ALL_FIELDS = ["badge", "tag", "num", "headline", "sub", "opts", "ans", "optA", "optB", "chip1", "tag2", "text2", "handle", "chip"];
// Which words each kind of slide shows (the studio draws only these), plus any the copy already has.
function fieldsFor(k, it, sl) {
  if (it.format === "quote") return k === "unbroken" ? ["badge", "tag", "headline", "sub"] : ["headline", "chip"];
  const L = sl.layout || "photo", kind = L === "quiz" ? sl.quiz || "" : L === "trivia" ? sl.mc || "" : "";
  const by = L === "quiz" ? ({ title: ["headline", "sub", "optA", "optB"], answers: ["headline", "sub"] }[kind] || ["tag", "headline", "sub"])
    : L === "trivia" ? ({ title: ["tag", "tag2", "headline", "sub"], answers: ["headline", "sub"], reveal: ["headline", "sub"],
        score: ["headline", "opts", "sub"] }[kind] || ["tag", "headline", "opts", "ans", "sub", "badge"])
    : L === "cta" ? ({ youtube: ["headline", "tag", "tag2", "num", "sub"], subscribe: ["headline", "tag", "tag2", "sub"],
        follow: ["headline", "tag", "handle", "tag2", "text2", "sub"], tiktok: ["headline", "tag", "handle", "tag2", "text2", "sub"] }[sl.design] || ["headline", "sub"])
    : { photo: ["tag", "headline", "sub", "chip"], split: ["tag", "headline", "chip1", "tag2", "text2", "chip"],
      step: ["tag", "num", "headline", "sub"], dodont: ["tag", "headline", "tag2", "text2"], paper: ["tag", "headline", "sub", "chip", "badge"],
      chat: ["tag", "headline", "sub"] }[L] || ["headline"];
  const have = ALL_FIELDS.filter(f => !by.includes(f) &&
    (f === "chip" || f === "chip1" ? sl[f] && (sl[f].name || sl[f].title) : String(sl[f] || "").trim()));
  return [...by, ...have];
}
const LABEL = { badge: "Pill", tag: "Small label above", num: "Number", headline: "Main text", sub: "Line under it",
  chip: "Guest name and why listen", chip1: "Top guest name", tag2: "Bottom label", text2: "Bottom text",
  opts: "Options (one per line, up to 4)", ans: "Right answer (shown only on the reveal)", optA: "Option A (empty = True)", optB: "Option B (empty = False)", handle: "Handle" };
// the studio's own names for the words on the fun layouts
const LABEL_BY = {
  quiz: { tag: "Label (e.g. Question 1)", headline: "Statement" },
  trivia: { tag: "Label (e.g. Question 1)", tag2: "Series name, big part", headline: "Question", badge: "Points (e.g. ₵500)" },
  dodont: { tag: "Don't word", headline: "Don't line", tag2: "Do word", text2: "Do line" },
  paper: { tag: "Tag at the top", sub: "Paragraph", chip: "Name and line at the bottom", badge: "Corner badge" },
  chat: { tag: "Chat name", headline: "Conversation (one \"Name: message\" per line)", sub: "Time line in the chat" },
  cta: { headline: "The ask", tag: "Name", tag2: "Stats", text2: "Bio", num: "Length" }
};
function labelOf(sl, f) {
  const L = sl.layout || "photo";
  if (L === "trivia" && f === "tag" && sl.mc === "title") return "Series name, first part";
  if (L === "trivia" && f === "opts" && sl.mc === "score") return "Score bands (one per line, e.g. 8-10: Soulmates)";
  if (L === "quiz" && f === "headline") return sl.quiz === "title" ? "Topic under the title" : sl.quiz === "answers" ? "Ask" : "Statement";
  if (L === "trivia" && f === "headline" && sl.mc) return sl.mc === "title" ? "Topic under it" : sl.mc === "answers" ? "Ask" : "Heading";
  if (L === "chat" && sl.design === "lock") return { tag: "Time", headline: "Notifications (one \"App: message\" per line)", sub: "Date line" }[f] || LABEL[f];
  if (L === "cta" && f === "tag") return sl.design === "youtube" ? "Video title (exact, as on YouTube)" : sl.design === "subscribe" ? "Channel name" : "Name";
  if (L === "cta" && f === "tag2") return sl.design === "youtube" ? "Line under the title" : sl.design === "subscribe" ? "Numbers under it" : "Stats";
  return (LABEL_BY[L] && LABEL_BY[L][f]) || LABEL[f] || f;
}
function editorHTML(k, it, v) {
  const n = (v.slides || []).length, j = editing.j, at = Math.min(j, n - 1);
  return `<div class="dk-ewrap">
    <div class="dk-eprev">
      <div class="fd-media dk-emedia" style="aspect-ratio:${ratioOf(k, it, editing.vi)}">
        <div class="fd-track" data-etrack tabindex="0" role="group" aria-roledescription="carousel" aria-label="Slides. Swipe to the slide you want to edit.">
          ${(v.slides || []).map((_, x) => `<figure class="fd-slide wait" role="group" aria-roledescription="slide" aria-label="Slide ${x + 1} of ${n}"><img alt="" data-eimg="${x}" draggable="false"></figure>`).join("")}
        </div>
        ${n > 1 ? `<button type="button" class="fd-arrow prev" data-estep="-1" aria-label="Previous slide"${at === 0 ? " hidden" : ""}>${IC.prev}</button>
        <button type="button" class="fd-arrow next" data-estep="1" aria-label="Next slide"${at === n - 1 ? " hidden" : ""}>${IC.next}</button>` : ""}
      </div>
      <nav class="dk-enav" aria-label="Pick what to edit">${(v.slides || []).map((_, x) =>
        `<button type="button" data-ego="${x}"${x === j ? ' aria-current="step"' : ""} aria-label="Slide ${x + 1}">${x + 1}</button>`).join("")}<button type="button" class="cap" data-ego="${n}"${j === n ? ' aria-current="step"' : ""}>Caption</button></nav>
    </div>
    <form class="dk-ed" data-editor novalidate>
      <div class="dk-epane" id="dkEpane">${paneHTML(k, it, v, j)}</div>
      <div class="dk-eact"><button type="button" class="fd-btn" data-edit-cancel>Cancel</button><button type="button" class="fd-btn primary" data-edit-save>${IC.check}Save changes</button></div>
    </form>
  </div>`;
}
// the fields for one slide (or, after the last slide, the caption)
function paneHTML(k, it, v, j) {
  const n = (v.slides || []).length;
  const head = (title, sub) => `<div class="dk-ehead">
    <button type="button" class="dk-estep" data-estep="-1" aria-label="Previous"${j === 0 ? " disabled" : ""}>${IC.prev}</button>
    <div><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</div>
    <button type="button" class="dk-estep" data-estep="1" aria-label="Next"${j >= n ? " disabled" : ""}>${IC.next}</button></div>`;
  if (j >= n) return `${head("Caption", "and the version's name on the desk")}
    <label class="dk-ef"><span>Caption</span><textarea data-f="caption" rows="7">${esc(v.caption || "")}</textarea></label>
    <label class="dk-ef"><span>Version name (only on the desk)</span><input data-f="title" value="${esc(v.title || "")}"></label>`;
  const sl = v.slides[j], what = kindName(it, sl);
  const field = f => {
    const id = `ed-${j}-${f}`;
    if (f === "chip" || f === "chip1") {
      const c = sl[f] || {};
      const lab = labelOf(sl, f);
      return `<div class="dk-ef"><span>${esc(lab)}</span><div class="dk-two-in">
        <input id="${id}" data-f="${j}.${f}.name" value="${esc(c.name || "")}" placeholder="Name" aria-label="${esc(lab)}: name">
        <input data-f="${j}.${f}.title" value="${esc(c.title || "")}" placeholder="${sl.layout === "paper" ? "What they do" : "Why listen"}" aria-label="${esc(lab)}: second line"></div></div>`;
    }
    if (f === "ans") {
      const n = Math.max(2, String(sl.opts || "").split("\n").filter(x => x.trim()).length);
      return `<label class="dk-ef" for="${id}"><span>${esc(labelOf(sl, f))}</span><select id="${id}" data-f="${j}.${f}">
        ${[["", "Not set"], ...["A", "B", "C", "D"].slice(0, Math.min(4, n)).map(l => [l, l])].map(([x, t]) => `<option value="${x}"${(sl.ans || "") === x ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
    }
    const big = f === "headline" || f === "text2" || f === "opts", lines = String(sl[f] || "").split("\n").length;
    return `<label class="dk-ef${big ? " big" : ""}" for="${id}"><span>${esc(labelOf(sl, f))}</span>${big
      ? `<textarea id="${id}" data-f="${j}.${f}" rows="${Math.min(8, Math.max(3, lines + 1, Math.ceil(String(sl[f] || "").length / 30)))}">${esc(sl[f] || "")}</textarea>`
      : `<input id="${id}" data-f="${j}.${f}" value="${esc(sl[f] || "")}">`}</label>`;
  };
  return `${head(`Slide ${j + 1} of ${n}`, what)}
    ${fieldsFor(k, it, sl).map(field).join("")}
    <p class="dk-ehint">Put a word between stars to colour it: <code>*broke*</code>. The slide updates as you type.</p>`;
}
// move the editor to slide j (n = the caption): the pane changes, the preview follows
function goEdit(j, fromSwipe) {
  const ed = editing; if (!ed) return;
  const n = ed.v.slides.length; j = Math.max(0, Math.min(n, j));
  if (j === ed.j) return;
  ed.j = j;
  const it = items[ed.k].get(ed.id) || {}, pane = document.getElementById("dkEpane");
  if (pane) pane.innerHTML = paneHTML(ed.k, it, ed.v, j);
  document.querySelectorAll("[data-ego]").forEach(b => { if (+b.dataset.ego === j) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
  const tr = document.querySelector("[data-etrack]"), at = Math.min(j, n - 1);
  if (tr && !fromSwipe && Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)) !== at) {
    // our own scrolling isn't a swipe: ignore it until the preview arrives
    edGlide = at; clearTimeout(edGlideT); edGlideT = setTimeout(() => { edGlide = null; }, 900);
    tr.scrollTo({ left: at * tr.clientWidth, behavior: "smooth" });
  }
  const pv = document.querySelector('.dk-emedia [data-estep="-1"]'), nx = document.querySelector('.dk-emedia [data-estep="1"]');
  if (pv) pv.hidden = at === 0; if (nx) nx.hidden = at === n - 1;
}
let edTimer = 0, edRun = 0, edGlide = null, edGlideT = 0;
// the preview slides, redrawn from the words as they're typed
function paintEditor(only) {
  const run = ++edRun, ed = editing; if (!ed) return;
  engine(ed.k).then(async e => {
    const it = items[ed.k].get(ed.id) || {};
    const p = e.draft({ format: it.format, day: it.day, date: it.date, label: it.label, guest: it.guest }, ed.v);
    // the slide being edited first, then the rest
    const js = only == null ? [ed.j, ...p.slides.map((_, j) => j).filter(j => j !== ed.j)].filter(j => j < p.slides.length) : [only];
    for (const j of js) {
      if (run !== edRun && only == null) return;
      const im = document.querySelector(`img[data-eimg="${j}"]`); if (!im) continue;
      try {
        const url = URL.createObjectURL(await e.slide("desk-edit", p, j, "image/jpeg", 0.85));
        const old = im.src; im.src = url; im.parentElement.classList.remove("wait");
        if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
      } catch (err) { im.parentElement.classList.add("fail"); }
    }
  }).catch(() => {});
}
function setPath(v, path, val) {
  const [a, b, c] = path.split(".");
  if (a === "title" || a === "caption") { v[a] = val; return; }
  const sl = v.slides[+a];
  if (c) { sl[b] = { ...(sl[b] || {}), [c]: val }; } else sl[b] = val;
}
// what gets saved: trimmed words, empty guest chips left out
function cleanVersion(v) {
  const out = { ...v, title: String(v.title || "").trim(), caption: String(v.caption || "").trim() };
  out.slides = v.slides.map(sl => {
    const n = { ...sl };
    for (const [f, x] of Object.entries(n)) {
      if (typeof x === "string") n[f] = f === "headline" || f === "text2" || f === "opts" ? x.replace(/[ \t]+\n/g, "\n").trim() : x.trim();
      else if ((f === "chip" || f === "chip1") && x) { const c = { name: String(x.name || "").trim(), title: String(x.title || "").trim() }; if (c.name || c.title) n[f] = c; else delete n[f]; }
    }
    return n;
  });
  return out;
}
async function saveEdit(force) {
  const ed = editing, it = items[ed.k].get(ed.id);
  if (!it || it.status !== "writing") { editing = null; render(true); toast("This copy was approved or dropped while you were editing, so your changes weren't saved."); return; }
  const now = versionsOf(it)[ed.vi];
  if (!force && JSON.stringify(now) !== ed.base) {
    dlg.innerHTML = `<form method="dialog" class="dk-dlgb">
      <h2 id="dlgTitle">Claude changed version ${LETTER(ed.vi)} while you were editing</h2>
      <p>Saving keeps your words and replaces Claude's new ones for this version. Or drop your changes and see what Claude wrote.</p>
      <div class="dk-dlga"><button type="button" class="fd-btn" data-theirs>See Claude's</button><button type="button" class="fd-btn primary" data-mine>Keep mine</button></div>
    </form>`;
    dlg.querySelector("[data-theirs]").onclick = () => { dlg.close(); editing = null; render(true); };
    dlg.querySelector("[data-mine]").onclick = () => { dlg.close(); saveEdit(true); };
    dlg.showModal(); return;
  }
  const vs = versionsOf(it).slice(); vs[ed.vi] = cleanVersion(ed.v);
  try {
    await updateDoc(doc(db, "studios", ed.k, "desk", ed.id), { versions: vs, updatedAt: Date.now(), updatedBy: s.email });
    editing = null; drafts.clear(); render(true); toast(`Saved. Version ${LETTER(ed.vi)} has your words now.`);
  } catch (err) { toast(err && err.code === "permission-denied" ? "Your role can't change the hub." : "Couldn't save. Check your connection and try again."); }
}
/* ---------- slide strips ---------- */
function onTrack(t) {
  const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth)), key = t.dataset.track;
  if ((slideAt.get(key) || 0) === i) return;
  slideAt.set(key, i);
  const box = t.closest(".dk-ver"), n = t.children.length;
  box.querySelector(".fd-count") && (box.querySelector(".fd-count").textContent = `${i + 1}/${n}`);
  box.querySelector(".dk-pvcount b") && (box.querySelector(".dk-pvcount b").textContent = String(i + 1));
  box.querySelectorAll(".dk-dots i").forEach((d, j) => d.classList.toggle("on", j === i));
  markWords(t, i, true);
  const pv = box.querySelector(".fd-arrow.prev"), nx = box.querySelector(".fd-arrow.next");
  if (pv) pv.hidden = i === 0; if (nx) nx.hidden = i === n - 1;
  // draw the next slide before it's needed
  const [id, vi] = key.split("/"), it = items[studio].get(id);
  if (it && i + 1 < n) want(studio, it, +vi, i + 1, true);
}
// the words of the slide on show are highlighted, and kept in view in the words column
function markWords(t, i, glide) {
  const box = t.closest(".dk-stage"); if (!box) return;
  let li = null;
  box.querySelectorAll("[data-goto]").forEach(x => { const on = +x.dataset.goto === i; x.classList.toggle("on", on); if (on) li = x; });
  const sc = box.querySelector(".dk-wscroll");
  if (!li || !sc || sc.scrollHeight <= sc.clientHeight + 2) return;
  const top = li.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop, bottom = top + li.offsetHeight;
  if (top < sc.scrollTop || bottom > sc.scrollTop + sc.clientHeight) sc.scrollTo({ top: Math.max(0, top - 12), behavior: glide ? "smooth" : "auto" });
}
function goSlide(j) {
  const tr = document.querySelector(".dk-stage [data-track]"); if (!tr) return;
  tr.scrollTo({ left: j * tr.clientWidth, behavior: "smooth" });
}
document.addEventListener("click", e => {
  const g = e.target.closest && e.target.closest("[data-goto]");
  if (g && !e.target.closest("button, a")) goSlide(+g.dataset.goto);
});
document.addEventListener("scroll", e => {
  const t = e.target; if (!t.dataset) return;
  if (t.dataset.track) onTrack(t);
  else if (t.dataset.etrack != null && editing) {
    const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth)), n = editing.v.slides.length;
    if (edGlide != null) { if (i === edGlide && Math.abs(t.scrollLeft - i * t.clientWidth) < 2) edGlide = null; return; }
    // on the caption page the preview rests on the last slide; only a real swipe leaves it
    if (i !== Math.min(editing.j, n - 1)) goEdit(i, true);
  }
}, true);

/* ---------- actions ---------- */
document.addEventListener("click", async e => {
  const t = e.target.closest("button, a"); if (!t) { closeMenu(); return; }
  if (t.id === "dkAv") { const m = $("#dkMenu"); m.hidden = !m.hidden; t.setAttribute("aria-expanded", String(!m.hidden)); return; }
  if (!t.closest("#dkMenu")) closeMenu();
  if (t.matches("[data-out]")) { await logOut(); location.replace("/"); return; }
  if (t.dataset.studio) { const v = t.dataset.studio; if (v !== scope || openId) { keep.set("dk.scope", v); location.hash = v; } return; }
  if (t.dataset.tab) { tab = t.dataset.tab; keep.set("dk.tab", tab); render(); return; }
  if (t.matches("[data-who-all]")) { who = ""; keep.set("dk.who", ""); render(); return; }
  const it = openId && items[studio].get(openId); if (!it) return;
  const box = t.closest(".dk-ver"), vi = box ? +box.dataset.v : null;
  if (t.dataset.vtab != null) { vOpen.set(it.id, +t.dataset.vtab); render(); return; }
  if (t.dataset.step && box) { const tr = box.querySelector("[data-track]"); tr.scrollBy({ left: +t.dataset.step * tr.clientWidth, behavior: "smooth" }); return; }
  if (t.dataset.copyslide != null || t.matches("[data-copycap], [data-copyall]")) {
    const v = versionsOf(it)[vi] || {}, post = { title: v.title || it.topic, format: it.format, date: it.date, caption: v.caption, slides: v.slides || [] };
    const text = t.dataset.copyslide != null ? slideText(post.slides[+t.dataset.copyslide] || {}) : t.matches("[data-copycap]") ? String(v.caption || "").trim()
      : bySlide(post, { show: STUDIOS[studio].show, pillar: it.format === "quote" ? "" : pillarName(studio, it.day, it.label) });
    const ok = await copyClip(text);
    toast(ok === false ? "Couldn't copy. Use Copy text instead." : t.dataset.copyslide != null ? `Slide ${+t.dataset.copyslide + 1} copied.` : t.matches("[data-copycap]") ? "Caption copied." : "Every slide and the caption copied.");
    return;
  }
  if (t.matches("[data-copytext]")) {
    const v = versionsOf(it)[vi], { openCopyPanel } = await import("./copytext.js");
    openCopyPanel({ title: v.title || it.topic, format: it.format, date: it.date, caption: v.caption, slides: v.slides },
      { show: STUDIOS[studio].show, pillar: it.format === "quote" ? "" : pillarName(studio, it.day, it.label) });
    return;
  }
  if (t.matches("[data-edit]")) {
    const v = versionsOf(it)[vi];
    // start on the slide he was looking at
    const at = Math.min(slideAt.get(`${it.id}/${vi}`) || 0, Math.max(0, (v.slides || []).length - 1));
    editing = { k: studio, id: it.id, vi, j: at, v: JSON.parse(JSON.stringify(v)), base: JSON.stringify(v) };
    vOpen.set(it.id, vi); render(true); paintEditor();
    const tr = document.querySelector("[data-etrack]"); if (tr) tr.scrollLeft = at * tr.clientWidth;
    document.querySelector(".dk-ver.editing").scrollIntoView({ block: "start", behavior: "smooth" });
    return;
  }
  if (editing && t.dataset.estep) { goEdit(editing.j + +t.dataset.estep); return; }
  if (editing && t.dataset.ego != null) { goEdit(+t.dataset.ego); return; }
  if (t.matches("[data-edit-cancel]")) { editing = null; render(true); return; }
  if (t.matches("[data-edit-save]")) { saveEdit(false); return; }
  if (t.matches("[data-copyid]")) { copyText(it.id); toast("ID copied. Paste it to Claude with what to change."); return; }
  if (t.matches("[data-approve]")) { askApprove(it, vi); return; }
  if (t.matches("[data-drop]")) { setStatus(it, "archived", "Dropped.", { label: "Undo", run: () => setStatus(it, "writing", "It's back on the hub.") }); location.hash = scope; return; }
  if (t.matches("[data-restore]")) { setStatus(it, "writing", "It's back on the hub."); return; }
});
document.addEventListener("change", async e => {
  if (e.target.id === "dkWho") { who = e.target.value; keep.set("dk.who", who); render(); return; }
  if (e.target.id === "dkOrder") { order = e.target.value === "new" ? "new" : "date"; keep.set("dk.order", order); render(); return; }
  const it = openId && items[studio].get(openId); if (!it) return;
  if (e.target.id === "dkDate" && e.target.value) save(it, { date: e.target.value }, "Date saved.");
  if (e.target.id === "dkDay") save(it, { day: e.target.value }, "Pillar changed.");
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeMenu();
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.goto != null) { goSlide(+e.target.dataset.goto); return; }
  const t = e.target; if (!t.dataset || !(t.dataset.track || t.dataset.etrack != null) || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  e.preventDefault(); t.scrollBy({ left: (e.key === "ArrowLeft" ? -1 : 1) * t.clientWidth, behavior: "smooth" });
});
function closeMenu() { const m = $("#dkMenu"); if (m && !m.hidden) { m.hidden = true; $("#dkAv").setAttribute("aria-expanded", "false"); } }
document.addEventListener("input", e => {
  const f = e.target.dataset && e.target.dataset.f; if (!f || !editing) return;
  setPath(editing.v, f, e.target.value);
  const j = /^\d/.test(f) ? +f.split(".")[0] : null;
  clearTimeout(edTimer); if (j != null) edTimer = setTimeout(() => paintEditor(j), 350);
});
window.addEventListener("hashchange", () => { readHash(); editing = null; window.scrollTo(0, 0); render(true); });

async function save(it, data, said) {
  try { await updateDoc(doc(db, "studios", studio, "desk", it.id), { ...data, updatedAt: Date.now() }); toast(said); }
  catch (err) { toast(err && err.code === "permission-denied" ? "Your role can't change the hub." : "Couldn't save that. Check your connection and try again."); render(); }
}
async function setStatus(it, status, said, action) {
  try { await updateDoc(doc(db, "studios", studio, "desk", it.id), { status, updatedAt: Date.now() }); toast(said, action); }
  catch (err) { toast("Couldn't save that. Check your connection and try again."); }
}

/* ---------- approving: the version becomes a draft post in the studio ---------- */
const dlg = $("#dkDlg");
function askApprove(it, vi) {
  const k = studio, v = versionsOf(it)[vi];
  if (!it.date) { toast("Pick a post date first."); $("#dkDate").focus(); return; }
  dlg.innerHTML = `<form method="dialog" class="dk-dlgb">
    <h2 id="dlgTitle">Send version ${LETTER(vi)} to the studio?</h2>
    <p class="dk-sum"><b>${esc(v.title || it.topic || "")}</b><span>${esc(FMT_ONE[it.format] || "Carousel")} · ${esc(dateLabel(it.date))} · ${esc(pillarName(k, it.day, it.label))}</span></p>
    <p>${esc(STUDIOS[k].name)} gets it as a draft with these words in the slides. The designer adds the photos and design, then it comes back to you for review.</p>
    <div class="dk-dlga"><button type="button" class="fd-btn" data-cancel>Not yet</button><button type="button" class="fd-btn primary" data-go>${IC.send}Send to the studio</button></div>
  </form>`;
  dlg.querySelector("[data-cancel]").onclick = () => dlg.close();
  dlg.querySelector("[data-go]").onclick = ev => approve(it, vi, ev.currentTarget, false);
  dlg.showModal();
}
async function approve(it, vi, btn, keepBoth) {
  const k = studio, fmt = it.format === "quote" ? "quote" : "carousel";
  btn.disabled = true; btn.classList.add("busy"); btn.lastChild.textContent = "Checking the date…";
  try {
    if (!keepBoth) {
      // one carousel and one quote card a day: is that date already taken?
      const same = (await getDocs(query(collection(db, "studios", k, "posts"), where("date", "==", it.date))))
        .docs.map(d => ({ id: d.id, ...d.data() })).filter(p => (p.format || "carousel") === fmt);
      if (same.length) return clash(it, vi, same);
    }
    const e = await engine(k), latest = items[k].get(it.id) || it;
    const post = JSON.parse(JSON.stringify(e.draft({ format: fmt, day: latest.day, date: latest.date, label: latest.label, guest: latest.guest }, versionsOf(latest)[vi])));
    delete post.id;
    // the studio's own naming: <date>-<weekday>, and -quote for quote cards
    let id = `${latest.date}-${weekdayOf(latest.date)}${fmt === "quote" ? "-quote" : ""}`;
    if ((await getDoc(doc(db, "studios", k, "posts", id))).exists()) id += "-" + Math.random().toString(36).slice(2, 6);
    const now = Date.now(), b = writeBatch(db);
    b.set(doc(db, "studios", k, "posts", id), { ...post, status: "draft", fromDesk: it.id, copyBy: s.email, createdAt: now, updatedAt: now });
    b.update(doc(db, "studios", k, "desk", it.id), { status: "approved", chosen: vi, postId: id, approvedAt: now, approvedBy: s.email, updatedAt: now });
    await b.commit();
    dlg.close(); vOpen.set(it.id, vi);
    toast(`Sent. It's a draft in ${STUDIOS[k].name} for ${dateLabel(latest.date)}.`);
  } catch (err) {
    dlg.close();
    toast(err && err.code === "permission-denied" ? "The site's rules don't allow that yet. Ask Joseph to deploy the new rules." : "Couldn't send it. Check your connection and try again.");
  }
}
function clash(it, vi, same) {
  const fmt = FMT_ONE[it.format] || "Carousel", p = same[0];
  dlg.innerHTML = `<form method="dialog" class="dk-dlgb">
    <h2 id="dlgTitle">${esc(dateLabel(it.date))} already has a ${esc(fmt.toLowerCase())}</h2>
    <p class="dk-sum"><b>${esc(p.title || "Untitled")}</b><span>${esc({ draft: "Draft", review: "For review", ready: "Ready", posted: "Posted" }[p.status || "draft"] || p.status)}${same.length > 1 ? ` · and ${same.length - 1} more` : ""}</span></p>
    <p>The plan is one carousel and one quote card a day. Pick another date, or keep both on ${esc(dateLabel(it.date))}.</p>
    <div class="dk-dlga"><button type="button" class="fd-btn" data-both>Keep both</button><button type="button" class="fd-btn primary" data-pick>Pick another date</button></div>
  </form>`;
  dlg.querySelector("[data-pick]").onclick = () => { dlg.close(); const d = $("#dkDate"); d.focus(); try { d.showPicker(); } catch (err) { /* older browsers: the field has focus */ } };
  dlg.querySelector("[data-both]").onclick = ev => approve(it, vi, ev.currentTarget, true);
}

/* ---------- small things ---------- */
function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(() => fallback());
  fallback();
  function fallback() { const a = document.createElement("textarea"); a.value = text; document.body.appendChild(a); a.select(); try { document.execCommand("copy"); } catch (err) { /* nothing more to try */ } a.remove(); }
}
let toastTimer = 0;
function toast(msg, action) {
  const el = $("#dkToast");
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ""}`;
  el.hidden = false;
  if (action) el.querySelector("button").onclick = () => { el.hidden = true; action.run(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, action ? 6000 : 3500);
}

engine(studio).catch(() => render());
render();
