"""End to end through the HTTP API: store, catalogue upload, index, search, models screen, quality run."""
import json
from pathlib import Path

import httpx

from conftest import ADMIN, wait_jobs

CSV = Path(__file__).parent.parent / "examples" / "pk_fashion_sample.csv"
state = {}


def test_create_store_and_upload_csv(client):
    r = client.post("/admin/stores", json={"name": "Test Fashion", "currency": "PKR"}, headers=ADMIN)
    assert r.status_code == 200
    st = r.json()
    state.update(id=st["id"], pk=st["search_key"], sk=st["admin_key"])
    r = client.post("/v1/products/csv", files={"file": ("p.csv", CSV.read_bytes(), "text/csv")},
                    headers={"Authorization": f"Bearer {state['sk']}"})
    assert r.json() == {"upserted": 20}
    wait_jobs()
    stores = client.get("/admin/stores", headers=ADMIN).json()
    s = next(x for x in stores if x["id"] == state["id"])
    assert s["product_count"] == 20 and s["active_index"]["status"] == "ready" and s["index_matches_settings"]


def search(client, q, **kw):
    r = client.get("/v1/search", params={"q": q, **kw}, headers={"X-Search-Key": state["pk"]})
    assert r.status_code == 200, r.text
    return r.json()


def test_auth_is_required(client):
    assert client.get("/v1/search", params={"q": "x"}).status_code == 401
    assert client.get("/v1/search", params={"q": "x"}, headers={"X-Search-Key": "pk_wrong"}).status_code == 401
    assert client.post("/v1/products", json=[], headers={"Authorization": "Bearer pk_" + state["pk"]}).status_code == 401
    assert client.get("/admin/models").status_code == 401
    # the public key must not work as the secret key
    assert client.post("/v1/products", json=[], headers={"Authorization": f"Bearer {state['pk']}"}).status_code == 401


def test_roman_urdu_search_with_price_and_colour(client):
    res = search(client, "kala lawn suit 5000 se kam")
    f = res["filters"]
    assert f["price_max"] == 5000 and f["colors"] == ["black"] and f["category"] == "Lawn Suits"
    assert res["results"][0]["id"] == "pk-001"
    assert all(r["price"] <= 5000 for r in res["results"])


def test_descriptive_search(client):
    res = search(client, "something warm for winter evenings")
    top3 = [r["id"] for r in res["results"][:3]]
    assert "pk-008" in top3 or "pk-006" in top3


def test_price_range_is_a_hard_filter(client):
    res = search(client, "shoes between 3000 and 5000")
    assert res["results"] and all(3000 <= r["price"] <= 5000 for r in res["results"])
    assert {r["id"] for r in res["results"]} >= {"pk-013"}


def test_json_upsert_update_and_delete(client):
    h = {"Authorization": f"Bearer {state['sk']}"}
    item = {"id": "pk-100", "title": "Turquoise silk dupatta", "price": 3100, "product_class": "Dupattas", "attributes": {"color": "turquoise"}}
    assert client.post("/v1/products", json=[item], headers=h).json() == {"upserted": 1}
    wait_jobs()
    assert search(client, "firozi dupatta")["results"][0]["id"] == "pk-100"
    item["price"] = 2500
    client.post("/v1/products", json=[item], headers=h)
    wait_jobs()
    assert search(client, "turquoise dupatta")["results"][0]["price"] == 2500
    assert client.delete("/v1/products/pk-100", headers=h).status_code == 200
    assert all(r["id"] != "pk-100" for r in search(client, "turquoise dupatta")["results"])


def test_no_match_search_shows_in_analytics(client):
    # meaning search always returns its nearest products, so "no match" means no product contains the words
    assert search(client, "zzqx nonexistent")["keyword_hits"] == 0
    a = client.get(f"/admin/stores/{state['id']}/analytics", headers=ADMIN).json()
    assert any(r["query"] == "zzqx nonexistent" for r in a["zero_results"])
    assert a["totals"]["searches"] >= 5


def test_models_screen_llm_switch_with_fake_ollama(client, monkeypatch):
    """Point the filter reader at an Ollama server (faked here) from the Models screen and check search uses it."""
    import storesearch.providers.llm as llm_mod

    calls = []

    def handler(req: httpx.Request):
        body = json.loads(req.content)
        calls.append(body)
        assert req.url.path == "/api/chat" and body["format"] == "json"
        assert "Lawn Suits" in body["messages"][1]["content"]  # categories from the results are offered
        out = {"search_text": "light summer suit", "price_min": None, "price_max": 4000, "colors": ["pink"], "category": "Lawn Suits"}
        return httpx.Response(200, json={"message": {"content": json.dumps(out)}})

    monkeypatch.setattr(llm_mod, "client", lambda api_key="", timeout=60: httpx.Client(transport=httpx.MockTransport(handler)))
    llm_mod._cache.clear()
    r = client.put("/admin/models/llm", json={"provider": "ollama", "model": "qwen2.5:1.5b-instruct", "base_url": "http://ollama:11434"}, headers=ADMIN)
    assert r.status_code == 200
    t = client.post("/admin/models/test", json={"role": "llm", "query": "halka summer suit gulabi 4000 tak", "store_id": state["id"]}, headers=ADMIN).json()
    assert t["ok"] and t["filters"]["price_max"] == 4000
    res = search(client, "halka summer suit gulabi 4000 tak")
    assert res["filters"]["source"] == "llm"
    assert res["results"][0]["id"] == "pk-002"
    assert all(r["price"] <= 4000 for r in res["results"])
    # short searches skip the LLM
    n = len(calls)
    search(client, "lawn")
    assert len(calls) == n


