from __future__ import annotations

import pickle
import threading
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from ._http import client, join


def _normalize(a: np.ndarray) -> np.ndarray:
    a = np.asarray(a, dtype=np.float32)
    if a.ndim == 1:
        a = a[None, :]
    n = np.linalg.norm(a, axis=1, keepdims=True)
    n[n == 0] = 1.0
    return a / n


@dataclass
class EmbeddingConfig:
    provider: str
    model: str = ""
    base_url: str = ""
    api_key: str = ""
    options: dict = field(default_factory=dict)

    def key(self) -> tuple:
        return (self.provider, self.model, self.base_url)


class Embedder:
    needs_fit = False  # True for the built-in model, which learns from the catalogue
    dim: int | None = None

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        raise NotImplementedError

    def embed_query(self, text: str) -> np.ndarray:
        return self.embed_documents([text])[0]


class SentenceTransformerEmbedder(Embedder):
    """Runs a Hugging Face model in this process, e.g. BAAI/bge-m3."""

    def __init__(self, cfg: EmbeddingConfig):
        from sentence_transformers import SentenceTransformer

        o = cfg.options
        self.model = SentenceTransformer(cfg.model, device=o.get("device", "cpu"), trust_remote_code=bool(o.get("trust_remote_code")))
        self.model.max_seq_length = int(o.get("max_seq_length", 256))
        self.batch_size = int(o.get("batch_size", 32))
        self.query_prefix = o.get("query_prefix", "")
        self.doc_prefix = o.get("doc_prefix", "")
        self.dim = self.model.get_sentence_embedding_dimension()

    def embed_documents(self, texts):
        v = self.model.encode([self.doc_prefix + t for t in texts], batch_size=self.batch_size, normalize_embeddings=True, show_progress_bar=False)
        return _normalize(v)

    def embed_query(self, text):
        v = self.model.encode([self.query_prefix + text], normalize_embeddings=True, show_progress_bar=False)
        return _normalize(v)[0]


class OpenAICompatEmbedder(Embedder):
    """Any server with POST {base_url}/embeddings: Ollama (/v1), vLLM, LM Studio, llama.cpp, TEI."""

    def __init__(self, cfg: EmbeddingConfig):
        self.cfg = cfg
        self.http = client(cfg.api_key)
        self.batch_size = int(cfg.options.get("batch_size", 32))
        self.query_prefix = cfg.options.get("query_prefix", "")

    def _call(self, texts):
        out = []
        for i in range(0, len(texts), self.batch_size):
            r = self.http.post(join(self.cfg.base_url, "embeddings"), json={"model": self.cfg.model, "input": texts[i : i + self.batch_size]})
            r.raise_for_status()
            data = sorted(r.json()["data"], key=lambda d: d["index"])
            out.extend(d["embedding"] for d in data)
        v = _normalize(np.array(out))
        self.dim = v.shape[1]
        return v

    def embed_documents(self, texts):
        return self._call(texts)

    def embed_query(self, text):
        return self._call([self.query_prefix + text])[0]


class OllamaEmbedder(OpenAICompatEmbedder):
    """Ollama's own API: POST {base_url}/api/embed."""

    def _call(self, texts):
        out = []
        for i in range(0, len(texts), self.batch_size):
            r = self.http.post(join(self.cfg.base_url, "api/embed"), json={"model": self.cfg.model, "input": texts[i : i + self.batch_size]})
            r.raise_for_status()
            out.extend(r.json()["embeddings"])
        v = _normalize(np.array(out))
        self.dim = v.shape[1]
        return v


class TEIEmbedder(OpenAICompatEmbedder):
    """Hugging Face Text Embeddings Inference: POST {base_url}/embed."""

    def _call(self, texts):
        out = []
        for i in range(0, len(texts), self.batch_size):
            r = self.http.post(join(self.cfg.base_url, "embed"), json={"inputs": texts[i : i + self.batch_size], "truncate": True})
            r.raise_for_status()
            out.extend(r.json())
        v = _normalize(np.array(out))
        self.dim = v.shape[1]
        return v


class BuiltinLSAEmbedder(Embedder):
    """No-download fallback: TF-IDF word and character n-grams reduced with SVD (latent semantic analysis).

    It is learned from the store's own catalogue when the index is built. It is much weaker
    than a real embedding model, but it lets the whole system run with nothing to download.
    """

    needs_fit = True

    def __init__(self, cfg: EmbeddingConfig, state_path: Path | None = None):
        self.dim = int(cfg.options.get("dim", 256))
        self.state_path = state_path
        self.pipe = None
        if state_path and state_path.exists():
            with open(state_path, "rb") as f:
                self.pipe = pickle.load(f)
            self.dim = self.pipe[-1].n_components

    def fit(self, texts: list[str]):
        from sklearn.decomposition import TruncatedSVD
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.pipeline import FeatureUnion, make_pipeline

        feats = FeatureUnion([
            ("w", TfidfVectorizer(sublinear_tf=True, min_df=2, ngram_range=(1, 2), max_features=100_000, stop_words="english", dtype=np.float32)),
            ("c", TfidfVectorizer(sublinear_tf=True, analyzer="char_wb", ngram_range=(3, 4), min_df=3, max_features=60_000, dtype=np.float32)),
        ])
        X = feats.fit_transform(texts)
        # small catalogues have fewer features than the requested size
        n = max(2, min(self.dim, X.shape[1] - 1, X.shape[0] - 1))
        svd = TruncatedSVD(n_components=n, random_state=0).fit(X)
        self.pipe = make_pipeline(feats, svd)
        self.dim = n
        if self.state_path:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.state_path, "wb") as f:
                pickle.dump(self.pipe, f)

    def embed_documents(self, texts):
        if self.pipe is None:
            raise RuntimeError("built-in model is not trained yet; rebuild the index")
        return _normalize(self.pipe.transform(texts))


EMBEDDING_PROVIDERS = {
    "sentence_transformers": {"label": "Run in this server (sentence-transformers, Hugging Face model id)", "needs_url": False},
    "ollama": {"label": "Ollama", "needs_url": True, "default_url": "http://localhost:11434"},
    "tei": {"label": "Hugging Face Text Embeddings Inference (TEI)", "needs_url": True, "default_url": "http://localhost:8081"},
    "openai_compat": {"label": "OpenAI-style API (vLLM, LM Studio, llama.cpp, Ollama /v1)", "needs_url": True, "default_url": "http://localhost:11434/v1"},
    "builtin_lsa": {"label": "Built-in fallback (no download, learned from your catalogue, low quality)", "needs_url": False},
}

_cache: dict[tuple, Embedder] = {}
_lock = threading.Lock()


def make_embedder(cfg: EmbeddingConfig, state_path: Path | None = None, use_cache: bool = True) -> Embedder:
    if cfg.provider == "builtin_lsa":
        key = ("builtin_lsa", str(state_path))
    else:
        key = cfg.key()
    with _lock:
        if use_cache and key in _cache:
            return _cache[key]
        cls = {
            "sentence_transformers": SentenceTransformerEmbedder,
            "openai_compat": OpenAICompatEmbedder,
            "ollama": OllamaEmbedder,
            "tei": TEIEmbedder,
        }.get(cfg.provider)
        if cfg.provider == "builtin_lsa":
            e = BuiltinLSAEmbedder(cfg, state_path)
        elif cls is None:
            raise ValueError(f"unknown embedding provider {cfg.provider!r}")
        else:
            e = cls(cfg)
        if use_cache and not (e.needs_fit and getattr(e, "pipe", None) is None):
            _cache[key] = e
        return e
