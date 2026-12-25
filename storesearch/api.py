"""HTTP API.

  Public (search key, safe in a web page):
    GET  /v1/search?q=...&limit=&offset=          header X-Search-Key or ?key=
  Store (secret admin key, server to server):
    POST /v1/products        JSON list of products (add or update)
    POST /v1/products/csv    CSV upload
    DELETE /v1/products/{id}
  Dashboard (operator token):
    /admin/...               stores, analytics, models screen, index builds, quality runs
  Static:
    /widget.js  /demo  /dashboard
"""
from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import BackgroundTasks, Body, Depends, FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import catalog, db, evaluation, indexer, settings_store, wands
from .config import get_settings
from .filters import parse_llm, parse_rules
from .providers import EMBEDDING_PROVIDERS, LLM_PROVIDERS, RERANKER_PROVIDERS, make_embedder, make_llm, make_reranker
from .search import analytics, clear_cache, search, store_categories

log = logging.getLogger("storesearch")
STATIC = Path(__file__).parent / "static"
jobs = ThreadPoolExecutor(max_workers=1, thread_name_prefix="job")  # index builds and quality runs, one at a time
_pending = 0  # background jobs queued or running, including ones not tracked in the database (embed_products)
_pending_lock = threading.Lock()


def submit_job(fn, *args):
    global _pending
    with _pending_lock:
        _pending += 1

    def done(_):
        global _pending
        with _pending_lock:
            _pending -= 1

    fut = jobs.submit(fn, *args)
    fut.add_done_callback(done)
    return fut


def pending_jobs() -> int:
    with _pending_lock:
        return _pending

app = FastAPI(title="AI Store Search", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in get_settings().cors_origins.split(",")],
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["*"])


@app.on_event("startup")
def _startup():
    db.init_schema()
    settings_store.seed("offline")  # only fills settings that don't exist yet
    indexer.fail_stale()
    demo = get_settings().demo_store
    if demo:
        slug, size = wands.parse_demo_setting(demo)
        st = catalog.get_store(slug=slug) if slug else None
        # also finish a first load that a restart cut short (store there, but no ready index)
        if slug and (not st or not indexer.active_index(st["id"])):
            submit_job(_load_demo_store, slug, size)


def _load_demo_store(slug: str, size: int | None):
    """First start with STORESEARCH_DEMO_STORE set: load the WANDS sample and build its meaning index."""
    try:
        st, n, q = wands.create_demo_store(slug, get_settings().data_dir / "wands", size)
        log.info("demo store %s: %s products, %s test searches; building its index", slug, n, q)
        idx = indexer.queue_index(st["id"])
        indexer.build_index(idx["id"])
    except Exception:
        log.exception("could not load demo store %s", slug)


# ---------- auth ----------

def search_store(x_search_key: str | None = Header(None), key: str | None = Query(None)):
    st = catalog.get_store(search_key=x_search_key or key) if (x_search_key or key) else None
    if not st:
        raise HTTPException(401, "missing or unknown search key")
    return st


def admin_store(authorization: str | None = Header(None)):
    token = (authorization or "").removeprefix("Bearer ").strip()
    st = catalog.get_store(admin_key=token) if token else None
    if not st:
        raise HTTPException(401, "missing or unknown store admin key (Authorization: Bearer sk_...)")
    return st


def operator(x_admin_token: str | None = Header(None)):
    if x_admin_token != get_settings().admin_token:
        raise HTTPException(401, "missing or wrong X-Admin-Token")
    return True


# ---------- public search ----------

@app.get("/v1/search")
def api_search(q: str = Query(..., max_length=300), limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
               st=Depends(search_store)):
    return search(st["id"], q, limit=limit, offset=offset)


@app.get("/health")
def health():
    with db.conn() as c:
        c.execute("SELECT 1")
    return {"ok": True}


# ---------- store catalogue ----------

def _after_upload(store_id: int, ids: list[int]):
    clear_cache()
    if indexer.active_index(store_id):
        submit_job(indexer.embed_products, store_id, ids)
    else:
        idx = indexer.queue_index(store_id)
        submit_job(indexer.build_index, idx["id"])


