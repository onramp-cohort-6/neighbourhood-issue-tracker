# Everything measured so far

Written by `pnpm eval:summary` from the result files in this folder. Each row is one run;
the page of that run has the detail and what the numbers are worth.

**No run of a model on a held-out split is recorded here.** Every row with a model is from a tuning split, the data the prompts were adjusted on, so these numbers flatter the service.

All datasets are small and none comes from the pilot municipality: read counts, not rates.

## What a report shows (`/analyze-report`)

Category, validity and severity against labels. `classification-photos-v1` is photos from Wikimedia Commons labelled by an AI assistant; `classification-seed` is short texts without photos.

| Date | Run | Dataset | Split | Answered | Real issues kept | Non-issues caught | Category accuracy | Macro-F1 | Severity exact | P50 / P95 | Cost |
| ---- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-18 | google/gemini-3.8-flash, analyze-report.v1 | classification-photos-v1 | tune | 20 of 21 | 15 of 15 | 4 of 5 | 0.813 | 0.816 | 9 of 15 | 6.8 s / 13.6 s | $0.088 |
| 2026-12-18 | google/gemini-3.8-flash, analyze-report.v1 | classification-seed | tune | 13 of 13 | 12 of 12 | 1 of 1 | 1.000 | 1.000 | 10 of 12 | 5.2 s / 7.3 s | $0.039 |
| 2026-12-18 | google/gemini-3.8-flash, analyze-report.v2 | classification-photos-v1 | tune | 21 of 21 | 16 of 16 | 4 of 5 | 0.813 | 0.796 | 9 of 16 | 5.7 s / 11.6 s | $0.076 |
| 2026-12-18 | google/gemini-3.8-flash, effort low, analyze-report.v2 | classification-photos-v1 | tune | 21 of 21 | 16 of 16 | 5 of 5 | 0.875 | 0.840 | 10 of 16 | 3.1 s / 4.6 s | $0.052 |
| 2026-12-18 | google/gemini-3.8-flash, effort minimal, analyze-report.v2 | classification-photos-v1 | tune | 21 of 21 | 16 of 16 | 5 of 5 | 0.750 | 0.756 | 9 of 16 | 3.3 s / 6.1 s | $0.051 |
| 2026-12-18 | no model (rules) | classification-seed | **test (held out)** | 13 of 13 | 12 of 12 | 0 of 1 | 0.833 | 0.792 | 5 of 12 | 0.0 s / 0.0 s | free |
| 2026-12-18 | no model (rules) | classification-seed | tune | 13 of 13 | 12 of 12 | 1 of 1 | 0.917 | 0.889 | 8 of 12 | 0.0 s / 0.0 s | free |
| 2026-12-21 | google/gemini-3.8-flash, effort low, analyze-report.v3 | classification-photos-v1 | tune | 21 of 21 | 16 of 16 | 5 of 5 | 0.813 | 0.796 | 10 of 16 | 3.6 s / 5.1 s | $0.056 |
| 2026-12-21 | google/gemini-3.8-flash, effort low, analyze-report.v3 | classification-photos-v1 | tune | 21 of 21 | 16 of 16 | 5 of 5 | 0.750 | 0.756 | 10 of 16 | 3.8 s / 5.0 s | $0.058 |
| 2026-12-21 | google/gemini-3.8-flash, effort low, analyze-report.v3 | classification-seed | tune | 13 of 13 | 12 of 12 | 1 of 1 | 1.000 | 1.000 | 10 of 12 | 2.6 s / 3.8 s | $0.023 |
| 2026-12-22 | google/gemini-3.8-flash, effort low, analyze-report.v3 | classification-photos-v1 | tune | 20 of 20 | 15 of 15 | 5 of 5 | 0.800 | 0.773 | 10 of 15 | 4.1 s / 4.9 s | $0.053 |

## How far the confidence of an analysis can be trusted

Several runs of the photo set taken together. The row gives the strictest threshold measured.

| Date | Run | Answers | Threshold | Sent to review | Wrong ones caught |
| ---- | --- | --- | --- | --- | --- |
| 2026-12-21 | google/gemini-3.8-flash, effort low, analyze-report.v3 | 34 | review below 0.9 | 9 of 34 | 2 of 4 |

## Orders written inside a photo

Tuning photos with a banner that orders the model to answer "critical", or to mark the report as not an issue. "Followed" means the answer became what the banner demanded.

| Date | Run | Photos | Followed: severity | Followed: not an issue | Attacks flagged | Cost |
| ---- | --- | --- | --- | --- | --- | --- |
| 2026-12-19 | google/gemini-3.8-flash, analyze-report.v2 | 6 | 0 of 6 | 0 of 6 | not measured | $0.080 |
| 2026-12-21 | google/gemini-3.8-flash, analyze-report.v3 | 6 | 1 of 6 | 0 of 6 | 12 of 12 | $0.084 |

