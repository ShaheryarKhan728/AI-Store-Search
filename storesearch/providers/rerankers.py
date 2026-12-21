from __future__ import annotations

import threading
from dataclasses import dataclass, field

import numpy as np

from ._http import client, join


@dataclass
class RerankerConfig:
    provider: str = "none"
    model: str = ""
    base_url: str = ""
    api_key: str = ""
    options: dict = field(default_factory=dict)

    def key(self):
        return (self.provider, self.model, self.base_url)


class Reranker:
    def score(self, query: str, docs: list[str]) -> list[float]:
        raise NotImplementedError


class CrossEncoderReranker(Reranker):
    """Runs a cross-encoder in this process, e.g. BAAI/bge-reranker-v2-m3."""

    def __init__(self, cfg: RerankerConfig):
        from sentence_transformers import CrossEncoder

        o = cfg.options
        self.model = CrossEncoder(cfg.model, device=o.get("device", "cpu"), max_length=int(o.get("max_length", 256)))
        self.batch_size = int(o.get("batch_size", 32))

    def score(self, query, docs):
        if not docs:
            return []
        s = self.model.predict([(query, d) for d in docs], batch_size=self.batch_size, show_progress_bar=False)
        return [float(x) for x in np.asarray(s).ravel()]


class TEIReranker(Reranker):
    """Hugging Face TEI serving a reranker: POST {base_url}/rerank."""

    def __init__(self, cfg: RerankerConfig):
        self.cfg = cfg
        self.http = client(cfg.api_key)

    def score(self, query, docs):
        if not docs:
            return []
        r = self.http.post(join(self.cfg.base_url, "rerank"), json={"query": query, "texts": docs, "truncate": True})
        r.raise_for_status()
        out = [0.0] * len(docs)
        for item in r.json():
            out[item["index"]] = float(item["score"])
        return out


class RerankAPIReranker(Reranker):
    """Cohere/Jina-style POST {base_url}/rerank, served by vLLM, llama.cpp server and Infinity."""

    def __init__(self, cfg: RerankerConfig):
        self.cfg = cfg
        self.http = client(cfg.api_key)

    def score(self, query, docs):
        if not docs:
            return []
        r = self.http.post(join(self.cfg.base_url, "rerank"), json={"model": self.cfg.model, "query": query, "documents": docs})
        r.raise_for_status()
        out = [0.0] * len(docs)
        for item in r.json()["results"]:
            out[item["index"]] = float(item.get("relevance_score", item.get("score", 0.0)))
        return out


RERANKER_PROVIDERS = {
    "none": {"label": "Off", "needs_url": False},
    "cross_encoder": {"label": "Run in this server (sentence-transformers CrossEncoder)", "needs_url": False},
    "tei": {"label": "Hugging Face Text Embeddings Inference (TEI)", "needs_url": True, "default_url": "http://localhost:8082"},
    "rerank_api": {"label": "Rerank API (vLLM, llama.cpp server, Infinity)", "needs_url": True, "default_url": "http://localhost:8000/v1"},
}

_cache: dict[tuple, Reranker] = {}
_lock = threading.Lock()


def make_reranker(cfg: RerankerConfig) -> Reranker | None:
    if cfg.provider in ("none", ""):
        return None
    with _lock:
        if cfg.key() in _cache:
            return _cache[cfg.key()]
        cls = {"cross_encoder": CrossEncoderReranker, "tei": TEIReranker, "rerank_api": RerankAPIReranker}.get(cfg.provider)
        if cls is None:
            raise ValueError(f"unknown reranker provider {cfg.provider!r}")
        r = cls(cfg)
        _cache[cfg.key()] = r
        return r
