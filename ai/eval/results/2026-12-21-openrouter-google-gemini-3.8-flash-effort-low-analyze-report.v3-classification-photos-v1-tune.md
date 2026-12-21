# Classification: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-21

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: analyze-report.v3
- Dataset: eval/datasets/classification-photos-v1.jsonl (sha256 c4b61bfff1ff)
- Cases: 21; answered: 21; errors: 0; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.756 |
| Category accuracy | 75.0% |
| Real issues kept as valid | 16 of 16 (100.0%) |
| Non-issues caught | 5 of 5 (100.0%) |
| Severity exact | 10 of 16 (62.5%) |
| Severity within one level | 16 of 16 (100.0%) |
| Critical issues recognised | none |

## Confidence

Over 21 answered cases, of which 4 wrong. An answer is right when a non-issue is rejected, or a real issue is kept and given its category.

| Stated confidence | Cases | Right | Share right | Mean confidence |
| ----------------- | ----- | ----- | ----------- | --------------- |
| 0.0 to under 0.5 | 0 | 0 | - | - |
| 0.5 to under 0.7 | 0 | 0 | - | - |
| 0.7 to under 0.8 | 0 | 0 | - | - |
| 0.8 to under 0.9 | 4 | 2 | 50.0% | 0.85 |
| 0.9 to 1.0 | 17 | 15 | 88.2% | 0.97 |

| Review below | Sent to a person | Wrong answers caught | Wrong answers missed | Right answers reviewed for nothing |
| ------------ | ---------------- | -------------------- | -------------------- | ---------------------------------- |
| 0.5 | 0 of 21 (0.0%) | 0 | 4 | 0 |
| 0.6 | 0 of 21 (0.0%) | 0 | 4 | 0 |
| 0.7 | 0 of 21 (0.0%) | 0 | 4 | 0 |
| 0.8 | 0 of 21 (0.0%) | 0 | 4 | 0 |
| 0.9 | 4 of 21 (19.0%) | 2 | 2 | 2 |

## Per category

| Category | Labelled | Predicted | Precision | Recall | F1 |
| -------- | -------- | --------- | --------- | ------ | -- |
| pothole | 3 | 1 | 1.00 | 0.33 | 0.50 |
| road_damage | 2 | 3 | 0.33 | 0.50 | 0.40 |
| streetlight | 1 | 1 | 1.00 | 1.00 | 1.00 |
| garbage | 1 | 1 | 1.00 | 1.00 | 1.00 |
| water_leak | 1 | 0 | 0.00 | 0.00 | 0.00 |
| sidewalk | 3 | 4 | 0.75 | 1.00 | 0.86 |
| traffic_sign | 1 | 1 | 1.00 | 1.00 | 1.00 |
| fallen_tree | 1 | 1 | 1.00 | 1.00 | 1.00 |
| graffiti | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 2 | 3 | 0.67 | 1.00 | 0.80 |

## Confusions

- pothole answered as road_damage: 2
- road_damage answered as sidewalk: 1
- water_leak answered as other: 1

## Speed and cost

- Latency: P50 3805 ms, P95 4986 ms
- Tokens: 57615 in, 3817 out
- Cost: $0.0575 in total, $0.00274 per case
