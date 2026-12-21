# AI store search: development plan

Dec 22, 2026

## Goal

An AI search that online stores add to their site so shoppers can describe what they want in plain words, the way they would ask ChatGPT. For example: “comfy black running shoes under 5000” or “a gift for my dad who likes cooking”.

The tool has two aims at once: a portfolio project that shows strong search and AI engineering, and a product that can be sold to stores.

## Decisions so far

- **First version:** a hosted API plus a search box that any site can embed. Shopify and WooCommerce plugins come later and wrap the same API.
- **Language:** whatever builds the tool best. It doesn’t need to be .NET.
- **Flight booking chatbot:** set aside for now.

## How it works

1. **Product sync:** each store sends its catalogue through an API call or a CSV upload. A background worker keeps it current, with store webhooks for changes and a full re-sync every night.
2. **Meaning index:** each product’s title, description and attributes are turned into embeddings (numbers that capture meaning) and stored in a vector database.
3. **Query understanding:** a small, fast AI model reads the shopper’s words and pulls out structured filters such as price range, colour, size, brand and category. The rest of the query goes to search.
4. **Hybrid search:** keyword search and meaning-based search run side by side and their results are merged, so brand names and product codes still match exactly while vague descriptions still find the right items. An optional reranking step can sort the top results more precisely.
5. **Delivery:** the store either pastes in the search box script or calls the REST API from its own search bar.

## Features in the first version

- **Catalogue ingest:** REST endpoint and CSV upload.
- **Search API:** hybrid search with filter extraction, pagination and fast responses.
- **Search box:** a small TypeScript script with results that show as the shopper types, easy to style to match the store.
- **Store dashboard:** API keys, catalogue upload, top searches, and searches that found nothing.
- **Click tracking:** which results shoppers open, to measure and improve ranking.
- **Quality test set:** about 100 sample searches with the products each should find, scored after every change (precision and recall). This is the strongest proof of quality for employers and for stores.

## Tech stack

| Part | Choice |
| --- | --- |
| API and workers | Python with FastAPI |
| Database and vectors | Postgres with pgvector |
| Keyword search | Postgres full-text search |
| Model serving | Ollama for the language model, and Hugging Face Text Embeddings Inference for embeddings and reranking. Both are free and run on your own machine |
| Embeddings | BAAI bge-m3, an open multilingual model that handles Urdu |
| Reranking | BAAI bge-reranker-v2-m3, an open multilingual reranker |
| Query understanding | A small open model such as Qwen or Llama (3B to 8B), run through Ollama and asked for filters as JSON |
| Caching | Redis |
| Dashboard | Next.js |
| Search box | TypeScript |
| Packaging | Docker Compose, so the whole stack, models included, starts with one command |

All models are open and free for development and testing, so no paid API is needed.

## Model settings screen

The dashboard has a Models screen where an admin picks each model without changing code.

- **What can be set:** the embedding model, the reranker (or none), and the query understanding model.
- **For each model:** the provider (Ollama, a local Hugging Face server, or any OpenAI-compatible endpoint), the model name, the server address, and an optional API key, so a paid model can be plugged in later if a store wants one.
- **Test button:** runs a sample search with the chosen model and shows the results and response time before saving.
- **Quality score:** runs the quality test set and shows the score for each model, so models are compared on numbers.
- **Embedding model changes:** vectors from different embedding models can’t be mixed, so a change starts a background re-index into a new index and switches over only when it finishes. The query and reranking models switch at once.
- **Scope:** one default for all stores, which a single store can override.

In code, each model sits behind one interface (embed, rerank, complete) with an adapter per provider, so adding a provider never touches the search logic.

## Milestones, in order

1. **Core search:** load a public product dataset, build embeddings, and get meaning-based search working through the API.
2. **Better results:** add keyword search and merge the two, add filter extraction, and build the quality test set.
3. **Demo:** put the search box on a sample store site that anyone can try.
4. **Multi-store:** store accounts, API keys, per-store data separation, usage limits and the dashboard.
5. **Selling:** a Shopify app, a WooCommerce plugin, pricing plans and billing. Stripe isn’t available in Pakistan, so look at a service like Paddle or Lemon Squeezy that handles payments for you.

## Risks and how to handle them

- **Cost and speed of AI calls:** an AI call on every search adds cost and delay. Cache common searches, and skip the AI call for one- or two-word searches.
- **Short searches like “nike”:** meaning-based search handles these badly on its own, which is why keyword search runs alongside it.
- **Out-of-date catalogues:** webhooks for changes plus a nightly full re-sync.
- **Keeping stores’ data apart:** every query and every stored product is tied to the store’s account and API key.
- **Competition:** Algolia, Shopify’s own search and others already sell this. A clear niche helps, such as small stores in Pakistan and the Gulf, searches in Urdu and Roman Urdu, and lower prices.

## Recommendations on the open questions

- **Starting dataset:** WANDS, Wayfair’s public product search dataset, with about 43,000 products and 480 real searches already labelled for relevance. It gives the quality test set without labelling anything by hand. Add a Flipkart product sample from Kaggle for the demo store, since its products and prices look closer to a South Asian shop. Check each dataset’s licence before using it in a paid product.
- **First niche:** fashion and clothing stores in Pakistan, then the Gulf. Shoppers describe clothes loosely, like “light lawn suit for summer, pastel”, and searches in Urdu and Roman Urdu are something the big search providers handle poorly.
- **Pricing:** flat monthly plans set by product count and monthly searches, with a free plan for small stores. Small stores want a predictable bill, so avoid charging per search at the start.
