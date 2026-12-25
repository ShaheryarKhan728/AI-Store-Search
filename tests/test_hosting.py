"""Things a host with no lasting disk (Render's free plan) depends on."""
from storesearch import catalog, db, indexer, wands
from storesearch.config import get_settings
from storesearch.db import conn
from storesearch.catalog import ProductIn
from storesearch.providers import embeddings

from test_wands_sample import _write


def test_built_in_model_comes_back_from_the_database_after_a_restart():
    db.init_schema()
    st = catalog.create_store("Restart test", "restart-test")
    catalog.upsert_products(st["id"], [
        ProductIn(id=f"r{i}", title=t, description=f"{t} for the home", category="Home")
        for i, t in enumerate(["grey corner sofa", "oak dining table", "blue velvet armchair", "kids bunk bed",
                               "outdoor patio umbrella", "floor lamp with shade", "wool area rug", "leather office chair"])
    ])
    idx = indexer.queue_index(st["id"], {"provider": "builtin_lsa", "model": "", "base_url": "", "options": {"dim": 8}})
    assert indexer.build_index(idx["id"])["status"] == "ready"
    with conn() as c:
        assert c.execute("SELECT count(*) AS n FROM model_files WHERE index_id=%s", (idx["id"],)).fetchone()["n"] == 1
    before = indexer.embedder_for_index(indexer.active_index(st["id"])).embed_documents(["sofa"])

    # a restart on a host with no lasting disk: the file and the in-memory copy are gone
    indexer._state_path(idx["id"]).unlink()
    embeddings._cache.clear()
    after = indexer.embedder_for_index(indexer.active_index(st["id"])).embed_documents(["sofa"])
    assert indexer._state_path(idx["id"]).exists()
    assert (abs(before - after) < 1e-6).all()


def test_demo_store_setting():
    assert wands.parse_demo_setting("wands-3k:3000") == ("wands-3k", 3000)
    assert wands.parse_demo_setting(" wands-demo ") == ("wands-demo", None)


def test_demo_store_is_loaded_and_indexed_on_first_start(monkeypatch, tmp_path):
    from storesearch import api

    db.init_schema()
    (tmp_path / "wands").mkdir()
    _write(tmp_path / "wands")  # a tiny stand-in for the WANDS files, so nothing is downloaded
    monkeypatch.setattr(get_settings(), "data_dir", tmp_path)
    api._load_demo_store("demo-first-start", 6)
    st = catalog.get_store(slug="demo-first-start")
    assert st and indexer.active_index(st["id"])
    with conn() as c:
        assert c.execute("SELECT count(*) AS n FROM products WHERE store_id=%s", (st["id"],)).fetchone()["n"] <= 6
        assert c.execute("SELECT count(*) AS n FROM eval_queries WHERE store_id=%s", (st["id"],)).fetchone()["n"] >= 1
