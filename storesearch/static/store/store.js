// Plainsong: the demo store's page logic. Plain JavaScript, no build step.
//
// Data: GET /store/api/catalog (every product in the store, from the same table the search
// index is built from) and GET /store/api/test-searches (the labelled WANDS searches).
// Search: GET /v1/search with the store's public key, as any store front would call it.

import { plate, familyOf } from "./drawings.js";
import { PHOTOS, FAMILY_GROUP, DEPT_GROUP, photoUrl, photosFor } from "./photos.js";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PAGE = 48;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

const params = new URLSearchParams(location.search);
const PREVIEW = window.PLAINSONG_PREVIEW || null; // a static copy with saved answers (see scripts/build_store_preview.py)
const API = (params.get("api") || "").replace(/\/$/, "") || (PREVIEW ? "" : location.origin);
let KEY = params.get("key") || localStorage.getItem("plainsong_key") || "";

const state = {
  products: [], byId: new Map(), tests: new Map(), dept: "All", list: [], shown: 0,
  mode: "browse", lastRes: null, seq: 0, energy: 0, judging: false, machine: false,
};

// ---------- text clean-up: WANDS text is lower case with spaced punctuation ----------
const SMALL = new Set(["a", "an", "and", "or", "of", "the", "for", "with", "in", "on", "to", "by", "at"]);
function tidyRaw(s) {
  return String(s || "")
    .replace(/\s+''/g, "″").replace(/\s+'(?=\s|$)/g, "′").replace(/\s+([,.;:!?%)])/g, "$1").replace(/\(\s+/g, "(")
    .replace(/\s+(n't|'s|'re|'ll|'ve|'d|'m)\b/g, "$1").replace(/\s+-\s+/g, " – ").replace(/\s{2,}/g, " ").trim();
}
export function titleCase(s) {
  return tidyRaw(s).split(" ").map((w, i) => (i > 0 && SMALL.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
function sentenceCase(s) {
  return tidyRaw(s).replace(/(^|[.!?]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bi\b/g, "I");
}
const SMALL_DEPT = 10; // departments with fewer pieces than this are shown together as Odds & Ends
let bigDepts = new Set();
const rawDept = (p) => (p.c || "").split(" / ")[0];
const dept = (p) => (bigDepts.has(rawDept(p)) ? rawDept(p) : "Odds & Ends");
const inches = (n) => (Math.round(n * 10) / 10).toString().replace(/\.0$/, "") + "″";
function dims(p) {
  const d = p.dim || {};
  return ["w", "h", "d"].filter((k) => d[k]).map((k) => `${k.toUpperCase()} ${inches(d[k])}`).join(" · ");
}
const num = (i) => "No. " + String(i + 1).padStart(4, "0");

// ---------- data access: live API or the saved preview ----------
async function getJSON(path) {
  const r = await fetch(API + path, { headers: { "X-Search-Key": KEY } });
  if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status}`), { status: r.status });
  return r.json();
}
async function loadCatalog() {
  if (PREVIEW) return PREVIEW.catalog;
  return getJSON("/store/api/catalog");
}
async function loadTests() {
  if (PREVIEW) return PREVIEW.tests || [];
  try { return await getJSON("/store/api/test-searches"); } catch { return []; }
}
const norm = (q) => q.toLowerCase().replace(/\s+/g, " ").trim();
async function searchApi(q, limit = PAGE) {
  if (PREVIEW) return previewSearch(q, limit);
  const r = await fetch(`${API}/v1/search?q=${encodeURIComponent(q)}&limit=${limit}`, { headers: { "X-Search-Key": KEY } });
  if (!r.ok) throw new Error(`search failed: ${r.status}`);
  return r.json();
}
// In the static preview only: saved answers from the real search for the listed searches, and a
// plain word match for anything else, labelled as such on the page.
function previewSearch(q, limit) {
  const saved = PREVIEW.answers[norm(q)];
  if (saved) return Promise.resolve({ ...saved, results: saved.results.slice(0, limit), preview_saved: true });
  const words = norm(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  const scored = [];
  for (const p of state.products) {
    const hay = `${p.t} ${p.k} ${p.c} ${p.st || ""} ${p.m || ""}`.toLowerCase();
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += p.t.includes(w) ? 2 : 1;
    if (s) scored.push([s, p]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  const results = scored.slice(0, limit).map(([, p]) => ({ id: p.id, title: p.t, category: p.c, product_class: p.k }));
  return new Promise((res) => setTimeout(() => res({
    query: q, filters: null, results, total: scored.length, keyword_hits: scored.length,
    models: { embedding: "preview: plain word match" }, timings_ms: { total: 0 }, preview_fallback: true,
  }), 220));
}

// ---------- headline: letters breathe in width ----------
function setupHeadline() {
  const h = $("#say");
  h.querySelectorAll(".w").forEach((w) => {
    w.innerHTML = [...w.textContent].map((c) => c === " " ? " " : `<span class="l">${esc(c)}</span>`).join("");
  });
  const letters = [...h.querySelectorAll(".l")];
  if (REDUCED) return;
  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(h);
  const t0 = performance.now();
  const tick = (t) => {
    if (visible) {
      const k = (t - t0) / 1000, boost = Math.min(1, state.energy);
      letters.forEach((el, i) => {
        const v = 90 + Math.sin(k * 1.3 - i * 0.42) * (16 + boost * 12);
        el.style.setProperty("--s", Math.max(60, Math.min(118, v)).toFixed(1) + "%");
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- the "room tone" line under the search: quiet when idle, lively while typing ----------
function setupTone() {
  const cv = $("#tone"), ctx = cv.getContext("2d");
  const fit = () => { const r = cv.getBoundingClientRect(); cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio; };
  fit(); addEventListener("resize", fit);
  let phase = 0;
  const draw = () => {
    const w = cv.width, h = cv.height, mid = h / 2, e = state.energy;
    ctx.clearRect(0, 0, w, h);
    const lines = [["#1f2f7a", 0, 1.6], ["#ff5b24", 1.7, 1.2]];
    for (const [color, off, lw] of lines) {
      ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = lw * devicePixelRatio;
      for (let x = 0; x <= w; x += 3 * devicePixelRatio) {
        const u = x / w;
        const env = Math.sin(Math.PI * u) ** 1.5;
        const y = mid + env * (2 + e * mid * 0.85) * (Math.sin(u * 22 + phase + off) * 0.6 + Math.sin(u * 61 - phase * 1.7 + off) * 0.3 + Math.sin(u * 7 + phase * 0.4) * 0.4);
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    phase += 0.05 + e * 0.22;
    state.energy *= 0.965;
    if (!REDUCED) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// ---------- placeholder that types out real searches ----------
function setupTypewriter(phrases) {
  const input = $("#q");
  if (REDUCED || !phrases.length) return;
  let i = 0, j = 0, dir = 1, wait = 0;
  setInterval(() => {
    if (document.activeElement === input || input.value) return;
    const p = phrases[i % phrases.length];
    if (wait > 0) { wait--; return; }
    j += dir;
    input.placeholder = p.slice(0, j) + (dir > 0 ? "▍" : "");
    if (j >= p.length) { dir = -1; wait = 28; }
    if (j <= 0) { dir = 1; i++; wait = 4; }
  }, 55);
}

// ---------- photos ----------
// A photo that can't load (offline, blocked host, the static preview) leaves a printed panel, not a broken box.
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.closest(".photo-stack, .chapter, .room")) img.parentElement.classList.add("nophoto");
}, true);
function setupPhotos() {
  const box = $("#photos");
  const heroes = photosFor("hero").concat(photosFor("sofa").slice(0, 1), photosFor("outdoor").slice(0, 1), photosFor("bed").slice(1, 2));
  heroes.forEach((p, i) => {
    const f = document.createElement("figure");
    f.innerHTML = `<img src="${esc(photoUrl(p, 1100))}" alt="${esc(p.alt)}" referrerpolicy="no-referrer" ${i ? 'loading="lazy"' : ""}>
      <figcaption class="mono">Photo: ${esc(p.by)} / Unsplash</figcaption>`;
    box.appendChild(f);
  });
  const figs = [...box.querySelectorAll("figure")];
  let k = 0;
  figs[0]?.classList.add("on");
  if (!REDUCED && figs.length > 1) setInterval(() => { figs[k].classList.remove("on"); k = (k + 1) % figs.length; figs[k].classList.add("on"); }, 6500);
  const seen = new Set();
  $("#credits").innerHTML = PHOTOS.filter((p) => !seen.has(p.by) && seen.add(p.by))
    .map((p) => `<div><a href="${esc(p.by_url)}?utm_source=plainsong&amp;utm_medium=referral" rel="noopener">${esc(p.by)}</a></div>`).join("");
}

// ---------- departments ----------
function renderDepts() {
  const raw = new Map();
  for (const p of state.products) raw.set(rawDept(p), (raw.get(rawDept(p)) || 0) + 1);
  bigDepts = new Set([...raw].filter(([d, n]) => d && n >= SMALL_DEPT).map(([d]) => d));
  const counts = new Map();
  for (const p of state.products) counts.set(dept(p), (counts.get(dept(p)) || 0) + 1);
  const list = [["All", state.products.length], ...[...counts].sort((a, b) => b[1] - a[1])];
  $("#depts").innerHTML = list.map(([d, n]) => `<button class="dept" type="button" data-d="${esc(d)}" aria-pressed="${d === state.dept}">${esc(d)}<sup>${n}</sup></button>`).join("");
}
function chooseDept(d) {
  state.dept = d;
  $("#depts").querySelectorAll(".dept").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.d === d)));
  const ch = $("#chapter");
  if (d === "All") ch.hidden = true;
  else {
    const ph = photosFor(DEPT_GROUP[d] || "hero")[0];
    $("#chapter-h").textContent = d;
    $("#chapter-n").textContent = `${state.products.filter((p) => dept(p) === d).length} pieces`;
    $("#chapter-img").parentElement.classList.remove("nophoto");
    $("#chapter-img").src = photoUrl(ph, 900);
    $("#chapter-img").alt = ph.alt;
    $("#chapter-credit").textContent = `Photo: ${ph.by} / Unsplash`;
    ch.hidden = false;
  }
  clearSearch();
}

// ---------- the grid ----------
const io = REDUCED ? null : new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}, { rootMargin: "0px 0px -6% 0px" });

function cardHTML(p, i, opts = {}) {
  const sub = [p.k, p.st].filter(Boolean).join(" · ");
  const spec = dims(p);
  const label = opts.labels ? opts.labels[p.id] : undefined;
  const stamp = opts.labels ? (label === undefined ? `<span class="stamp unk">Not judged</span>`
    : label >= 1 ? `<span class="stamp exact">Exact</span>` : label > 0 ? `<span class="stamp partial">Partial</span>` : `<span class="stamp none">Not relevant</span>`) : "";
  return `<article class="card" tabindex="0" data-id="${esc(p.id)}" style="--d:${opts.delay ?? 0}">
    ${stamp}
    <div class="no mono"><span>${opts.rank ? `<em class="rank">#${opts.rank}</em> ` : ""}${num(p._i)}</span><b>${esc(familyOf(p))}</b></div>
    ${plate(p)}
    <h3>${esc(titleCase(p.t))}</h3>
    ${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
    ${spec ? `<div class="spec mono">${esc(spec)}</div>` : ""}
  </article>`;
}

function paint(append = false) {
  const grid = $("#grid");
  const slice = state.list.slice(state.shown, state.shown + PAGE);
  const labels = state.mode === "search" ? currentLabels() : null;
  const html = slice.map((p, j) => cardHTML(p, state.shown + j, {
    delay: Math.min(j, 16) * 45, rank: state.mode === "search" ? state.shown + j + 1 : 0, labels,
  })).join("");
  if (!append) grid.innerHTML = "";
  if (!state.list.length) grid.innerHTML = emptyHTML();
  else grid.insertAdjacentHTML("beforeend", html);
  state.shown += slice.length;
  grid.querySelectorAll(".card:not(.in)").forEach((c) => (io ? io.observe(c) : c.classList.add("in")));
  $("#more").hidden = state.shown >= state.list.length;
}
function emptyHTML() {
  return `<div class="empty"><h3>Nothing yet</h3><p>No pieces match that. Try saying it another way, or tap one of the searches above.</p></div>`;
}
function browse() {
  state.mode = "browse";
  state.list = state.dept === "All" ? state.products : state.products.filter((p) => dept(p) === state.dept);
  state.shown = 0;
  $("#heading").innerHTML = state.dept === "All" ? "Everything in the shop" : `Everything in ${esc(state.dept)}`;
  $("#why").innerHTML = `<span class="pill ghost">${state.list.length} pieces</span>`;
  $("#machine").hidden = true;
  $("#judge").hidden = true;
  paint();
}

// ---------- search ----------
let timer;
function onType(e) {
  state.energy = Math.min(1.2, state.energy + 0.35);
  const q = e.target.value;
  if (e.target.id === "q") $("#mini-q").value = q; else $("#q").value = q;
  clearTimeout(timer);
  if (q.trim().length < 3) { if (!q.trim() && state.mode === "search") clearSearch(); return; }
  timer = setTimeout(() => runSearch(q.trim()), 450);
}
function clearSearch() {
  $("#q").value = ""; $("#mini-q").value = "";
  history.replaceState(null, "", location.pathname + keepParams({ q: null }));
  browse();
}
function keepParams(change) {
  const p = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(change)) v == null ? p.delete(k) : p.set(k, v);
  const s = p.toString();
  return s ? "?" + s : "";
}

async function runSearch(q) {
  const mySeq = ++state.seq;
  $("#heading").innerHTML = `Looking for <q>${esc(q)}</q> <span class="busy"><i></i><i></i><i></i></span>`;
  try {
    const res = await searchApi(q, PAGE);
    if (mySeq !== state.seq) return;
    state.energy = 1.4;
    state.lastRes = res;
    state.mode = "search";
    state.list = res.results.map((r) => state.byId.get(r.id) || { id: r.id, t: r.title, c: r.category || "", k: r.product_class || "", _i: -1 });
    state.shown = 0;
    history.replaceState(null, "", location.pathname + keepParams({ q }));
    renderReadout(res);
    paint();
    if (scrollY < $("#readout").offsetTop - 200) $("#readout").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" });
  } catch (err) {
    if (mySeq !== state.seq) return;
    $("#heading").innerHTML = `Search isn't answering`;
    $("#why").innerHTML = `<span class="pill alt">${esc(err.message)}</span>`;
  }
}

function money(n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 }); }
function renderReadout(res) {
  const f = res.filters || {};
  $("#heading").innerHTML = `${res.total ? `${res.total} for` : "Nothing for"} <q>${esc(res.query)}</q>`;
  const pills = [];
  if (f.price_min != null && f.price_max != null) pills.push(`${money(f.price_min)} to ${money(f.price_max)}`);
  else if (f.price_max != null) pills.push(`under ${money(f.price_max)}`);
  else if (f.price_min != null) pills.push(`over ${money(f.price_min)}`);
  for (const c of f.colors || []) pills.push(c);
  if (f.category) pills.push(f.category);
  const read = pills.map((p, i) => `<span class="pill" style="animation-delay:${i * 70}ms">${esc(p)}</span>`).join("");
  const what = f.search_text && norm(f.search_text) !== norm(res.query) ? `<span class="pill ghost">searched for “${esc(f.search_text)}”</span>` : "";
  $("#why").innerHTML = (read ? `<span class="mono">Read as</span>${read}` : "") + what +
    (res.preview_fallback ? `<span class="pill alt">Preview: plain word match, not the AI search</span>` : "") +
    (res.preview_saved ? `<span class="pill ghost">Preview: saved answer from the real search</span>` : "");
  const m = res.models || {}, t = res.timings_ms || {};
  const rows = [["Meaning model", m.embedding || "none"], ["Reranker", m.reranker || "off"], ["Filter reader", m.llm || "rules"],
    ["Read by", f.source || "–"], ["Word matches", res.keyword_hits ?? "–"], ["Time", t.total != null ? `${Math.round(t.total)} ms` : "–"]];
  $("#machine").innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  $("#machine").hidden = !state.machine;
  renderJudge(res);
}

function currentLabels() {
  const t = state.lastRes && state.tests.get(norm(state.lastRes.query));
  return t ? t.labels : null;
}
function renderJudge(res) {
  const t = state.tests.get(norm(res.query));
  const box = $("#judge");
  if (!t) { box.hidden = true; document.body.classList.remove("judging"); return; }
  const top = res.results.slice(0, 12);
  const c = { exact: 0, partial: 0, none: 0, unk: 0 };
  for (const r of top) {
    const g = t.labels[r.id];
    if (g === undefined) c.unk++; else if (g >= 1) c.exact++; else if (g > 0) c.partial++; else c.none++;
  }
  const found = res.results.filter((r) => t.labels[r.id] >= 1).length;
  box.innerHTML = `<span>People judged this search. Top ${top.length}:</span>
    <span class="meter" aria-hidden="true"><span class="m-exact"></span><span class="m-partial"></span><span class="m-none"></span><span class="m-unk"></span></span>
    <span>${c.exact} exact · ${c.partial} partial · ${c.none} not relevant · ${c.unk} not judged</span>
    <span>Exact matches found in the first ${res.results.length}: ${found} of ${t.exact}</span>
    <button class="chipbtn mono" type="button" id="judge-btn" aria-pressed="${state.judging}">${state.judging ? "Hide" : "Show"} judgements</button>`;
  box.hidden = false;
  requestAnimationFrame(() => {
    const spans = box.querySelectorAll(".meter span");
    [c.exact, c.partial, c.none, c.unk].forEach((n, i) => (spans[i].style.flexGrow = n));
  });
  document.body.classList.toggle("judging", state.judging);
}

// ---------- tries (real test searches) ----------
const FALLBACK_TRIES = ["sofa for a small living room", "outdoor set for six", "grey bedding for a teen", "tall buffet cabinet", "round wall mirror", "kids chair"];
function renderTries() {
  const tests = [...state.tests.values()];
  const items = tests.length ? tests.map((t) => [t.q, `${t.exact} exact`]) : FALLBACK_TRIES.map((q) => [q, ""]);
  // the typewriter shows the plainer searches: ones people judged and that read like a request
  const nice = tests.filter((t) => t.exact >= 5 && /^[a-z ]+$/.test(t.q) && t.q.includes(" ")).map((t) => t.q);
  const html = items.map(([q, n]) => `<button class="try" type="button" data-q="${esc(q)}">${esc(q)}${n ? `<small>${esc(n)}</small>` : ""}</button>`).join("");
  const track = $("#tries");
  track.innerHTML = html + html.replace(/<button /g, '<button tabindex="-1" aria-hidden="true" ');
  track.style.setProperty("--dur", Math.max(30, items.length * 4) + "s");
  return nice.length >= 3 ? nice : items.map(([q]) => q);
}

// ---------- drawer ----------
function openDrawer(id) {
  const p = state.byId.get(id);
  if (!p) return;
  const ph = photosFor(FAMILY_GROUP[familyOf(p)] || DEPT_GROUP[dept(p)] || "hero");
  const room = ph[p._i % ph.length];
  const rows = [["Type", p.k], ["Department", (p.c || "").split(" / ").join(" › ")], ["Size", dims(p)], ["Style", p.st], ["Material", p.m],
    ["Seats", p.s], ["Colours", (p.col || []).join(", ")], ["Brand", p.b], ["Product id", p.id]].filter(([, v]) => v);
  $("#d-no").textContent = num(p._i);
  $("#d-body").innerHTML = `
    <div class="bigplate">${plate(p)}</div>
    <h2>${esc(titleCase(p.t))}</h2>
    ${p.d ? `<p class="desc">${esc(sentenceCase(p.d))}${p.d.length >= 420 ? "…" : ""}</p>` : ""}
    <table class="mono">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
    <figure class="room"><img src="${esc(photoUrl(room, 1000))}" alt="${esc(room.alt)}" referrerpolicy="no-referrer">
      <figcaption class="mono">A room like this, not this exact piece. Photo: ${esc(room.by)} / Unsplash</figcaption></figure>
    <h4>More like this <span class="busy" id="alike-busy"><i></i><i></i><i></i></span></h4>
    <div class="alike" id="alike"></div>`;
  $("#drawer").classList.add("open"); $("#drawer").setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  requestAnimationFrame(() => $("#d-body .plate").classList.add("in"));
  history.replaceState(null, "", location.pathname + keepParams({ p: id }));
  const mySeq = ++drawerSeq;
  searchApi(titleCase(p.t), 10).then((res) => {
    if (mySeq !== drawerSeq) return;
    const alike = res.results.filter((r) => r.id !== p.id).slice(0, 6).map((r) => state.byId.get(r.id)).filter(Boolean);
    $("#alike").innerHTML = alike.map((q, j) => cardHTML(q, j, { delay: j * 60 })).join("") || `<p class="mono">Nothing close.</p>`;
    $("#alike").querySelectorAll(".card").forEach((c) => requestAnimationFrame(() => c.classList.add("in")));
  }).catch(() => ($("#alike").innerHTML = `<p class="mono">Search isn't answering.</p>`)).finally(() => $("#alike-busy")?.remove());
}
let drawerSeq = 0;
function closeDrawer() {
  $("#drawer").classList.remove("open"); $("#drawer").setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open");
  history.replaceState(null, "", location.pathname + keepParams({ p: null }));
}

// ---------- wiring ----------
function wire() {
  $("#ask").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); const q = $("#q").value.trim(); if (q) runSearch(q); });
  $("#mini").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); const q = $("#mini-q").value.trim(); if (q) runSearch(q); });
  $("#q").addEventListener("input", onType);
  $("#mini-q").addEventListener("input", onType);
  $("#tries").addEventListener("click", (e) => {
    const b = e.target.closest(".try"); if (!b) return;
    $("#q").value = $("#mini-q").value = b.dataset.q; state.energy = 1.2; runSearch(b.dataset.q);
  });
  $("#depts").addEventListener("click", (e) => { const b = e.target.closest(".dept"); if (b) chooseDept(b.dataset.d); });
  const openFrom = (e) => { const c = e.target.closest(".card"); if (c) openDrawer(c.dataset.id); };
  $("#grid").addEventListener("click", openFrom);
  $("#drawer").addEventListener("click", openFrom);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
    if (e.key === "Enter" && e.target.classList?.contains("card")) openDrawer(e.target.dataset.id);
    if (e.key === "/" && document.activeElement.tagName !== "INPUT") { e.preventDefault(); $("#q").focus(); }
  });
  $("#d-x").addEventListener("click", closeDrawer);
  $("#scrim").addEventListener("click", closeDrawer);
  $("#more-btn").addEventListener("click", () => paint(true));
  $("#readout").addEventListener("click", (e) => {
    if (e.target.id !== "judge-btn") return;
    state.judging = !state.judging;
    renderJudge(state.lastRes);
    state.shown = 0; paint();
  });
  $("#machine-btn").addEventListener("click", (e) => {
    state.machine = !state.machine;
    e.currentTarget.setAttribute("aria-pressed", String(state.machine));
    $("#machine").hidden = !state.machine || state.mode !== "search";
  });
  const bar = $("#bar"), hero = $("#ask");
  new IntersectionObserver(([en]) => bar.classList.toggle("scrolled", !en.isIntersecting)).observe(hero);
  $("#keyform").addEventListener("submit", (e) => {
    e.preventDefault(); const k = $("#keyinput").value.trim();
    if (k) { localStorage.setItem("plainsong_key", k); location.search = keepParams({ key: k }); }
  });
}

function askForKey(msg) {
  $("#keybox").hidden = false;
  $("#count").textContent = msg;
}

async function start() {
  setupHeadline(); setupTone(); setupPhotos(); wire();
  if (!PREVIEW && !KEY) return askForKey("no store chosen");
  let cat;
  try { cat = await loadCatalog(); }
  catch (err) { return askForKey(err.status === 401 ? "that key isn't known" : "the search service isn't answering"); }
  if (!PREVIEW) localStorage.setItem("plainsong_key", KEY);
  cat.products.forEach((p, i) => { p._i = i; state.byId.set(p.id, p); });
  state.products = cat.products;
  $("#count").textContent = `${cat.store.count.toLocaleString()} pieces · ${cat.store.name}`;
  for (const t of await loadTests()) state.tests.set(norm(t.q), t);
  setupTypewriter(renderTries());
  renderDepts();
  const q = params.get("q");
  if (q) { $("#q").value = q; runSearch(q); } else browse();
  if (params.get("p")) openDrawer(params.get("p"));
}
start();
