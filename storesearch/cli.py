"""Command line: python -m storesearch.cli <command>"""
from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path

from . import catalog, db, evaluation, indexer, settings_store, wands
from .config import get_settings


def main(argv=None):
    ap = argparse.ArgumentParser(prog="storesearch")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("init", help="create tables and default model settings")
    p.add_argument("--models", choices=["offline", "recommended"], default="recommended",
                   help="recommended = bge-m3, bge-reranker-v2-m3 and Qwen via Ollama; offline = nothing to download")
    p.add_argument("--overwrite", action="store_true", help="replace model settings that already exist")
    p = sub.add_parser("load-wands", help="create a demo store from the WANDS dataset with its test set")
    p.add_argument("--store", default="wands-demo")
    p.add_argument("--data", default=None, help="folder with product.csv, query.csv, label.csv (downloaded if missing)")
    p.add_argument("--limit", type=int, default=None, help="only the first N rows of product.csv (most test labels then miss)")
    p.add_argument("--sample", type=int, default=None,
                   help="about N products: random test searches with every product labelled for them, and only those searches")
    p.add_argument("--seed", type=int, default=42, help="random seed for --sample")
    p = sub.add_parser("index", help="build the meaning index for a store with the current embedding settings")
    p.add_argument("--store", default="wands-demo")
    p = sub.add_parser("eval", help="score search quality on the store's test set")
    p.add_argument("--store", default="wands-demo")
    p.add_argument("--label", default="cli")
    p.add_argument("--max-queries", type=int, default=None)
    p.add_argument("--overrides", default="{}", help='JSON, e.g. {"search": {"w_vector": 0}}')
    p = sub.add_parser("set-model", help="change a model setting (same as the Models screen)")
    p.add_argument("role", choices=settings_store.ROLES)
    p.add_argument("provider")
    p.add_argument("--model", default="")
    p.add_argument("--base-url", default="")
    p.add_argument("--options", default="{}")
    sub.add_parser("stores", help="list stores and their keys")
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    if a.cmd == "init":
        db.init_schema()
        settings_store.seed(a.models, overwrite=a.overwrite)
        print("database ready; model settings:", json.dumps({k: v["provider"] + " " + v["model"] for k, v in settings_store.get_all().items()}))
    elif a.cmd == "load-wands":
        folder = Path(a.data) if a.data else get_settings().data_dir / "wands"
        wands.download(folder)
        st = catalog.get_store(slug=a.store) or catalog.create_store("WANDS demo store" if a.store == "wands-demo" else a.store, a.store, currency="USD")
        pids = qids = None
        if a.sample:
            pids, qids = wands.sample(folder, a.sample, a.seed)
        n = wands.load_products(st["id"], folder, a.limit, only=pids)
        q = wands.load_test_set(st["id"], folder, only=qids)
        print(f"store {st['slug']} (id {st['id']}): {n} products, {q} test searches")
        print(f"search key: {st['search_key']}\nadmin key:  {st['admin_key']}")
    elif a.cmd == "index":
        st = catalog.get_store(slug=a.store)
        idx = indexer.queue_index(st["id"])
        print(json.dumps(indexer.build_index(idx["id"])))
    elif a.cmd == "eval":
        st = catalog.get_store(slug=a.store)
        r = evaluation.start_run(st["id"], a.label, json.loads(a.overrides), a.max_queries)
        print(json.dumps(evaluation.execute_run(r["id"]), indent=2, default=str))
    elif a.cmd == "set-model":
        settings_store.save(a.role, a.provider, a.model, a.base_url, None, json.loads(a.options))
        print("saved; for a new embedding model run: storesearch index")
    elif a.cmd == "stores":
        for s in catalog.list_stores():
            print(f"{s['id']}  {s['slug']:20} products={s['product_count']}  search_key={s['search_key']}  admin_key={s['admin_key']}")


if __name__ == "__main__":
    main()
