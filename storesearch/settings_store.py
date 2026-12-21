"""Model settings, stored in the database and edited on the dashboard's Models screen."""
from __future__ import annotations

import json

from .config import get_settings
from .db import conn
from .providers.embeddings import EmbeddingConfig
from .providers.llm import LLMConfig
from .providers.rerankers import RerankerConfig

ROLES = ("embedding", "reranker", "llm", "search")

# Recommended free, open models (see docs/PLAN.md). Used when you run `storesearch init`.
RECOMMENDED = {
    "embedding": {"provider": "sentence_transformers", "model": "BAAI/bge-m3", "base_url": "",
                  "options": {"max_seq_length": 256, "batch_size": 16}},
    "reranker": {"provider": "cross_encoder", "model": "BAAI/bge-reranker-v2-m3", "base_url": "",
                 "options": {"max_length": 256, "batch_size": 16}},
    "llm": {"provider": "ollama", "model": "qwen2.5:1.5b-instruct", "base_url": "http://localhost:11434", "options": {}},
    "search": {"provider": "hybrid", "model": "", "base_url": "", "options": {}},
}
# Works with nothing to download: good for a first run or a machine with no internet.
OFFLINE = {
    "embedding": {"provider": "builtin_lsa", "model": "lsa-256", "base_url": "", "options": {"dim": 256}},
    "reranker": {"provider": "none", "model": "", "base_url": "", "options": {}},
    "llm": {"provider": "rules", "model": "", "base_url": "", "options": {}},
    "search": {"provider": "hybrid", "model": "", "base_url": "", "options": {}},
}

SEARCH_DEFAULTS = {
    "candidates": 100,      # how many results each of keyword and meaning search contributes
    "rrf_k": 60,            # reciprocal rank fusion constant
    "w_keyword": 1.0,       # weight of keyword search in the merge (0 turns it off)
    "w_vector": 1.0,        # weight of meaning search in the merge (0 turns it off)
    "category_boost": 0.01, # added to the merged score when a product is in the category the shopper asked for
    "color_boost": 0.005,   # added when a product has a colour the shopper asked for
    "rerank_top_n": 30,     # how many top results the reranker re-sorts
    "llm_min_words": 3,     # shorter searches skip the AI filter reader
    "ef_search": 200,       # vector index search breadth
    "min_similarity": 0.0,  # drop meaning-search hits below this cosine similarity (0 = keep all; tune per model)
}


def presets() -> dict[str, dict]:
    rec = json.loads(json.dumps(RECOMMENDED))
    rec["llm"]["base_url"] = get_settings().ollama_url
    return {"recommended": rec, "offline": OFFLINE}


def seed(preset: str = "offline", overwrite: bool = False):
    values = presets()["recommended" if preset == "recommended" else "offline"]
    with conn() as c:
        for role, v in values.items():
            sql = ("INSERT INTO model_settings (role, provider, model, base_url, options) VALUES (%s,%s,%s,%s,%s) "
                   + ("ON CONFLICT (role) DO UPDATE SET provider=EXCLUDED.provider, model=EXCLUDED.model, base_url=EXCLUDED.base_url, options=EXCLUDED.options, updated_at=now()"
                      if overwrite else "ON CONFLICT (role) DO NOTHING"))
            c.execute(sql, (role, v["provider"], v["model"], v["base_url"], json.dumps(v["options"])))


def get_all(include_secrets: bool = True) -> dict[str, dict]:
    with conn() as c:
        rows = c.execute("SELECT role, provider, model, base_url, api_key, options, updated_at FROM model_settings").fetchall()
    out = {r["role"]: dict(r) for r in rows}
    for role in ROLES:
        out.setdefault(role, {"role": role, **OFFLINE[role], "api_key": "", "updated_at": None})
    out["search"]["options"] = {**SEARCH_DEFAULTS, **(out["search"].get("options") or {})}
    if not include_secrets:
        for v in out.values():
            v["api_key_set"] = bool(v.get("api_key"))
            v["api_key"] = ""
    return out


def save(role: str, provider: str, model: str = "", base_url: str = "", api_key: str | None = None, options: dict | None = None):
    if role not in ROLES:
        raise ValueError(f"unknown role {role}")
    with conn() as c:
        cur = c.execute("SELECT api_key FROM model_settings WHERE role=%s", (role,)).fetchone()
        key = api_key if api_key is not None else (cur["api_key"] if cur else "")
        c.execute(
            "INSERT INTO model_settings (role, provider, model, base_url, api_key, options) VALUES (%s,%s,%s,%s,%s,%s) "
            "ON CONFLICT (role) DO UPDATE SET provider=EXCLUDED.provider, model=EXCLUDED.model, base_url=EXCLUDED.base_url, "
            "api_key=EXCLUDED.api_key, options=EXCLUDED.options, updated_at=now()",
            (role, provider, model, base_url, key, json.dumps(options or {})),
        )


def version() -> str:
    with conn() as c:
        r = c.execute("SELECT coalesce(max(updated_at)::text, '') AS v FROM model_settings").fetchone()
    return r["v"]


def embedding_config(d: dict) -> EmbeddingConfig:
    return EmbeddingConfig(d["provider"], d.get("model", ""), d.get("base_url", ""), d.get("api_key", ""), d.get("options") or {})


def reranker_config(d: dict) -> RerankerConfig:
    return RerankerConfig(d["provider"], d.get("model", ""), d.get("base_url", ""), d.get("api_key", ""), d.get("options") or {})


def llm_config(d: dict) -> LLMConfig:
    return LLMConfig(d["provider"], d.get("model", ""), d.get("base_url", ""), d.get("api_key", ""), d.get("options") or {})
