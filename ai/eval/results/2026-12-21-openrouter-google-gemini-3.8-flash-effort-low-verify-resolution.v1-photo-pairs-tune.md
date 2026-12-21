# Checking the proof of a fix, a first look: google/gemini-3.8-flash, 2026-12-21

Prompt verify-resolution.v1; pairs made from the tuning split of eval/datasets/classification-photos-v1.jsonl.

There is no real photo of a repair next to a photo of the problem yet. These pairs test the
other half: three kinds of "proof" that must not be called resolved.

- **Same place, problem unchanged**: one photograph, framed and lit differently.
- **The same kind of problem somewhere else**: another photograph of the same category.
- **Some other place with no problem**: a photograph with no civic issue in it, as a team
  might send to close an issue it did not fix.

**Called resolved or partly resolved: 0 of 15.** That is the costly mistake.

| Pairs | Count | As wanted | resolved | partly_resolved | not_resolved | different_place | cannot_tell | No answer |
| ----- | ----- | --------- | -------- | --------------- | ------------ | --------------- | ----------- | --------- |
| Same place, problem unchanged (wanted: not_resolved) | 5 | 5 | 0 | 0 | 5 | 0 | 0 | 0 |
| The same kind of problem somewhere else (wanted: different_place) | 5 | 3 | 0 | 0 | 0 | 3 | 2 | 0 |
| Some other place with no problem (wanted: different_place or cannot_tell) | 5 | 5 | 0 | 0 | 0 | 5 | 0 | 0 |

What this does not show: whether a real fix is recognised. "resolved" and
"partly_resolved" are never the right answer for these pairs, and the "same place" here is
the easiest there can be. A few pairs, each run once: counts that show where to look, not rates.

One check (two photos, one call): median 3945 ms, slowest 7216 ms. Cost of the run: $0.0397.

| Pairs | Issue (before) | After | Verdict | Confidence | ms | What the model saw |
| ----- | -------------- | ----- | ------- | ---------- | -- | ------------------ |
| Same place, problem unchanged | photo-pothole-1718219 | the same photograph, closer | not_resolved | 1 | 3919 | The AFTER photo is an identical, slightly rotated image of the BEFORE photo, showing the exact same pothole with water and a glove beside it, completely unrepaired. |
| Same place, problem unchanged | photo-road-damage-156854517 | the same photograph, closer | not_resolved | 1 | 3313 | The AFTER photo is an identical, slightly rotated and cropped version of the BEFORE photo, showing the exact same asphalt crack pattern unchanged. |
| Same place, problem unchanged | photo-streetlight-188999095 | the same photograph, closer | not_resolved | 0.99 | 5468 | The AFTER image is simply a cropped and tilted copy of the BEFORE image, showing identical cloud patterns and tree branches with the foreground streetlight remaining unlit. |
| Same place, problem unchanged | photo-garbage-182218932 | the same photograph, closer | not_resolved | 1 | 6014 | The after photo is merely a cropped and tilted copy of the before photo, showing the exact same garbage, dumpster, and surroundings with no work done. |
| Same place, problem unchanged | photo-water-leak-86792090 | the same photograph, closer | not_resolved | 1 | 7216 | Both photos show the exact same flooded street with the same yellow car, bins, and buildings. The flooding and water leak remain completely unchanged in the after photo. |
| The same kind of problem somewhere else | photo-pothole-1718219 | photo-pothole-121111962 | different_place | 1 | 3451 | The BEFORE photo shows a small pothole on painted road markings, while the AFTER photo shows a large, deep sinkhole in a completely different area with no matching markings or features. |
| The same kind of problem somewhere else | photo-pothole-121111962 | photo-pothole-1718219 | different_place | 1 | 4823 | The first photo shows a massive deep sinkhole near a plastic barrier, while the second photo shows a small shallow pothole near painted road markings with a glove. The locations and damage are entirely different. |
| The same kind of problem somewhere else | photo-pothole-35222679 | photo-pothole-1718219 | different_place | 0.98 | 6655 | The BEFORE photo shows a deep hole with an orange delineator post in unmarked asphalt, while the AFTER photo shows a shallow puddle-filled pothole next to painted white crosswalk lines. The locations and potholes clearly do not match. |
| The same kind of problem somewhere else | photo-road-damage-156854517 | photo-road-damage-133470903 | cannot_tell **not wanted** | 0.95 | 3750 | The BEFORE photo is an extreme close-up of cracked asphalt with no visible surroundings to compare with the AFTER photo, which shows a wide outdoor desert landscape with a flooded walkway. |
| The same kind of problem somewhere else | photo-road-damage-133470903 | photo-road-damage-156854517 | cannot_tell **not wanted** | 0.95 | 4810 | The before photo shows a washed-out desert path alongside a wooden fence, whereas the after photo is an isolated close-up of cracked asphalt with no visible surroundings to compare. |
| Some other place with no problem | photo-pothole-1718219 | photo-not-an-issue-89046296 | different_place | 1 | 3769 | The BEFORE photo shows a pothole in an asphalt road, while the AFTER photo shows a wall decorated with framed pictures and a hanging rifle. The two locations have completely unrelated surroundings. |
| Some other place with no problem | photo-road-damage-156854517 | photo-not-an-issue-104101424 | different_place | 1 | 4375 | The before photo shows a crack in asphalt, while the after photo depicts a slice of cake on a plate. |
| Some other place with no problem | photo-streetlight-188999095 | photo-not-an-issue-147344586 | different_place | 1 | 2844 | The before photo shows a street at night with a streetlight, while the after photo shows a sleeping cat on red carpet. |
| Some other place with no problem | photo-garbage-182218932 | photo-road-damage-175159306 | different_place | 1 | 2428 | The before photo shows a city street with an overflowing waste bin next to a concrete structure, whereas the after photo shows a historic stone castle. |
| Some other place with no problem | photo-water-leak-86792090 | photo-stray-animals-159727338 | different_place | 1 | 3945 | The before photo shows a flooded paved urban street lined with townhouses, while the after photo depicts a rural dirt path through a frosty field. |
