# Routing: stub, tune split, 2026-12-19

Tuning split: free to use while changing prompts.

- Engine: stub; model: none; prompt: none
- Dataset: eval/datasets/routing-v1.jsonl (sha256 91d808899663)
- Cases: 13; model calls: 0

## Quality

| Measure | Result |
| ------- | ------ |
| Right team, all cases | 4 of 13 (30.8%) |
| Right team, cases needing a judgement | 3 of 12 (25.0%) |
| Right team, cases the category lists settle | 1 of 1 (100.0%) |
| Wrong team | 4 |
| No team although one fits | 5 |
| A team although none fits | 0 |
| An ID that was not offered | 0 |
| No usable answer | 0 |

## Cases not answered right

- r03: missed; expected town_parks, got no team
- r04: missed; expected town_police, got no team
- r09: missed; expected town_cleaning, got no team
- r12: wrong_team; expected ov_emergency, got ov_roads
- r17: wrong_team; expected ov_water, got ov_emergency
- r19: wrong_team; expected ov_signs, got ov_lighting
- r21: wrong_team; expected ov_sewer, got ov_emergency
- r23: missed; expected sm_cleaning, got no team
- r25: missed; expected sm_maintenance, got no team

## Speed and cost

- Latency: P50 0 ms, P95 1 ms
- Tokens: 0 in, 0 out
- Cost: $0.0000 in total, $0.00000 per model call
