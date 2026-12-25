"""Building the meaning (vector) index for a store.

Each embedding model gets its own table (emb_<index id>). A new index is built in the
background while search keeps using the old one, then search switches over in one step.
"""
from __future__ import annotations

import json
import re
import logging
import time
from pathlib import Path

import numpy as np
from psycopg.conninfo import conninfo_to_dict

from . import settings_store
from .config import get_settings
from .db import conn
from .providers.embeddings import EmbeddingConfig, make_embedder

log = logging.getLogger(__name__)


def _state_path(index_id: int) -> Path:
    """Where a fitted built-in model is kept. Namespaced by database so two databases
    sharing one data folder (e.g. the test database) never overwrite each other's files."""
    s = get_settings()
    dbname = conninfo_to_dict(s.database_url).get("dbname") or "default"
    return s.data_dir / "models" / re.sub(r"[^A-Za-z0-9_.-]", "_", dbname) / f"index_{index_id}.pkl"


def _save_state(index_id: int):
    """Copy a fitted built-in model into the database, next to the index it belongs to."""
    path = _state_path(index_id)
    if path.exists():
        with conn() as c:
            c.execute(
                "INSERT INTO model_files (index_id, data) VALUES (%s,%s) "
                "ON CONFLICT (index_id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()",
                (index_id, path.read_bytes()),
            )


def _restore_state(index_id: int) -> Path:
    """Put the built-in model file back from the database when the disk lost it (e.g. after a restart)."""
    path = _state_path(index_id)
    if not path.exists():
        with conn() as c:
            row = c.execute("SELECT data FROM model_files WHERE index_id=%s", (index_id,)).fetchone()
        if row:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(bytes(row["data"]))
            tmp.replace(path)
            log.info("restored built-in model for index %s from the database", index_id)
    return path


def index_config(idx: dict) -> EmbeddingConfig:
    """Embedding config for an index; the API key comes from current settings when they name the same model."""
    s = settings_store.get_all()["embedding"]
    same = (s["provider"], s["model"], s["base_url"]) == (idx["provider"], idx["model"], idx["base_url"])
    return EmbeddingConfig(idx["provider"], idx["model"], idx["base_url"], s.get("api_key", "") if same else "", idx.get("options") or {})


def embedder_for_index(idx: dict):
    cfg = index_config(idx)
    path = _restore_state(idx["id"]) if cfg.provider == "builtin_lsa" else _state_path(idx["id"])
    return make_embedder(cfg, state_path=path)


def active_index(store_id: int) -> dict | None:
    with conn() as c:
        return c.execute(
            "SELECT i.* FROM stores s JOIN embedding_indexes i ON i.id = s.active_index_id WHERE s.id=%s AND i.status='ready'",
            (store_id,),
        ).fetchone()


def queue_index(store_id: int, cfg: dict | None = None) -> dict:
    cfg = cfg or settings_store.get_all()["embedding"]
    with conn() as c:
        return c.execute(
            "INSERT INTO embedding_indexes (store_id, provider, model, base_url, options, status) VALUES (%s,%s,%s,%s,%s,'queued') RETURNING *",
            (store_id, cfg["provider"], cfg.get("model", ""), cfg.get("base_url", ""), json.dumps(cfg.get("options") or {})),
        ).fetchone()


def index_matches_settings(idx: dict | None) -> bool:
    if not idx:
        return False
    s = settings_store.get_all()["embedding"]
    return (s["provider"], s["model"], s["base_url"], s.get("options") or {}) == (idx["provider"], idx["model"], idx["base_url"], idx.get("options") or {})


def _set(index_id: int, **kw):
    cols = ", ".join(f"{k}=%s" for k in kw)
    with conn() as c:
        c.execute(f"UPDATE embedding_indexes SET {cols} WHERE id=%s", (*kw.values(), index_id))


