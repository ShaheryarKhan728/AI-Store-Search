/** Dashboard: stores, search analytics, the Models screen and quality runs. Plain TypeScript, no framework. */

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

let token = localStorage.getItem("ais_admin_token") || "";
let stores: Json[] = [];
let storeId: number | null = Number(localStorage.getItem("ais_store")) || null;
let pollTimer: number | undefined;

async function api(path: string, init: RequestInit = {}): Promise<Json> {
  const headers: Record<string, string> = { "X-Admin-Token": token, ...(init.headers as Record<string, string>) };
  if (init.body && !(init.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const r = await fetch(path, { ...init, headers });
  if (r.status === 401) {
    showLogin("That token wasn't accepted.");
    throw new Error("unauthorized");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ? JSON.stringify(data.detail) : `HTTP ${r.status}`);
  return data;
}

function showLogin(msg = "") {
  $("#login").classList.remove("hidden");
  $("#login-msg").textContent = msg;
}

const store = () => stores.find((s) => s.id === storeId);
const fmt = (v: number | null | undefined, d = 3) => (v == null ? "–" : Number(v).toFixed(d));

// ---------------- tabs ----------------

const TABS: Record<string, () => Promise<void>> = { stores: renderStores, searches: renderSearches, models: renderModels, quality: renderQuality, install: renderInstall };
let current = "stores";

function switchTab(name: string) {
  current = name;
  document.querySelectorAll<HTMLButtonElement>("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  Object.keys(TABS).forEach((t) => $(`#tab-${t}`).classList.toggle("hidden", t !== name));
  window.clearTimeout(pollTimer);
  TABS[name]().catch((e) => console.error(e));
}

async function loadStores() {
  stores = await api("/admin/stores");
  if (!storeId || !store()) storeId = stores[0]?.id ?? null;
  $<HTMLSelectElement>("#store").innerHTML = stores.map((s) => `<option value="${s.id}" ${s.id === storeId ? "selected" : ""}>${esc(s.name)}</option>`).join("");
}

// ---------------- Stores ----------------

async function renderStores() {
  await loadStores();
  const el = $("#tab-stores");
  el.innerHTML = `
    <div class="card"><h2>Stores</h2>
      <table><tr><th>Name</th><th>Products</th><th>Meaning index</th><th>Search key (public)</th></tr>
      ${stores.map((s) => {
        const idx = s.active_index;
        const state = idx ? `${esc(idx.model || idx.provider)} <span class="pill">${idx.dim} dims</span> ${s.index_matches_settings ? "" : '<span class="warn">differs from Models screen</span>'}` : '<span class="warn">not built</span>';
        return `<tr><td>${esc(s.name)}<div class="muted">${esc(s.slug)}</div></td><td>${s.product_count}</td><td>${state}</td><td><code>${esc(s.search_key)}</code></td></tr>`;
      }).join("")}</table>
    </div>
    <div class="card"><h2>Add a store</h2>
      <div class="row"><div><label>Name</label><input id="ns-name"></div><div><label>Currency</label><input id="ns-cur" value="PKR"></div></div>
      <div class="actions"><button class="btn primary" id="ns-go">Create store</button></div>
    </div>
    <div class="card"><h2>Upload a catalogue (CSV)</h2>
      <p class="muted">Columns: id, title, description, category, product_class, brand, price, url, image_url. Any other column (color, size, fabric…) is kept as an attribute.</p>
      <input type="file" id="csv" accept=".csv,.tsv,text/csv">
      <div class="actions"><button class="btn primary" id="csv-go">Upload to selected store</button><span id="csv-msg"></span></div>
    </div>
    <div class="card"><h2>Index builds</h2><div id="idx-list" class="muted">Loading…</div></div>`;
  $("#ns-go").onclick = async () => {
    const s = await api("/admin/stores", { method: "POST", body: JSON.stringify({ name: $<HTMLInputElement>("#ns-name").value, currency: $<HTMLInputElement>("#ns-cur").value }) });
    storeId = s.id;
    renderStores();
  };
  $("#csv-go").onclick = async () => {
    const f = $<HTMLInputElement>("#csv").files?.[0];
    if (!f || !storeId) return;
    const fd = new FormData();
    fd.append("file", f);
    $("#csv-msg").textContent = "Uploading…";
    const r = await api(`/admin/stores/${storeId}/products/csv`, { method: "POST", body: fd });
    $("#csv-msg").textContent = `${r.upserted} products added or updated. Their meaning vectors are being built.`;
  };
  await renderIndexList();
}

async function renderIndexList() {
  const list: Json[] = await api(`/admin/indexes${storeId ? `?store_id=${storeId}` : ""}`);
  const el = $("#idx-list");
  if (!el) return;
  el.innerHTML = list.length
    ? `<table><tr><th>#</th><th>Model</th><th>Status</th><th>Progress</th><th>Started</th></tr>${list.map((i) => {
        const pct = i.total ? Math.round((100 * i.progress) / i.total) : 0;
        const cls = i.status === "ready" ? "ok" : i.status === "failed" ? "bad" : "warn";
        return `<tr><td>${i.id}</td><td>${esc(i.provider)} ${esc(i.model)}</td><td class="${cls}">${esc(i.status)}${i.error ? `<div class="muted">${esc(i.error)}</div>` : ""}</td>
          <td>${i.progress}/${i.total}<div class="bar"><div style="width:${pct}%"></div></div></td><td class="muted">${esc(new Date(i.created_at).toLocaleString())}</td></tr>`;
      }).join("")}</table>`
    : "No index builds yet.";
  if (list.some((i) => i.status === "building" || i.status === "queued")) pollTimer = window.setTimeout(() => (current === "stores" ? renderIndexList() : current === "models" ? renderModels() : 0), 3000);
}

// ---------------- Searches ----------------

async function renderSearches() {
  const el = $("#tab-searches");
  if (!storeId) return void (el.innerHTML = `<div class="card">Create a store first.</div>`);
  const a = await api(`/admin/stores/${storeId}/analytics`);
  const t = a.totals || {};
  el.innerHTML = `
    <div class="card"><h2>Try a search</h2><div class="row"><input id="try-q" placeholder="e.g. comfy grey sofa for a small flat"></div>
      <div class="actions"><button class="btn primary" id="try-go">Search</button></div><div id="try-out"></div></div>
    <div class="card"><h2>Last 30 days</h2>
      <p>${t.searches ?? 0} searches · ${t.zero_result ?? 0} had no word match · typical speed ${fmt(t.p50_ms, 0)} ms (slowest 5%: ${fmt(t.p95_ms, 0)} ms)</p>
      <div class="row">
        <div><h3>Top searches</h3><table><tr><th>Search</th><th>Times</th></tr>${a.top.map((r: Json) => `<tr><td>${esc(r.query)}</td><td>${r.n}</td></tr>`).join("")}</table></div>
        <div><h3>Searches with no word match (add synonyms or products)</h3><table><tr><th>Search</th><th>Times</th></tr>${a.zero_results.map((r: Json) => `<tr><td>${esc(r.query)}</td><td>${r.n}</td></tr>`).join("") || '<tr><td class="muted" colspan="2">None</td></tr>'}</table></div>
      </div></div>`;
  $("#try-go").onclick = async () => {
    const q = $<HTMLInputElement>("#try-q").value;
    const r = await api(`/admin/stores/${storeId}/search?q=${encodeURIComponent(q)}`);
    $("#try-out").innerHTML = resultsTable(r);
  };
}

function resultsTable(r: Json) {
  return `<p class="muted">Filters read: <code>${esc(JSON.stringify(r.filters))}</code><br>Time: <code>${esc(JSON.stringify(r.timings_ms))}</code></p>
    <table><tr><th>#</th><th>Product</th><th>Category</th><th>Price</th></tr>${r.results.map((x: Json, i: number) => `<tr><td>${i + 1}</td><td>${esc(x.title)}</td><td>${esc(x.product_class)}</td><td>${x.price ?? ""}</td></tr>`).join("")}</table>`;
}

// ---------------- Models ----------------

const ROLE_INFO: Record<string, { title: string; help: string; suggestions: string[] }> = {
  embedding: {
    title: "Meaning search (embedding model)",
    help: "Turns products and searches into vectors. Saving a different model rebuilds each store's index in the background; search keeps using the old index until the new one is ready.",
    suggestions: ["BAAI/bge-m3", "intfloat/multilingual-e5-base", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2", "BAAI/bge-small-en-v1.5", "bge-m3", "nomic-embed-text", "lsa-256"],
  },
  reranker: {
    title: "Reranker",
    help: "Re-sorts the top results by reading the search and each product together. Better order, slower on a CPU.",
    suggestions: ["BAAI/bge-reranker-v2-m3", "BAAI/bge-reranker-base", "cross-encoder/ms-marco-MiniLM-L-6-v2"],
  },
  llm: {
    title: "Filter reader (small language model)",
    help: "Reads price, colour and category out of longer searches, including Urdu and Roman Urdu. Short searches skip it.",
    suggestions: ["qwen2.5:1.5b-instruct", "qwen2.5:3b-instruct", "llama3.2:3b", "Qwen/Qwen2.5-1.5B-Instruct", "Qwen/Qwen2.5-0.5B-Instruct"],
  },
};

const SEARCH_HELP: Record<string, string> = {
  candidates: "Results taken from each of keyword and meaning search",
  rrf_k: "Merge constant (higher = flatter merge)",
  w_keyword: "Weight of keyword search (0 = off)",
  w_vector: "Weight of meaning search (0 = off)",
  category_boost: "Boost for the asked-for category",
  color_boost: "Boost for the asked-for colour",
  rerank_top_n: "How many top results the reranker re-sorts",
  llm_min_words: "Searches shorter than this skip the filter reader",
  ef_search: "Vector index search breadth",
  min_similarity: "Drop meaning matches below this similarity (0 = off)",
};

async function renderModels() {
  const el = $("#tab-models");
  const m = await api("/admin/models");
  await loadStores();
  const idxState = stores.map((s) => {
    const i = s.active_index;
    return `<li>${esc(s.name)}: ${i ? `${esc(i.provider)} ${esc(i.model)} (${i.dim} dims)` : "no index"} ${s.index_matches_settings ? '<span class="ok">matches</span>' : '<span class="warn">rebuild pending or needed</span>'}</li>`;
  }).join("");
  el.innerHTML = `
    <div class="card"><h2>Models</h2>
      <p class="muted">All defaults are free, open models. Choose where each one runs: inside this server, on an Ollama or TEI server, or any server with an OpenAI-style API. Use <b>Test</b> to try a setting before saving it.</p>
      <div class="actions">
        <button class="btn" id="preset-rec">Fill in recommended open models</button>
        <button class="btn" id="preset-off">Fill in offline set (no downloads)</button>
        <span class="muted">Fills the forms below; nothing is saved until you press Save.</span>
      </div>
      <h3>Meaning index per store</h3><ul>${idxState}</ul>
    </div>
    ${["embedding", "reranker", "llm"].map((role) => roleCard(role, m)).join("")}
    <div class="card" id="card-search"><h2>Search tuning</h2>
      <div class="row">${Object.keys(m.search_defaults).map((k) => `<div><label title="${esc(SEARCH_HELP[k] || "")}">${esc(SEARCH_HELP[k] || k)}</label><input data-opt="${k}" type="number" step="any" value="${esc(m.settings.search.options[k])}"></div>`).join("")}</div>
      <label>Test search on the selected store</label><input id="search-q" value="modern grey sofa with storage">
      <div class="actions"><button class="btn" data-test="search">Test</button><button class="btn primary" data-save="search">Save</button><button class="btn" id="search-reset">Reset to defaults</button></div>
      <div class="out"></div></div>`;

  for (const role of ["embedding", "reranker", "llm"]) wireRole(role, m);
  const sc = $("#card-search");
  const readSearch = () => {
    const o: Record<string, number> = {};
    sc.querySelectorAll<HTMLInputElement>("[data-opt]").forEach((i) => (o[i.dataset.opt!] = Number(i.value)));
    return o;
  };
  $<HTMLButtonElement>("[data-test=search]", sc).onclick = async () => {
    const out = $(".out", sc);
    out.innerHTML = "Searching…";
    const r = await api("/admin/models/test", { method: "POST", body: JSON.stringify({ role: "search", store_id: storeId, query: $<HTMLInputElement>("#search-q").value, config: { provider: "hybrid", options: readSearch() } }) });
    out.innerHTML = r.ok ? resultsTable(r) : `<pre class="bad">${esc(r.error)}</pre>`;
  };
  $<HTMLButtonElement>("[data-save=search]", sc).onclick = async () => {
    await api("/admin/models/search", { method: "PUT", body: JSON.stringify({ provider: "hybrid", options: readSearch() }) });
    $(".out", sc).innerHTML = '<p class="ok">Saved.</p>';
  };
  $<HTMLButtonElement>("#search-reset").onclick = () => sc.querySelectorAll<HTMLInputElement>("[data-opt]").forEach((i) => (i.value = String(m.search_defaults[i.dataset.opt!])));
  $<HTMLButtonElement>("#preset-rec").onclick = () => fillPreset(m.presets.recommended, m);
  $<HTMLButtonElement>("#preset-off").onclick = () => fillPreset(m.presets.offline, m);
  if (stores.some((s) => !s.index_matches_settings)) {
    const list: Json[] = await api(`/admin/indexes`);
    if (list.some((i) => i.status === "building" || i.status === "queued")) pollTimer = window.setTimeout(() => current === "models" && renderModels(), 4000);
  }
}

function roleCard(role: string, m: Json) {
  const s = m.settings[role];
  const prov = m.providers[role];
  const info = ROLE_INFO[role];
  return `<div class="card" id="card-${role}"><h2>${esc(info.title)}</h2><p class="muted">${esc(info.help)}</p>
    <div class="row">
      <div><label>Runs on</label><select data-f="provider">${Object.entries(prov).map(([k, v]: [string, Json]) => `<option value="${k}" ${k === s.provider ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></div>
      <div><label>Model</label><input data-f="model" list="dl-${role}" value="${esc(s.model)}"><datalist id="dl-${role}">${info.suggestions.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
      <div data-urlbox><label>Server address</label><input data-f="base_url" value="${esc(s.base_url)}" placeholder="http://localhost:11434"></div>
      <div data-urlbox><label>API key (optional${s.api_key_set ? ", one is saved" : ""})</label><input data-f="api_key" type="password" placeholder="${s.api_key_set ? "leave empty to keep" : ""}"></div>
    </div>
    <label>Options (JSON)</label><textarea data-f="options">${esc(JSON.stringify(s.options || {}, null, 1))}</textarea>
    ${role !== "embedding" ? `<label>Test with</label><input data-f="query" value="${role === "llm" ? "kala lawn suit 3000 se kam" : "black leather office chair"}">` : ""}
    <div class="actions"><button class="btn" data-test="${role}">Test</button><button class="btn primary" data-save="${role}">Save</button>
      ${role === "embedding" ? '<span class="muted">Saving a different model starts an index rebuild.</span>' : ""}</div>
    <div class="out"></div></div>`;
}

function readRole(role: string) {
  const c = $(`#card-${role}`);
  const v = (f: string) => $<HTMLInputElement>(`[data-f=${f}]`, c)?.value ?? "";
  let options = {};
  try {
    options = JSON.parse(v("options") || "{}");
  } catch {
    throw new Error("Options must be valid JSON");
  }
  const key = v("api_key");
  return { provider: v("provider"), model: v("model"), base_url: v("base_url"), api_key: key ? key : null, options, query: v("query") };
}

function wireRole(role: string, m: Json) {
  const c = $(`#card-${role}`);
  const sel = $<HTMLSelectElement>("[data-f=provider]", c);
  const syncUrl = () => {
    const p = m.providers[role][sel.value] || {};
    c.querySelectorAll<HTMLElement>("[data-urlbox]").forEach((b) => b.classList.toggle("hidden", !p.needs_url));
    const url = $<HTMLInputElement>("[data-f=base_url]", c);
    if (p.needs_url && !url.value) url.value = p.default_url || "";
  };
  sel.onchange = syncUrl;
  syncUrl();
  const out = $(".out", c);
  $<HTMLButtonElement>(`[data-test=${role}]`, c).onclick = async () => {
    try {
      const cfg = readRole(role);
      out.innerHTML = "Testing… (a model loading for the first time can take a minute)";
      const r = await api("/admin/models/test", { method: "POST", body: JSON.stringify({ role, store_id: storeId, query: cfg.query || undefined, config: cfg }) });
      out.innerHTML = `<pre class="${r.ok ? "ok" : "bad"}">${esc(JSON.stringify(r, null, 1))}</pre>`;
    } catch (e) {
      out.innerHTML = `<pre class="bad">${esc((e as Error).message)}</pre>`;
    }
  };
  $<HTMLButtonElement>(`[data-save=${role}]`, c).onclick = async () => {
    try {
      const cfg = readRole(role);
      const r = await api(`/admin/models/${role}`, { method: "PUT", body: JSON.stringify(cfg) });
      out.innerHTML = `<p class="ok">Saved.${r.rebuilds_started?.length ? ` Rebuilding the index for ${r.rebuilds_started.length} store(s); progress is on the Stores tab.` : ""}</p>`;
    } catch (e) {
      out.innerHTML = `<pre class="bad">${esc((e as Error).message)}</pre>`;
    }
  };
}

function fillPreset(p: Json, m: Json) {
  for (const role of ["embedding", "reranker", "llm"]) {
    const c = $(`#card-${role}`);
    $<HTMLSelectElement>("[data-f=provider]", c).value = p[role].provider;
    $<HTMLInputElement>("[data-f=model]", c).value = p[role].model;
    $<HTMLInputElement>("[data-f=base_url]", c).value = p[role].base_url;
    $<HTMLTextAreaElement>("[data-f=options]", c).value = JSON.stringify(p[role].options, null, 1);
    $<HTMLSelectElement>("[data-f=provider]", c).dispatchEvent(new Event("change"));
  }
  void m;
}

// ---------------- Quality ----------------

const SETUPS: Record<string, Json> = {
  "Current settings": {},
  "Keyword only": { search: { w_vector: 0 }, reranker: { provider: "none" }, llm: { provider: "none" } },
  "Meaning only": { search: { w_keyword: 0 }, reranker: { provider: "none" }, llm: { provider: "none" } },
  "Hybrid, no reranker": { reranker: { provider: "none" } },
};

async function renderQuality() {
  const el = $("#tab-quality");
  if (!storeId) return void (el.innerHTML = `<div class="card">Create a store first.</div>`);
  const runs: Json[] = await api(`/admin/stores/${storeId}/evals`);
  el.innerHTML = `
    <div class="card"><h2>Score search quality</h2>
      <p class="muted">Runs the store's labelled test searches (480 from WANDS for the demo store) and scores the results. nDCG@10 is the main score: 1.0 means the first 10 results are in the ideal order.</p>
      <div class="row">
        <div><label>Set-up</label><select id="ev-setup">${Object.keys(SETUPS).map((k) => `<option>${esc(k)}</option>`).join("")}</select></div>
        <div><label>Test searches (empty = all)</label><input id="ev-n" type="number" min="1" placeholder="all"></div>
        <div><label>Label</label><input id="ev-label" placeholder="e.g. bge-m3 + reranker"></div>
      </div>
      <div class="actions"><button class="btn primary" id="ev-go">Run</button><span class="muted">Runs one at a time in the background.</span></div>
    </div>
    <div class="card"><h2>Runs</h2>
      <table><tr><th>#</th><th>Label</th><th>Models</th><th>nDCG@10</th><th>MRR@10</th><th>Hit@10</th><th>Recall@100</th><th>Speed (typical / slowest 5%)</th><th>Status</th></tr>
      ${runs.map((r) => {
        const mt = r.metrics || {};
        const mo = mt.models || {};
        const models = mo.embedding ? `${esc(mo.embedding.model || mo.embedding.provider)} · ${esc(mo.reranker?.model || mo.reranker?.provider)} · ${esc(mo.llm?.model || mo.llm?.provider)}` : "";
        const pct = r.total ? Math.round((100 * r.progress) / r.total) : 0;
        return `<tr><td>${r.id}</td><td>${esc(r.label)}<div class="muted">${mt.queries ?? r.config?.max_queries ?? "all"} searches</div></td><td class="muted">${models}</td>
          <td><b>${fmt(mt["ndcg@10"])}</b></td><td>${fmt(mt["mrr@10"])}</td><td>${fmt(mt["hit@10"])}</td><td>${fmt(mt["recall@100"])}</td>
          <td>${mt.latency_p50_ms != null ? `${mt.latency_p50_ms} / ${mt.latency_p95_ms} ms` : ""}</td>
          <td class="${r.status === "done" ? "ok" : r.status === "failed" ? "bad" : "warn"}">${esc(r.status)}${r.status === "running" ? `<div class="bar"><div style="width:${pct}%"></div></div>` : ""}${r.error ? `<div class="muted">${esc(r.error)}</div>` : ""}</td></tr>`;
      }).join("")}</table>
    </div>`;
  $("#ev-go").onclick = async () => {
    const setup = $<HTMLSelectElement>("#ev-setup").value;
    const n = $<HTMLInputElement>("#ev-n").value;
    await api(`/admin/stores/${storeId}/evals`, { method: "POST", body: JSON.stringify({ label: $<HTMLInputElement>("#ev-label").value || setup, overrides: SETUPS[setup], max_queries: n ? Number(n) : null }) });
    renderQuality();
  };
  if (runs.some((r) => r.status === "running" || r.status === "queued")) pollTimer = window.setTimeout(() => current === "quality" && renderQuality(), 3000);
}

// ---------------- Install ----------------

async function renderInstall() {
  await loadStores();
  const s = store();
  const origin = location.origin;
  $("#tab-install").innerHTML = s
    ? `<div class="card"><h2>Add the search box to ${esc(s.name)}</h2>
      <p>Paste this where the search box should appear:</p>
      <pre>${esc(`<div id="ai-search"></div>\n<script src="${origin}/widget.js" data-key="${s.search_key}" data-currency="${s.currency}" async></script>`)}</pre>
      <p>Or call the API from your own search bar:</p>
      <pre>${esc(`curl -H "X-Search-Key: ${s.search_key}" "${origin}/v1/search?q=black+lawn+suit+under+5000"`)}</pre>
      <p>Send products from your server with the secret key (keep it off web pages):</p>
      <pre>${esc(`curl -X POST ${origin}/v1/products -H "Authorization: Bearer ${s.admin_key}" -H "Content-Type: application/json" \\\n  -d '[{"id":"sku-1","title":"Black lawn suit","price":4500,"product_class":"Lawn Suits","attributes":{"color":"black"}}]'`)}</pre>
      <p><a href="/demo?key=${encodeURIComponent(s.search_key)}" target="_blank">Open the demo store with this key</a></p></div>`
    : `<div class="card">Create a store first.</div>`;
}

// ---------------- start ----------------

document.querySelectorAll<HTMLButtonElement>("#tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab!)));
$<HTMLSelectElement>("#store").onchange = (e) => {
  storeId = Number((e.target as HTMLSelectElement).value);
  localStorage.setItem("ais_store", String(storeId));
  switchTab(current);
};
$<HTMLButtonElement>("#save-token").onclick = () => {
  token = $<HTMLInputElement>("#token").value.trim();
  localStorage.setItem("ais_admin_token", token);
  $("#login").classList.add("hidden");
  switchTab(current);
};
if (!token) showLogin();
else switchTab("stores");
