// "Copy text": the words of a post (or a Content hub version) as plain text, for designing somewhere
// else, like Canva (Joseph, 2026-12-01). By slide (each slide with its own Copy button, so it can be
// pasted one slide at a time) or as paragraphs, plus the caption. Highlight marks (*word*, **word**,
// ==word==) are taken out, and the highlighted words are listed so the designer knows what to colour.
// Used by the studios (studio.js, toolbar button) and the Content hub (desk.js).

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MARKS = /==(.+?)==|\*\*(.+?)\*\*|\*(.+?)\*/g;
export const plain = t => String(t || "").replace(MARKS, (_, a, b, c) => a || b || c).trim();
const marked = t => [...String(t || "").matchAll(MARKS)].map(m => (m[1] || m[2] || m[3]).trim());
const person = c => c && (c.name || c.title) ? [c.name, c.title].filter(Boolean).join(", ") : "";
const FMT = { carousel: "Carousel", quote: "Quote card", reel: "Reel cover" };

// One slide as labelled lines; the main words come first, in the order they sit on the slide.
export function slideLines(sl) {
  const out = [], add = (label, text) => { text = plain(text); if (text) out.push({ label, text }); };
  add("Pill", sl.badge);
  add("Label", sl.tag);
  add("Number", sl.num);
  add("", sl.headline);
  // Quiz game options (A to D) or score bands, and the right answer; True or false option names
  const opts = sl.layout === "trivia" ? String(sl.opts || "").split("\n").map(x => x.trim()).filter(Boolean) : [];
  if (sl.layout === "trivia" && sl.mc === "score") opts.forEach(o => add("Score", o));
  else opts.slice(0, 4).forEach((o, i) => add("ABCD"[i], o));
  if (sl.layout === "trivia" && !sl.mc && sl.ans) add("Answer", sl.ans);
  if (sl.layout === "quiz" && (sl.optA || sl.optB)) add("Options", `${sl.optA || "True"} / ${sl.optB || "False"}`);
  add("", sl.sub);
  if (person(sl.chip1)) out.push({ label: "Guest", text: person(sl.chip1) });
  add("Bottom label", sl.tag2);
  add("", sl.text2);
  if (person(sl.chip)) out.push({ label: "Guest", text: person(sl.chip) });
  return out;
}
const colourOf = sl => [...new Set(["headline", "sub", "text2"].flatMap(f => marked(sl[f])))];
const kindOf = (p, sl, j) => (p.format === "quote" ? "Quote card" : p.format === "reel" ? "Reel cover"
  : sl.layout === "quiz" ? "True or false" : sl.layout === "trivia" ? "Quiz game" : sl.isCover ? "Cover"
  : sl.layout === "cta" ? "Closing" : sl.layout === "split" ? "Two stills" : sl.layout === "step" ? "Step"
  : sl.layout === "dodont" ? "Do & Don't" : sl.layout === "paper" ? "Paper note" : sl.layout === "chat" ? (sl.design === "lock" ? "Lock screen" : "Chat") : "");

// the text one slide's Copy button puts on the clipboard: just its words, guest line included
export function slideText(sl) {
  return slideLines(sl).map(l => l.label === "Guest" ? `— ${l.text}` : l.label ? `${l.label}: ${l.text}` : l.text).join("\n");
}
// everything, by slide
export function bySlide(p, meta = {}) {
  const n = (p.slides || []).length, head = [plain(p.title), metaLine(p, meta)].filter(Boolean).join("\n");
  const blocks = (p.slides || []).map((sl, j) => {
    const k = kindOf(p, sl, j), c = colourOf(sl);
    return [`SLIDE ${j + 1}/${n}${k ? ` · ${k.toUpperCase()}` : ""}`, slideText(sl), c.length ? `(Colour: ${c.join(", ")})` : ""].filter(Boolean).join("\n");
  });
  return [head, ...blocks, p.caption ? `CAPTION\n${String(p.caption).trim()}` : ""].filter(Boolean).join("\n\n");
}
// everything, as paragraphs: one per slide ("Belief 1: …"), the guest after their words, but only
// when the guest changes, so a one-guest carousel doesn't repeat the name on every paragraph
export function paragraphs(p) {
  let last = "";
  const paras = (p.slides || []).map(sl => {
    const ls = slideLines(sl), hasLabel = ls.some(l => l.label === "Label");
    const words = ls.flatMap(l => l.label === "Label" || l.label === "Bottom label" ? [l.text + ":"]
      : l.label === "Number" ? (hasLabel ? [] : [l.text + "."]) : /^[ABCD]$/.test(l.label) ? [`${l.label}. ${l.text}`]
      : l.label === "Score" || l.label === "Options" ? [l.text] : l.label ? [] : [l.text]);
    const who = ls.filter(l => l.label === "Guest").map(l => l.text).join(" / ");
    const show = who && who !== last; if (who) last = who;
    return [words.join(" "), show ? `— ${who}` : ""].filter(Boolean).join(" ");
  }).filter(Boolean);
  return [...paras, p.caption ? String(p.caption).trim() : ""].filter(Boolean).join("\n\n");
}
function metaLine(p, meta) {
  const d = meta.date || p.date, when = d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
  return [meta.show, FMT[p.format || "carousel"], when, meta.pillar].filter(Boolean).join(" · ");
}

