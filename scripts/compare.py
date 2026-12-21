"""Score several search set-ups on the test set and print a table.

python scripts/compare.py --store wands-demo [--max-queries 480]
"""
import argparse
import json

from storesearch import catalog, evaluation

SETUPS = {
    "keyword only": {"search": {"w_vector": 0}, "reranker": {"provider": "none"}, "llm": {"provider": "none"}},
    "meaning only": {"search": {"w_keyword": 0}, "reranker": {"provider": "none"}, "llm": {"provider": "none"}},
    "hybrid": {"reranker": {"provider": "none"}, "llm": {"provider": "none"}},
    "hybrid + rules filters": {"reranker": {"provider": "none"}, "llm": {"provider": "rules"}},
}

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="wands-demo")
    ap.add_argument("--max-queries", type=int, default=None)
    ap.add_argument("--setups", default=",".join(SETUPS))
    ap.add_argument("--extra", default="{}", help='JSON {"name": overrides} for more set-ups, e.g. with the reranker on')
    ap.add_argument("--save-runs", action="store_true", help="also save each result as a run shown on the dashboard")
    a = ap.parse_args()
    st = catalog.get_store(slug=a.store)
    setups = {k: SETUPS[k] for k in a.setups.split(",") if k in SETUPS}
    setups.update(json.loads(a.extra))
    rows = []
    for name, ov in setups.items():
        if a.save_runs:
            r = evaluation.start_run(st["id"], name, ov, a.max_queries)
            m = evaluation.execute_run(r["id"])
        else:
            m = evaluation.run(st["id"], ov, a.max_queries)
        rows.append((name, m))
        print(f"{name:28} ndcg@10={m['ndcg@10']:.4f} mrr@10={m['mrr@10']:.4f} p@10={m['p@10']:.4f} hit@10={m['hit@10']:.4f} "
              f"recall@100={m['recall@100']:.4f} p50={m['latency_p50_ms']}ms p95={m['latency_p95_ms']}ms", flush=True)
