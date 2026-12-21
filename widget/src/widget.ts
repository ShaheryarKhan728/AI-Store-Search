/**
 * AI Store Search: embeddable search box.
 *
 * Paste on any site:
 *   <div id="ai-search"></div>
 *   <script src="https://YOUR-API/widget.js" data-key="pk_..." data-target="#ai-search" async></script>
 *
 * Options (data- attributes on the script tag, or mount(el, options)):
 *   data-key          public search key (required)
 *   data-target       CSS selector of the element to put the box in (default: #ai-search)
 *   data-api          API address (default: where widget.js was loaded from)
 *   data-placeholder  text shown in the empty box
 *   data-currency     currency label for prices, e.g. PKR (default: none)
 *   data-limit        how many results to show (default 8)
 *   data-open-links   "false" to stop opening product links; listen for the "aisearch:select" event instead
 *
 * Styling: set CSS variables on the target element, e.g. #ai-search { --ais-accent: #0a7d5a; }
 *   --ais-accent, --ais-font, --ais-text, --ais-bg, --ais-border, --ais-radius, --ais-chip-bg, --ais-focus-ring
 */

export interface SearchResult {
  id: string;
  title: string;
  price: number | null;
  url: string | null;
  image_url: string | null;
  category: string;
  product_class: string;
  brand: string;
  snippet: string;
}

export interface Filters {
  search_text: string;
  price_min: number | null;
  price_max: number | null;
  colors: string[];
  category: string | null;
  source: string;
}

export interface SearchResponse {
  query: string;
  filters: Filters | null;
  results: SearchResult[];
  total: number;
  timings_ms: Record<string, number>;
}

export interface Options {
  key: string;
  api?: string;
  placeholder?: string;
  currency?: string;
  limit?: number;
  openLinks?: boolean;
  debounceMs?: number;
}

const CSS = `
:host { all: initial; display: block; font-family: var(--ais-font, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Nastaliq Urdu", sans-serif); color: var(--ais-text, #1d1d1f); }
.box { position: relative; }
input { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 12px 14px 12px 40px;
  border: 1px solid var(--ais-border, #c9c9cf); border-radius: var(--ais-radius, 10px); outline: none; background: var(--ais-bg, #fff); color: inherit; }
input:focus { border-color: var(--ais-accent, #5b5bd6); box-shadow: 0 0 0 3px var(--ais-focus-ring, rgba(91,91,214,.18)); }
.icon { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); width: 16px; height: 16px; opacity: .55; pointer-events: none; }
.panel { position: absolute; z-index: 2147483000; left: 0; right: 0; top: calc(100% + 6px); background: var(--ais-bg, #fff); border: 1px solid #e3e3e8;
  border-radius: 12px; box-shadow: 0 12px 32px rgba(0,0,0,.12); max-height: 70vh; overflow: auto; display: none; }
.panel.open { display: block; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 12px 4px; }
.chip { font-size: 12px; background: var(--ais-chip-bg, #eef0ff); color: var(--ais-accent, #3b3bb0); border-radius: 999px; padding: 3px 9px; }
.item { display: flex; gap: 12px; padding: 10px 12px; cursor: pointer; text-decoration: none; color: inherit; align-items: center; }
.item[aria-selected="true"], .item:hover { background: #f4f4f8; }
.thumb { width: 48px; height: 48px; flex: 0 0 48px; border-radius: 8px; background: #f0f0f3 center/cover no-repeat; }
.meta { min-width: 0; flex: 1; }
.title { font-size: 14px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sub { font-size: 12px; color: #6e6e78; margin-top: 2px; }
.price { font-size: 14px; font-weight: 600; white-space: nowrap; }
.status { padding: 14px; font-size: 14px; color: #6e6e78; }
.foot { padding: 8px 12px; font-size: 11px; color: #9a9aa3; border-top: 1px solid #f0f0f3; text-align: right; }
`;

const ICON = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

function safeUrl(u: string | null): string | null {
  if (!u) return null;
  try {
    const p = new URL(u, location.href);
    return p.protocol === "http:" || p.protocol === "https:" ? p.href : null;
  } catch {
    return null;
  }
}

function fmtPrice(p: number | null, currency?: string): string {
  if (p == null) return "";
  const n = p.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return currency ? `${currency} ${n}` : n;
}

export async function searchApi(opts: Options, q: string, signal?: AbortSignal): Promise<SearchResponse> {
  const url = `${(opts.api || "").replace(/\/$/, "")}/v1/search?q=${encodeURIComponent(q)}&limit=${opts.limit ?? 8}`;
  const r = await fetch(url, { headers: { "X-Search-Key": opts.key }, signal });
  if (!r.ok) throw new Error(`search failed: ${r.status}`);
  return r.json();
}

export function chipsFor(f: Filters | null, currency?: string): string[] {
  if (!f) return [];
  const out: string[] = [];
  if (f.price_min != null && f.price_max != null) out.push(`${fmtPrice(f.price_min, currency)} to ${fmtPrice(f.price_max, currency)}`);
  else if (f.price_max != null) out.push(`Under ${fmtPrice(f.price_max, currency)}`);
  else if (f.price_min != null) out.push(`Over ${fmtPrice(f.price_min, currency)}`);
  for (const c of f.colors || []) out.push(c[0].toUpperCase() + c.slice(1));
  if (f.category) out.push(f.category);
  return out;
}

export class SearchBox {
  private root: ShadowRoot;
  private input: HTMLInputElement;
  private panel: HTMLDivElement;
  private timer: number | undefined;
  private ctrl: AbortController | null = null;
  private results: SearchResult[] = [];
  private active = -1;
  private seq = 0;

