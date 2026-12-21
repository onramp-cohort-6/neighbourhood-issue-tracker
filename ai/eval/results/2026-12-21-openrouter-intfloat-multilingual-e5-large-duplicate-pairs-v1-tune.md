# Duplicates: openrouter-intfloat-multilingual-e5-large, tune split, 2026-12-21

Tuning split: free to use while choosing a model and thresholds.

- Embedding model: intfloat/multilingual-e5-large, 1024 values per vector
- Dataset: eval/datasets/duplicate-pairs-v1.jsonl (sha256 568bc2af1b5b): made-up pairs of reports, written by an AI assistant. No photo was involved.
- Pairs: 20, of which not embedded: 0
- Cost: $0.000016
- Time to embed one text: P50 1056 ms, P95 1430 ms

## Cosine similarity

| Pairs | Count | Lowest | Median | Highest |
| ----- | ----- | ------ | ------ | ------- |
| Same issue | 10 | 0.883 | 0.912 | 0.933 |
| Different issues | 10 | 0.831 | 0.856 | 0.874 |

- Area under the curve: 1.000 (1 orders every pair correctly, 0.5 says nothing)
- Every "same" pair above every "different" pair: yes
- Lowest threshold with at least 95% precision (acting without a person): 0.883: 10 pairs called same, precision 100%, recall 100%
- Highest threshold that keeps every "same" pair (shortlisting for a second check): 0.883: 10 pairs called same, precision 100%, recall 100%

With this few pairs a threshold is a starting value, not a measurement: one pair
moves precision by several points.

## Every pair, most similar first

| Pair | Label | Similarity | What makes it easy or hard |
| ---- | ----- | ---------- | -------------------------- |
| same-fallen-pine-car | same | 0.933 | Arabic against French |
| same-graffiti-garden-gate | same | 0.928 | One report has no text |
| same-pothole-pharmacy | same | 0.921 | Arabic against English; the two analyses chose different categories |
| same-stray-dogs-school-gate | same | 0.917 | Arabic against English |
| same-garbage-school-wall | same | 0.914 | Arabizi against Arabic |
| same-streetlight-bakery | same | 0.911 | Night against day; Arabic against French |
| same-sewage-grocery | same | 0.909 | Arabic against French |
| same-water-leak-slope | same | 0.906 | One report has no text |
| same-stop-sign-crossroads | same | 0.888 | The second description never says 'stop' |
| same-sidewalk-bank | same | 0.883 | Wide shot against close-up |
| diff-two-streetlights | different | 0.874 | Same category, two places and two faults |
| diff-two-potholes | different | 0.867 | Same category, two places |
| diff-rubble-and-market-bins | different | 0.865 | Same category, different waste and place |
| diff-faded-sign-and-dead-light | different | 0.857 | Same category, different objects |
| diff-branch-and-cypress | different | 0.857 | Same category, different scale and place |
| diff-bridge-cracks-and-landslide | different | 0.855 | Same category, different damage |
| diff-pipe-and-sewage | different | 0.850 | Both are water on a street |
| diff-parked-car-and-trench | different | 0.840 | Same category, unrelated problems |
| diff-shutter-tags-and-posters | different | 0.836 | Both deface a surface |
| diff-dead-cat-and-flicker | different | 0.831 | Nothing in common: an easy pair |
