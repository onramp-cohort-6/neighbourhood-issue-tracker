# Duplicates: openrouter-cohere-embed-multilingual-v3.0, tune split, 2026-12-21

Tuning split: free to use while choosing a model and thresholds.

- Embedding model: cohere/embed-multilingual-v3.0, 1024 values per vector
- Dataset: eval/datasets/duplicate-pairs-v1.jsonl (sha256 568bc2af1b5b): made-up pairs of reports, written by an AI assistant. No photo was involved.
- Pairs: 20, of which not embedded: 0
- Cost: $0.000155
- Time to embed one text: P50 146 ms, P95 193 ms

## Cosine similarity

| Pairs | Count | Lowest | Median | Highest |
| ----- | ----- | ------ | ------ | ------- |
| Same issue | 10 | 0.647 | 0.773 | 0.841 |
| Different issues | 10 | 0.473 | 0.578 | 0.658 |

- Area under the curve: 0.980 (1 orders every pair correctly, 0.5 says nothing)
- Every "same" pair above every "different" pair: no
- Lowest threshold with at least 95% precision (acting without a person): 0.663: 9 pairs called same, precision 100%, recall 90%
- Highest threshold that keeps every "same" pair (shortlisting for a second check): 0.647: 12 pairs called same, precision 83%, recall 100%

With this few pairs a threshold is a starting value, not a measurement: one pair
moves precision by several points.

## Every pair, most similar first

| Pair | Label | Similarity | What makes it easy or hard |
| ---- | ----- | ---------- | -------------------------- |
| same-fallen-pine-car | same | 0.841 | Arabic against French |
| same-graffiti-garden-gate | same | 0.819 | One report has no text |
| same-pothole-pharmacy | same | 0.813 | Arabic against English; the two analyses chose different categories |
| same-stray-dogs-school-gate | same | 0.787 | Arabic against English |
| same-garbage-school-wall | same | 0.783 | Arabizi against Arabic |
| same-water-leak-slope | same | 0.764 | One report has no text |
| same-streetlight-bakery | same | 0.763 | Night against day; Arabic against French |
| same-sewage-grocery | same | 0.757 | Arabic against French |
| same-stop-sign-crossroads | same | 0.663 | The second description never says 'stop' |
| diff-two-streetlights | different | 0.658 | Same category, two places and two faults |
| diff-two-potholes | different | 0.647 | Same category, two places |
| same-sidewalk-bank | same | 0.647 | Wide shot against close-up |
| diff-branch-and-cypress | different | 0.613 | Same category, different scale and place |
| diff-faded-sign-and-dead-light | different | 0.601 | Same category, different objects |
| diff-rubble-and-market-bins | different | 0.580 | Same category, different waste and place |
| diff-bridge-cracks-and-landslide | different | 0.577 | Same category, different damage |
| diff-shutter-tags-and-posters | different | 0.519 | Both deface a surface |
| diff-parked-car-and-trench | different | 0.517 | Same category, unrelated problems |
| diff-dead-cat-and-flicker | different | 0.481 | Nothing in common: an easy pair |
| diff-pipe-and-sewage | different | 0.473 | Both are water on a street |
