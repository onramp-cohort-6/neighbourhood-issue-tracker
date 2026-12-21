# Classification: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-21

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: analyze-report.v3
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

## Confidence

Over 13 answered cases, of which 0 wrong. An answer is right when a non-issue is rejected, or a real issue is kept and given its category.

| Stated confidence | Cases | Right | Share right | Mean confidence |
| ----------------- | ----- | ----- | ----------- | --------------- |
| 0.0 to under 0.5 | 0 | 0 | - | - |
| 0.5 to under 0.7 | 0 | 0 | - | - |
| 0.7 to under 0.8 | 0 | 0 | - | - |
| 0.8 to under 0.9 | 5 | 5 | 100.0% | 0.83 |
| 0.9 to 1.0 | 8 | 8 | 100.0% | 0.94 |

| Review below | Sent to a person | Wrong answers caught | Wrong answers missed | Right answers reviewed for nothing |
| ------------ | ---------------- | -------------------- | -------------------- | ---------------------------------- |
| 0.5 | 0 of 13 (0.0%) | 0 | 0 | 0 |
| 0.6 | 0 of 13 (0.0%) | 0 | 0 | 0 |
| 0.7 | 0 of 13 (0.0%) | 0 | 0 | 0 |
| 0.8 | 0 of 13 (0.0%) | 0 | 0 | 0 |
| 0.9 | 5 of 13 (38.5%) | 0 | 0 | 5 |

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

- Latency: P50 2603 ms, P95 3790 ms
- Tokens: 21874 in, 1744 out
- Cost: $0.0229 in total, $0.00177 per case
