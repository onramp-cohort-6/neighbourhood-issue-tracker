# Classification: stub, tune split, 2026-12-18

Tuning split: free to use while changing prompts.

- Engine: stub; model: none; prompt: none
- Dataset: eval/datasets/classification-seed.jsonl (sha256 3966305ed84e)
- Cases: 13; answered: 13; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.889 |
| Category accuracy | 91.7% |
| Real issues kept as valid | 12 of 12 (100.0%) |
| Non-issues caught | 1 of 1 (100.0%) |
| Severity exact | 8 of 12 (66.7%) |
| Severity within one level | 9 of 12 (75.0%) |
| Critical issues recognised | none |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 1 | 2 | 0.50 | 1.00 | 0.67 |
| road_damage | 1 | 0 | 0.00 | 0.00 | 0.00 |
| streetlight | 1 | 1 | 1.00 | 1.00 | 1.00 |
| garbage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| water_leak | 1 | 1 | 1.00 | 1.00 | 1.00 |
| sewage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| sidewalk | 1 | 1 | 1.00 | 1.00 | 1.00 |
| traffic_sign | 1 | 1 | 1.00 | 1.00 | 1.00 |
| fallen_tree | 1 | 1 | 1.00 | 1.00 | 1.00 |
| graffiti | 1 | 1 | 1.00 | 1.00 | 1.00 |
| stray_animals | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 1 | 1 | 1.00 | 1.00 | 1.00 |

## Confusions

- road_damage answered as pothole: 1

## Speed and cost

- Latency: P50 0 ms, P95 5 ms
- Tokens: 0 in, 0 out
- Cost: $0.0000 in total, $0.00000 per case
