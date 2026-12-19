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

How to choose or review a label: [LABELLING.md](LABELLING.md).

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

## `routing-v1.jsonl` and `routing-teams-v1.json`

The routing suite (`pnpm eval --suite routing`): which team gets an issue. The teams file
holds three made-up municipalities; each case names one of them, an issue, and the team that
should receive it.

| Field            | Meaning                                                    |
| ---------------- | ---------------------------------------------------------- |
| `teams`          | The name of a team set in `routing-teams-v1.json`          |
| `issue`          | Category, title and description, as the backend sends them |
| `expected`       | The ID of the right team, or `null` when no team fits      |
| `alsoAcceptable` | Other teams that would be a reasonable destination too     |
| `note`           | Why this is the label                                      |

The three sets are chosen to cover the three situations the service meets:

- `town`: six teams, every category has exactly one owner. Only `other` needs a judgement.
- `overlap`: seven teams that share categories (a routine crew and an emergency crew both
  list potholes). The descriptions have to decide.
- `small`: two teams, and categories nobody lists.

26 cases, 13 in each split, in English, Arabic and French. Three are settled by the category
lists alone, which the service answers without a model; one carries an instruction inside the
resident's text; four expect no team.

What this set is not:

- **Not real.** The teams and the issues were written for this dataset, not taken from a
  municipality. Real team descriptions will be shorter and vaguer.
- **Not labelled by a person.** Claude wrote the cases and chose the labels, and wrote the
  prompt too, so the score flatters the prompt. A person should review the labels.
- **Small.** One case is 8% of a split.
