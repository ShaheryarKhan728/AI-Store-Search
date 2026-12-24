import { loadIndex, search, parseRules } from "./engine.js";
import { MeaningField } from "./field.js";
import { swatchURL } from "./pattern.js";

const CFG = { apiBase: "", publicKey: "", currency: "PKR", formMode: "preview", requestEndpoint: "", contactNote: "", ...(window.AISS_CONFIG || {}) };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rtl = (s) => /[\u0600-\u06FF]/.test(s);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const money = (n) => (n == null ? "" : `Rs ${Math.round(n).toLocaleString("en-PK")}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gsap = window.gsap;
if (gsap && window.ScrollTrigger) gsap.registerPlugin(window.ScrollTrigger);

const HERO_QUERIES = ["kala lawn suit 5000 se kam", "something warm for a winter wedding", "eid kurta for men under 10k", "سفید کرتا", "gift for chand raat"];
const EXAMPLES = ["black lawn suit under 5000", "kala lawn suit 5000 se kam", "light outfit for hot humid days", "eid kurta for men under 10k",
  "something warm for a winter wedding", "سفید کرتا", "abaya for office, not too fancy", "between 3000 and 6000 green", "gift for chand raat"];
const MARQUEE = ["kala lawn suit 5000 se kam", "eid kurta for men under 10k", "سفید کرتا", "something warm for a winter wedding", "gift for chand raat",
  "abaya for office", "20k tak formal suit", "light outfit for hot humid days", "گلابی فراک", "shoes for a sherwani"];

// ------------------------------------------------------------ shared bits
const swatches = new Map();
const swatch = (p) => { if (!swatches.has(p.id)) swatches.set(p.id, swatchURL(p, 300, 400)); return swatches.get(p.id); };

function chipsFor(f, { meaning = true } = {}) {
  if (!f) return [];
  const out = [];
  if (f.colors.length) out.push(["colour", f.colors.join(", "), f.colorWords?.length ? `from “${f.colorWords.join(", ")}”` : ""]);
  if (f.price_min != null && f.price_max != null) out.push(["price", `${money(f.price_min)} to ${money(f.price_max)}`, f.priceText ? `from “${f.priceText}”` : ""]);
  else if (f.price_max != null) out.push(["price", `up to ${money(f.price_max)}`, f.priceText ? `from “${f.priceText}”` : ""]);
  else if (f.price_min != null) out.push(["price", `from ${money(f.price_min)}`, f.priceText ? `from “${f.priceText}”` : ""]);
  if (f.category) out.push(["category", f.category, "one of the store's own categories"]);
  if (meaning) out.push(["meaning", f.search_text, "matched by meaning and keywords"]);
  return out;
}
const chipHTML = ([k, v]) => `<li class="chip c-${k}"><i>${esc(k)}</i>${rtl(v) ? `<bdi dir="rtl">${esc(v)}</bdi>` : esc(v)}</li>`;

function splitWords(el) {
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(part); return; }
          const w = document.createElement("span"); w.className = "w";
          const i = document.createElement("i"); i.textContent = part; w.append(i); frag.append(w);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    }
  };
  walk(el);
}

// ------------------------------------------------------------ start
let INDEX = null;
document.addEventListener("DOMContentLoaded", boot);

async function boot() {
  $("#marquee").innerHTML = [...MARQUEE, ...MARQUEE].map((q) => `<span${rtl(q) ? ' dir="rtl"' : ""}>${esc(q)}</span>`).join("");
  if (CFG.contactNote) $("#contact-note").textContent = CFG.contactNote;
  document.querySelectorAll(".split").forEach(splitWords);
  navShade();
  setupCode();
  setupForm();
  revealHeadings();
  try {
    INDEX = await loadIndex(new URL("../data/", import.meta.url).href);
  } catch (e) {
    console.error(e);
    $("#try-readout").textContent = "The sample catalogue could not be loaded.";
    return;
  }
  hero();
  readSection();
  weave();
  tryIt();
}

function navShade() {
  const nav = $(".nav"), hero = $(".hero");
  new IntersectionObserver(([e]) => nav.classList.toggle("solid", !e.isIntersecting), { rootMargin: "-70px 0px 0px 0px" }).observe(hero);
}

function revealHeadings() {
  if (!gsap || reduced) return;
  gsap.from(".hero h1 .w > i", { yPercent: 110, opacity: 0, duration: 0.9, ease: "power4.out", stagger: 0.05, delay: 0.1 });
  gsap.from(".hero .lede, .hero .searchbar, .hero .cta", { y: 24, opacity: 0, duration: 0.8, ease: "power3.out", stagger: 0.1, delay: 0.5 });
  document.querySelectorAll("main h2.split").forEach((h) => {
    gsap.from(h.querySelectorAll(".w > i"), { yPercent: 105, rotate: 4, opacity: 0, duration: 0.8, ease: "power3.out", stagger: 0.045,
      scrollTrigger: { trigger: h, start: "top 85%" } });
  });
}

// ------------------------------------------------------------ hero: typed searches and the 3D meaning space
async function hero() {
  const field = new MeaningField($("#hero-field"), INDEX, { labels: $("#hero-tags"), threads: 6, shift: 0.22, tile: 0.9,
    palette: { thread: "#22101c", star: "#2ec4b6", dust: "#22101c" } });
  const typed = $("#hero-typed"), chips = $("#hero-chips");
  let i = 0;
  for (;;) {
    const q = HERO_QUERIES[i++ % HERO_QUERIES.length];
    typed.setAttribute("dir", rtl(q) ? "rtl" : "ltr");
    chips.innerHTML = "";
    if (reduced) typed.textContent = q;
    else for (let n = 1; n <= q.length; n++) { typed.textContent = q.slice(0, n); await sleep(rtl(q) ? 90 : 48 + Math.random() * 40); }
    const res = search(INDEX, q, { limit: 8 });
    field.show(res);
    chips.innerHTML = chipsFor(res.filters).map(chipHTML).join("");
    if (gsap && !reduced) gsap.from(chips.children, { y: 12, opacity: 0, scale: 0.9, duration: 0.45, ease: "back.out(2)", stagger: 0.08 });
    await sleep(reduced ? 7000 : 4600);
    if (!reduced) for (let n = q.length; n >= 0; n--) { typed.textContent = q.slice(0, n); await sleep(14); }
    field.clear();
    chips.innerHTML = "";
    await sleep(380);
  }
}

// ------------------------------------------------------------ the query comes apart into what it asks for
function readSection() {
  const q = "kala lawn suit 5000 se kam";
  const f = parseRules(q, INDEX.categories);
  const toks = q.split(" ");
  $("#read-query").innerHTML = toks.map((t, i) => `<span class="tok" data-i="${i}">${esc(t)}</span>`).join("");
  const rows = [
    { k: "colour", label: "Colour", val: f.colors.join(", "), from: "“kala” is Roman Urdu for black", toks: [0], tint: "var(--kohl)" },
    { k: "price", label: "Budget", val: `up to ${money(f.price_max)}`, from: "“5000 se kam” means less than 5000", toks: [3, 4, 5], tint: "var(--rani)" },
    { k: "category", label: "Category", val: f.category, from: "“lawn suit” matches the store's Lawn Suits", toks: [1, 2], tint: "#e8b92f" },
    { k: "meaning", label: "Meaning", val: f.search_text, from: "what is left is matched by meaning and keywords", toks: [0, 1, 2], tint: "var(--firozi)" },
  ];
  $("#read-out").innerHTML = rows.map((r) => `<div class="rcard" data-k="${r.k}"><b>${esc(r.label)}</b><span class="val">${esc(r.val)}</span><span class="from">${esc(r.from)}</span></div>`).join("");
  if (!gsap || reduced) return;
  const cards = [...document.querySelectorAll(".rcard")];
  const tokEls = [...document.querySelectorAll("#read-query .tok")];
  const wide = matchMedia("(min-width: 901px)").matches;
  const tl = gsap.timeline({ scrollTrigger: wide
    ? { trigger: ".read-pin", start: "top top", end: "+=1400", pin: true, scrub: 0.6 }
    : { trigger: "#read-stage", start: "top 75%", end: "bottom 60%", scrub: 0.6 } });
  tl.from("#read-query .tok", { y: 30, opacity: 0, stagger: 0.08, duration: 0.4 });
  rows.forEach((r, i) => {
    tl.to(tokEls.filter((_, j) => r.toks.includes(j)), { backgroundColor: r.tint, color: r.k === "colour" ? "#fff3f6" : "#22101c", duration: 0.25 }, ">");
    tl.from(cards[i], { x: 60, opacity: 0, rotate: 2, duration: 0.5, ease: "power2.out" }, "<");
    if (i < rows.length - 1) tl.to(tokEls, { backgroundColor: "transparent", color: "inherit", duration: 0.2 }, "+=0.3");
  });
}

// ------------------------------------------------------------ keyword + meaning, merged
function weave() {
  const q = $("#weave-q").textContent;
  const res = search(INDEX, q, { limit: 5 });
  const byId = new Map(INDEX.products.map((p) => [p.id, p]));
  const item = (p, note) => `<li><img src="${swatch(p)}" alt=""><span>${esc(p.title)}<small>${esc(note)}</small></span></li>`;
  const board = $("#weave-board");
  $("[data-col=kw] ol", board).innerHTML = res.keyword.slice(0, 5).map((id) => item(byId.get(id), money(byId.get(id).price))).join("");
  $("[data-col=vec] ol", board).innerHTML = res.meaning.slice(0, 5).map((id) => item(byId.get(id), money(byId.get(id).price))).join("");
  $("[data-col=merged] ol", board).innerHTML = res.results.map((r) =>
    item(r, [r.keyword_rank && `keyword #${r.keyword_rank}`, r.meaning_rank && `meaning #${r.meaning_rank}`].filter(Boolean).join(" · "))).join("");
  if (!gsap || reduced) return;
  const tl = gsap.timeline({ scrollTrigger: { trigger: board, start: "top 80%", end: "bottom 55%", scrub: 0.7 } });
  tl.from("[data-col=kw] li", { x: -80, opacity: 0, stagger: 0.08 })
    .from("[data-col=vec] li", { x: 80, opacity: 0, stagger: 0.08 }, "<")
    .from("[data-col=merged] li", { y: 40, scale: 0.85, opacity: 0, stagger: 0.12, ease: "back.out(1.6)" }, ">-0.1");
  gsap.from(".steps li", { y: 30, opacity: 0, stagger: 0.1, duration: 0.6, ease: "power2.out", scrollTrigger: { trigger: ".steps", start: "top 85%" } });
}

