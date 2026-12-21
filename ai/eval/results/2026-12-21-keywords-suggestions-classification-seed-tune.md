# Category suggested from the text alone: keywords, 2026-12-21

The 13 text cases of the tune split of eval/datasets/classification-seed.jsonl.

| | Cases |
| - | ----- |
| Right (the expected category, or none where none was expected) | 11 of 13 |
| Wrong category suggested (the form would mislead) | 1 |
| Nothing suggested where a category was expected | 1 |
| No answer | 0 |

A handful of short texts written for this project: these counts show whether the
suggestion works, not how often it would be right for real residents.

| Case | Language | Expected | Suggested | Confidence | ms |
| ---- | -------- | -------- | --------- | ---------- | -- |
| seed-01 | ar | pothole | pothole | 0.5 | 0 |
| seed-02 | en | road_damage | pothole **differs** | 0.5 | 1 |
| seed-03 | fr | streetlight | streetlight | 0.5 | 0 |
| seed-04 | ar | garbage | garbage | 0.5 | 0 |
| seed-05 | en | water_leak | water_leak | 0.5 | 0 |
| seed-06 | ar | sewage | sewage | 0.5 | 0 |
| seed-07 | fr | sidewalk | sidewalk | 0.5 | 0 |
| seed-08 | en | traffic_sign | traffic_sign | 0.5 | 0 |
| seed-09 | ar | fallen_tree | fallen_tree | 0.5 | 0 |
| seed-10 | en | graffiti | graffiti | 0.5 | 0 |
| seed-11 | ar | stray_animals | stray_animals | 0.5 | 0 |
| seed-12 | en | other | (none) **differs** | 0 | 0 |
| seed-13 | en | (none) | (none) | 0 | 0 |
