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

## Scores with bge-m3 through Ollama, on a 3,000-product sample

Measured on 24 Dec 2026 on a laptop with an Intel Core i7-10810U (6 cores, 12 threads, 1.1 GHz base), 16 GB RAM and
no GPU that the models can use (Intel UHD Graphics only), on Windows 11 with Ollama 0.40.25 running on the CPU.

Building the bge-m3 index through Ollama ran at about 1.1 products a second on this machine (46 minutes for 3,000
products), so the full 42,994-product catalogue would take about 10 hours. These scores use a sample instead:

```bash
storesearch load-wands --store wands-3k --sample 3000 --seed 42
```

The sample takes WANDS test searches in a random order (seed 42) and keeps **every** product labelled for each one
(Exact, Partial and Irrelevant), skipping a search when its products would take the total past 3,000. It holds 3,000
products, 24 test searches and 3,460 labels (469 Exact). Keeping the near-miss products matters: a sample made of
Exact matches only would make every set-up look better than it is. WANDS searches have a median of 215 labelled
products each, so only 24 searches fit. **With 24 searches, differences of a few hundredths are within noise.**

Models: `bge-m3` in Ollama (1,024 dimensions), `BAAI/bge-reranker-v2-m3` run in the process (top 30 re-sorted,
max length 256), `qwen2.5:1.5b-instruct` in Ollama as the filter reader. The built-in offline model is scored on the
same sample for comparison.

| Set-up | Embeddings | nDCG@10 | MRR@10 | P@10 | Hit@10 | Recall@100 | p50 | p95 |
|---|---|---|---|---|---|---|---|---|
| Keyword only | (none) | 0.706 | 0.331 | 0.213 | 0.458 | 0.896 | 29 ms | 46 ms |
| Meaning only | built-in offline | 0.631 | 0.297 | 0.150 | 0.417 | 0.785 | 48 ms | 51 ms |
| Meaning only | bge-m3 | 0.593 | 0.304 | 0.150 | 0.375 | 0.798 | 159 ms | 193 ms |
| Hybrid (equal weights) | built-in offline | 0.703 | 0.363 | 0.192 | 0.458 | 0.879 | 67 ms | 80 ms |
| Hybrid (equal weights) | bge-m3 | 0.705 | 0.360 | 0.196 | 0.458 | 0.876 | 153 ms | 173 ms |
| Hybrid + rule filter reader | built-in offline | 0.705 | 0.363 | 0.183 | 0.458 | 0.869 | 68 ms | 81 ms |
| Hybrid + rule filter reader | bge-m3 | 0.702 | 0.360 | 0.171 | 0.458 | 0.865 | 193 ms | 219 ms |
| Hybrid, meaning weight 0.3 | built-in offline | 0.726 | 0.352 | 0.208 | 0.458 | 0.896 | 69 ms | 77 ms |
| **Hybrid, meaning weight 0.3** | **bge-m3** | **0.739** | 0.338 | 0.204 | 0.458 | 0.896 | 186 ms | 223 ms |
| Hybrid + reranker | bge-m3 | 0.663 | **0.375** | 0.200 | 0.417 | 0.876 | 35.5 s | 37.9 s |
| Hybrid + Qwen filter reader | bge-m3 | 0.711 | 0.360 | 0.200 | 0.458 | 0.877 | 4.1 s | 5.1 s |

What this shows:

- On this sample, bge-m3 does not beat the built-in model on its own. The check below rules out a broken set-up. The
  built-in model is fitted to these same 3,000 products, and WANDS searches share most of their words with product
  titles, which favours keyword-like matching. The full catalogue is still the fairer test.
- Hybrid with the meaning weight at 0.3 is again the best set-up, as on the full catalogue with the offline model, and
  bge-m3 gives the highest nDCG@10 here (0.739, against 0.726 offline and 0.706 keyword only).
- The reranker puts the first Exact match higher (best MRR@10, 0.375) but lowers nDCG@10, so it pushes down Partial
  matches the labels give credit to. On this CPU it takes about 35 seconds a search, which is far too slow to use
  without a GPU.
- The Qwen filter reader changes little, as with the rules: WANDS searches rarely name prices or colours, and the
  catalogue has no prices. It adds about 4 seconds a search on this CPU. The row was scored after the price fix below
  (0.700 before it, 0.711 after; with 24 searches that gap is within noise).
- **Price bug found and fixed.** In a spot check, Qwen read "black leather office chair under 200" as a *minimum*
  price of 200 and missed "black", while the rules read both correctly. Search used Qwen's filters in place of the
  rules', so on a store with prices this would have filtered out the right products. Now the rules win for price and
  colour whenever they find one, and Qwen fills in what the rules miss (mostly the category). The prompt also has short
  examples ("under 5000", "5000 se kam", "20k tak", "above 3000", "between 2000 and 4000"), and a list of more than
  three colours the rules did not find is dropped as a guess. Spot checks after the fix on eight searches (English and
  Roman Urdu) gave the right price, colour and category for all of them. On its own Qwen still sometimes flipped
  "20k tak" into a minimum price, which the rules corrected, so the rules remain the safety net for prices.
- Before scoring, bge-m3 through Ollama was checked: vectors are identical when embedded alone or in a batch and
  match the stored index, and it ranks plain meaning searches correctly (for example "bed for two children" finds the
  bunk bed).
- Latency is measured inside one process on the same machine and includes the database round trips.

## Not measured yet: the recommended models on the full catalogue

The bge-m3 rows above are on the 3,000-product sample only. To score the full catalogue (about 10 hours of indexing on
the CPU above; a GPU takes minutes):

```bash
storesearch set-model embedding sentence_transformers --model BAAI/bge-m3 --options '{"max_seq_length": 256, "batch_size": 16}'
# or through Ollama, as for the sample: storesearch set-model embedding ollama --model bge-m3 --base-url http://localhost:11434
storesearch index --store wands-demo           # slow on a CPU for 43k products; a GPU takes minutes
python scripts/compare.py --save-runs --extra '{"hybrid + reranker": {"reranker": {"provider": "cross_encoder", "model": "BAAI/bge-reranker-v2-m3"}, "llm": {"provider": "none"}}}'
```

Runs saved with `--save-runs` also show on the dashboard's Quality tab.
