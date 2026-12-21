# Category suggested from the text alone: google/gemini-3.8-flash, 2026-12-21

Prompt suggest-category.v1; the 13 text cases of the tune split of eval/datasets/classification-seed.jsonl.

| | Cases |
| - | ----- |
| Right (the expected category, or none where none was expected) | 13 of 13 |
| Wrong category suggested (the form would mislead) | 0 |
| Nothing suggested where a category was expected | 0 |
| No answer | 0 |
| Answered within 2000 ms | 7 of 13 |

Time for one suggestion: median 1836 ms, 95th percentile 3246 ms. Cost of the run: $0.0093.

A handful of short texts written for this project: these counts show whether the
suggestion works, not how often it would be right for real residents.

| Case | Language | Expected | Suggested | Confidence | ms |
| ---- | -------- | -------- | --------- | ---------- | -- |
| seed-01 | ar | pothole | pothole | 0.98 | 3246 |
| seed-02 | en | road_damage | road_damage | 0.95 | 1209 |
| seed-03 | fr | streetlight | streetlight | 0.98 | 1836 |
| seed-04 | ar | garbage | garbage | 0.99 | 1751 |
| seed-05 | en | water_leak | water_leak | 0.98 | 2342 |
| seed-06 | ar | sewage | sewage | 1 | 2617 |
| seed-07 | fr | sidewalk | sidewalk | 0.98 | 1539 |
| seed-08 | en | traffic_sign | traffic_sign | 0.99 | 1627 |
| seed-09 | ar | fallen_tree | fallen_tree | 0.99 | 1277 |
| seed-10 | en | graffiti | graffiti | 0.99 | 1765 |
| seed-11 | ar | stray_animals | stray_animals | 0.98 | 2823 |
| seed-12 | en | other | other | 0.95 | 2951 |
| seed-13 | en | (none) | (none) | 0 | 2458 |
