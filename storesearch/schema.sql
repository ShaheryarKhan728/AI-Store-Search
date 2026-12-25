CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS stores (
    id           serial PRIMARY KEY,
    name         text NOT NULL,
    slug         text UNIQUE NOT NULL,
    search_key   text UNIQUE NOT NULL,   -- public key, safe to put in the search box script
    admin_key    text UNIQUE NOT NULL,   -- secret key for catalogue upload
    currency     text NOT NULL DEFAULT 'PKR',
    active_index_id int,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
    id           bigserial PRIMARY KEY,
    store_id     int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    external_id  text NOT NULL,
    title        text NOT NULL,
    description  text NOT NULL DEFAULT '',
    category     text NOT NULL DEFAULT '',
    product_class text NOT NULL DEFAULT '',
    brand        text NOT NULL DEFAULT '',
    price        numeric,
    url          text,
    image_url    text,
    attributes   jsonb NOT NULL DEFAULT '{}',
    colors       text[] NOT NULL DEFAULT '{}',
    attr_text    text NOT NULL DEFAULT '',
    embed_text   text NOT NULL DEFAULT '',
    tsv          tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(brand, '') || ' ' || coalesce(product_class, '') || ' ' || coalesce(category, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(attr_text, '')), 'C') ||
        setweight(to_tsvector('english', left(coalesce(description, ''), 1000)), 'D')
    ) STORED,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (store_id, external_id)
);
CREATE INDEX IF NOT EXISTS products_tsv_idx ON products USING gin (tsv);
CREATE INDEX IF NOT EXISTS products_store_idx ON products (store_id);
CREATE INDEX IF NOT EXISTS products_price_idx ON products (store_id, price);

-- One row per model role: embedding, reranker, llm. Edited on the Models screen.
CREATE TABLE IF NOT EXISTS model_settings (
    role       text PRIMARY KEY,
    provider   text NOT NULL,
    model      text NOT NULL DEFAULT '',
    base_url   text NOT NULL DEFAULT '',
    api_key    text NOT NULL DEFAULT '',
    options    jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Each embedding model gets its own vector table, built in the background and
-- switched to only when it is complete, so search never sees a half-built index.
CREATE TABLE IF NOT EXISTS embedding_indexes (
    id          serial PRIMARY KEY,
    store_id    int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    provider    text NOT NULL,
    model       text NOT NULL,
    base_url    text NOT NULL DEFAULT '',
    options     jsonb NOT NULL DEFAULT '{}',
    dim         int,
    table_name  text,
    status      text NOT NULL DEFAULT 'queued',  -- queued, building, ready, failed, retired
    progress    int NOT NULL DEFAULT 0,
    total       int NOT NULL DEFAULT 0,
    error       text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS search_log (
    id           bigserial PRIMARY KEY,
    store_id     int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    query        text NOT NULL,
    filters      jsonb NOT NULL DEFAULT '{}',
    result_count int NOT NULL,
    keyword_hits int NOT NULL DEFAULT 0,  -- products containing the shopper's words; 0 = vocabulary gap
    latency_ms   int NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_log_store_idx ON search_log (store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS eval_runs (
    id          serial PRIMARY KEY,
    store_id    int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    label       text NOT NULL DEFAULT '',
    config      jsonb NOT NULL DEFAULT '{}',
    metrics     jsonb,
    status      text NOT NULL DEFAULT 'queued',
    progress    int NOT NULL DEFAULT 0,
    total       int NOT NULL DEFAULT 0,
    error       text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);

-- A copy of each fitted built-in model, so a server with no lasting disk (Render's free
-- plan, for example) can restore it after a restart instead of losing meaning search.
CREATE TABLE IF NOT EXISTS model_files (
    index_id    int PRIMARY KEY REFERENCES embedding_indexes(id) ON DELETE CASCADE,
    data        bytea NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Labelled test searches (WANDS ships 480 with graded labels).
CREATE TABLE IF NOT EXISTS eval_queries (
    id        serial PRIMARY KEY,
    store_id  int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    external_id text NOT NULL,
    query     text NOT NULL,
    UNIQUE (store_id, external_id)
);
CREATE TABLE IF NOT EXISTS eval_labels (
    query_id    int NOT NULL REFERENCES eval_queries(id) ON DELETE CASCADE,
    product_external_id text NOT NULL,
    grade       real NOT NULL,   -- 1 = exact, 0.5 = partial, 0 = irrelevant
    PRIMARY KEY (query_id, product_external_id)
);
