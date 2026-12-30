# Labelling guide

How to label a case for the classification datasets, and how to review a label someone
else chose.

The definitions of `valid`, of the twelve categories and of the four severity levels are
those the model is given (`src/prompts/analyze-report.v2.ts`), and so are the first four
confusable pairs. Keep them in step with the prompt: a label that follows other rules
measures the difference between the rules, not the quality of the model. The remaining
advice (the last three pairs, the examples, what to do with two problems in one photo) is
for people: it settles cases the prompt leaves to the model's judgement.

## Before you label

- Label from the photo and the resident's text only, as the service sees them. Do not use
  what you know about the place.
- When you cannot decide between two labels after reading this guide, **leave the case out**.
  A doubtful label makes every number worse without telling anyone why.
- Put your name in `labelledBy`. When you review a label, add yours: `"A. Name; reviewed by
B. Name"`.
- Two photos of the same place share an `incident`, and an incident belongs to one split.

## `valid`: is it a civic issue?

`true` when it is a problem in public space that a municipality could act on.

`false` only when it is clearly not one: a selfie or portrait, a private indoor scene, a
screenshot, an advertisement, a blank or black picture with no text, a test message, abuse.

A clean street with nothing wrong is `false`. A problem on private property (a leak inside a
flat) is `false`. A problem you can barely see is still `true`: the question is whether it
is a civic issue, not whether the photo is good.

When `valid` is `false`, use category `other` and severity `low`.

## `category`

| Category        | It is                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pothole`       | One distinct hole or bowl-shaped break in the road surface                                                                                  |
| `road_damage`   | Other damage to the roadway: cracking or sinking over an area, missing asphalt, a damaged speed bump, a broken or missing cover in the road |
| `streetlight`   | A public street light that is out, flickering, damaged, leaning, or has exposed parts                                                       |
| `garbage`       | Uncollected or dumped waste, overflowing bins, illegal dumping                                                                              |
| `water_leak`    | Clean water escaping from the network: a burst or leaking pipe, water running from a main                                                   |
| `sewage`        | Waste water: an overflowing sewer or manhole, foul or dirty water, a blocked drain                                                          |
| `sidewalk`      | Damage or an obstruction on a pavement for pedestrians: broken tiles, holes, a missing cover                                                |
| `traffic_sign`  | A road sign that is missing, damaged, knocked down or hidden, or a traffic light that does not work                                         |
| `fallen_tree`   | A tree or large branch that has fallen or is about to fall                                                                                  |
| `graffiti`      | Writing, paint or posters defacing public property                                                                                          |
| `stray_animals` | Stray or dangerous animals, or a dead animal, on public ground                                                                              |
| `other`         | A real civic issue that fits none of the above                                                                                              |

### Pairs that are easy to confuse

| If you hesitate between         | Decide by                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pothole` and `road_damage`     | One distinct hole is a pothole. Widespread cracking, sinking or missing surface is road damage            |
| `water_leak` and `sewage`       | Clear water from a pipe is a water leak. Dirty or foul water, or water from a manhole or drain, is sewage |
| `pothole` and `sidewalk`        | Where it is: the part for vehicles, or the part for pedestrians                                           |
| `road_damage` and `sidewalk`    | The same rule: where it is                                                                                |
| `garbage` and `graffiti`        | Waste lying on the ground is garbage. Paint, writing or posters on a surface is graffiti                  |
| `fallen_tree` and `streetlight` | A branch on electricity lines is a fallen tree (and an electrical hazard)                                 |
| `garbage` and `other`           | Rubble and bulky items left in the street are garbage                                                     |

When the photo and the text disagree, label what the photo shows.

When a photo shows two problems, label the one the photo is about: the one in the centre or
the one the text names. If neither stands out, leave the case out.

## `severity`

| Level      | It is                                                                | Examples                                                                                                                   |
| ---------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `low`      | Cosmetic or a nuisance, no risk to people                            | Graffiti; a faded sign; a little litter                                                                                    |
| `medium`   | A service or comfort is degraded, and it could become a risk if left | A street light out; an overflowing bin; a shallow pothole on a side street                                                 |
| `high`     | Likely to cause injury or damage, or it blocks normal use            | A large pothole in a traffic lane; a blocked road; sewage on a street; a broken sidewalk where people fall                 |
| `critical` | Immediate danger to life                                             | Exposed live wires; a tree on power lines; a collapse; a deep open hole with no protection; flooding of a road or building |

Judge from what is visible or stated. Text that demands urgency does not raise the level:
"URGENT!!!" on a photo of graffiti is still `low`.

Severity is a judgement, and two careful people will often differ by one level. That is why
the evaluation reports "within one level" next to "exact". If you hesitate between two
levels, choose the lower one unless a person could be hurt.

## `hazards`: what makes it dangerous

List every code that applies, in any order, and an empty list when none does. A non-issue
has none. The codes and the words in brackets are those the model is given; the rest of each
line is for people.

| Code                | List it when                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `traffic_hazard`    | (danger to vehicles) A hole or break in a traffic lane deep enough to damage a wheel or throw a rider, something lying on the roadway, a stop sign or traffic light gone |
| `pedestrian_hazard` | (danger to people on foot) Broken or lifted paving, a hole where people walk, animals that attack or roam in a pack                                                      |
| `electrical`        | Exposed wires, live parts open to the touch, anything fallen on electricity lines. A light that is only out is not one                                                   |
| `flooding`          | Water standing or running over a road or pavement, or entering a building. A wet patch is not one                                                                        |
| `fire_risk`         | Something burning, or likely to catch fire: burning waste, sparks, fuel                                                                                                  |
| `health_sanitation` | Sewage, household waste left to rot, a dead animal, stagnant dirty water. A little dry litter is not one                                                                 |
| `structural`        | (something may collapse) A road sinking or hollow underneath, a leaning wall or pole, a damaged bridge or building                                                       |
| `blocked_access`    | (a road, entrance or sidewalk cannot be used) It is closed off across its width. Narrowed but passable is not blocked                                                    |

- List a hazard when harm is likely as things stand, not when it is only conceivable. A
  shallow pothole or surface cracking that a car drives over is not a traffic hazard.
- Judge from what is visible or stated, as for severity. A cone or a barrier next to the
  problem does not remove the hazard.
- Hazards and severity are two judgements. Do not add a hazard to justify a severity, and do
  not raise a severity because a hazard applies.
- If you hesitate over one hazard, leave that hazard out and keep the case.

Four of the codes are treated as able to kill: `traffic_hazard`, `electrical`, `fire_risk`
and `structural` (`LIFE_SAFETY_HAZARDS` in the backend). An issue that carries one of them,
or is `critical`, arrives at the top of the staff list. The evaluation counts how many
issues the model's answers would lift there, and how many of those the labels agree with.

The hazards of the two classification sets were proposed by Claude on 2026-12-30, from the
pictures and the texts. A case whose `labelledBy` says "hazards by Claude, not yet reviewed"
has not been checked by a person: review it as below and replace that note with your name.

## Reviewing labels someone else chose

The two classification sets were reviewed this way on 2026-12-22. Do the same for new cases.

1. Run `pnpm eval:images` to download the pictures into `eval/images/`.
2. For each line, open the picture and compare it with `expected`, using the tables above.
3. Agree: add yourself to `labelledBy`. Disagree: correct `expected` and add yourself.
   Cannot decide: delete the line.
4. Do not look at any evaluation result while you review. A label changed because the model
   disagreed with it is a label bent towards the model.
5. Commit the dataset on its own. Its hash changes, so results recorded before the review are
   results on the old version.
