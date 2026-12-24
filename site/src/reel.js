// Reel mode: a 1080 x 1920 loop for screen recording.
import { loadIndex, search } from "./engine.js";
import { MeaningField } from "./field.js";
import { swatchURL } from "./pattern.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rtl = (s) => /[\u0600-\u06FF]/.test(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const money = (n) => (n == null ? "" : `Rs ${Math.round(n).toLocaleString("en-PK")}`);
const gsap = window.gsap;

const BEATS = [
  { head: ["Shoppers don't type", "<span class=lite>keywords.</span>"] },
  { head: ["Roman Urdu", "<span class=lite>and a budget</span>"], q: "kala lawn suit 5000 se kam" },
  { head: ["Urdu script", "<span class=lite>too</span>"], q: "سفید کرتا" },
  { head: ["Just the", "<span class=lite>idea</span>"], q: "something warm for a winter wedding" },
  { head: ["Occasion, who,", "<span class=lite>how much</span>"], q: "eid kurta for men under 10k" },
];

function fit() {
  const wrap = $(".stage-wrap");
  $("#stage").style.transform = `scale(${wrap.clientWidth / 1080})`;
}
addEventListener("resize", fit);
fit();

function chips(f) {
  const out = [];
  if (f.colors.length) out.push(["colour", f.colors.join(", ")]);
  if (f.price_max != null && f.price_min == null) out.push(["price", `up to ${money(f.price_max)}`]);
  if (f.category) out.push(["category", f.category]);
  if (!out.length) out.push(["meaning", f.search_text]);
  return out.map(([k, v]) => `<li class="chip c-${k}"><i>${k}</i>${esc(v)}</li>`).join("");
}

async function setHead(lines) {
  const h = $("#r-head");
  h.innerHTML = lines.map((l) => `<span class="w">${l}</span>`).join("<br>");
  if (gsap) gsap.from(h.querySelectorAll(".w"), { yPercent: 60, opacity: 0, duration: 0.7, ease: "power4.out", stagger: 0.12 });
}

(async () => {
  const index = await loadIndex(new URL("../data/", import.meta.url).href);
  const field = new MeaningField($("#reel-field"), index, { labels: $("#reel-tags"), threads: 6, tile: 1.5, interactive: false,
    palette: { thread: "#22101c", star: "#2ec4b6", dust: "#22101c" } });
  const typed = $("#r-typed"), chipEl = $("#r-chips"), cards = $("#r-cards"), end = $("#r-end");
  const once = location.hash === "#once";
  do {
    end.hidden = true;
    for (const b of BEATS) {
      setHead(b.head);
      typed.textContent = ""; chipEl.innerHTML = ""; cards.innerHTML = "";
      field.clear();
      if (!b.q) { await sleep(2600); continue; }
      typed.setAttribute("dir", rtl(b.q) ? "rtl" : "ltr");
      await sleep(500);
      for (let n = 1; n <= b.q.length; n++) { typed.textContent = b.q.slice(0, n); await sleep(rtl(b.q) ? 110 : 55); }
      const res = search(index, b.q, { limit: 10 });
      field.show(res);
      await sleep(350);
      chipEl.innerHTML = chips(res.filters);
      if (gsap) gsap.from(chipEl.children, { y: 20, scale: 0.8, opacity: 0, duration: 0.5, ease: "back.out(2)", stagger: 0.12 });
      await sleep(600);
      cards.innerHTML = pickCards(res).map((r) =>
        `<li><img src="${swatchURL(r, 300, 220)}" alt=""><b>${esc(r.title)}</b><span>${esc(money(r.price))}</span></li>`).join("");
      if (gsap) gsap.from(cards.children, { y: 80, opacity: 0, duration: 0.6, ease: "power3.out", stagger: 0.12 });
      await sleep(3200);
    }
    field.clear();
    end.hidden = false;
    if (gsap) gsap.from(end.children, { y: 60, opacity: 0, duration: 0.7, ease: "power3.out", stagger: 0.15 });
    await sleep(4200);
  } while (!once);
})();

// For the reel, show the top three that match the colour the shopper asked for, when one was asked for.
function pickCards(res) {
  const all = res.results;
  const asked = all.some((r) => r.color_match);
  const list = asked ? all.filter((r) => r.color_match) : all;
  return (list.length >= 3 ? list : all).slice(0, 3);
}
