# AI Store Search

Search that online stores can add to their site so shoppers can describe what they want in plain words, like
“black lawn suit under 5000” or “sofa for a small living room”. It combines keyword search and meaning
(embedding) search, reads filters such as price, colour and category out of the shopper's words, and can re-sort
the top results with a reranker. Every model is free and open, and you change them on the dashboard's Models screen.

- **Search API** (Python, FastAPI) with Postgres + pgvector
- **Search box** any site can embed with one script tag (TypeScript, no dependencies)
- **Store dashboard**: stores and keys, CSV upload, index builds, try a search, top searches, searches that found
  nothing, model settings, quality scores
- **Quality test set**: the [WANDS](https://github.com/wayfair/WANDS) dataset (42,994 products, 480 searches with
  human relevance labels), scored with nDCG@10, MRR@10, precision, hit rate and recall

The plan is in [docs/PLAN.md](docs/PLAN.md) and the latest scores are in [docs/RESULTS.md](docs/RESULTS.md).

## How a search works

1. **Filter reader**: rules (English, Roman Urdu and Urdu script: “under 5000”, “5000 se kam”, “20k tak”, colours,
   categories) or a small open LLM through Ollama pull out price, colour and category. Short searches skip the LLM.
2. **Keyword search**: Postgres full-text search over title, category, brand, attributes and description.
3. **Meaning search**: the search is turned into an embedding and matched against product embeddings (HNSW index).
4. **Merge**: both lists are combined with reciprocal rank fusion, with small boosts for the category and colour the
   shopper asked for, and a hard price filter.
5. **Rerank** (optional): a cross-encoder re-sorts the top 30.

## Models (all free and open)

| Role | Recommended | Other choices on the Models screen |
|---|---|---|
| Embeddings | `BAAI/bge-m3` (multilingual, handles Urdu) | any Sentence Transformers model, Ollama `/api/embed`, a TEI server, any OpenAI-compatible `/embeddings` server, or the built-in offline model (nothing to download) |
| Reranker | `BAAI/bge-reranker-v2-m3` | none, a TEI server, any `/rerank` API |
| Filter reader | `qwen2.5:1.5b-instruct` in Ollama | rules only, any OpenAI-compatible chat server, a local Transformers model |

Changing the embedding model rebuilds each store's index in the background. Searches keep using the old index until
the new one is ready, and a failed build keeps the old one.

## Run it with Docker (easiest, works on Windows)

Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/ShaheryarKhan728/AI-Store-Search.git
cd AI-Store-Search
docker compose --profile ollama up --build -d
docker compose exec ollama ollama pull qwen2.5:1.5b-instruct
```

Open http://localhost:8000/dashboard and enter the admin token (`dev-admin-token` unless you set
`STORESEARCH_ADMIN_TOKEN`).

- The first index build downloads bge-m3 (about 2.3 GB) and the reranker (about 2.3 GB) into a Docker volume. On a
  laptop CPU, embedding the 43,000 WANDS products takes a long while; a small store takes seconds.
- To try it with nothing to download: `STORESEARCH_MODELS=offline LOCAL_MODELS=0 docker compose up --build -d`.
  You can switch to the recommended models later on the Models screen (press “Fill in recommended open models”,
  then save each role).
- Leave out `--profile ollama` if you don't want the LLM filter reader; set it to “rules” on the Models screen.

Load the demo data and score it (inside the container):

```bash
docker compose exec api storesearch load-wands      # downloads WANDS and creates the "wands-demo" store
# smaller and quicker to index on a CPU: about 3,000 products with every labelled product for the searches it keeps
# docker compose exec api storesearch load-wands --store wands-3k --sample 3000 --seed 42
docker compose exec api storesearch index           # builds the meaning index with the current model
docker compose exec api storesearch eval --max-queries 100
docker compose exec api python scripts/compare.py --save-runs   # keyword vs meaning vs hybrid, all 480 searches
```

## Run it without Docker

Needs Python 3.11+ and Postgres 16 with the pgvector extension. (On Windows, running only the database in Docker
is simplest: `docker compose up -d db`.)

```bash
python -m venv .venv
. .venv/bin/activate              # Windows: .venv\Scripts\activate
pip install -e ".[local-models,dev]"
cp .env.example .env              # Windows: copy .env.example .env
storesearch init --models recommended    # or --models offline
uvicorn storesearch.api:app --port 8000
```

For the filter reader, install [Ollama](https://ollama.com) and run `ollama pull qwen2.5:1.5b-instruct`.

## Add a store and its products

On the dashboard: **Stores → Add store**, then upload a CSV. Columns `id` and `title` are required; `description`,
`category`, `product_class`, `brand`, `price`, `url`, `image_url` and `color` are used if present, and any other
column (fabric, size, season…) is kept as an attribute and searched. See
[examples/pk_fashion_sample.csv](examples/pk_fashion_sample.csv).

Each store gets two keys: a public search key (`pk_…`) for the search box and a private admin key (`sk_…`) for
uploading products.

```bash
# upload or update products
curl -X POST http://localhost:8000/v1/products -H "Authorization: Bearer sk_..." -H "Content-Type: application/json" \
  -d '[{"id":"pk-001","title":"Black embroidered lawn suit","category":"Women / Lawn","price":4500,"attributes":{"fabric":"lawn"}}]'
