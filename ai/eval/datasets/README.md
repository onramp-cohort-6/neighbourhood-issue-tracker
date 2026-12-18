# Evaluation datasets

One `.jsonl` file per dataset, one labelled case per line. The loader
(`eval/runner/dataset.ts`) refuses a file with a malformed line, a repeated `id`, or one
incident in both splits.

| Field         | Meaning                                                                       |
| ------------- | ----------------------------------------------------------------------------- |
| `id`          | Unique in the file                                                            |
| `incident`    | The physical place or event. Two photos of one pothole share an incident      |
| `split`       | `tune`: free to look at while writing prompts. `test`: only for final numbers |
| `image`       | Path under `eval/images/` (not in git), or `null` for a text-only case        |
| `description` | What the resident wrote, or `null`                                            |
| `locale`      | The app language of the report                                                |
| `expected`    | `valid`, `category`, `severity`: the label a person gave                      |
| `source`      | Where the case comes from                                                     |
| `licence`     | The terms it may be used under                                                |

## Rules

- An incident belongs to one split. Otherwise the test split contains places the prompts
  were tuned on, and its score flatters the engine.
- Do not read test-split results while changing prompts or thresholds.
- Record the source and licence of every image.
- Images stay out of git (`eval/images/` is ignored).

## `classification-seed.jsonl`

26 text-only cases written by the team to exercise the harness: two per category and two
non-issues, in Arabic, Arabizi, French and English, split evenly.

It is not a measure of quality. It has no photos, it is tiny, and it was written by someone
who knew the stub's keywords, so the stub scores well on it. Its use is to prove the harness
runs and to give a floor a real model must beat. The first real dataset (work item AI-06)
replaces it for every number that is reported.

## `classification-photos-v1.jsonl`

39 photographs from Wikimedia Commons, each with its page, licence and author recorded.
29 show a civic issue and 10 do not. 21 are in the tuning split and 18 are held out.

Each case may also carry `imageUrl` (where the picture can be downloaded again),
`imageSha256` (the hash it must have), `author`, and `labelledBy` (who decided the label).

Get the pictures with `pnpm eval:images`: it downloads the missing ones into `eval/images/`
and checks every hash. `eval/runner/find-commons.ts` is how the candidates were found; 67 were
downloaded and 28 dropped for being off-topic, ambiguous, or showing no visible problem.

What this set is not:

- **Not labelled by a person.** Claude chose each label by looking at the picture. Category
  labels were kept only where the picture is clear. Severity is a judgement: trust "within
  one level" more than "exact". A person should review the labels before any number from
  this set is presented as a result.
- **Not balanced.** Potholes 6, road damage 4, sidewalks 4, other 3, and two each for
  garbage, water leaks, traffic signs, fallen trees and graffiti. One street light, one
  stray animal, and **no sewage photo at all**.
- **Not Lebanese.** The photos come from many countries. Streets, signs and waste look
  different in Lebanon, so photos from the pilot municipalities are still needed.
- **No resident text.** Every case is a photo alone, to measure how the photos are read.
  The seed set covers text.
