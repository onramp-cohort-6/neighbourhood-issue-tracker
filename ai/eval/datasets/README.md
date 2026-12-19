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
