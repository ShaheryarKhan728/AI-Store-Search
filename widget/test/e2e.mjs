// End-to-end test of the search box in a simulated browser (jsdom) against a running API.
// Usage: API=http://localhost:8000 WANDS_KEY=pk_... FASHION_KEY=pk_... node test/e2e.mjs
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";

const API = process.env.API || "http://localhost:8000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(url, html) {
  const opts = {
    url, runScripts: "dangerously", resources: "usable", pretendToBeVisual: true,
    beforeParse(w) { w.fetch = (u, init) => fetch(new URL(u, url), init); },
  };
  if (!html) html = await (await fetch(url)).text();
  const dom = new JSDOM(html, opts);
  for (let i = 0; i < 100 && !dom.window.document.querySelector("#ai-search")?.shadowRoot; i++) await sleep(50);
  return dom;
}

async function type(dom, text) {
  const root = dom.window.document.querySelector("#ai-search").shadowRoot;
  const input = root.querySelector("input");
  input.value = text;
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  for (let i = 0; i < 200; i++) {
    await sleep(50);
    if (root.querySelector(".item") || /No products/.test(root.querySelector(".panel").textContent)) break;
  }
  return root;
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("ok  ", name); }
  catch (e) { console.error("FAIL", name, "\n", e); process.exitCode = 1; }
}

await test("demo store page: descriptive search shows results, chips and the result grid", async () => {
  const dom = await page(`${API}/demo?key=${process.env.WANDS_KEY}`);
  const root = await type(dom, "comfy grey sofa for a small living room");
  const items = root.querySelectorAll(".item");
  assert.equal(items.length, 8);
  const chips = [...root.querySelectorAll(".chip")].map((c) => c.textContent);
  assert.ok(chips.includes("Grey"), chips.join(","));
  assert.ok(/sofa|sectional|loveseat|living room/i.test(items[0].textContent), items[0].textContent);
  await sleep(50);
  assert.match(dom.window.document.querySelector("#title").textContent, /results for/);
  assert.equal(dom.window.document.querySelectorAll("#grid .p").length, 8);
  dom.window.close();
});

await test("keyboard: arrow down + enter fires aisearch:select with the product", async () => {
  const dom = await page(`${API}/demo?key=${process.env.WANDS_KEY}`);
  const root = await type(dom, "bar stool with backrest");
  const host = dom.window.document.querySelector("#ai-search");
  let picked = null;
  host.addEventListener("aisearch:select", (e) => (picked = e.detail));
  const input = root.querySelector("input");
  input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  assert.equal(root.querySelector(".item").getAttribute("aria-selected"), "true");
  input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.ok(picked && /stool/i.test(picked.title), JSON.stringify(picked));
  dom.window.close();
});

await test("paste-in snippet auto-mounts from data- attributes; Roman Urdu price and colour", async () => {
  const html = `<!doctype html><body><h1>Some shop</h1><div id="ai-search"></div>
    <script src="${API}/widget.js" data-key="${process.env.FASHION_KEY}" data-currency="PKR" data-open-links="false"></script></body>`;
  const dom = await page(`${API}/some-shop`, html);
  const root = await type(dom, "kala lawn suit 5000 se kam");
  const chips = [...root.querySelectorAll(".chip")].map((c) => c.textContent);
  assert.ok(chips.some((c) => /Under PKR 5,000/.test(c)), chips.join(","));
  assert.ok(chips.includes("Black") && chips.includes("Lawn Suits"), chips.join(","));
  const first = root.querySelector(".item");
  assert.match(first.textContent, /Black embroidered lawn/);
  assert.match(first.textContent, /PKR 4,500/);
  dom.window.close();
});

await test("wrong key shows a friendly message, not a crash", async () => {
  const html = `<!doctype html><body><div id="ai-search"></div><script src="${API}/widget.js" data-key="pk_wrong"></script></body>`;
  const dom = await page(`${API}/x`, html);
  const root = dom.window.document.querySelector("#ai-search").shadowRoot;
  const input = root.querySelector("input");
  input.value = "sofa";
  input.dispatchEvent(new dom.window.Event("input"));
  await sleep(1200);
  assert.match(root.querySelector(".panel").textContent, /isn't available/);
  dom.window.close();
});

await test("product text is escaped (no HTML injection from catalogue data)", async () => {
  const html = `<!doctype html><body><div id="ai-search"></div><script src="${API}/widget.js" data-key="${process.env.FASHION_KEY}"></script></body>`;
  const dom = await page(`${API}/x`, html);
  const root = await type(dom, "<img src=x onerror=alert(1)> abaya");
  assert.equal(root.querySelector(".panel img"), null);
  dom.window.close();
});

console.log(`${passed} passed`);

async function dashboard() {
  const html = await (await fetch(`${API}/dashboard`)).text();
  const dom = new JSDOM(html, {
    url: `${API}/dashboard`, runScripts: "dangerously", resources: "usable", pretendToBeVisual: true,
    beforeParse(w) { w.fetch = (u, init) => fetch(new URL(u, `${API}/dashboard`), init); w.localStorage.setItem("ais_admin_token", process.env.ADMIN_TOKEN || "dev-admin-token"); },
  });
  const until = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 50) { const v = fn(); if (v) return v; await sleep(50); } throw new Error("timed out waiting"); };
  return { dom, d: dom.window.document, until };
}

await test("dashboard: stores list, Models screen test and save, Quality runs", async () => {
  const { dom, d, until } = await dashboard();
  await until(() => d.querySelector("#tab-stores table"));
  assert.match(d.querySelector("#tab-stores").textContent, /WANDS demo store/);
  d.querySelector("[data-tab=models]").click();
  await until(() => d.querySelector("#card-llm"));
  assert.ok(d.querySelector("#card-embedding") && d.querySelector("#card-reranker") && d.querySelector("#card-search"));
  // "Fill in recommended open models" fills the forms without saving
  d.querySelector("#preset-rec").click();
  assert.equal(d.querySelector("#card-embedding [data-f=model]").value, "BAAI/bge-m3");
  assert.equal(d.querySelector("#card-llm [data-f=provider]").value, "ollama");
  assert.ok(!d.querySelector("#card-llm [data-urlbox]").classList.contains("hidden"), "server address shown for Ollama");
  // switch the filter reader to built-in rules, test it, save it
  const sel = d.querySelector("#card-llm [data-f=provider]");
  sel.value = "rules"; sel.dispatchEvent(new dom.window.Event("change"));
  d.querySelector("[data-test=llm]").click();
  await until(() => /price_max/.test(d.querySelector("#card-llm .out").textContent));
  assert.match(d.querySelector("#card-llm .out").textContent, /"price_max": 3000/);
  d.querySelector("[data-save=llm]").click();
  await until(() => /Saved/.test(d.querySelector("#card-llm .out").textContent));
  // search tuning test runs a real search on the selected store
  d.querySelector("[data-test=search]").click();
  await until(() => d.querySelector("#card-search .out table"));
  d.querySelector("[data-tab=quality]").click();
  await until(() => d.querySelector("#tab-quality table"));
  d.querySelector("[data-tab=install]").click();
  await until(() => /widget\.js/.test(d.querySelector("#tab-install").textContent));
  dom.window.close();
});
console.log(`${passed} passed in total`);