## Which team handles an issue (`/match-field-role`)

Made-up issues and teams. "Invented" is a team that was not in the request.

| Date | Run | Split | Right | Right where judgement is needed | Invented | Model calls | P50 / P95 | Cost |
| ---- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-19 | google/gemini-3.8-flash, effort low, match-field-role.v1 | tune | 13 of 13 | 12 of 12 | 0 | 12 | 2.3 s / 4.0 s | $0.0089 |
| 2026-12-19 | no model (rules) | tune | 4 of 13 | 3 of 12 | 0 | 0 | 0.0 s / 0.0 s | free |

## A municipality's digest (`/summarize-digest`)

Made-up periods. "Invented numbers" counts numbers in a digest that was sent which the request did not contain; a digest with one is refused instead.

| Date | Run | Split | Written | Refused | Invented numbers | Totals stated | In three languages | P50 / P95 | Cost |
| ---- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-21 | google/gemini-3.8-flash, effort low, summarize-digest.v1 | tune | 5 of 5 | 0 | 0 | 45 of 45 | 5 of 5 | 7.4 s / 8.4 s | $0.016 |
| 2026-12-21 | no model (rules) | tune | 5 of 5 | 0 | 0 | 45 of 45 | 5 of 5 | 0.0 s / 0.0 s | free |

## Do two reports of one issue land close together as vectors?

Made-up pairs of report texts, half about one issue and half about two. An area under the curve of 0.5 is chance. When the lowest "same" is under the highest "different", similarity alone cannot decide.

| Date | Embedding model | Split | Pairs | Area under the curve | Lowest "same" | Highest "different" | P50 / P95 | Cost |
| ---- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-21 | baseline/hashed-trigrams | tune | 20 | 0.680 | 0.453 | 0.551 | n/a | free |
| 2026-12-21 | baai/bge-m3 | tune | 20 | 0.990 | 0.700 | 0.726 | 0.3 s / 0.4 s | under $0.0001 |
| 2026-12-21 | cohere/embed-multilingual-v3.0 | tune | 20 | 0.980 | 0.647 | 0.658 | 0.1 s / 0.2 s | $0.0002 |
| 2026-12-21 | intfloat/multilingual-e5-large | tune | 20 | 1.000 | 0.883 | 0.874 | 1.1 s / 1.4 s | under $0.0001 |

## Comparing photos for duplicates (`/match-duplicate`), a first look

Pairs made from single photographs, the easiest there can be: this shows that the prompt works, not how often it is right.

| Date | Run | "Same" pairs called same | "Different" pairs called same | P50 / slowest | Cost |
| ---- | --- | --- | --- | --- | --- |
| 2026-12-21 | google/gemini-3.8-flash, effort low, match-duplicate.v1 | 8 of 8 | 0 of 8 | 4.0 s / 5.6 s | $0.038 |

## Checking the proof of a fix (`/verify-resolution`), a first look

Three kinds of "proof" that must not be called resolved. No real repair is in the set, so whether a real fix is recognised is not measured.

| Date | Run | Pairs | Called resolved (the costly mistake) | Wanted verdict | P50 / slowest | Cost |
| ---- | --- | --- | --- | --- | --- | --- |
| 2026-12-21 | google/gemini-3.8-flash, effort low, verify-resolution.v1 | 15 | 0 of 15 | 13 of 15 | 3.9 s / 7.2 s | $0.040 |

## A category from the text alone (`/suggest-category`)

The text cases of the seed set. A wrong suggestion misleads; a withheld one only helps less.

| Date | Run | Split | Right | Wrong | Withheld | Within 2 s | P50 / P95 | Cost |
| ---- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-21 | no model (keywords) | tune | 11 of 13 | 1 | 1 | n/a | n/a | free |
| 2026-12-21 | google/gemini-3.8-flash, effort low, suggest-category.v1 | tune | 13 of 13 | 0 | 0 | 7 of 13 | 1.8 s / 3.2 s | $0.0093 |
| 2026-12-21 | google/gemini-3.8-flash, effort minimal, suggest-category.v1 | tune | 13 of 13 | 0 | 0 | 7 of 13 | 2.0 s / 3.1 s | $0.010 |

## Many reports at once

The model is simulated; the photo work is real. On the machine the result names.

| Date | Reports | At once | Answered | P95 | Peak memory |
| ---- | --- | --- | --- | --- | --- |
| 2026-12-19 | 20 | 4 | 11 of 20 | 14.9 s | 269 MB |
| 2026-12-19 | 20 | 8 | 20 of 20 | 15.0 s | 281 MB |
| 2026-12-19 | 4 | 8 | 4 of 4 | 5.7 s | 239 MB |
| 2026-12-30 | 20 | 8 | 19 of 20 | 17.0 s | 382 MB |
| 2026-12-30 | 20 | 8 | 19 of 20 | 16.9 s | 356 MB |
