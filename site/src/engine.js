// In-browser version of the AI Store Search pipeline, for the site's "Try it" box.
//
// It follows storesearch/search.py step by step:
//   rules filter reader (storesearch/filters.py, ported line by line)
//   -> keyword search (approximates Postgres full text: stemmed OR match, all-words bonus, field weights)
//   -> meaning search (the service's built-in model: TF-IDF words + character n-grams + SVD, exported by
//      site/tools/build_demo_index.py, so query vectors match the Python ones)
//   -> reciprocal rank fusion, category and colour boosts, price limits.
// The live service can swap the meaning model for bge-m3 and add a reranker; this preview cannot.
import { stemmer } from "stemmer";

// ---------------------------------------------------------------- filters (port of filters.py)
export const COLOR_SYNONYMS = {
  black: "black", white: "white", grey: "grey", gray: "grey", silver: "silver", gold: "gold",
  golden: "gold", red: "red", maroon: "maroon", burgundy: "maroon", pink: "pink", orange: "orange",
  yellow: "yellow", mustard: "yellow", green: "green", olive: "green", teal: "teal", turquoise: "turquoise",
  blue: "blue", navy: "navy", purple: "purple", lavender: "purple", violet: "purple", brown: "brown",
  espresso: "brown", walnut: "brown", beige: "beige", cream: "cream", ivory: "cream", tan: "beige",
  khaki: "beige", peach: "peach", multicolor: "multicolor", multicolored: "multicolor", multi: "multicolor",
  copper: "copper", bronze: "bronze", brass: "gold", nickel: "silver", chrome: "silver", natural: "natural",
  kala: "black", kaala: "black", kali: "black", kaali: "black", safaid: "white", safed: "white",
  sufaid: "white", laal: "red", lal: "red", surkh: "red", neela: "blue", nila: "blue", neeli: "blue",
  hara: "green", hari: "green", sabz: "green", peela: "yellow", pila: "yellow", peeli: "yellow",
  gulabi: "pink", narangi: "orange", bhoora: "brown", bhura: "brown", jamni: "purple", baingani: "purple",
  sunehra: "gold", sunehri: "gold", surmai: "grey", firozi: "turquoise", aasmani: "blue",
  "کالا": "black", "کالی": "black", "سفید": "white", "لال": "red", "سرخ": "red", "نیلا": "blue", "نیلی": "blue",
  "سبز": "green", "ہرا": "green", "پیلا": "yellow", "پیلی": "yellow", "گلابی": "pink", "سنہری": "gold",
};

