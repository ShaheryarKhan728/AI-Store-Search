"""Pluggable model providers.

Every model role (embedding, reranker, llm) can point at:
  * a model loaded inside this process (sentence-transformers / transformers),
  * a model server on your machine or network (Ollama, Hugging Face TEI,
    or anything that speaks the OpenAI-style API: vLLM, llama.cpp server, LM Studio),
  * a built-in fallback that needs no download.
Which one is used is chosen on the dashboard's Models screen.
"""
from .embeddings import EMBEDDING_PROVIDERS, make_embedder  # noqa: F401
from .llm import LLM_PROVIDERS, make_llm  # noqa: F401
from .rerankers import RERANKER_PROVIDERS, make_reranker  # noqa: F401