@app.post("/v1/products")
def api_upsert(items: list[catalog.ProductIn], st=Depends(admin_store)):
    ids = catalog.upsert_products(st["id"], items)
    _after_upload(st["id"], ids)
    return {"upserted": len(ids)}


@app.post("/v1/products/csv")
async def api_upload_csv(file: UploadFile = File(...), st=Depends(admin_store)):
    items = catalog.parse_csv(await file.read())
    ids = catalog.upsert_products(st["id"], items)
    _after_upload(st["id"], ids)
    return {"upserted": len(ids)}


@app.delete("/v1/products/{external_id}")
def api_delete(external_id: str, st=Depends(admin_store)):
    if not catalog.delete_product(st["id"], external_id):
        raise HTTPException(404, "no such product")
    clear_cache()
    return {"deleted": external_id}


# ---------- dashboard / operator ----------

class StoreIn(BaseModel):
    name: str
    slug: str | None = None
    currency: str = "PKR"


@app.get("/admin/stores", dependencies=[Depends(operator)])
def admin_stores():
    out = []
    for s in catalog.list_stores():
        idx = indexer.active_index(s["id"])
        out.append({**s, "active_index": idx, "index_matches_settings": indexer.index_matches_settings(idx)})
    return out


@app.post("/admin/stores", dependencies=[Depends(operator)])
def admin_create_store(body: StoreIn):
    return catalog.create_store(body.name, body.slug, body.currency)


@app.post("/admin/stores/{store_id}/products/csv", dependencies=[Depends(operator)])
async def admin_upload_csv(store_id: int, file: UploadFile = File(...)):
    items = catalog.parse_csv(await file.read())
    ids = catalog.upsert_products(store_id, items)
    _after_upload(store_id, ids)
    return {"upserted": len(ids)}


@app.get("/admin/stores/{store_id}/analytics", dependencies=[Depends(operator)])
def admin_analytics(store_id: int, days: int = 30):
    return analytics(store_id, days)


@app.get("/admin/stores/{store_id}/search", dependencies=[Depends(operator)])
def admin_search(store_id: int, q: str, limit: int = 10):
    return search(store_id, q, limit=limit, log_search=False, use_cache=False)


@app.get("/admin/models", dependencies=[Depends(operator)])
def admin_models():
    return {
        "settings": settings_store.get_all(include_secrets=False),
        "providers": {"embedding": EMBEDDING_PROVIDERS, "reranker": RERANKER_PROVIDERS, "llm": LLM_PROVIDERS},
        "presets": settings_store.presets(),
        "search_defaults": settings_store.SEARCH_DEFAULTS,
    }


class ModelIn(BaseModel):
    provider: str
    model: str = ""
    base_url: str = ""
    api_key: str | None = None  # None keeps the saved key; "" clears it
    options: dict = {}


def _check_provider(role: str, provider: str):
    table = {"embedding": EMBEDDING_PROVIDERS, "reranker": RERANKER_PROVIDERS, "llm": LLM_PROVIDERS, "search": {"hybrid": {}}}[role]
    if provider not in table:
        raise HTTPException(400, f"unknown provider {provider!r} for {role}")


@app.put("/admin/models/{role}", dependencies=[Depends(operator)])
def admin_save_model(role: str, body: ModelIn):
    if role not in settings_store.ROLES:
        raise HTTPException(404, "unknown role")
    _check_provider(role, body.provider)
    settings_store.save(role, body.provider, body.model, body.base_url, body.api_key, body.options)
    clear_cache()
    rebuilds = []
    if role == "embedding":
        # A new embedding model needs a new index; search keeps the old one until it's ready.
        for s in catalog.list_stores():
            if s["product_count"] and not indexer.index_matches_settings(indexer.active_index(s["id"])):
                idx = indexer.queue_index(s["id"])
                submit_job(indexer.build_index, idx["id"])
                rebuilds.append(idx["id"])
    return {"saved": role, "rebuilds_started": rebuilds}