curl -X POST http://localhost:8000/v1/products/csv -H "Authorization: Bearer sk_..." -F file=@products.csv
curl -X DELETE http://localhost:8000/v1/products/pk-001 -H "Authorization: Bearer sk_..."

# search
curl "http://localhost:8000/v1/search?q=black%20lawn%20suit%20under%205000&limit=10" -H "X-Search-Key: pk_..."
```

## Add the search box to a site

```html
<div id="ai-search"></div>
<script src="http://localhost:8000/widget.js" data-key="pk_..." data-currency="PKR" async></script>
```

Options: `data-target` (where to put the box, default `#ai-search`), `data-api`, `data-placeholder`, `data-limit`,
`data-open-links="false"` (then listen for the `aisearch:select` event). Results also fire an `aisearch:results`
event so a store can draw its own results grid. Styles live in a Shadow DOM and can be changed with CSS variables
on the box's element: `--ais-accent`, `--ais-font`, `--ais-text`, `--ais-bg`, `--ais-border`, `--ais-radius`,
`--ais-chip-bg`, `--ais-focus-ring`. A working demo is at http://localhost:8000/demo?key=pk_...

## Demo store (Plainsong)

A full test shop that uses the search, at http://localhost:8000/store?key=pk_... . It lists every product of the
store you give it the key for, so everything in the meaning index is on the shelves, and its search box calls
`/v1/search` the same way any real shop would. Each product gets a line drawing made from its listed sizes (WANDS
has no product photos), and the room photos are free Unsplash photos, credited in the footer and shown only as
"a room like this".

```bash
docker compose exec api storesearch load-wands --store wands-3k --sample 3000 --seed 42
docker compose exec api storesearch index --store wands-3k
docker compose exec api storesearch stores          # copy the wands-3k key (pk_...)
```

Then open http://localhost:8000/store?key=pk_... . The page shows how the search read each request (the "Machine
room"), and for the store's test searches it marks each result with its WANDS judgement and counts the exact
matches. Press `/` to search, `Esc` to close a product.

To make a single-file copy that works with no server (it keeps saved answers for the test searches and falls back
to a plain word match for anything else, and says so on the page):

```bash
python scripts/build_store_preview.py --store wands-3k --out preview/index.html
```

## Tests

```bash
pytest                         # API tests against a throwaway "storesearch_test" database (fake Ollama server included)
cd widget && npm install
npm run typecheck && npm run build    # builds storesearch/static/widget.js and dashboard.js
API=http://localhost:8000 WANDS_KEY=pk_... FASHION_KEY=pk_... npm run test:e2e
                                      # search box and dashboard tests in jsdom against a running API
```

## Settings

Process settings come from environment variables or `.env` (see [.env.example](.env.example)):
`STORESEARCH_DATABASE_URL`, `STORESEARCH_ADMIN_TOKEN`, `STORESEARCH_DATA_DIR`, `STORESEARCH_CORS_ORIGINS`,
`STORESEARCH_OLLAMA_URL`. Model choices and search tuning live in the database and are changed on the Models screen
(or with `storesearch set-model`).
