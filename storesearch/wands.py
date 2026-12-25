"""Loader for WANDS, Wayfair's public product search dataset (MIT licence).

https://github.com/wayfair/WANDS : about 43,000 products, 480 real searches and
233,000 human labels (Exact, Partial, Irrelevant). We use the products as a demo
catalogue and the labelled searches as the quality test set.
"""
from __future__ import annotations

import csv
import random
import sys
import urllib.request
from pathlib import Path

from .catalog import ProductIn, upsert_products
from .db import conn

BASE = "https://raw.githubusercontent.com/wayfair/WANDS/main/dataset/"
FILES = ("product.csv", "query.csv", "label.csv")
GRADES = {"Exact": 1.0, "Partial": 0.5, "Irrelevant": 0.0}


def download(dest: Path) -> Path:
    dest.mkdir(parents=True, exist_ok=True)
    for f in FILES:
        p = dest / f
        if not p.exists():
            print(f"downloading {f} ...", file=sys.stderr)
            urllib.request.urlretrieve(BASE + f, p)
    return dest


def _rows(path: Path):
    csv.field_size_limit(10**9)
    with open(path, encoding="utf-8") as fh:
        yield from csv.DictReader(fh, delimiter="\t")


def _features(s: str) -> dict[str, str]:
    out = {}
    for part in (s or "").split("|"):
        if ":" in part:
            k, v = part.split(":", 1)
            k, v = k.strip(), v.strip()
            if k and v and k not in out:
                out[k] = v
    return out


def sample(folder: Path, max_products: int, seed: int = 0) -> tuple[set[str], set[str]]:
    """Pick test searches in random order and keep every product labelled for each one
    (Exact, Partial and Irrelevant), skipping a search when its products would take the
    total past max_products. Returns (product ids, query ids).

    Taking the first rows of product.csv instead would leave out most labelled products,
    so the scores would mean little; this keeps a small catalogue that still grades fairly.
    """
    labelled: dict[str, set[str]] = {}
    for r in _rows(folder / "label.csv"):
        labelled.setdefault(r["query_id"], set()).add(r["product_id"])
    order = sorted(labelled)
    random.Random(seed).shuffle(order)
    products: set[str] = set()
    queries: set[str] = set()
    for q in order:
        merged = products | labelled[q]
        if len(merged) <= max_products:
            products, queries = merged, queries | {q}
    return products, queries


def load_products(store_id: int, folder: Path, limit: int | None = None, only: set[str] | None = None) -> int:
    batch, n = [], 0
    for r in _rows(folder / "product.csv"):
        if only is not None and r["product_id"] not in only:
            continue
        batch.append(ProductIn(
            id=r["product_id"], title=r["product_name"].strip(), description=(r["product_description"] or "").strip(),
            category=(r["category hierarchy"] or "").strip(), product_class=(r["product_class"] or "").split("|")[0].strip(),
            attributes=_features(r["product_features"]),
        ))
        if len(batch) == 2000:
            upsert_products(store_id, batch)
            n += len(batch)
            batch = []
        if limit and n + len(batch) >= limit:
            break
    if batch:
        upsert_products(store_id, batch)
        n += len(batch)
    return n


def load_test_set(store_id: int, folder: Path, only: set[str] | None = None) -> int:
    with conn() as c:
        with c.transaction():
            qmap = {}
            for r in _rows(folder / "query.csv"):
                if only is not None and r["query_id"] not in only:
                    continue
                row = c.execute(
                    "INSERT INTO eval_queries (store_id, external_id, query) VALUES (%s,%s,%s) "
                    "ON CONFLICT (store_id, external_id) DO UPDATE SET query=EXCLUDED.query RETURNING id",
                    (store_id, r["query_id"], r["query"].strip())).fetchone()
                qmap[r["query_id"]] = row["id"]
            c.execute("DELETE FROM eval_labels WHERE query_id = ANY(%s)", (list(qmap.values()),))
            # a few product/search pairs are labelled twice; keep the higher grade
            grades: dict[tuple, float] = {}
            for r in _rows(folder / "label.csv"):
                if r["query_id"] in qmap:
                    key = (qmap[r["query_id"]], r["product_id"])
                    grades[key] = max(grades.get(key, 0.0), GRADES.get(r["label"], 0.0))
            with c.cursor().copy("COPY eval_labels (query_id, product_external_id, grade) FROM STDIN") as cp:
                for (qid, pid), g in grades.items():
                    cp.write_row((qid, pid, g))
    return len(qmap)


def create_demo_store(slug: str, folder: Path, sample_size: int | None = None, seed: int = 42, limit: int | None = None):
    """Make a store from WANDS (downloaded into folder if missing) with its labelled test searches."""
    from . import catalog

    download(folder)
    st = catalog.get_store(slug=slug) or catalog.create_store("WANDS demo store" if slug == "wands-demo" else slug, slug, currency="USD")
    pids = qids = None
    if sample_size:
        pids, qids = sample(folder, sample_size, seed)
    n = load_products(st["id"], folder, limit, only=pids)
    q = load_test_set(st["id"], folder, only=qids)
    return st, n, q


def parse_demo_setting(value: str) -> tuple[str, int | None]:
    """'wands-3k:3000' -> ('wands-3k', 3000); 'wands-demo' -> ('wands-demo', None)."""
    slug, _, size = value.strip().partition(":")
    return slug.strip(), (int(size) if size.strip() else None)
