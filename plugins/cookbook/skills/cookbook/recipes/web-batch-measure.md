# Research across many pages (web batch): measuring a run

6. Check stages on one `--out` dir: `search`, `fetch`, `judge`, `report`. Measure: label fetched pages pre-`judge` (labels NEVER go to Jev), then `score --out <run> --labels <labels.json>` (`{ "<url>": true | false }`) -> recall & false `answers`.

- **Test (5 November 2026, `jev-1.14.0`):** 20 URLs (1 search), 19 scraped / 19 credits (1 failed -> `error` row), 2 questions on same pages, 38 labels by separate agent pre-judge. Recall: 18/18 & 12/12 relevant, 0 false `answers`. Q2: 3/15 pages to open irrelevant, all `uncertain`. Volume: ~460k page tokens -> 51k & 41k to open; ~630k Jev input tokens (~160 req)/judge pass.
- **Caveat:** 2 questions = small test -> score a labelled run in new domain before automating on verdicts.
- **New domain (17 November 2026):** same judge on local logs, long files & chat transcripts missed its bar in 4 attempts -> NOT in map ([pre-read](pre-read.md)).
