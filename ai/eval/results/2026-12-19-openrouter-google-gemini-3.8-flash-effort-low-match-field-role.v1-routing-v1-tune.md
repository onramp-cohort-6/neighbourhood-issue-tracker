# Routing: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-19

Tuning split: free to use while changing prompts.

- Engine: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: match-field-role.v1
- Dataset: eval/datasets/routing-v1.jsonl (sha256 91d808899663)
- Cases: 13; model calls: 12

## Quality

| Measure | Result |
| ------- | ------ |
| Right team, all cases | 13 of 13 (100.0%) |
| Right team, cases needing a judgement | 12 of 12 (100.0%) |
| Right team, cases the category lists settle | 1 of 1 (100.0%) |
| Wrong team | 0 |
| No team although one fits | 0 |
| A team although none fits | 0 |
| An ID that was not offered | 0 |
| No usable answer | 0 |

## Cases not answered right

None.

## Speed and cost

- Latency: P50 2349 ms, P95 3968 ms
- Tokens: 6223 in, 1136 out
- Cost: $0.0089 in total, $0.00074 per model call
