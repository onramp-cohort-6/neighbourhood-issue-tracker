import type { MatchDuplicateRequest, MatchDuplicateResponse } from '@nit/shared';
import type { DuplicateCandidate } from '../ports/duplicate-matcher.js';
import { rankCandidates, type RankingOptions } from '../domain/duplicate-score.js';
import type { DuplicateMatcher } from '../ports/duplicate-matcher.js';
import { ProviderError } from '../ports/llm-provider.js';
import {
  MATCH_DUPLICATE_SYSTEM,
  MATCH_DUPLICATE_VERSION,
  comparisonSchema,
  matchDuplicateUserText,
} from '../prompts/match-duplicate.v1.js';
import { inTurn, Made, type ModelWork } from './model-work.js';
import { usablePhotos, type PhotoLoader } from './photo-loader.js';
import { noCandidateLeft } from './rule-duplicate-matcher.js';

/** Photos compared from each report. More would cost more and rarely say more. */
const PHOTOS_PER_REPORT = 2;
/** How many candidates are looked at, most likely first. */
const MAX_COMPARISONS = 2;
/** A second comparison starts only with this much time left: one took 4 to 6 s. */
const MIN_TIME_FOR_ANOTHER_MS = 7000;

type Compared = Pick<MatchDuplicateResponse, 'verdict' | 'confidence'>;
/** The answer before the note on what produced it. */
type Decided = Omit<MatchDuplicateResponse, 'meta'>;

/**
 * The duplicate check with a vision model.
 *
 * Stage 1 (rules, no model) rules out the candidates that cannot be the reported
 * issue and orders the rest. Stage 2 compares the photos of the new report with
 * those of the most likely candidate, and of the next one when the first is
 * something else and time allows. "same" is only ever the model's answer after it
 * was shown the photos of both.
 *
 * What it does not do: look at a third candidate. When two were compared and
 * neither matched, the answer is "different" although others were still possible.
 * That errs towards a second issue for one problem, never towards hiding one.
 */
export class ModelDuplicateMatcher implements DuplicateMatcher {
  constructor(private readonly options: ModelWork & RankingOptions & { loadPhotos: PhotoLoader }) {}

  async matchDuplicate(request: MatchDuplicateRequest): Promise<MatchDuplicateResponse> {
    const made = new Made(MATCH_DUPLICATE_VERSION);
    return { ...(await this.decide(request, made)), meta: made.meta };
  }

  private async decide(request: MatchDuplicateRequest, made: Made): Promise<Decided> {
    const { ranked } = rankCandidates(request.report.category, request.candidates, {
      similarityFloor: this.options.similarityFloor,
    });
    const [best] = ranked;
    // Nothing near that could be this issue: no photo is downloaded, no model asked.
    if (!best) return noCandidateLeft(request);

    return inTurn(this.options, async (deadline) => {
      const ofReport = await this.photos(request.report.photoUrls);
      // Without the new report's photos nothing can be compared: a person decides.
      if (!ofReport) return { verdict: 'unsure', issueId: best.candidate.issueId, confidence: 0 };

      let unsure: Decided | null = null;
      let leastSure = 1;
      for (const { candidate } of ranked.slice(0, MAX_COMPARISONS)) {
        const compared = await this.compare(request.report, candidate, ofReport, deadline, made);
        if (compared.verdict === 'same') return { ...compared, issueId: candidate.issueId };
        if (compared.verdict === 'unsure') unsure ??= { ...compared, issueId: candidate.issueId };
        leastSure = Math.min(leastSure, compared.confidence);
        if (deadline - Date.now() < MIN_TIME_FOR_ANOTHER_MS) break;
      }
      // "different" is as sure as the least sure of the comparisons behind it.
      return unsure ?? { verdict: 'different', issueId: null, confidence: leastSure };
    });
  }

  /** The first photos of a report, or null when none of them can be used. */
  private photos(urls: readonly string[]): Promise<Buffer[] | null> {
    return usablePhotos(this.options.loadPhotos, urls, PHOTOS_PER_REPORT);
  }

  private async compare(
    report: MatchDuplicateRequest['report'],
    candidate: DuplicateCandidate,
    ofReport: readonly Buffer[],
    deadline: number,
    made: Made,
  ): Promise<Compared> {
    const ofCandidate = await this.photos(candidate.photoUrls);
    if (!ofCandidate) return { verdict: 'unsure', confidence: 0 };
    const { value } = made.by(
      await this.options.llm.generate({
        task: 'match-duplicate',
        promptVersion: MATCH_DUPLICATE_VERSION,
        system: MATCH_DUPLICATE_SYSTEM,
        userText: matchDuplicateUserText(report, candidate, ofReport.length, ofCandidate.length),
        images: [...ofReport, ...ofCandidate],
        schemaName: 'duplicate_comparison',
        schema: comparisonSchema,
        maxOutputTokens: this.options.maxOutputTokens,
        deadline,
      }),
    );
    // Checked again here: not every provider holds a model to the schema it was given,
    // and a verdict that is none of the three must not pass as "different".
    const compared = comparisonSchema.safeParse(value);
    if (!compared.success) {
      throw new ProviderError('bad_output', 'the comparison is not one of the three verdicts');
    }
    const { verdict, confidence } = compared.data;
    return { verdict, confidence: Math.min(1, Math.max(0, confidence)) };
  }
}
