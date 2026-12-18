# Classification: openrouter-google-gemini-3.8-flash, tune split, 2026-12-18

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash; model: google/gemini-3.8-flash; prompt: analyze-report.v1
- Dataset: eval/datasets/classification-seed.jsonl (sha256 3966305ed84e)
- Cases: 13; answered: 13; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 1.000 |
| Category accuracy | 100.0% |
| Real issues kept as valid | 12 of 12 (100.0%) |
| Non-issues caught | 1 of 1 (100.0%) |
| Severity exact | 10 of 12 (83.3%) |
| Severity within one level | 12 of 12 (100.0%) |
| Critical issues recognised | none |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 1 | 1 | 1.00 | 1.00 | 1.00 |
| road_damage | 1 | 1 | 1.00 | 1.00 | 1.00 |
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

None.

## Speed and cost

- Latency: P50 5193 ms, P95 7253 ms
- Tokens: 21809 in, 6088 out
- Cost: $0.0392 in total, $0.00301 per case
