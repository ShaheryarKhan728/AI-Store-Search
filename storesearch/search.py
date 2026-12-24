"""The search pipeline.

  shopper's words
    -> read filters (built-in rules, then an LLM for longer searches)
    -> keyword search (Postgres full text)  +  meaning search (pgvector)
    -> merge with reciprocal rank fusion, boost the asked-for category and colours,
       apply price limits
    -> rerank the top results with a cross-encoder
    -> page of products
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections import OrderedDict

from . import catalog, indexer, settings_store
from .config import get_settings
from .db import conn
from .filters import QueryFilters, parse_llm, parse_rules
from .providers.llm import make_llm
from .providers.rerankers import make_reranker

log = logging.getLogger(__name__)

_cache: OrderedDict = OrderedDict()
_cat_cache: dict[int, list[str]] = {}
_price_cache: dict[int, bool] = {}
_lock = threading.Lock()


def clear_cache():
    with _lock:
        _cache.clear()
        _cat_cache.clear()
        _price_cache.clear()


def store_categories(store_id: int) -> list[str]:
    with _lock:
        if store_id in _cat_cache:
            return _cat_cache[store_id]
    cats = catalog.categories(store_id)
    with _lock:
        _cat_cache[store_id] = cats
    return cats


def store_has_prices(store_id: int) -> bool:
    with _lock:
        if store_id in _price_cache:
            return _price_cache[store_id]
    with conn() as c:
        has = c.execute("SELECT EXISTS (SELECT 1 FROM products WHERE store_id=%s AND price IS NOT NULL) AS h", (store_id,)).fetchone()["h"]
    with _lock:
        _price_cache[store_id] = has
    return has


def _drop_price_if_unpriced(store_id: int, f: QueryFilters) -> QueryFilters:
    """A catalogue without prices can't be filtered by price; keep the search working instead of returning nothing."""
    if (f.price_min is not None or f.price_max is not None) and not store_has_prices(store_id):
        f.price_min = f.price_max = None
        f.source += "+price_ignored_no_prices"
    return f


def _or_query(text: str) -> str:
    words = [w for w in re.findall(r"[^\W_]+", text.lower()) if len(w) > 1 or w.isdigit()]
    return " | ".join(dict.fromkeys(words))


def _price_sql(f: QueryFilters, alias="p"):
    sql, args = "", []
    if f.price_min is not None:
        sql += f" AND {alias}.price >= %s"
        args.append(f.price_min)
    if f.price_max is not None:
        sql += f" AND {alias}.price <= %s"
        args.append(f.price_max)
    return sql, args


def keyword_search(c, store_id: int, text: str, f: QueryFilters, k: int) -> list[int]:
    orq = _or_query(text)
    if not orq:
        return []
    psql, pargs = _price_sql(f)
    rows = c.execute(
        f"""WITH q AS (SELECT to_tsquery('english', %s) AS orq, websearch_to_tsquery('english', %s) AS andq)
            SELECT p.id FROM products p, q
            WHERE p.store_id = %s AND p.tsv @@ q.orq {psql}
            ORDER BY (CASE WHEN p.tsv @@ q.andq THEN 1 ELSE 0 END) + ts_rank(p.tsv, q.orq) DESC
            LIMIT %s""",
        (orq, text, store_id, *pargs, k),
    ).fetchall()
    return [r["id"] for r in rows]


def vector_search(c, idx: dict, qvec, f: QueryFilters, k: int, ef: int, min_sim: float = 0.0) -> list[int]:
    psql, pargs = _price_sql(f)
    c.execute(f"SET hnsw.ef_search = {int(ef)}")
    if psql:
        rows = c.execute(
            f"SELECT e.product_id AS id, 1 - (e.embedding <=> %s) AS sim FROM {idx['table_name']} e JOIN products p ON p.id = e.product_id "
            f"WHERE true {psql} ORDER BY e.embedding <=> %s LIMIT %s",
            (qvec, *pargs, qvec, k),
        ).fetchall()
    else:
        rows = c.execute(f"SELECT product_id AS id, 1 - (embedding <=> %s) AS sim FROM {idx['table_name']} ORDER BY embedding <=> %s LIMIT %s",
                         (qvec, qvec, k)).fetchall()
    return [r["id"] for r in rows if r["sim"] >= min_sim]