def build_index(index_id: int, batch: int = 256) -> dict:
    with conn() as c:
        idx = c.execute("SELECT * FROM embedding_indexes WHERE id=%s", (index_id,)).fetchone()
        products = c.execute("SELECT id, embed_text FROM products WHERE store_id=%s ORDER BY id", (idx["store_id"],)).fetchall()
    table = f"emb_{index_id}"
    _set(index_id, status="building", total=len(products), progress=0, table_name=table)
    t0 = time.time()
    try:
        cfg = index_config(idx)
        emb = make_embedder(cfg, state_path=_state_path(index_id), use_cache=False)
        texts = [p["embed_text"] for p in products]
        if emb.needs_fit:
            emb.fit(texts)
            _save_state(index_id)
        dim = None
        with conn() as c:
            for i in range(0, len(products), batch):
                vecs = emb.embed_documents(texts[i : i + batch])
                if dim is None:
                    dim = vecs.shape[1]
                    c.execute(f"DROP TABLE IF EXISTS {table}")
                    c.execute(f"CREATE TABLE {table} (product_id bigint PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, embedding vector({dim}) NOT NULL)")
                with c.cursor().copy(f"COPY {table} (product_id, embedding) FROM STDIN WITH (FORMAT BINARY)") as cp:
                    cp.set_types(["int8", "vector"])
                    for p, v in zip(products[i : i + batch], vecs):
                        cp.write_row((p["id"], v.astype(np.float32)))
                _set(index_id, progress=min(i + batch, len(products)))
            if dim is None:
                raise RuntimeError("this store has no products to index")
            # pgvector's HNSW index supports up to 2000 dimensions.
            if dim <= 2000:
                c.execute(f"CREATE INDEX ON {table} USING hnsw (embedding vector_cosine_ops) WITH (m=16, ef_construction=64)")
            with c.transaction():
                old = c.execute("SELECT active_index_id FROM stores WHERE id=%s", (idx["store_id"],)).fetchone()["active_index_id"]
                c.execute("UPDATE embedding_indexes SET status='ready', dim=%s, finished_at=now() WHERE id=%s", (dim, index_id))
                c.execute("UPDATE stores SET active_index_id=%s WHERE id=%s", (index_id, idx["store_id"]))
                if old and old != index_id:
                    c.execute("UPDATE embedding_indexes SET status='retired' WHERE id=%s", (old,))
            if old and old != index_id:
                c.execute(f"DROP TABLE IF EXISTS emb_{old}")
        make_embedder(cfg, state_path=_state_path(index_id))  # warm the cache for searches
        log.info("index %s ready: %s products, dim %s, %.1fs", index_id, len(products), dim, time.time() - t0)
        from .search import clear_cache
        clear_cache()
        return {"status": "ready", "dim": dim, "seconds": round(time.time() - t0, 1)}
    except Exception as e:  # keep the old index working if the new one fails
        log.exception("index %s failed", index_id)
        _set(index_id, status="failed", error=str(e)[:2000], finished_at=time.strftime("%Y-%m-%d %H:%M:%S%z"))
        with conn() as c:
            c.execute(f"DROP TABLE IF EXISTS {table}")
        return {"status": "failed", "error": str(e)}


def embed_products(store_id: int, product_ids: list[int], batch: int = 256):
    """Add or refresh vectors for new or changed products in the store's active index."""
    idx = active_index(store_id)
    if not idx or not product_ids:
        return
    emb = embedder_for_index(idx)
    with conn() as c:
        rows = c.execute("SELECT id, embed_text FROM products WHERE id = ANY(%s)", (product_ids,)).fetchall()
        for i in range(0, len(rows), batch):
            chunk = rows[i : i + batch]
            vecs = emb.embed_documents([r["embed_text"] for r in chunk])
            c.cursor().executemany(
                f"INSERT INTO {idx['table_name']} (product_id, embedding) VALUES (%s,%s) ON CONFLICT (product_id) DO UPDATE SET embedding=EXCLUDED.embedding",
                [(r["id"], v.astype(np.float32)) for r, v in zip(chunk, vecs)],
            )
    from .search import clear_cache
    clear_cache()


def list_indexes(store_id: int | None = None):
    with conn() as c:
        if store_id is None:
            return c.execute("SELECT * FROM embedding_indexes ORDER BY id DESC LIMIT 50").fetchall()
        return c.execute("SELECT * FROM embedding_indexes WHERE store_id=%s ORDER BY id DESC LIMIT 20", (store_id,)).fetchall()


def fail_stale():
    """Indexes left 'building' by a server that stopped are marked failed on start-up."""
    with conn() as c:
        c.execute("UPDATE embedding_indexes SET status='failed', error='server restarted during build' WHERE status IN ('building','queued')")
        c.execute("UPDATE eval_runs SET status='failed', error='server restarted during run' WHERE status IN ('running','queued')")
