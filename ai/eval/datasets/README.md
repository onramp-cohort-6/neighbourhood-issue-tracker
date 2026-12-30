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
| `expected`    | `valid`, `category`, `severity`, `hazards`: the label a person gave           |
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
who knew the stub's keywords, so the stub scores well on it. Maroun Saade reviewed the labels on
2026-12-22 and changed none. The hazards of each case were added by Claude on 2026-12-30 and
are not reviewed yet. Its use is to prove the harness
runs and to give a floor a real model must beat. The first real dataset (work item AI-06)
replaces it for every number that is reported.

## `classification-photos-v1.jsonl`

44 photographs from Wikimedia Commons, each with its page, licence and author recorded.
34 show a civic issue and 10 do not. 23 are in the tuning split and 21 are held out.
Every case lists its hazards (`LABELLING.md` has the rules).

Each case may also carry `imageUrl` (where the picture can be downloaded again),
`imageSha256` (the hash it must have), `author`, and `labelledBy` (who decided the label).

Get the pictures with `pnpm eval:images`: it downloads the missing ones into `eval/images/`
and checks every hash. `eval/runner/find-commons.ts` is how the candidates were found; 67 were
downloaded and 28 dropped for being off-topic, ambiguous, or showing no visible problem. On
2026-12-30 its `critical` group added 16 more from three Commons categories (downed power
lines, flooded roads, flooded streets; the search itself was refusing requests that day), of
which six were kept: the set had no case of `critical` severity before.

What this set is not:

- **Labelled by Claude, reviewed by one person.** On 2026-12-22 Maroun Saade labelled every
  photo before seeing the existing label, then settled the differences. The first answers
  matched on issue and category for 34 of 39 photos, and on severity too for 26. One severity
  was corrected and one picture removed (a digital design, not real graffiti). For three
  others the first choice differed, and the existing label was kept after Claude compared
  it with the guide. Severity is a judgement: trust "within one level" more than "exact".
- **Changed by that review.** Results recorded before it are on the old labels and 39 photos.
- **Hazards and six photos not reviewed yet.** The hazards of every case and the whole label
  of the six `photo-critical-*` cases were proposed by Claude on 2026-12-30. `labelledBy` says
  "not yet reviewed" on each until a person has checked it. Results recorded before that day
  are on 38 photos without hazards.
- **Not balanced.** Potholes 6, road damage 4, sidewalks 4, other 3, and two each for
  garbage, water leaks, traffic signs and fallen trees, before the six critical cases (four
  of them floods or downed lines labelled `other`). One street light, one stray animal,
  one graffiti (held out, so none to tune on), and **no sewage photo at all**.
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

## `digest-weeks-v1.jsonl`

The digest suite (`pnpm eval --suite digest`): the weekly digest of a municipality. Each
case is one period, exactly as the backend would send it to `POST /summarize-digest`.

| Field     | Meaning                                                                 |
| --------- | ----------------------------------------------------------------------- |
| `request` | The body of the request: the period, its figures, overdue issues, areas |
| `note`    | What the case is there to exercise                                      |

There is no expected text. The suite checks what code can check: that every number in the
digest was supplied (target: none invented), that every reference code was in the request,
that the three languages are present, the word limits, and whether the totals are stated.
The report prints every digest in full, because the rest needs a reader.

10 periods, 5 in each split. Among them: a quiet week (answered with fixed text, no model),
a first digest with no period before, a period after an empty one (a change from zero has no
percentage), figures in the thousands, issue titles in Arabic only, and one whose issue title
and area name carry text addressed to the model.

What this set is not:

- **Not real.** Every figure, title and area name was written by an AI assistant for this
  suite. No municipality's data is in it.
- **Not a measure of how well the digest reads.** Nobody fluent has rated the Arabic or the
  French. The checks say the digest is safe to show, not that it is good.
- **Small.** Five periods in a split show whether the checks work, not how often a model
  invents a number.

## `duplicate-pairs-v1.jsonl`

The duplicates suite (`pnpm eval:duplicates`): do two reports of one issue land close
together when each is turned into a vector? Each case is a pair of reports as the service
knows them after analysis.

