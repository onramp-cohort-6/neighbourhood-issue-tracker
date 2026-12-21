# Comparing photos for duplicates, a first look: google/gemini-3.8-flash, 2026-12-21

Prompt match-duplicate.v1; pairs made from the tuning split of eval/datasets/classification-photos-v1.jsonl.

There are no two real reports of one issue yet, so the pairs are made up:

- **same**: one photograph seen twice, as the whole frame a little darker and as a closer,
  brighter, slightly turned crop of its centre. The easiest "same" there can be.
- **different**: two photographs of the same or a related category, taken in different
  towns. Easier than two potholes in one street.

So this shows that the prompt works and how long a comparison takes. It is not a
measure of how often the check would be right on real reports.

| Pairs | Count | Said "same" | Said "unsure" | Said "different" | No answer |
| ----- | ----- | ----------- | ------------- | ---------------- | --------- |
| Same issue | 8 | 8 | 0 | 0 | 0 |
| Different issues | 8 | 0 | 0 | 8 | 0 |

The costly mistake is "same" for two different issues: it hides one problem inside another.

One comparison (two photos, one call): median 3983 ms, slowest 5568 ms. Cost of the run: $0.0381.

| Truth | Report A | Report B | Verdict | Confidence | ms | What the model saw |
| ----- | -------- | -------- | ------- | ---------- | -- | ------------------ |
| same | photo-pothole-1718219 | (the same photograph) | same | 1 | 5033 | Both photos show the exact same pothole with identical interior structure, water puddle shape, painted road markings, and a black ski glove placed above it. |
| same | photo-road-damage-156854517 | (the same photograph) | same | 0.99 | 4201 | Both photos show the exact same Y-shaped asphalt crack pattern down to every individual pebble and fissure, with photo B being a cropped and slightly rotated version of the same crack. |
| same | photo-streetlight-188999095 | (the same photograph) | same | 1 | 4106 | Photo B is simply a slightly tilted and cropped version of the exact same photograph as photo A, showing identical cloud patterns, tree branches, streetlight pole, and background houses. |
| same | photo-garbage-182218932 | (the same photograph) | same | 1 | 5568 | Both reports show the exact same scene, including identical graffiti on the concrete wall, the same overflowing dumpster with an animal inside, parked cars, and background scaffolding. |
| same | photo-water-leak-86792090 | (the same photograph) | same | 1 | 2969 | Both photos show the exact same street flooding scene, including the identical yellow car (license DMM18), wheelie bins, and houses in the background. |
| same | photo-sidewalk-151036290 | (the same photograph) | same | 0.99 | 3147 | Both photos show the exact same damaged sidewalk, including identical yellow paving tiles, concrete cracks, utility cover, and rubble pattern. |
| same | photo-traffic-sign-171911112 | (the same photograph) | same | 1 | 3825 | Both photos show the exact same damaged 'Blackfort Road' street sign tilted into the grass verge next to the roadway, with identical background foliage and road layout. |
| same | photo-fallen-tree-72954526 | (the same photograph) | same | 0.99 | 4521 | Both photos show the exact same fallen tree uprooted within its wooden planter box, in front of an identical red brick wall and black pole. |
| different | photo-pothole-1718219 | photo-pothole-121111962 | different | 0.99 | 3292 | Report A shows a small shallow pothole on asphalt marked with painted white road lines, while report B shows a massive deep sinkhole with asphalt collapsed into a void and no road markings. |
| different | photo-pothole-1718219 | photo-pothole-35222679 | different | 0.99 | 3559 | Report A shows a shallow puddle-filled pothole next to painted white road markings, while Report B shows a deep hole/sinkhole with an orange traffic delineator post stuck inside and no road markings nearby. |
| different | photo-pothole-1718219 | photo-road-damage-156854517 | different | 0.99 | 4813 | Report A shows a deep, water-filled pothole near white road paint, whereas report B shows dry surface asphalt cracking with no crater. |
| different | photo-pothole-1718219 | photo-road-damage-133470903 | different | 1 | 3413 | Report A shows a single pothole in asphalt road pavement marked with white paint lines, while Report B shows severe flood and mud damage along a path next to a wooden fence in a desert landscape. |
| different | photo-pothole-1718219 | photo-sidewalk-151036290 | different | 1 | 3462 | Report A shows a deep pothole in asphalt road surface marked with white lines, while report B shows damaged sidewalk tiles next to a tree base and a blue building wall. |
| different | photo-pothole-1718219 | photo-sidewalk-129642278 | different | 1 | 3983 | Report A shows a deep pothole in asphalt road surface near painted white lines. Report B shows broken and buckled sidewalk paving slabs around a tree trunk next to a curb. |
| different | photo-pothole-1718219 | photo-sidewalk-129642216 | different | 1 | 3668 | Report A shows a pothole in an asphalt road with painted road markings, while Report B shows displaced sidewalk pavers next to a tree trunk. |
| different | photo-pothole-121111962 | photo-pothole-35222679 | different | 0.98 | 4520 | The sinkholes differ significantly in shape, size, and internal structure: report A shows a large, wide asphalt collapse next to a white plastic barrier, whereas report B shows a much smaller hole marked with an orange delineator post. |
