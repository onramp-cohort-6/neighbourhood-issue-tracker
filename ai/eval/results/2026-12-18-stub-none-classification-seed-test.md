# Classification: stub, test split, 2026-12-18

**This run scored the test split.** Do not use it to change prompts or thresholds.

- Engine: stub; model: none; prompt: none
- Dataset: eval/datasets/classification-seed.jsonl (sha256 3966305ed84e)
- Cases: 13; answered: 13; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.792 |
| Category accuracy | 83.3% |
| Real issues kept as valid | 12 of 12 (100.0%) |
| Non-issues caught | 0 of 1 (0.0%) |
| Severity exact | 5 of 12 (41.7%) |
| Severity within one level | 10 of 12 (83.3%) |
| Critical issues recognised | 0 of 1 (0.0%) |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 1 | 0 | 0.00 | 0.00 | 0.00 |
| road_damage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| streetlight | 1 | 1 | 1.00 | 1.00 | 1.00 |
| garbage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| water_leak | 1 | 1 | 1.00 | 1.00 | 1.00 |
| sewage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| sidewalk | 1 | 1 | 1.00 | 1.00 | 1.00 |
| traffic_sign | 1 | 1 | 1.00 | 1.00 | 1.00 |
| fallen_tree | 1 | 0 | 0.00 | 0.00 | 0.00 |
| graffiti | 1 | 1 | 1.00 | 1.00 | 1.00 |
| stray_animals | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 1 | 3 | 0.33 | 1.00 | 0.50 |

## Confusions

- pothole answered as other: 1
- fallen_tree answered as other: 1

## Speed and cost

- Latency: P50 0 ms, P95 5 ms
- Tokens: 0 in, 0 out
- Cost: $0.0000 in total, $0.00000 per case
