// Connects a studio page (public/kmp, public/unbroken) to Firebase: checks the login,
// then hands the studio the same db / assets / downloads interface it uses on claude.ai.
import {
  db, requireMember, assetStore, can, navHTML, userHTML, wireNav, STUDIOS
} from "./kh.js";
import { startComments } from "./comments.js";
import {
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const studio = document.querySelector('meta[name="kh-studio"]').content;
// ?engine=1: the simple feed (js/feed.js) loads this page in a hidden frame to draw slides
const engine = new URLSearchParams(location.search).has("engine");
const s = await requireMember();
// The content lead and the content poster work from the feed, not the studio.
if (!engine && (s.role === "lead" || s.role === "poster")) {
  const m = location.hash.match(/^#post=(.+)$/);
  location.replace("/feed/#" + studio + (m ? "/" + m[1] : ""));
  await new Promise(() => {});
}

const nav = document.getElementById("khNav");
nav.innerHTML = navHTML(s, studio);
const who = document.getElementById("khUser");
who.innerHTML = userHTML(s);
wireNav(who);

let refreshTimer = 0;
const assets = assetStore(studio, () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => window.__khRefresh && window.__khRefresh(), 120);
});

// The photo gallery: every photo uploaded to this studio, newest first. Only the small
// records are listed; the photos themselves load when the gallery shows them.
let photos = [];
onSnapshot(collection(db, "studios", studio, "assets"), snap => {
  photos = snap.docs.map(d => ({ id: d.id, name: d.data().name || "", createdAt: d.data().createdAt || 0 }))
    .sort((a, b) => b.createdAt - a.createdAt);
  if (window.__khGalleryChanged) window.__khGalleryChanged();
}, () => { /* the gallery falls back to the photos used in posts */ });

const fmtKey = "kh.fmt." + studio;
window.KH = {
  studio, role: s.role, email: s.email, name: s.name, engine,
  canEdit: post => can.edit(s.role, post),
  canSee: post => can.see(s.role, post),
  canDesign: can.design(s.role),
  canApprove: can.approve(s.role),
  canSetStatus: (from, to) => can.setStatus(s.role, from, to),
  canCreate: fmt => can.create(s.role, fmt),
  assetSrc: id => assets.src(id),
  assetReady: id => assets.ready(id),
  photos: () => photos,
  rememberFormat(f) {
    try { localStorage.setItem(fmtKey, f); } catch (e) { /* per-browser convenience only */ }
  },
  startFormat() {
    if (location.hash === "#reel") return "reel";
    if (location.hash === "#quote" && STUDIOS[studio].quotes) return "quote";
    if (location.hash === "#carousel") return "carousel";
    try { const f = localStorage.getItem(fmtKey); if (f === "reel" || f === "carousel" || (f === "quote" && STUDIOS[studio].quotes)) return f; } catch (e) { /* ignore */ }
    // people who can only make reel covers start there; everyone else on carousels
    return !can.create(s.role, "carousel") && can.create(s.role, "reel") ? "reel" : "carousel";
  }
};

// Firestore errors use names like "permission-denied"; the studio treats "invalid_argument"
// as "this view can't save", which is the right reaction to a denied write.
const wrap = p => p.catch(e => {
  const err = new Error(e && e.message);
  err.code = e && e.code === "permission-denied" ? "invalid_argument" : (e && e.code);
  throw err;
});

function collectionApi(name) {
  const ref = collection(db, "studios", studio, name);
  return {
    onSnapshot: (next, error) => onSnapshot(ref, { includeMetadataChanges: true }, next, error),
    doc: id => ({
      set: data => wrap(setDoc(doc(ref, id), data)),
      update: data => wrap(updateDoc(doc(ref, id), data)),
      delete: () => wrap(deleteDoc(doc(ref, id)))
    })
  };
}

const api = {
  db: { collection: collectionApi },
  assets: { upload: file => assets.upload(file, s.email), remove: id => assets.remove(id) },
  downloads: {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  },
  user: { email: s.email, name: s.name, role: s.role }
};

document.title = `${STUDIOS[studio].name} · Konnected House`;
window.__khResolve({ use: async name => api[name] || null });
if (!engine) startComments(studio, s);
if (!engine) import("./igpreview.js");
// Copy text: the post's words, by slide or as paragraphs (js/copytext.js)
if (!engine) document.addEventListener("click", async e => {
  if (!e.target.closest || !e.target.closest("#khCopyText")) return;
  const S = window.__studio, st = S && S.state, p = st && st.posts.get(st.currentId); if (!p) return;
  const { openCopyPanel } = await import("./copytext.js");
  let pillar = ""; try { pillar = S.engine.info(p.id, JSON.parse(JSON.stringify(p))).pillar; } catch (err) { /* the panel works without it */ }
  openCopyPanel(p, { show: STUDIOS[studio].show, pillar: p.format === "carousel" || !p.format ? pillar : "" });
});