class TestIn(BaseModel):
    role: str
    config: ModelIn | None = None   # test this config without saving; default = saved settings
    query: str = "black leather office chair under 300"
    store_id: int | None = None


@app.post("/admin/models/test", dependencies=[Depends(operator)])
def admin_test_model(body: TestIn):
    saved = settings_store.get_all()
    cfg = dict(saved.get(body.role, {}))
    if body.config:
        cfg.update({k: v for k, v in body.config.model_dump().items() if v is not None})
        if body.config.api_key is None:
            cfg["api_key"] = saved.get(body.role, {}).get("api_key", "")
    t = time.perf_counter()
    try:
        if body.role == "embedding":
            if cfg["provider"] == "builtin_lsa":
                return {"ok": True, "note": "the built-in model is learned from your catalogue when the index is built", "ms": 0}
            e = make_embedder(settings_store.embedding_config(cfg))
            v = e.embed_query(body.query)
            return {"ok": True, "dim": int(v.shape[0]), "ms": round((time.perf_counter() - t) * 1000, 1)}
        if body.role == "reranker":
            r = make_reranker(settings_store.reranker_config(cfg))
            if r is None:
                return {"ok": True, "note": "reranker is off"}
            docs = ["black leather executive office chair with armrests", "white ceramic dinner plate set", "grey fabric sofa"]
            sc = r.score(body.query, docs)
            return {"ok": True, "scores": dict(zip(docs, [round(x, 3) for x in sc])), "ms": round((time.perf_counter() - t) * 1000, 1)}
        if body.role == "llm":
            cats = store_categories(body.store_id)[:15] if body.store_id else ["Office Chairs", "Sofas", "Dinnerware Sets"]
            if cfg["provider"] in ("none", "rules"):
                f = parse_rules(body.query, cats)
            else:
                f = parse_llm(make_llm(settings_store.llm_config(cfg)), body.query, cats, rules=parse_rules(body.query, cats))
            return {"ok": True, "filters": f.to_dict(), "ms": round((time.perf_counter() - t) * 1000, 1)}
        if body.role == "search":
            if not body.store_id:
                raise HTTPException(400, "store_id needed")
            res = search(body.store_id, body.query, limit=5, overrides={"search": cfg.get("options") or {}}, log_search=False, use_cache=False)
            return {"ok": True, "results": res["results"], "filters": res["filters"], "timings_ms": res["timings_ms"]}
        raise HTTPException(404, "unknown role")
    except HTTPException:
        raise
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"[:1000], "ms": round((time.perf_counter() - t) * 1000, 1)}


@app.get("/admin/indexes", dependencies=[Depends(operator)])
def admin_indexes(store_id: int | None = None):
    return indexer.list_indexes(store_id)


@app.post("/admin/stores/{store_id}/reindex", dependencies=[Depends(operator)])
def admin_reindex(store_id: int):
    idx = indexer.queue_index(store_id)
    submit_job(indexer.build_index, idx["id"])
    return idx


class EvalIn(BaseModel):
    label: str = ""
    max_queries: int | None = None
    overrides: dict = {}


@app.post("/admin/stores/{store_id}/evals", dependencies=[Depends(operator)])
def admin_start_eval(store_id: int, body: EvalIn):
    r = evaluation.start_run(store_id, body.label or "dashboard", body.overrides, body.max_queries)
    submit_job(evaluation.execute_run, r["id"])
    return r


@app.get("/admin/stores/{store_id}/evals", dependencies=[Depends(operator)])
def admin_list_evals(store_id: int):
    return evaluation.list_runs(store_id)


# ---------- static: widget, demo store, dashboard ----------

@app.get("/widget.js")
def widget_js():
    return FileResponse(STATIC / "widget.js", media_type="application/javascript", headers={"Cache-Control": "public, max-age=300"})


@app.get("/demo")
def demo():
    return FileResponse(STATIC / "demo.html")


@app.get("/dashboard")
def dashboard():
    return FileResponse(STATIC / "dashboard.html")


@app.get("/")
def root():
    return RedirectResponse("/dashboard")


app.mount("/static", StaticFiles(directory=STATIC), name="static")
