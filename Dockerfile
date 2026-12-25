# AI Store Search API, dashboard and search box in one image.
#   docker compose up --build
# Set LOCAL_MODELS=0 to leave out PyTorch (smaller image; then use the offline models,
# Ollama or a TEI server for embeddings and reranking).
FROM python:3.12-slim

ARG LOCAL_MODELS=1
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    STORESEARCH_DATA_DIR=/data HF_HOME=/models/huggingface

WORKDIR /app
COPY pyproject.toml ./
COPY storesearch ./storesearch
COPY scripts ./scripts
COPY examples ./examples

# CPU-only PyTorch keeps the image a few GB smaller than the default CUDA build.
RUN if [ "$LOCAL_MODELS" = "1" ]; then \
      pip install torch --index-url https://download.pytorch.org/whl/cpu && pip install ".[local-models]"; \
    else \
      pip install .; \
    fi

EXPOSE 8000
VOLUME ["/data", "/models"]
# Creates the tables on first start (keeps existing model settings), then serves the API.
# Hosts such as Render say which port to use in PORT; otherwise it is 8000.
CMD ["sh", "-c", "storesearch init --models ${STORESEARCH_MODELS:-recommended} && uvicorn storesearch.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