def test_rules_correct_llm_price_direction_and_missing_colour(client, monkeypatch):
    """A small model read "below 5500" as a minimum price and missed "black"; the rules win for those fields."""
    import storesearch.providers.llm as llm_mod

    def handler(req: httpx.Request):
        out = {"search_text": "black running shoes below 5500", "price_min": 5500, "price_max": None, "colors": [], "category": "Sports Shoes"}
        return httpx.Response(200, json={"message": {"content": json.dumps(out)}})

    monkeypatch.setattr(llm_mod, "client", lambda api_key="", timeout=60: httpx.Client(transport=httpx.MockTransport(handler)))
    llm_mod._cache.clear()
    client.put("/admin/models/llm", json={"provider": "ollama", "model": "qwen2.5:1.5b-instruct", "base_url": "http://ollama:11434"}, headers=ADMIN)
    res = search(client, "black running shoes below 5500")
    f = res["filters"]
    assert f["source"] == "llm" and f["price_min"] is None and f["price_max"] == 5500 and f["colors"] == ["black"]
    assert f["category"] == "Sports Shoes" and "5500" not in f["search_text"]
    assert res["results"][0]["id"] == "pk-013" and all(r["price"] <= 5500 for r in res["results"])
    t = client.post("/admin/models/test", json={"role": "llm", "query": "black running shoes below 5500", "store_id": state["id"]}, headers=ADMIN).json()
    assert t["filters"]["price_max"] == 5500 and t["filters"]["price_min"] is None and t["filters"]["colors"] == ["black"]


def test_llm_failure_falls_back_to_rules(client, monkeypatch):
    import storesearch.providers.llm as llm_mod

    monkeypatch.setattr(llm_mod, "client", lambda api_key="", timeout=60: httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(500))))
    llm_mod._cache.clear()
    res = search(client, "black running shoes under 6000")
    assert res["filters"]["source"] == "llm_failed_rules" and res["filters"]["price_max"] == 6000
    assert res["results"][0]["id"] == "pk-013"
    client.put("/admin/models/llm", json={"provider": "rules"}, headers=ADMIN)


def test_bad_provider_is_rejected(client):
    assert client.put("/admin/models/llm", json={"provider": "gpt-paid"}, headers=ADMIN).status_code == 400


def test_changing_embedding_model_rebuilds_index(client):
    before = client.get("/admin/stores", headers=ADMIN).json()
    old = next(x for x in before if x["id"] == state["id"])["active_index"]["id"]
    r = client.put("/admin/models/embedding", json={"provider": "builtin_lsa", "model": "lsa-64", "options": {"dim": 64}}, headers=ADMIN).json()
    assert r["rebuilds_started"]
    assert search(client, "black abaya")["results"]  # search keeps working during the rebuild
    wait_jobs()
    s = next(x for x in client.get("/admin/stores", headers=ADMIN).json() if x["id"] == state["id"])
    assert s["active_index"]["id"] != old and s["active_index"]["status"] == "ready" and s["index_matches_settings"]
    assert search(client, "black abaya")["results"][0]["id"] == "pk-018"


def test_remote_embedding_provider_failure_keeps_old_index(client, monkeypatch):
    """A model server that is down must not break search: the failed build is reported, the old index stays."""
    before = next(x for x in client.get("/admin/stores", headers=ADMIN).json() if x["id"] == state["id"])["active_index"]["id"]
    client.put("/admin/models/embedding", json={"provider": "ollama", "model": "bge-m3", "base_url": "http://127.0.0.1:9"}, headers=ADMIN)
    wait_jobs()
    idx = client.get(f"/admin/indexes?store_id={state['id']}", headers=ADMIN).json()
    assert idx[0]["status"] == "failed" and idx[0]["error"]
    s = next(x for x in client.get("/admin/stores", headers=ADMIN).json() if x["id"] == state["id"])
    assert s["active_index"]["id"] == before and not s["index_matches_settings"]
    assert search(client, "black abaya")["results"][0]["id"] == "pk-018"
    t = client.post("/admin/models/test", json={"role": "embedding"}, headers=ADMIN).json()
    assert t["ok"] is False
    client.put("/admin/models/embedding", json={"provider": "builtin_lsa", "model": "lsa-64", "options": {"dim": 64}}, headers=ADMIN)


def test_quality_run(client):
    from storesearch.db import conn

    with conn() as c:
        for ext, q, labels in [("1", "black lawn suit", {"pk-001": 1.0, "pk-003": 0.5}),
                               ("2", "men's leather chappal", {"pk-010": 1.0, "pk-011": 0.5}),
                               ("3", "bridal lehenga", {"pk-015": 1.0})]:
            qid = c.execute("INSERT INTO eval_queries (store_id, external_id, query) VALUES (%s,%s,%s) RETURNING id", (state["id"], ext, q)).fetchone()["id"]
            for pid, g in labels.items():
                c.execute("INSERT INTO eval_labels VALUES (%s,%s,%s)", (qid, pid, g))
    r = client.post(f"/admin/stores/{state['id']}/evals", json={"label": "test"}, headers=ADMIN).json()
    wait_jobs()
    runs = client.get(f"/admin/stores/{state['id']}/evals", headers=ADMIN).json()
    run = next(x for x in runs if x["id"] == r["id"])
    assert run["status"] == "done"
    m = run["metrics"]
    assert m["queries"] == 3 and m["hit@10"] == 1.0 and m["ndcg@10"] > 0.8
    assert m["models"]["embedding"]["provider"] == "builtin_lsa"


def test_static_pages(client):
    assert "AIStoreSearch" in client.get("/widget.js").text
    assert client.get("/dashboard").status_code == 200
    assert client.get("/demo").status_code == 200