const NUM = String.raw`(?:rs\.?|pkr|aed|sar|usd|\$|£|€)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:rs\.?|pkr|aed|sar|dirhams?|rupees?|dollars?|usd)?`;
const PRICE_PATTERNS = [
  ["range", new RegExp(String.raw`(?:between|from)\s+` + NUM + String.raw`\s*(?:and|to|-)\s*` + NUM, "i")],
  ["range", new RegExp(NUM + String.raw`\s*(?:-|to)\s*` + NUM + String.raw`(?=\s|$)`, "i")],
  ["max", new RegExp(String.raw`(?:under|below|less than|cheaper than|upto|up to|within|max(?:imum)?|budget(?: of)?|<=?)\s*` + NUM, "i")],
  ["min", new RegExp(String.raw`(?:over|above|more than|at least|min(?:imum)?|>=?)\s*` + NUM, "i")],
  ["max", new RegExp(NUM + String.raw`\s*(?:se kam|say kam|tak|or less|max|and under|ya kam)`, "i")],
  ["min", new RegExp(NUM + String.raw`\s*(?:se zyada|say zyada|or more|and up|plus|\+)`, "i")],
  ["max", new RegExp(String.raw`(?:rs\.?|pkr|aed|sar|usd|\$)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\b`, "i")],
  ["max", new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:rs\.?|pkr|aed|sar|dirhams?|rupees?|usd|dollars?)\b`, "i")],
];

const WORDS = /[\p{L}\p{N}_']+/gu; // Python's [\w']+

const num = (n, k) => parseFloat(n.replace(/,/g, "")) * (k ? 1000 : 1);

function stem(w) {
  w = w.toLowerCase();
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
const tokens = (s) => (s.toLowerCase().match(WORDS) || []).map(stem);

function categoryVariants(name) {
  const parts = name.split(/&|,|\/| and /).map((p) => p.trim()).filter(Boolean);
  let toks = parts.map((p) => tokens(p).filter((t) => !["the", "for", "of"].includes(t))).filter((t) => t.length);
  if (toks.length > 1 && toks[toks.length - 1].length >= 2) {
    const last = toks[toks.length - 1];
    const head = last[last.length - 1];
    toks = [...toks.slice(0, -1).map((t) => (t.length === 1 ? [...t, head] : t)), last];
  }
  return toks;
}

export function matchCategory(query, categories) {
  const q = new Set(tokens(query));
  let best = null, bestLen = 0;
  for (const c of categories) {
    for (const ct of categoryVariants(c)) {
      if (ct.every((t) => q.has(t)) && ct.length > bestLen) { best = c; bestLen = ct.length; }
    }
  }
  return best;
}

export function parseRules(query, categories = []) {
  let text = query;
  let pmin = null, pmax = null, priceText = null;
  for (const [kind, pat] of PRICE_PATTERNS) {
    const m = pat.exec(text);
    if (!m) continue;
    const g = m.slice(1);
    if (kind === "range") {
      const a = num(g[0], g[1]), b = num(g[2], g[3]);
      pmin = Math.min(a, b); pmax = Math.max(a, b);
    } else if (kind === "max") pmax = num(g[0], g[1]);
    else pmin = num(g[0], g[1]);
    const hasWord = kind !== "range" || /between|from|rs|pkr|aed|\$|k\b/i.test(m[0]) || (pmin || 0) >= 500;
    const big = (pmax ?? pmin ?? 0) >= 100;
    if (hasWord && big) {
      priceText = m[0].trim();
      text = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).trim();
      break;
    }
    pmin = pmax = null;
  }
  const colors = [];
  const colorWords = [];
  for (const t of query.toLowerCase().match(WORDS) || []) {
    const c = COLOR_SYNONYMS[t];
    if (c && !colors.includes(c)) { colors.push(c); colorWords.push(t); }
  }
  const category = categories.length ? matchCategory(query, categories) : null;
  text = text.replace(/\s+/g, " ").trim() || query;
  return { search_text: text, price_min: pmin, price_max: pmax, colors, category, source: "rules", priceText, colorWords };
}

// ---------------------------------------------------------------- keyword search (Postgres full text, approximated)
// Postgres' "english" configuration: drop stop words, Snowball/Porter stem. Field weights A=1, B=0.4, C=0.2, D=0.1.
const PG_STOP = new Set(("i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers " +
  "herself it its itself they them their theirs themselves what which who whom this that these those am is are was were be been " +
  "being have has had having do does did doing a an the and but if or because as until while of at by for with about against " +
  "between into through during before after above below to from up down in out on off over under again further then once here " +
  "there when where why how all any both each few more most other some such no nor not only own same so than too very s t can " +
  "will just don should now").split(" "));
const pgLexemes = (s) => ((s || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !PG_STOP.has(w)).map((w) => stemmer(w));

function keywordSearch(index, text, f, k) {
  const words = [...new Set(((text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 || /^\d+$/.test(w)))];
  const q = [...new Set(words.filter((w) => !PG_STOP.has(w)).map((w) => stemmer(w)))];
  if (!q.length) return [];
  const out = [];
  for (const p of index.products) {
    if (!priceOk(p, f)) continue;
    let rank = 0, hit = 0;
    for (const t of q) {
      let w = 0, n = 0;
      for (const [field, fw] of p._lex) { const c = field.get(t) || 0; if (c) { w = Math.max(w, fw); n += c; } }
      if (w) { hit++; rank += w * (1 + Math.log(n)); }
    }
    if (!hit) continue;
    const all = hit === q.length ? 1 : 0;           // websearch_to_tsquery: every word present
    out.push({ p, s: all + rank / (rank + 3) });     // ts_rank stays below 1, like Postgres
  }
  return out.sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.p);
}

// ---------------------------------------------------------------- meaning search (built-in LSA model)
function countMap(arr) { const m = new Map(); for (const x of arr) m.set(x, (m.get(x) || 0) + 1); return m; }

function tfidf(counts, vocabIdx, idf, offset, out) {
  let norm = 0;
  const idx = [];
  for (const [term, c] of counts) {
    const j = vocabIdx.get(term);
    if (j === undefined) continue;
    const v = (1 + Math.log(c)) * idf[j];
    idx.push([offset + j, v]); norm += v * v;
  }
  norm = Math.sqrt(norm) || 1;
  for (const [j, v] of idx) out.set(j, v / norm);
}

function wordTerms(text, stop) {
  const toks = (text.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) || []).filter((t) => !stop.has(t));
  const terms = [...toks];
  for (let i = 0; i + 1 < toks.length; i++) terms.push(toks[i] + " " + toks[i + 1]);
  return terms;
}

function charTerms(text) {
  const doc = text.toLowerCase().replace(/\s\s+/g, " ");
  const grams = [];
  for (const w0 of doc.split(/\s+/).filter(Boolean)) {
    const w = " " + w0 + " ";
    for (let n = 3; n <= 4; n++) {
      let off = 0;
      grams.push(w.slice(off, off + n));
      while (off + n < w.length) { off++; grams.push(w.slice(off, off + n)); }
      if (off === 0) break;
    }
  }
  return grams;
}

export function embed(index, text) {
  const m = index.model;
  const sparse = new Map();
  tfidf(countMap(wordTerms(text, m.stop)), m.wordIdx, m.word.idf, 0, sparse);
  tfidf(countMap(charTerms(text)), m.charIdx, m.char.idf, m.word.vocab.length, sparse);
  const dim = m.dim, F = m.nFeatures, comps = m.comps;
  const v = new Float32Array(dim);
  for (let i = 0; i < dim; i++) {
    let s = 0;
    const row = i * F;
    for (const [j, x] of sparse) s += comps[row + j] * x;
    v[i] = s;
  }
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < dim; i++) v[i] /= n;
  return v;
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

function vectorSearch(index, qvec, f, k) {
  return index.products.filter((p) => priceOk(p, f))
    .map((p) => ({ p, s: dot(qvec, p.vec) }))
    .sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.p);
}

export function project3d(index, vec) {
  const { mean, axes, scale } = index.pca;
  return axes.map((ax, i) => { let s = 0; for (let j = 0; j < vec.length; j++) s += (vec[j] - mean[j]) * ax[j]; return s / scale[i]; });
}

function priceOk(p, f) {
  if (f.price_min != null && !(p.price >= f.price_min)) return false;
  if (f.price_max != null && !(p.price <= f.price_max)) return false;
  return true;
}

// ---------------------------------------------------------------- the pipeline
// the service's default search settings (storesearch/settings_store.py)
export const DEFAULT_OPTIONS = { candidates: 100, rrf_k: 60, w_keyword: 1.0, w_vector: 1.0, category_boost: 0.01, color_boost: 0.005 };

export function search(index, query, { limit = 12, options = DEFAULT_OPTIONS } = {}) {
  const t0 = performance.now();
  query = (query || "").trim().slice(0, 300);
  if (!query) return { query, filters: null, results: [], total: 0, keyword_hits: 0, timings_ms: {} };
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const f = parseRules(query, index.categories);
  const k = opt.candidates;
  const t1 = performance.now();
  const qvec = embed(index, f.search_text);
  const t2 = performance.now();
  const kw = opt.w_keyword > 0 ? keywordSearch(index, f.search_text, f, k) : [];
  const vec = opt.w_vector > 0 ? vectorSearch(index, qvec, f, k) : [];
  const scores = new Map(), kwRank = new Map(), vecRank = new Map();
  kw.forEach((p, r) => { kwRank.set(p.id, r + 1); scores.set(p.id, (scores.get(p.id) || 0) + opt.w_keyword / (opt.rrf_k + r + 1)); });
  vec.forEach((p, r) => { vecRank.set(p.id, r + 1); scores.set(p.id, (scores.get(p.id) || 0) + opt.w_vector / (opt.rrf_k + r + 1)); });
  for (const p of index.products) {
    if (!scores.has(p.id)) continue;
    if (f.category && p.product_class === f.category) scores.set(p.id, scores.get(p.id) + opt.category_boost);
    if (f.colors.length && p.colors.some((c) => f.colors.includes(c))) scores.set(p.id, scores.get(p.id) + opt.color_boost);
  }
  const ranked = index.products.filter((p) => scores.has(p.id)).sort((a, b) => scores.get(b.id) - scores.get(a.id));
  const t3 = performance.now();
  return {
    query, filters: f, qvec, qpos: project3d(index, qvec),
    results: ranked.slice(0, limit).map((p) => ({
      ...p, score: scores.get(p.id), keyword_rank: kwRank.get(p.id) || null, meaning_rank: vecRank.get(p.id) || null,
      color_match: f.colors.length > 0 && p.colors.some((c) => f.colors.includes(c)),
      category_match: !!f.category && p.product_class === f.category,
    })),
    keyword: kw.slice(0, 10).map((p) => p.id), meaning: vec.slice(0, 10).map((p) => p.id),
    total: ranked.length, keyword_hits: kw.length,
    timings_ms: { rules: +(t1 - t0).toFixed(2), embed_query: +(t2 - t1).toFixed(2), search: +(t3 - t2).toFixed(2), total: +(t3 - t0).toFixed(2) },
  };
}

// ---------------------------------------------------------------- loading
export async function loadIndex(base = "data/") {
  const [json, bin] = await Promise.all([
    fetch(base + "demo-index.json").then((r) => r.json()),
    fetch(base + "demo-svd.bin").then((r) => r.arrayBuffer()),
  ]);
  return buildIndex(json, bin);
}

export function buildIndex(json, bin) {
  const comps = new Float32Array(bin);
  const nFeatures = json.word.vocab.length + json.char.vocab.length;
  const model = {
    dim: json.dim, nFeatures, comps, word: json.word, char: json.char, stop: new Set(json.word.stop_words),
    wordIdx: new Map(json.word.vocab.map((t, i) => [t, i])), charIdx: new Map(json.char.vocab.map((t, i) => [t, i])),
  };
  const products = json.products.map((p) => ({
    ...p, vec: Float32Array.from(p.vec),
    _lex: [
      [countMap(pgLexemes(p.title)), 1.0],
      [countMap(pgLexemes(`${p.brand} ${p.product_class} ${p.category}`)), 0.4],
      [countMap(pgLexemes(p.attr_text)), 0.2],
      [countMap(pgLexemes((p.description || "").slice(0, 1000))), 0.1],
    ],
  }));
  const counts = {};
  for (const p of products) if (p.product_class) counts[p.product_class] = (counts[p.product_class] || 0) + 1;
  const categories = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  return { model, products, categories, pca: json.pca, checks: json.checks };
}
