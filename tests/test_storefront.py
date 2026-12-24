"""The Plainsong demo store: it must show every product the search can return, and its search
results must point at products that are in its catalogue."""
from storesearch import catalog, wands
from storesearch.db import conn

from conftest import wait_jobs
from test_wands_sample import _write


def _store(tmp_path):
    _write(tmp_path)
    st = catalog.create_store("Store front test", "storefront-test", currency="USD")
    wands.load_products(st["id"], tmp_path)
    wands.load_test_set(st["id"], tmp_path)
    return st


def test_catalog_has_every_indexed_product(client, tmp_path):
    st = _store(tmp_path)
    h = {"X-Search-Key": st["search_key"]}
    assert client.get("/store/api/catalog").status_code == 401
    body = client.get("/store/api/catalog", headers=h).json()
    with conn() as c:
        ids = {r["external_id"] for r in c.execute("SELECT external_id FROM products WHERE store_id=%s", (st["id"],)).fetchall()}
    assert body["store"]["count"] == len(ids) == 12
    assert {p["id"] for p in body["products"]} == ids
    p1 = next(p for p in body["products"] if p["id"] == "p1")
    assert p1["t"] == "Product 1" and p1["k"] == "Chairs" and p1["col"] == ["red"]

    # gzip for browsers, same content
    r = client.get("/store/api/catalog", headers={**h, "Accept-Encoding": "gzip"})
    assert r.headers.get("content-encoding") == "gzip" and r.json()["store"]["count"] == 12

    # every search result is a product of the catalogue (the store draws results from it)
    wait_jobs()
    res = client.get("/v1/search", params={"q": "chair", "limit": 50}, headers=h).json()
    assert res["results"] and {r["id"] for r in res["results"]} <= ids


def test_test_searches_carry_labels(client):
    st = catalog.get_store(slug="storefront-test")
    tests = client.get("/store/api/test-searches", params={"key": st["search_key"]}).json()
    by_q = {t["q"]: t for t in tests}
    assert by_q["search q1"]["labels"] == {"p1": 1.0, "p2": 0.5, "p3": 0.0}
    assert by_q["search q2"]["exact"] == 2


def test_store_page_and_assets_are_served(client):
    page = client.get("/store")
    assert page.status_code == 200 and "Say what" in page.text and "/store/assets/store.js" in page.text
    for f in ("store.js", "store.css", "drawings.js", "photos.js", "fonts/anybody.woff2"):
        assert client.get(f"/store/assets/{f}").status_code == 200, f
