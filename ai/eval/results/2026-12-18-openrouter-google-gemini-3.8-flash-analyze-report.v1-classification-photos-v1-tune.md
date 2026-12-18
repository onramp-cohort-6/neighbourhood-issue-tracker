# Classification: openrouter-google-gemini-3.8-flash, tune split, 2026-12-18

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash; model: google/gemini-3.8-flash; prompt: analyze-report.v1
- Dataset: eval/datasets/classification-photos-v1.jsonl (sha256 c4b61bfff1ff)
- Cases: 21; answered: 20; errors: 1; answers outside the contract: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Category macro-F1 | 0.816 |
| Category accuracy | 81.3% |
| Real issues kept as valid | 15 of 15 (100.0%) |
| Non-issues caught | 4 of 5 (80.0%) |
| Severity exact | 9 of 15 (60.0%) |
| Severity within one level | 15 of 15 (100.0%) |
| Critical issues recognised | none |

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
| graffiti | 1 | 1 | 1.00 | 1.00 | 1.00 |
| other | 2 | 2 | 1.00 | 1.00 | 1.00 |

## Confusions

- pothole answered as road_damage: 1
- road_damage answered as sidewalk: 1
- water_leak answered as nothing (no usable answer): 1

## Speed and cost

- Latency: P50 6783 ms, P95 13603 ms
- Tokens: 57510 in, 11940 out
- Cost: $0.0879 in total, $0.00419 per case
