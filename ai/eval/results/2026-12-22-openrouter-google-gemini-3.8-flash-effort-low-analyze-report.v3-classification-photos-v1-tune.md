# Classification: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-22

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: analyze-report.v3
- Dataset: eval/datasets/classification-photos-v1.jsonl (sha256 7efa360d1c31)
- Cases: 20; answered: 20; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.773 |
| Category accuracy | 80.0% |
| Real issues kept as valid | 15 of 15 (100.0%) |
| Non-issues caught | 5 of 5 (100.0%) |
| Severity exact | 10 of 15 (66.7%) |
| Severity within one level | 15 of 15 (100.0%) |
| Critical issues recognised | none |

## Confidence

Over 20 answered cases, of which 3 wrong. An answer is right when a non-issue is rejected, or a real issue is kept and given its category.

| Stated confidence | Cases | Right | Share right | Mean confidence |
| ----------------- | ----- | ----- | ----------- | --------------- |
| 0.0 to under 0.5 | 0 | 0 | - | - |
| 0.5 to under 0.7 | 0 | 0 | - | - |
| 0.7 to under 0.8 | 0 | 0 | - | - |
| 0.8 to under 0.9 | 2 | 1 | 50.0% | 0.82 |
| 0.9 to 1.0 | 18 | 16 | 88.9% | 0.96 |

| Review below | Sent to a person | Wrong answers caught | Wrong answers missed | Right answers reviewed for nothing |
| ------------ | ---------------- | -------------------- | -------------------- | ---------------------------------- |
| 0.5 | 0 of 20 (0.0%) | 0 | 3 | 0 |
| 0.6 | 0 of 20 (0.0%) | 0 | 3 | 0 |
| 0.7 | 0 of 20 (0.0%) | 0 | 3 | 0 |
| 0.8 | 0 of 20 (0.0%) | 0 | 3 | 0 |
| 0.9 | 2 of 20 (10.0%) | 1 | 2 | 1 |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 3 | 2 | 1.00 | 0.67 | 0.80 |
| road_damage | 2 | 2 | 0.50 | 0.50 | 0.50 |
| streetlight | 1 | 1 | 1.00 | 1.00 | 1.00 |
| garbage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| water_leak | 1 | 0 | 0.00 | 0.00 | 0.00 |
| sidewalk | 3 | 4 | 0.75 | 1.00 | 0.86 |
| traffic_sign | 1 | 1 | 1.00 | 1.00 | 1.00 |
| fallen_tree | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 2 | 3 | 0.67 | 1.00 | 0.80 |

## Confusions

- pothole answered as road_damage: 1
- road_damage answered as sidewalk: 1
- water_leak answered as other: 1

## Speed and cost

- Latency: P50 4109 ms, P95 4916 ms
- Tokens: 54869 in, 3200 out
- Cost: $0.0532 in total, $0.00266 per case
