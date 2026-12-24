"""load-wands --sample: a small catalogue that keeps every product labelled for the searches it keeps."""
from storesearch import catalog, db, wands
from storesearch.db import conn

# search -> products labelled for it (grade)
LABELS = {
    "q1": {"p1": "Exact", "p2": "Partial", "p3": "Irrelevant"},
    "q2": {"p3": "Exact", "p4": "Exact"},
    "q3": {"p5": "Exact", "p6": "Partial", "p7": "Partial", "p8": "Irrelevant"},
    "q4": {"p9": "Exact"},
}


def _write(folder):
    head = "product_id\tproduct_name\tproduct_class\tcategory hierarchy\tproduct_description\tproduct_features\trating_count\taverage_rating\treview_count\n"
    with open(folder / "product.csv", "w", encoding="utf-8") as f:
        f.write(head + "".join(f"p{i}\tProduct {i}\tChairs\tFurniture / Chairs\tA chair\tcolor:red\t\t\t\n" for i in range(1, 13)))
    with open(folder / "query.csv", "w", encoding="utf-8") as f:
        f.write("query_id\tquery\tquery_class\n" + "".join(f"{q}\tsearch {q}\tChairs\n" for q in LABELS))
    with open(folder / "label.csv", "w", encoding="utf-8") as f:
        f.write("id\tquery_id\tproduct_id\tlabel\n")
        n = 0
        for q, ps in LABELS.items():
            for p, g in ps.items():
                f.write(f"{n}\t{q}\t{p}\t{g}\n")
                n += 1


def test_sample_keeps_all_labels_of_each_search(tmp_path):
    _write(tmp_path)
    for seed in range(5):
        products, queries = wands.sample(tmp_path, 6, seed)
        assert queries and len(products) <= 6
        for q in queries:
            assert set(LABELS[q]) <= products  # nothing labelled for a kept search is missing
        assert products == set().union(*(LABELS[q] for q in queries))
    assert wands.sample(tmp_path, 6, 3) == wands.sample(tmp_path, 6, 3)  # same seed, same sample
    products, queries = wands.sample(tmp_path, 100, 0)
    assert queries == set(LABELS) and len(products) == 9


def test_load_sample_into_a_store(tmp_path):
    db.init_schema()
    _write(tmp_path)
    products, queries = wands.sample(tmp_path, 6, 1)
    st = catalog.create_store("WANDS sample test", "wands-sample-test", currency="USD")
    assert wands.load_products(st["id"], tmp_path, only=products) == len(products)
    assert wands.load_test_set(st["id"], tmp_path, only=queries) == len(queries)
    with conn() as c:
        ext = {r["external_id"] for r in c.execute("SELECT external_id FROM products WHERE store_id=%s", (st["id"],))}
        qs = {r["external_id"] for r in c.execute("SELECT external_id FROM eval_queries WHERE store_id=%s", (st["id"],))}
        labelled = {r["product_external_id"] for r in c.execute(
            "SELECT l.product_external_id FROM eval_labels l JOIN eval_queries q ON q.id = l.query_id WHERE q.store_id=%s", (st["id"],))}
    assert ext == products and qs == queries and labelled <= ext
