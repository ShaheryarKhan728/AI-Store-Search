"""Scoring search quality on a labelled test set (WANDS by default).

Metrics, averaged over test searches:
  ndcg@10   ranking quality of the first 10 results; Exact counts 1, Partial 0.5 (main score)
  mrr@10    how high the first Exact match is (1 = first place)
  p@10      share of the first 10 results that are Exact matches
  hit@10    share of searches with at least one Exact match in the first 10
  recall@100  share of all Exact matches found in the first 100
Products with no label count as not relevant, which slightly underrates every system.
"""
from __future__ import annotations

import json
import math
import statistics
import time
from typing import Callable

from .db import conn
from .search import search


def load_labels(store_id: int, max_queries: int | None = None, seed: int = 0):
    with conn() as c:
        qs = c.execute("SELECT id, external_id, query FROM eval_queries WHERE store_id=%s ORDER BY id", (store_id,)).fetchall()
        if max_queries and max_queries < len(qs):
            import random

            qs = random.Random(seed).sample(qs, max_queries)
        labels = {}
        for r in c.execute("SELECT query_id, product_external_id, grade FROM eval_labels WHERE query_id = ANY(%s)", ([q["id"] for q in qs],)):
            labels.setdefault(r["query_id"], {})[r["product_external_id"]] = r["grade"]
    return qs, labels


def _dcg(gains):
    return sum(g / math.log2(i + 2) for i, g in enumerate(gains))


def score_query(ranked_ids: list[str], grades: dict[str, float]) -> dict:
    top10 = [grades.get(i, 0.0) for i in ranked_ids[:10]]
    ideal = sorted(grades.values(), reverse=True)[:10]
    idcg = _dcg(ideal)
    exact = {k for k, g in grades.items() if g >= 1.0}
    rr = 0.0
    for i, pid in enumerate(ranked_ids[:10]):
        if pid in exact:
            rr = 1.0 / (i + 1)
            break
    return {
        "ndcg@10": _dcg(top10) / idcg if idcg > 0 else 0.0,
        "mrr@10": rr,
        "p@10": sum(1 for pid in ranked_ids[:10] if pid in exact) / 10,
        "hit@10": 1.0 if any(pid in exact for pid in ranked_ids[:10]) else 0.0,
        "recall@100": (len(exact & set(ranked_ids[:100])) / len(exact)) if exact else None,
    }


def run(store_id: int, overrides: dict | None = None, max_queries: int | None = None,
        progress: Callable[[int, int], None] | None = None) -> dict:
    qs, labels = load_labels(store_id, max_queries)
    per, lat = [], []
    for i, q in enumerate(qs):
        t = time.perf_counter()
        res = search(store_id, q["query"], limit=100, overrides=overrides, log_search=False, use_cache=False)
        lat.append((time.perf_counter() - t) * 1000)
        s = score_query([r["id"] for r in res["results"]], labels.get(q["id"], {}))
        s["query"] = q["query"]
        per.append(s)
        if progress:
            progress(i + 1, len(qs))
    out = {"queries": len(per)}
    for m in ("ndcg@10", "mrr@10", "p@10", "hit@10", "recall@100"):
        vals = [p[m] for p in per if p[m] is not None]
        out[m] = round(sum(vals) / len(vals), 4) if vals else None
    lat.sort()
    out["latency_p50_ms"] = round(statistics.median(lat), 1) if lat else None
    out["latency_p95_ms"] = round(lat[int(0.95 * (len(lat) - 1))], 1) if lat else None
    worst = sorted(per, key=lambda p: p["ndcg@10"])[:10]
    out["worst_queries"] = [{"query": p["query"], "ndcg@10": round(p["ndcg@10"], 3)} for p in worst]
    return out


def start_run(store_id: int, label: str, overrides: dict | None, max_queries: int | None) -> dict:
    with conn() as c:
        return c.execute("INSERT INTO eval_runs (store_id, label, config, status) VALUES (%s,%s,%s,'queued') RETURNING *",
                         (store_id, label, json.dumps({"overrides": overrides or {}, "max_queries": max_queries}))).fetchone()


def execute_run(run_id: int) -> dict:
    from . import settings_store, indexer

    with conn() as c:
        r = c.execute("SELECT * FROM eval_runs WHERE id=%s", (run_id,)).fetchone()
        c.execute("UPDATE eval_runs SET status='running' WHERE id=%s", (run_id,))
    cfg = r["config"]
    # record which models were actually used, so runs can be compared later
    s = settings_store.get_all(include_secrets=False)
    idx = indexer.active_index(r["store_id"])
    used = {role: {k: s[role][k] for k in ("provider", "model", "base_url")} for role in ("reranker", "llm")}
    used["embedding"] = {k: idx[k] for k in ("provider", "model", "base_url")} if idx else None
    used["search"] = s["search"]["options"]
    for role, ov in (cfg.get("overrides") or {}).items():
        used[role] = {**(used.get(role) or {}), **ov}

    def prog(i, n):
        if i % 10 == 0 or i == n:
            with conn() as c:
                c.execute("UPDATE eval_runs SET progress=%s, total=%s WHERE id=%s", (i, n, run_id))

    try:
        metrics = run(r["store_id"], cfg.get("overrides"), cfg.get("max_queries"), prog)
        metrics["models"] = used
        with conn() as c:
            c.execute("UPDATE eval_runs SET status='done', metrics=%s, finished_at=now() WHERE id=%s", (json.dumps(metrics), run_id))
        return metrics
    except Exception as e:
        with conn() as c:
            c.execute("UPDATE eval_runs SET status='failed', error=%s, finished_at=now() WHERE id=%s", (str(e)[:2000], run_id))
        raise


def list_runs(store_id: int, limit: int = 30):
    with conn() as c:
        return c.execute("SELECT id, label, config, metrics, status, progress, total, error, created_at, finished_at FROM eval_runs "
                         "WHERE store_id=%s ORDER BY id DESC LIMIT %s", (store_id, limit)).fetchall()