  constructor(private host: HTMLElement, private opts: Options) {
    this.root = host.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${CSS}</style><div class="box">${ICON}
      <input type="search" dir="auto" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list"
        aria-controls="ais-list" placeholder="${esc(opts.placeholder || "Describe what you're looking for")}">
      <div class="panel" id="ais-list" role="listbox"></div></div>`;
    this.input = this.root.querySelector("input")!;
    this.panel = this.root.querySelector(".panel")!;
    this.input.addEventListener("input", () => this.schedule());
    this.input.addEventListener("keydown", (e) => this.onKey(e));
    this.input.addEventListener("focus", () => this.results.length && this.open(true));
    document.addEventListener("click", (e) => {
      if (!e.composedPath().includes(this.host)) this.open(false);
    });
  }

  private schedule() {
    window.clearTimeout(this.timer);
    const q = this.input.value.trim();
    if (q.length < 2) {
      this.results = [];
      this.open(false);
      return;
    }
    this.timer = window.setTimeout(() => this.run(q), this.opts.debounceMs ?? 250);
  }

  /** Runs a search and shows it; also usable from page code. */
  async run(q: string) {
    this.ctrl?.abort();
    this.ctrl = new AbortController();
    const mySeq = ++this.seq;
    this.renderStatus("Searching…");
    try {
      const res = await searchApi(this.opts, q, this.ctrl.signal);
      if (mySeq !== this.seq) return; // a newer search already started
      this.results = res.results;
      this.active = -1;
      this.render(res);
      this.host.dispatchEvent(new CustomEvent("aisearch:results", { detail: res, bubbles: true, composed: true }));
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      this.renderStatus("Search isn't available right now.");
    }
  }

  private renderStatus(text: string) {
    this.panel.innerHTML = `<div class="status">${esc(text)}</div>`;
    this.open(true);
  }

  private render(res: SearchResponse) {
    const chips = chipsFor(res.filters, this.opts.currency);
    const head = chips.length ? `<div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("")}</div>` : "";
    if (!res.results.length) {
      this.panel.innerHTML = head + `<div class="status">No products match “${esc(res.query)}”.</div>`;
      this.open(true);
      return;
    }
    const items = res.results
      .map((r, i) => {
        const img = safeUrl(r.image_url);
        const sub = [r.brand, r.product_class].filter(Boolean).join(" · ");
        return `<div class="item" role="option" id="ais-${i}" data-i="${i}" aria-selected="false">
          <div class="thumb"${img ? ` style="background-image:url('${esc(img)}')"` : ""}></div>
          <div class="meta"><div class="title">${esc(r.title)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>
          <div class="price">${esc(fmtPrice(r.price, this.opts.currency))}</div></div>`;
      })
      .join("");
    this.panel.innerHTML = head + items + `<div class="foot">${res.total} matches</div>`;
    this.panel.querySelectorAll<HTMLElement>(".item").forEach((el) =>
      el.addEventListener("click", () => this.choose(Number(el.dataset.i)))
    );
    this.open(true);
  }

  private open(on: boolean) {
    this.panel.classList.toggle("open", on);
    this.input.setAttribute("aria-expanded", String(on));
  }

  private highlight(i: number) {
    const items = this.panel.querySelectorAll<HTMLElement>(".item");
    items.forEach((el, j) => el.setAttribute("aria-selected", String(j === i)));
    this.active = i;
    if (items[i]) {
      this.input.setAttribute("aria-activedescendant", items[i].id);
      items[i].scrollIntoView?.({ block: "nearest" });
    }
  }

  private onKey(e: KeyboardEvent) {
    const n = this.results.length;
    if (e.key === "ArrowDown" && n) {
      e.preventDefault();
      this.highlight((this.active + 1) % n);
    } else if (e.key === "ArrowUp" && n) {
      e.preventDefault();
      this.highlight((this.active - 1 + n) % n);
    } else if (e.key === "Enter") {
      if (this.active >= 0) {
        e.preventDefault();
        this.choose(this.active);
      } else {
        window.clearTimeout(this.timer);
        const q = this.input.value.trim();
        if (q) this.run(q);
      }
    } else if (e.key === "Escape") {
      this.open(false);
    }
  }

  private choose(i: number) {
    const r = this.results[i];
    if (!r) return;
    const ev = new CustomEvent("aisearch:select", { detail: r, bubbles: true, composed: true, cancelable: true });
    const notCancelled = this.host.dispatchEvent(ev);
    const url = safeUrl(r.url);
    if (notCancelled && this.opts.openLinks !== false && url) location.href = url;
    this.open(false);
  }
}

export function mount(el: HTMLElement | string, opts: Options): SearchBox {
  const host = typeof el === "string" ? (document.querySelector(el) as HTMLElement) : el;
  if (!host) throw new Error(`AI Store Search: no element ${el}`);
  return new SearchBox(host, opts);
}

declare global {
  interface Window {
    AIStoreSearch: { mount: typeof mount; search: (opts: Options, q: string) => Promise<SearchResponse> };
  }
}

window.AIStoreSearch = { mount, search: (o, q) => searchApi(o, q) };

// Auto-mount from the script tag's data- attributes.
(function auto() {
  const s = (document.currentScript as HTMLScriptElement | null) ||
    (document.querySelector("script[data-key][src*='widget.js']") as HTMLScriptElement | null);
  if (!s || !s.dataset.key) return;
  const d = s.dataset;
  const opts: Options = {
    key: d.key!,
    api: d.api || new URL(s.src, location.href).origin,
    placeholder: d.placeholder,
    currency: d.currency,
    limit: d.limit ? Number(d.limit) : undefined,
    openLinks: d.openLinks !== "false",
  };
  const go = () => {
    const el = document.querySelector(d.target || "#ai-search") as HTMLElement | null;
    if (el) mount(el, opts);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
})();
