# Duplicates: baseline-hashed-trigrams, tune split, 2026-12-21

Tuning split: free to use while choosing a model and thresholds.

- Embedding model: baseline/hashed-trigrams, 1024 values per vector
- Dataset: eval/datasets/duplicate-pairs-v1.jsonl (sha256 568bc2af1b5b): made-up pairs of reports, written by an AI assistant. No photo was involved.
- Pairs: 20, of which not embedded: 0
- Cost: $0.000000

## Cosine similarity

| Pairs | Count | Lowest | Median | Highest |
| ----- | ----- | ------ | ------ | ------- |
| Same issue | 10 | 0.453 | 0.496 | 0.625 |
| Different issues | 10 | 0.304 | 0.476 | 0.551 |

- Area under the curve: 0.680 (1 orders every pair correctly, 0.5 says nothing)
- Every "same" pair above every "different" pair: no
- Lowest threshold with at least 95% precision (acting without a person): 0.573: 3 pairs called same, precision 100%, recall 30%
- Highest threshold that keeps every "same" pair (shortlisting for a second check): 0.453: 16 pairs called same, precision 63%, recall 100%

With this few pairs a threshold is a starting value, not a measurement: one pair
moves precision by several points.

## Every pair, most similar first

| Pair | Label | Similarity | What makes it easy or hard |
| ---- | ----- | ---------- | -------------------------- |
| same-water-leak-slope | same | 0.625 | One report has no text |
| same-stray-dogs-school-gate | same | 0.612 | Arabic against English |
| same-streetlight-bakery | same | 0.573 | Night against day; Arabic against French |
| diff-two-streetlights | different | 0.551 | Same category, two places and two faults |
| diff-bridge-cracks-and-landslide | different | 0.527 | Same category, different damage |
| same-sewage-grocery | same | 0.512 | Arabic against French |
| same-graffiti-garden-gate | same | 0.510 | One report has no text |
| diff-two-potholes | different | 0.506 | Same category, two places |
| diff-branch-and-cypress | different | 0.492 | Same category, different scale and place |
| diff-parked-car-and-trench | different | 0.486 | Same category, unrelated problems |
| same-pothole-pharmacy | same | 0.483 | Arabic against English; the two analyses chose different categories |
| same-stop-sign-crossroads | same | 0.472 | The second description never says 'stop' |
| diff-faded-sign-and-dead-light | different | 0.466 | Same category, different objects |
| same-garbage-school-wall | same | 0.465 | Arabizi against Arabic |
| same-fallen-pine-car | same | 0.460 | Arabic against French |
| same-sidewalk-bank | same | 0.453 | Wide shot against close-up |
| diff-rubble-and-market-bins | different | 0.449 | Same category, different waste and place |
| diff-dead-cat-and-flicker | different | 0.423 | Nothing in common: an easy pair |
| diff-pipe-and-sewage | different | 0.339 | Both are water on a street |
| diff-shutter-tags-and-posters | different | 0.304 | Both deface a surface |
