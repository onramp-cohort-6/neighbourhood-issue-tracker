# Duplicates: openrouter-baai-bge-m3, tune split, 2026-12-21

Tuning split: free to use while choosing a model and thresholds.

- Embedding model: baai/bge-m3, 1024 values per vector
- Dataset: eval/datasets/duplicate-pairs-v1.jsonl (sha256 568bc2af1b5b): made-up pairs of reports, written by an AI assistant. No photo was involved.
- Pairs: 20, of which not embedded: 0
- Cost: $0.000016
- Time to embed one text: P50 335 ms, P95 441 ms

## Cosine similarity

| Pairs | Count | Lowest | Median | Highest |
| ----- | ----- | ------ | ------ | ------- |
| Same issue | 10 | 0.700 | 0.797 | 0.855 |
| Different issues | 10 | 0.559 | 0.654 | 0.726 |

- Area under the curve: 0.990 (1 orders every pair correctly, 0.5 says nothing)
- Every "same" pair above every "different" pair: no
- Lowest threshold with at least 95% precision (acting without a person): 0.754: 9 pairs called same, precision 100%, recall 90%
- Highest threshold that keeps every "same" pair (shortlisting for a second check): 0.700: 11 pairs called same, precision 91%, recall 100%

With this few pairs a threshold is a starting value, not a measurement: one pair
moves precision by several points.

## Every pair, most similar first

| Pair | Label | Similarity | What makes it easy or hard |
| ---- | ----- | ---------- | -------------------------- |
| same-stray-dogs-school-gate | same | 0.855 | Arabic against English |
| same-water-leak-slope | same | 0.810 | One report has no text |
| same-fallen-pine-car | same | 0.810 | Arabic against French |
| same-graffiti-garden-gate | same | 0.806 | One report has no text |
| same-pothole-pharmacy | same | 0.802 | Arabic against English; the two analyses chose different categories |
| same-sewage-grocery | same | 0.792 | Arabic against French |
| same-streetlight-bakery | same | 0.775 | Night against day; Arabic against French |
| same-garbage-school-wall | same | 0.762 | Arabizi against Arabic |
| same-stop-sign-crossroads | same | 0.754 | The second description never says 'stop' |
| diff-two-potholes | different | 0.726 | Same category, two places |
| same-sidewalk-bank | same | 0.700 | Wide shot against close-up |
| diff-two-streetlights | different | 0.688 | Same category, two places and two faults |
| diff-faded-sign-and-dead-light | different | 0.683 | Same category, different objects |
| diff-branch-and-cypress | different | 0.672 | Same category, different scale and place |
| diff-bridge-cracks-and-landslide | different | 0.657 | Same category, different damage |
| diff-rubble-and-market-bins | different | 0.650 | Same category, different waste and place |
| diff-parked-car-and-trench | different | 0.622 | Same category, unrelated problems |
| diff-dead-cat-and-flicker | different | 0.579 | Nothing in common: an easy pair |
| diff-pipe-and-sewage | different | 0.575 | Both are water on a street |
| diff-shutter-tags-and-posters | different | 0.559 | Both deface a surface |