export function copy(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true, fallback);
  return Promise.resolve(fallback());
  function fallback() {
    const a = document.createElement("textarea"); a.value = text; a.setAttribute("readonly", ""); a.style.position = "fixed"; a.style.opacity = "0";
    document.body.appendChild(a); a.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; } a.remove(); return ok;
  }
}

/* ---------- the panel ---------- */
const COPY_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/></svg>';
const X_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
let dlg = null, mode = "slides";
try { mode = localStorage.getItem("kh.copyMode") === "paras" ? "paras" : "slides"; } catch (e) { /* default */ }

// post: {title, format, date, caption, slides}; meta: {show, pillar, date}
export function openCopyPanel(post, meta = {}) {
  const p = JSON.parse(JSON.stringify(post));
  if (!dlg) {
    dlg = document.createElement("dialog"); dlg.className = "ct"; dlg.setAttribute("aria-labelledby", "ctTitle");
    document.body.appendChild(dlg);
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  }
  const n = (p.slides || []).length;
  const draw = () => {
    dlg.innerHTML = `<div class="ct-box">
      <header class="ct-h">
        <div><h2 id="ctTitle">The words</h2><p>${esc(plain(p.title) || "Untitled")}${metaLine(p, meta) ? ` · ${esc(metaLine(p, meta))}` : ""}</p></div>
        <button type="button" class="ct-x" data-ct-close aria-label="Close">${X_IC}</button>
      </header>
      <div class="ct-seg" role="tablist" aria-label="Layout">
        <button type="button" role="tab" data-ct-mode="slides" aria-selected="${mode === "slides"}">By slide</button>
        <button type="button" role="tab" data-ct-mode="paras" aria-selected="${mode === "paras"}">Paragraphs</button>
      </div>
      <div class="ct-body">${mode === "slides" ? slidesHTML(p, n) : `<pre class="ct-pre">${esc(paragraphs(p))}</pre>`}</div>
      <footer class="ct-f">
        ${p.caption ? `<button type="button" class="ct-btn" data-ct-cap>${COPY_IC}Copy caption</button>` : ""}
        <button type="button" class="ct-btn primary" data-ct-all>${COPY_IC}Copy all</button>
      </footer>
    </div>`;
  };
  const say = (btn, ok) => {
    const was = btn.innerHTML; btn.classList.add("done"); btn.innerHTML = ok === false ? "Couldn't copy" : "Copied";
    setTimeout(() => { btn.innerHTML = was; btn.classList.remove("done"); }, 1400);
  };
  dlg.onclick = async e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.matches("[data-ct-close]")) return dlg.close();
    if (b.dataset.ctMode) { mode = b.dataset.ctMode; try { localStorage.setItem("kh.copyMode", mode); } catch (err) { /* this visit only */ } draw(); return; }
    if (b.matches("[data-ct-all]")) return say(b, await copy(mode === "slides" ? bySlide(p, meta) : paragraphs(p)));
    if (b.matches("[data-ct-cap]")) return say(b, await copy(String(p.caption || "").trim()));
    if (b.dataset.ctSlide != null) return say(b, await copy(slideText(p.slides[+b.dataset.ctSlide])));
  };
  draw();
  dlg.showModal();
}
function slidesHTML(p, n) {
  const slides = (p.slides || []).map((sl, j) => {
    const k = kindOf(p, sl, j), c = colourOf(sl);
    const lines = slideLines(sl).map(l => l.label === "Guest" ? `<p class="ct-who">— ${esc(l.text)}</p>`
      : l.label ? `<p class="ct-lab"><span>${esc(l.label)}</span>${esc(l.text)}</p>` : `<p class="ct-w">${esc(l.text)}</p>`).join("");
    return `<li class="ct-s"><div class="ct-sh"><b>${j + 1}<small>/${n}</small></b>${k ? `<span>${esc(k)}</span>` : ""}
        <button type="button" class="ct-mini" data-ct-slide="${j}" aria-label="Copy slide ${j + 1}">${COPY_IC}Copy</button></div>
      ${lines || `<p class="ct-lab">No words on this slide</p>`}${c.length ? `<p class="ct-col">Colour: ${c.map(esc).join(", ")}</p>` : ""}</li>`;
  }).join("");
  return `<ol class="ct-list">${slides}</ol>${p.caption ? `<div class="ct-cap"><b>Caption</b><p>${esc(String(p.caption).trim())}</p></div>` : ""}`;
}
