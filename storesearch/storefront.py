"""Demo storefront ("Room Tone") for trying the search the way a shopper would.

It is an ordinary store front end: it shows the store's own catalogue and calls the
public search API (GET /v1/search with the store's search key) for its search bar,
exactly as any store with its own design would. Nothing here changes how search works.

  GET /store?key=pk_...                    the store (static files in static/store/)
  GET /store/api/catalog?key=pk_...        every product of that store, compact JSON
  GET /store/api/test-searches?key=pk_...  the store's labelled test searches, if it has any

The catalogue comes from the same products table the search index is built from, so
every product the search can return is also in the store.
"""
from __future__ import annotations

import gzip
import json
import re
from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from . import catalog
from .db import conn

STORE_DIR = Path(__file__).parent / "static" / "store"
router = APIRouter()

# WANDS keeps sizes and materials as product features; pick the few a shopper reads.
_DIMS = {"w": "overallwidth-sidetoside", "h": "overallheight-toptobottom", "d": "overalldepth-fronttoback"}
_STYLE = ("dsprimaryproductstyle", "style")
_MATERIAL = ("framematerial", "upholsterymaterial", "material", "topmaterial", "basematerial")
_SEATS = "seatingcapacity"
_NUM = re.compile(r"^\d+(\.\d+)?$")


def _store(x_search_key: str | None = Header(None), key: str | None = Query(None)):
    st = catalog.get_store(search_key=x_search_key or key) if (x_search_key or key) else None
    if not st:
        raise HTTPException(401, "missing or unknown search key")
    return st


def _first(attrs: dict, keys) -> str:
    for k in keys:
        v = (attrs.get(k) or "").strip()
        if v:
            return v
    return ""


def compact(r: dict) -> dict:
    """One product as the store front needs it: short keys keep 40,000 products small."""
    a = r["attributes"] or {}
    out = {"id": r["external_id"], "t": r["title"], "c": r["category"], "k": r["product_class"]}
    if r["brand"]:
        out["b"] = r["brand"]
    if r["price"] is not None:
        out["p"] = float(r["price"])
    if r["url"]:
        out["u"] = r["url"]
    if r["image_url"]:
        out["i"] = r["image_url"]
    if r["colors"]:
        out["col"] = r["colors"]
    desc = (r["description"] or "").strip()
    if desc:
        out["d"] = desc[:420]
    dims = {k: float(a[v]) for k, v in _DIMS.items() if _NUM.match((a.get(v) or "").strip())}
    if dims:
        out["dim"] = dims
    style, material, seats = _first(a, _STYLE), _first(a, _MATERIAL), (a.get(_SEATS) or "").strip()
    if style:
        out["st"] = style
    if material:
        out["m"] = material
    if seats:
        out["s"] = seats
    return out


@router.get("/store", include_in_schema=False)
def store_page():
    return FileResponse(STORE_DIR / "index.html")


@router.get("/store/api/catalog")
def store_catalog(request: Request, st=Depends(_store)):
    with conn() as c:
        rows = c.execute(
            "SELECT external_id, title, description, category, product_class, brand, price, url, image_url, colors, attributes "
            "FROM products WHERE store_id=%s ORDER BY id", (st["id"],)).fetchall()
    body = {"store": {"name": st["name"], "slug": st["slug"], "currency": st["currency"], "count": len(rows)},
            "products": [compact(r) for r in rows]}
    # FastAPI's encoder is slow on tens of thousands of dicts; plain json is plenty here.
    data = json.dumps(body, separators=(",", ":")).encode()
    headers = {"Cache-Control": "private, max-age=60", "Vary": "Accept-Encoding"}
    if "gzip" in request.headers.get("accept-encoding", ""):
        data, headers["Content-Encoding"] = gzip.compress(data, 6), "gzip"  # 3,000 products: 1.6 MB -> about 0.3 MB
    return Response(data, media_type="application/json", headers=headers)


@router.get("/store/api/test-searches")
def store_test_searches(st=Depends(_store)):
    """Labelled searches (WANDS ships 480) so testers can see which results people judged relevant.
    grade 1 = exact match, 0.5 = partial, 0 = not relevant."""
    with conn() as c:
        rows = c.execute(
            "SELECT q.query, l.product_external_id AS pid, l.grade FROM eval_queries q "
            "JOIN eval_labels l ON l.query_id=q.id WHERE q.store_id=%s ORDER BY q.id", (st["id"],)).fetchall()
    out: dict[str, dict] = {}
    for r in rows:
        out.setdefault(r["query"], {})[r["pid"]] = r["grade"]
    return [{"q": q, "labels": labels, "exact": sum(1 for g in labels.values() if g >= 1)} for q, labels in out.items()]


def mount(app):
    app.include_router(router)
    app.mount("/store/assets", StaticFiles(directory=STORE_DIR), name="store-assets")
