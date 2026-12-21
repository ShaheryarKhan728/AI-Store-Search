# Search quality results

Test set: [WANDS](https://github.com/wayfair/WANDS) from Wayfair, 42,994 products and all 480 searches with human
labels (Exact = 1, Partial = 0.5, Irrelevant = 0). Measured on 21 Dec 2026 on a 4-core CPU machine with no GPU.

## Scores with the offline models (nothing downloaded)

Embeddings: the built-in model (TF-IDF + SVD, 256 dimensions, learned from the catalogue). No reranker, no LLM.

| Set-up | nDCG@10 | MRR@10 | P@10 | Hit@10 | Recall@100 | p50 | p95 |
|---|---|---|---|---|---|---|---|
| Keyword only | 0.757 | 0.580 | 0.386 | 0.660 | 0.647 | 135 ms | 432 ms |
| Meaning only | 0.564 | 0.302 | 0.233 | 0.452 | 0.443 | 119 ms | 148 ms |
| Hybrid (equal weights) | 0.717 | 0.476 | 0.343 | 0.615 | 0.629 | 278 ms | 593 ms |
| Hybrid + rule filter reader | 0.713 | 0.476 | 0.340 | 0.604 | 0.618 | 283 ms | 607 ms |
| **Hybrid, meaning weight 0.3** | **0.765** | 0.524 | **0.391** | **0.665** | **0.647** | 282 ms | 614 ms |

What this shows:

- Keyword search is strong on WANDS because product titles and categories use the same words shoppers type.
- The built-in meaning model is weak on its own, so an equal-weight merge pulls good keyword results down. With the
  meaning weight lowered to 0.3 (a setting on the Models screen) the hybrid beats keyword search on nDCG@10.
- The rule filter reader barely changes the score here because WANDS searches rarely name prices or colours. It
  matters for searches like “black lawn suit under 5000”, which the tests check.
- Latency is measured inside one process on a busy test machine and includes the database round trips.

## Not measured yet: the recommended open models

`BAAI/bge-m3`, `BAAI/bge-reranker-v2-m3` and `qwen2.5:1.5b-instruct` could not be downloaded on the build machine
(Hugging Face and Ollama were not reachable from it), so there are no scores for them yet. They are expected to lift the meaning-only and
hybrid rows well above the offline numbers, but that is untested until they are run.

To fill them in on a machine that can download the models:

```bash
storesearch set-model embedding sentence_transformers --model BAAI/bge-m3 --options '{"max_seq_length": 256, "batch_size": 16}'
storesearch index --store wands-demo           # slow on a CPU for 43k products; a GPU takes minutes
python scripts/compare.py --save-runs --extra '{"hybrid + reranker": {"reranker": {"provider": "cross_encoder", "model": "BAAI/bge-reranker-v2-m3"}, "llm": {"provider": "none"}}}'
```

Runs saved with `--save-runs` also show on the dashboard's Quality tab.