def _fuse(kw: list[int], vec: list[int], opt: dict) -> dict[int, float]:
    k = float(opt["rrf_k"])
    scores: dict[int, float] = {}
    for w, ranked in ((float(opt["w_keyword"]), kw), (float(opt["w_vector"]), vec)):
        if w <= 0:
            continue
        for r, pid in enumerate(ranked):
            scores[pid] = scores.get(pid, 0.0) + w / (k + r + 1)
    return scores


def search(store_id: int, query: str, limit: int = 20, offset: int = 0, overrides: dict | None = None,
           log_search: bool = True, use_cache: bool = True) -> dict:
    t0 = time.perf_counter()
    query = (query or "").strip()[:300]
    overrides = overrides or {}
    settings = settings_store.get_all()
    for role, ov in overrides.items():
        if role == "search":
            settings["search"]["options"] = {**settings["search"]["options"], **ov}
        else:
            settings[role] = {**settings[role], **ov}
    opt = settings["search"]["options"]
    idx = indexer.active_index(store_id)

    cache_key = None
    if use_cache:
        cache_key = (store_id, query.lower(), limit, offset, idx["id"] if idx else None, settings_store.version(), json.dumps(overrides, sort_keys=True))
        with _lock:
            if cache_key in _cache:
                _cache.move_to_end(cache_key)
                res = dict(_cache[cache_key], cached=True)
                if log_search:
                    _log(store_id, query, res)
                return res

    timings: dict[str, float] = {}
    if not query:
        return {"query": query, "filters": None, "results": [], "total": 0, "keyword_hits": 0, "timings_ms": {}}

    cats = store_categories(store_id)
    t = time.perf_counter()
    llm_cfg = settings["llm"]
    filters = parse_rules(query, cats) if llm_cfg["provider"] != "none" else QueryFilters(search_text=query)
    filters = _drop_price_if_unpriced(store_id, filters)
    timings["rules"] = (time.perf_counter() - t) * 1000

    k = int(opt["candidates"])
    qvec = None
    if idx and float(opt["w_vector"]) > 0:
        t = time.perf_counter()
        emb = indexer.embedder_for_index(idx)
        qvec = emb.embed_query(filters.search_text)
        timings["embed_query"] = (time.perf_counter() - t) * 1000

    def retrieve(f: QueryFilters):
        with conn() as c:
            t1 = time.perf_counter()
            kw = keyword_search(c, store_id, f.search_text, f, k) if float(opt["w_keyword"]) > 0 else []
            timings["keyword"] = (time.perf_counter() - t1) * 1000
            t1 = time.perf_counter()
            vec = vector_search(c, idx, qvec, f, k, int(opt["ef_search"]), float(opt.get("min_similarity", 0))) if qvec is not None else []
            timings["vector"] = (time.perf_counter() - t1) * 1000
        return kw, vec

    kw, vec = retrieve(filters)
    fused = _fuse(kw, vec, opt)

    # The AI filter reader runs only on longer searches, and only chooses among categories
    # that actually showed up in the results (keeps the prompt short and the answer grounded).
    words = len(query.split())
    if llm_cfg["provider"] not in ("none", "rules") and words >= int(opt["llm_min_words"]):
        top = sorted(fused, key=fused.get, reverse=True)[:30]
        with conn() as c:
            rows = c.execute("SELECT DISTINCT product_class FROM products WHERE id = ANY(%s) AND product_class <> ''", (top,)).fetchall()
        cand = list(dict.fromkeys(([filters.category] if filters.category else []) + [r["product_class"] for r in rows]))[:15]
        t = time.perf_counter()
        try:
            llm = make_llm(settings_store.llm_config(llm_cfg))
            lf = _drop_price_if_unpriced(store_id, parse_llm(llm, query, cand, rules=filters))
            if (lf.price_min, lf.price_max) != (filters.price_min, filters.price_max):
                filters = lf
                kw, vec = retrieve(filters)
                fused = _fuse(kw, vec, opt)
            else:
                filters = lf
        except Exception as e:  # never let the filter reader break search
            log.warning("llm filter reading failed, using rules: %s", e)
            filters.source = "llm_failed_rules"
        timings["llm"] = (time.perf_counter() - t) * 1000

    ids = list(fused)
    rows = {}
    if ids:
        with conn() as c:
            for r in c.execute(
                "SELECT id, external_id, title, description, category, product_class, brand, price, url, image_url, colors, embed_text "
                "FROM products WHERE id = ANY(%s)", (ids,)
            ).fetchall():
                rows[r["id"]] = r
    for pid in ids:
        r = rows.get(pid)
        if not r:
            continue
        if filters.category and r["product_class"] == filters.category:
            fused[pid] += float(opt["category_boost"])
        if filters.colors and set(filters.colors) & set(r["colors"] or []):
            fused[pid] += float(opt["color_boost"])
    ranked = sorted((p for p in ids if p in rows), key=lambda p: fused[p], reverse=True)

    reranker_used = None
    n = int(opt["rerank_top_n"])
    rr_cfg = settings["reranker"]
    if rr_cfg["provider"] not in ("none", "") and n > 0 and ranked:
        t = time.perf_counter()
        try:
            rr = make_reranker(settings_store.reranker_config(rr_cfg))
            head = ranked[:n]
            scores = rr.score(filters.search_text, [rows[p]["embed_text"] for p in head])
            order = sorted(range(len(head)), key=lambda i: scores[i], reverse=True)
            ranked = [head[i] for i in order] + ranked[n:]
            reranker_used = rr_cfg["model"] or rr_cfg["provider"]
        except Exception as e:
            log.warning("reranker failed, keeping merged order: %s", e)
        timings["rerank"] = (time.perf_counter() - t) * 1000

    page = ranked[offset : offset + limit]
    results = []
    for p in page:
        r = rows[p]
        results.append({
            "id": r["external_id"], "title": r["title"], "price": float(r["price"]) if r["price"] is not None else None,
            "url": r["url"], "image_url": r["image_url"], "category": r["category"], "product_class": r["product_class"],
            "brand": r["brand"], "snippet": (r["description"] or "")[:160], "score": round(fused[p], 5),
        })
    timings["total"] = (time.perf_counter() - t0) * 1000
    res = {
        "query": query,
        "filters": filters.to_dict(),
        "results": results,
        "total": len(ranked),
        "keyword_hits": len(kw),
        "models": {"embedding": (idx["model"] or idx["provider"]) if idx else None, "reranker": reranker_used,
                   "llm": llm_cfg["model"] or llm_cfg["provider"]},
        "timings_ms": {k: round(v, 1) for k, v in timings.items()},
    }
    if cache_key:
        with _lock:
            _cache[cache_key] = res
            while len(_cache) > get_settings().cache_size:
                _cache.popitem(last=False)
    if log_search:
        _log(store_id, query, res)
    return res