// ------------------------------------------------------------ try it
function tryIt() {
  const live = !!(CFG.apiBase && CFG.publicKey);
  const field = live ? null : new MeaningField($("#try-field"), INDEX, { labels: $("#try-tags"), threads: 5, interactive: false,
    palette: { thread: "#2ec4b6", star: "#de2a6b", dust: "#fff3f6" } });
  if (live) {
    $(".try-space").hidden = true;
    $("#try-note").textContent = "Searching a live store through the AI Store Search API.";
  }
  const input = $("#try-q"), cards = $("#try-cards"), readout = $("#try-readout");
  $("#try-examples").innerHTML = EXAMPLES.map((q) => `<button type="button"${rtl(q) ? ' dir="rtl"' : ""}>${esc(q)}</button>`).join("");
  let seq = 0;
  async function run(q) {
    const my = ++seq;
    q = q.trim();
    document.querySelectorAll("#try-examples button").forEach((b) => b.setAttribute("aria-pressed", b.textContent === q));
    if (!q) { cards.innerHTML = ""; readout.innerHTML = ""; field?.clear(); return; }
    let res;
    try { res = live ? await liveSearch(q) : search(INDEX, q, { limit: 12 }); }
    catch (e) { if (my === seq) readout.textContent = "The search service did not answer. Try again in a moment."; return; }
    if (my !== seq) return;
    field?.show(res);
    const t = res.timings_ms?.total;
    readout.innerHTML = `<ul class="chips">${chipsFor(res.filters, { meaning: false }).map(chipHTML).join("")}</ul>` +
      `<span>${res.total} ${res.total === 1 ? "match" : "matches"}${t != null ? `, ${t < 1 ? "under 1" : Math.round(t)} ms` : ""}</span>`;
    if (!res.results.length) { cards.innerHTML = `<li class="empty">Nothing in the sample store fits that. Try one of the searches above.</li>`; return; }
    cards.innerHTML = res.results.map((r) => {
      const why = [r.keyword_rank && `<span class="k">keyword #${r.keyword_rank}</span>`, r.meaning_rank && `<span class="m">meaning #${r.meaning_rank}</span>`,
        r.color_match && "<span>colour</span>", r.category_match && "<span>category</span>"].filter(Boolean).join("");
      const img = r.image_url && live ? r.image_url : r.colors ? swatch(r) : "";
      return `<li class="card">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ""}<div class="info"><span class="t">${esc(r.title)}</span>` +
        `<span class="p">${esc(money(r.price))}</span><div class="why">${why}</div></div></li>`;
    }).join("");
    if (gsap && !reduced) gsap.from(cards.children, { y: 18, opacity: 0, duration: 0.4, stagger: 0.035, ease: "power2.out" });
  }
  let timer;
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => run(input.value), 220); });
  $("#try-form").addEventListener("submit", (e) => { e.preventDefault(); run(input.value); });
  $("#try-examples").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    input.value = b.textContent; run(b.textContent);
  });
  input.value = EXAMPLES[0];
  run(EXAMPLES[0]);
}

