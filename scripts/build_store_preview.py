"""Build a single-file, offline copy of the Plainsong demo store, to share as a static page.

The copy holds the store's whole catalogue and saved answers from the real search for a list of
searches (the store's labelled test searches plus a few plain-language ones). Any other search
in the copy falls back to a simple word match, and the page says so. The live store at /store
needs none of this.

  python scripts/build_store_preview.py --store wands-3k --out var/plainsong-preview.html

Needs the database (same settings as the API) and Node (for esbuild, installed by `cd widget && npm install`).
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
from pathlib import Path

from storesearch import catalog
from storesearch.db import conn
from storesearch.search import search
from storesearch.storefront import STORE_DIR, compact

ROOT = Path(__file__).resolve().parents[1]
EXTRA = [
    "sofa for a small living room", "comfy grey sofa", "outdoor seating for six people", "bed for a teen room",
    "jar to keep sugar in", "round mirror for the hallway", "chair for a kids room", "white subway tile",
    "tall cabinet for dishes", "planter for indoor plants", "gold cabinet knobs", "cozy reading chair",
    "storage ottoman", "firm mattress", "patio sofa", "blue velvet accent chair",
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="wands-3k")
    ap.add_argument("--out", default="var/plainsong-preview.html")
    a = ap.parse_args()
    st = catalog.get_store(slug=a.store)
    if not st:
        raise SystemExit(f"no store {a.store}")
    with conn() as c:
        rows = c.execute(
            "SELECT external_id, title, description, category, product_class, brand, price, url, image_url, colors, attributes "
            "FROM products WHERE store_id=%s ORDER BY id", (st["id"],)).fetchall()
        labels = c.execute(
            "SELECT q.query, l.product_external_id AS pid, l.grade FROM eval_queries q JOIN eval_labels l ON l.query_id=q.id "
            "WHERE q.store_id=%s ORDER BY q.id", (st["id"],)).fetchall()
    tests: dict[str, dict] = {}
    for r in labels:
        tests.setdefault(r["query"], {})[r["pid"]] = r["grade"]
    tests_out = [{"q": q, "labels": lab, "exact": sum(1 for g in lab.values() if g >= 1)} for q, lab in tests.items()]

    answers = {}
    for q in list(tests) + EXTRA:
        res = search(st["id"], q, limit=48, log_search=False)
        res["results"] = [{"id": r["id"], "title": r["title"]} for r in res["results"]]
        answers[re.sub(r"\s+", " ", q.lower()).strip()] = res
    data = {"catalog": {"store": {"name": st["name"], "slug": st["slug"], "currency": st["currency"], "count": len(rows)},
                        "products": [compact(r) for r in rows]},
            "tests": tests_out, "answers": answers}

    js = subprocess.run(["npx", "esbuild", str(STORE_DIR / "store.js"), "--bundle", "--format=iife", "--minify", "--target=es2020"],
                        cwd=ROOT / "widget", check=True, capture_output=True, text=True).stdout
    css = (STORE_DIR / "store.css").read_text()
    for f in (STORE_DIR / "fonts").glob("*.woff2"):
        css = css.replace(f'url("fonts/{f.name}")', f'url("data:font/woff2;base64,{base64.b64encode(f.read_bytes()).decode()}")')
    html = (STORE_DIR / "index.html").read_text()
    html = html.replace('<link rel="stylesheet" href="/store/assets/store.css">', f"<style>{css}</style>")
    meta = ('<meta name="claude:search" content="A demo furniture shop, Plainsong, for trying an AI product search. '
            'Type what you want in plain words and the shop lists matching pieces from a 3,000 item catalogue, with line drawings, '
            'a panel showing how the search read the request, and test searches with their right answers. '
            'Risograph print look in paper, blue ink and orange.">')
    html = html.replace("</title>", "</title>\n" + meta, 1)
    payload = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    html = html.replace('<script type="module" src="/store/assets/store.js"></script>',
                        f"<script>window.PLAINSONG_PREVIEW={payload};</script>\n<script>{js}</script>")
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html)
    print(f"wrote {out} ({out.stat().st_size // 1024} KB): {len(rows)} products, {len(answers)} saved searches")


if __name__ == "__main__":
    main()
