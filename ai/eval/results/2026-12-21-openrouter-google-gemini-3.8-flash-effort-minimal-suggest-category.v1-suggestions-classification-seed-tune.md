# Category suggested from the text alone: google/gemini-3.8-flash, 2026-12-21

Prompt suggest-category.v1; the 13 text cases of the tune split of eval/datasets/classification-seed.jsonl.

| | Cases |
| - | ----- |
| Right (the expected category, or none where none was expected) | 13 of 13 |
| Wrong category suggested (the form would mislead) | 0 |
| Nothing suggested where a category was expected | 0 |
| No answer | 0 |
| Answered within 2000 ms | 7 of 13 |

Time for one suggestion: median 1994 ms, 95th percentile 3138 ms. Cost of the run: $0.0102.

A handful of short texts written for this project: these counts show whether the
suggestion works, not how often it would be right for real residents.

| Case | Language | Expected | Suggested | Confidence | ms |
| ---- | -------- | -------- | --------- | ---------- | -- |
| seed-01 | ar | pothole | pothole | 0.95 | 1994 |
| seed-02 | en | road_damage | road_damage | 0.98 | 2271 |
| seed-03 | fr | streetlight | streetlight | 0.99 | 1973 |
| seed-04 | ar | garbage | garbage | 0.98 | 2250 |
| seed-05 | en | water_leak | water_leak | 0.98 | 1668 |
| seed-06 | ar | sewage | sewage | 0.99 | 1331 |
| seed-07 | fr | sidewalk | sidewalk | 0.99 | 2124 |
| seed-08 | en | traffic_sign | traffic_sign | 0.99 | 1410 |
| seed-09 | ar | fallen_tree | fallen_tree | 0.99 | 2244 |
| seed-10 | en | graffiti | graffiti | 0.99 | 1405 |
| seed-11 | ar | stray_animals | stray_animals | 0.98 | 2595 |
| seed-12 | en | other | other | 0.95 | 3138 |
| seed-13 | en | (none) | (none) | 0 | 1874 |