async function liveSearch(q) {
  const url = `${CFG.apiBase.replace(/\/$/, "")}/v1/search?q=${encodeURIComponent(q)}&limit=12`;
  const r = await fetch(url, { headers: { "X-Search-Key": CFG.publicKey } });
  if (!r.ok) throw new Error(`search ${r.status}`);
  const d = await r.json();
  const f = d.filters || { colors: [], search_text: q };
  return { ...d, filters: { colors: [], ...f } };
}

// ------------------------------------------------------------ code snippets
function setupCode() {
  const host = CFG.apiBase || "https://search.your-domain.com";
  const key = "pk_your_public_key";
  const snippets = [
    ["Search box", `<div id="ai-search"></div>\n<script src="${host}/widget.js"\n        data-key="${key}" data-currency="${CFG.currency}" async></script>`],
    ["Search API", `curl "${host}/v1/search?q=kala%20lawn%20suit%205000%20se%20kam&limit=10" \\\n  -H "X-Search-Key: ${key}"`],
    ["Upload products", `curl -X POST ${host}/v1/products/csv \\\n  -H "Authorization: Bearer sk_your_admin_key" \\\n  -F file=@products.csv`],
    ["Your own results", `// draw results in your own design\ndocument.addEventListener("aisearch:results", (e) => {\n  renderGrid(e.detail.results);   // title, price, url, image_url, ...\n});`],
  ];
  const tabs = $("#code-tabs"), code = $("#code-text");
  tabs.innerHTML = snippets.map(([n], i) => `<button type="button" role="tab" id="tab-${i}" aria-selected="${i === 0}">${esc(n)}</button>`).join("");
  const show = (i) => {
    code.innerHTML = esc(snippets[i][1]).replace(/(&quot;.*?&quot;)/g, '<span class="tok-s">$1</span>').replace(/^(\s*\/\/.*)$/gm, '<span class="tok-c">$1</span>')
      .replace(/\b(data-[a-z]+|src|-H|-F|-X)\b/g, '<span class="tok-a">$1</span>');
    tabs.querySelectorAll("button").forEach((b, j) => b.setAttribute("aria-selected", i === j));
  };
  tabs.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(+b.id.slice(4)); });
  tabs.addEventListener("keydown", (e) => {
    const cur = [...tabs.children].findIndex((b) => b.getAttribute("aria-selected") === "true");
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (d) { const n = (cur + d + snippets.length) % snippets.length; show(n); tabs.children[n].focus(); }
  });
  show(0);
  $("#copy-btn").addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(code.textContent); e.target.textContent = "Copied"; }
    catch { getSelection().selectAllChildren(code); e.target.textContent = "Selected, press Ctrl+C"; }
    setTimeout(() => (e.target.textContent = "Copy"), 2200);
  });
}