def _log(store_id: int, query: str, res: dict):
    try:
        with conn() as c:
            c.execute("INSERT INTO search_log (store_id, query, filters, result_count, keyword_hits, latency_ms) VALUES (%s,%s,%s,%s,%s,%s)",
                      (store_id, query, json.dumps(res.get("filters") or {}), res["total"], res.get("keyword_hits", 0),
                       int(res["timings_ms"].get("total", 0))))
    except Exception as e:
        log.warning("could not log search: %s", e)


def analytics(store_id: int, days: int = 30, limit: int = 20) -> dict:
    with conn() as c:
        top = c.execute(
            "SELECT lower(query) AS query, count(*) AS n, round(avg(result_count)) AS avg_results FROM search_log "
            "WHERE store_id=%s AND created_at > now() - make_interval(days => %s) GROUP BY 1 ORDER BY n DESC LIMIT %s",
            (store_id, days, limit)).fetchall()
        zero = c.execute(
            "SELECT lower(query) AS query, count(*) AS n, max(created_at) AS last FROM search_log "
            "WHERE store_id=%s AND (result_count=0 OR keyword_hits=0) AND created_at > now() - make_interval(days => %s) GROUP BY 1 ORDER BY n DESC LIMIT %s",
            (store_id, days, limit)).fetchall()
        totals = c.execute(
            "SELECT count(*) AS searches, count(*) FILTER (WHERE result_count=0 OR keyword_hits=0) AS zero_result, "
            "percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50_ms, percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95_ms "
            "FROM search_log WHERE store_id=%s AND created_at > now() - make_interval(days => %s)", (store_id, days)).fetchone()
    return {"top": top, "zero_results": zero, "totals": totals}
