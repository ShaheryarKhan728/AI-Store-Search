"""Build the in-browser demo index for the product site.

Fits the same built-in meaning model the search service uses (BuiltinLSAEmbedder: TF-IDF words + character
n-grams reduced with SVD) on the demo catalogue, and writes everything the browser needs to embed a search and
match it, so the "Try it" box works with no server:

  site/data/demo-index.json   products, vocabularies, idf weights, 3D positions
  site/data/demo-svd.bin      SVD components as little-endian float32 (n_components x n_features)

Run from the repository root:  python site/tools/build_demo_index.py
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS

from storesearch.catalog import ProductIn, _attr_text, _embed_text
from storesearch.filters import colors_from_text
from storesearch.providers.embeddings import BuiltinLSAEmbedder, EmbeddingConfig

ROOT = Path(__file__).resolve().parents[1]
CORE = {"id", "title", "description", "category", "product_class", "brand", "price", "url", "image_url", "color"}


def main():
    rows = list(csv.DictReader(open(ROOT / "data" / "catalog.csv", encoding="utf-8")))
    products, texts = [], []
    for r in rows:
        attrs = {k: v for k, v in r.items() if k not in CORE and v}
        if r.get("color"):
            attrs = {"color": r["color"], **attrs}
        p = ProductIn(id=r["id"], title=r["title"], description=r["description"], category=r["category"],
                      product_class=r["product_class"], brand=r["brand"], price=float(r["price"]), attributes=attrs)
        colors = colors_from_text(" ".join(v for k, v in attrs.items() if "colo" in k.lower()), p.title)
        et = _embed_text(p)
        texts.append(et)
        products.append({"id": p.id, "title": p.title, "description": p.description, "category": p.category,
                         "product_class": p.product_class, "brand": p.brand, "price": p.price, "colors": colors,
                         "attributes": attrs, "attr_text": _attr_text(attrs), "embed_text": et})

    emb = BuiltinLSAEmbedder(EmbeddingConfig(provider="builtin_lsa", model="", options={"dim": 256}))
    emb.fit(texts)
    feats, svd = emb.pipe.steps[0][1], emb.pipe.steps[1][1]
    w, c = feats.transformer_list[0][1], feats.transformer_list[1][1]

    def vocab(v):
        inv = sorted(v.vocabulary_.items(), key=lambda kv: kv[1])
        return [k for k, _ in inv]

    docs = emb.embed_documents(texts)
    # 3D layout of the meaning space: the first three principal directions of the product vectors
    centered = docs - docs.mean(0)
    _, _, vt = np.linalg.svd(centered, full_matrices=False)
    pos = centered @ vt[:3].T
    pos = pos / np.abs(pos).max(0)

    comps = svd.components_.astype("<f4")
    (ROOT / "data" / "demo-svd.bin").write_bytes(comps.tobytes())
    out = {
        "model": "builtin_lsa", "dim": int(svd.n_components),
        "word": {"vocab": vocab(w), "idf": [round(float(x), 6) for x in w.idf_], "stop_words": sorted(ENGLISH_STOP_WORDS)},
        "char": {"vocab": vocab(c), "idf": [round(float(x), 6) for x in c.idf_]},
        "pca": {"mean": [round(float(x), 6) for x in docs.mean(0)], "axes": [[round(float(x), 6) for x in r] for r in vt[:3]],
                "scale": [round(float(x), 6) for x in np.abs(centered @ vt[:3].T).max(0)]},
        "products": [{**p, "vec": [round(float(x), 6) for x in d], "pos": [round(float(x), 4) for x in xyz]}
                     for p, d, xyz in zip(products, docs, pos)],
        # a few searches embedded here so the browser code can be checked against Python
        "checks": [{"q": q, "vec": [round(float(x), 6) for x in emb.embed_query(q)]}
                   for q in ["black lawn suit", "something warm for a winter wedding", "kurta for eid"]],
    }
    (ROOT / "data" / "demo-index.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(products)} products, dim {out['dim']}, features {comps.shape[1]}")


if __name__ == "__main__":
    main()