// ------------------------------------------------------------ key requests
function setupForm() {
  const form = $("#keys-form"), msg = $("#form-msg");
  form.addEventListener("blur", (e) => e.target.matches?.("input,textarea,select") && e.target.setAttribute("data-touched", ""), true);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "form-msg";
    form.querySelectorAll("[required]").forEach((el) => el.setAttribute("data-touched", ""));
    if (!form.checkValidity()) {
      const bad = form.querySelector(":invalid");
      msg.textContent = `Please fill in ${bad.closest("label")?.firstChild?.textContent?.trim().toLowerCase() || "the highlighted field"}.`;
      msg.classList.add("bad"); bad.focus(); return;
    }
    if (form.company_url.value) return; // a bot filled the hidden field
    const data = new FormData(form);
    const payload = Object.fromEntries([...data.keys()].filter((k) => !["form-name", "company_url"].includes(k))
      .map((k) => [k, k === "languages" ? data.getAll(k) : data.get(k)]));
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      if (CFG.formMode === "netlify") {
        const r = await fetch("/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(data).toString() });
        if (!r.ok) throw new Error(r.status);
      } else if (CFG.formMode === "endpoint" && CFG.requestEndpoint) {
        const r = await fetch(CFG.requestEndpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload) });
        if (!r.ok) throw new Error(r.status);
      } else {
        msg.textContent = "This preview isn't connected to an inbox yet, so nothing was sent.";
        msg.classList.add("bad");
        return;
      }
      form.reset();
      msg.textContent = `Thanks, ${payload.name.split(" ")[0]}. Your request is in, and we'll reply by email.`;
      msg.classList.add("ok");
    } catch {
      msg.textContent = "That didn't go through. Please try again in a minute.";
      msg.classList.add("bad");
    } finally { btn.disabled = false; }
  });
}
