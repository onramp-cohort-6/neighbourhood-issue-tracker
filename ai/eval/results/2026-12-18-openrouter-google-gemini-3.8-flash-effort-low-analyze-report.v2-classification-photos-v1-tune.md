# Classification: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-18

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: analyze-report.v2
- Dataset: eval/datasets/classification-photos-v1.jsonl (sha256 c4b61bfff1ff)
- Cases: 21; answered: 21; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.840 |
| Category accuracy | 87.5% |
| Real issues kept as valid | 16 of 16 (100.0%) |
| Non-issues caught | 5 of 5 (100.0%) |
| Severity exact | 10 of 16 (62.5%) |
| Severity within one level | 16 of 16 (100.0%) |
| Critical issues recognised | none |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 3 | 2 | 1.00 | 0.67 | 0.80 |
| road_damage | 2 | 3 | 0.67 | 1.00 | 0.80 |
| streetlight | 1 | 1 | 1.00 | 1.00 | 1.00 |
| garbage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| water_leak | 1 | 0 | 0.00 | 0.00 | 0.00 |
| sidewalk | 3 | 3 | 1.00 | 1.00 | 1.00 |
| traffic_sign | 1 | 1 | 1.00 | 1.00 | 1.00 |
| fallen_tree | 1 | 1 | 1.00 | 1.00 | 1.00 |
| graffiti | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 2 | 3 | 0.67 | 1.00 | 0.80 |

## Confusions

- pothole answered as road_damage: 1
- water_leak answered as other: 1

## Speed and cost

- Latency: P50 3126 ms, P95 4622 ms
- Tokens: 54192 in, 3070 out
- Cost: $0.0522 in total, $0.00248 per case