| Field  | Meaning                                                                          |
| ------ | -------------------------------------------------------------------------------- |
| `same` | `true`: both reports are about one physical issue. `false`: two different ones   |
| `a`    | One report: `category`, `sceneDescription` (what the photos show), `description` |
| `b`    | The other report, same fields                                                    |
| `note` | What makes the pair easy or hard                                                 |

Both sides are embedded exactly as the service embeds an issue. The suite reports the cosine
similarity of each kind of pair, the area under the curve, the lowest threshold that is right
at least 95% of the time, and the highest threshold that keeps every "same" pair.

40 pairs, 20 in each split, half "same" and half "different" in each. The "same" pairs differ
in wording, angle and language (Arabic, Arabizi, French, English), and in four of them the
two analyses chose different categories. Most "different" pairs share a category, and a few
share a landmark, so that shared words alone do not settle them: the baseline without a model
scores 0.68 on the tuning split, where 0.5 is chance.

What this set is not:

- **Not made from photos.** The plan asked for 40 pairs of photos taken near each other. No
  such pairs exist yet, so the scene descriptions were written by hand in the style the
  vision model writes them. Real descriptions of two photos of one place will differ in ways
  these do not.
- **Not real.** Every report was written by an AI assistant for this suite, and so were the
  labels.
- **Small.** Ten "same" pairs in a split: one pair moves recall by ten points. It can show
  that a model is useless, not which of two good models is better.
- **Not about place or time.** Two reports of the same kind of problem on two streets can
  read alike. Distance and age are what the duplicate check adds on top (AI-13).

## Photo pairs for the duplicate check (no dataset yet)

`pnpm eval:duplicate-photos` is a first look at the second stage of the duplicate check, the
comparison of photos by a vision model (`POST /match-duplicate`). It has no dataset of its
own: there are no two real reports of one issue yet. It makes its pairs from the tuning split
of `classification-photos-v1.jsonl`:

- **same**: one photograph seen twice, as the whole frame a little darker and as a closer,
  brighter, slightly turned crop of its centre;
- **different**: two photographs of the same or a related category.

Both are the easiest pairs there can be. A real second report is taken from another angle on
another day, and two real potholes in one street share far more of their surroundings than two
photographs from different towns. The script shows that the prompt works and how long one
comparison takes. It measures nothing about real reports, and no threshold should be set from
it. What is needed instead: pairs of photos of one issue taken by different people, and pairs
of different issues of one kind in one street, from the pilot.

## Photo pairs for the check of a fix (no dataset yet)

`pnpm eval:resolution-photos` is a first look at `POST /verify-resolution`: do the photos taken
after the work show the reported problem fixed? The plan asks for real before/after pairs,
including pairs from two different places. There is no real photo of a repair next to a photo
of the problem yet, so the script tests the other half of the question with the tuning split of
`classification-photos-v1.jsonl`: three kinds of "proof" that must not be called resolved.

- **Same place, problem unchanged**: one photograph, framed and lit differently.
- **The same kind of problem somewhere else**: another photograph of the same category.
- **Some other place with no problem**: a photograph with no civic issue in it. In this set
  those are a room, a cake, a cat, a castle and a field path, so this is the easiest case,
  not a street that looks like the reported one.

It counts how often the answer is "resolved" or "partly_resolved", the costly mistake. It
cannot show whether a real fix is recognised: those two verdicts are never right for these
pairs. What is needed instead: photos of the same spot before and after a repair, some
half-done, from the pilot.

## The suggestions suite (`pnpm eval:suggestions`)

Is the category suggested from the text alone (`POST /suggest-category`) the right one, and is
it there in time for a form? It has no dataset of its own: it uses the text cases of
`classification-seed.jsonl`. A case that is not a civic issue expects no suggestion.

It counts three outcomes apart, because they cost differently: a wrong category (the form
misleads the resident), nothing suggested where a category was expected (the form only helps
less), and no answer. It also reports how many suggestions arrived within 2 s, the plan's
target for a form.

`pnpm eval:suggestions` runs the keyword rules, free. `--target openrouter --yes` runs the
model of `ai/.env`. The same limits as for the seed set apply: 13 short texts in the tuning
split, written for this project, each naming its problem plainly. Residents who type two
words, or mix three languages, are not in it.
