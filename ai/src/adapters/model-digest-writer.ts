import {
  CORE_LOCALES,
  type SummarizeDigestRequest,
  type SummarizeDigestResponse,
} from '@nit/shared';
import { allowedNumbers, isQuietPeriod, quietDigest } from '../domain/digest-figures.js';
import { ungroundedNumbers } from '../domain/number-grounding.js';
import type { DigestWriter } from '../ports/digest-writer.js';
import { ProviderError } from '../ports/llm-provider.js';
import {
  SUMMARIZE_DIGEST_SYSTEM,
  SUMMARIZE_DIGEST_VERSION,
  digestSchema,
  summarizeDigestUserText,
} from '../prompts/summarize-digest.v1.js';
import { inTurn, Made, type ModelWork } from './model-work.js';

const MAX_HIGHLIGHTS = 4;

/**
 * Writes the weekly digest with a model, and checks what the model wrote.
 *
 * The model chooses what to say. Two things it must not decide are settled here:
 * every number in the text has to be one that was sent or derived from those in
 * code, and every reference code has to be one of the issues that were sent. A text
 * with a number of its own is refused whole: a digest with one invented figure is
 * worse than no digest, because nobody can tell which figure it is.
 */
export class ModelDigestWriter implements DigestWriter {
  constructor(
    private readonly options: ModelWork & {
      /** Told how many numbers were refused, never which or in what text. */
      onUngrounded?: (count: number) => void;
    },
  ) {}

  async summarizeDigest(request: SummarizeDigestRequest): Promise<SummarizeDigestResponse> {
    // Nothing happened: there is nothing for a model to choose or to get wrong.
    const made = new Made(SUMMARIZE_DIGEST_VERSION);
    if (isQuietPeriod(request)) return { ...quietDigest(), meta: made.meta };

    const { value } = await inTurn(this.options, async (deadline) =>
      made.by(
        await this.options.llm.generate({
          task: 'summarize-digest',
          promptVersion: SUMMARIZE_DIGEST_VERSION,
          system: SUMMARIZE_DIGEST_SYSTEM,
          userText: summarizeDigestUserText(request),
          schemaName: 'weekly_digest',
          schema: digestSchema,
          maxOutputTokens: this.options.maxOutputTokens,
          deadline,
        }),
      ),
    );

    const known = new Set(request.overdueIssues.map((issue) => issue.refCode));
    const digest = {
      headline: written(value.headline),
      summary: written(value.summary),
      highlights: value.highlights
        .map((highlight) => ({
          text: written(highlight.text),
          // A code that was not sent points at nothing, or at another municipality's issue.
          refCodes: [...new Set(highlight.refCodes.filter((code) => known.has(code)))],
        }))
        .filter((highlight) => Object.keys(highlight.text).length > 0)
        .slice(0, MAX_HIGHLIGHTS),
    };
    if (Object.keys(digest.headline).length === 0 || Object.keys(digest.summary).length === 0) {
      throw new ProviderError('bad_output', 'the digest has no headline or no summary');
    }

    const allowed = allowedNumbers(request);
    const texts = [digest.headline, digest.summary, ...digest.highlights.map((item) => item.text)];
    const invented = texts.flatMap((text) =>
      Object.values(text).flatMap((sentence) => ungroundedNumbers(sentence, allowed, [...known])),
    );
    if (invented.length > 0) {
      this.options.onUngrounded?.(invented.length);
      throw new ProviderError('bad_output', 'the digest contains a number that was not supplied');
    }
    return { ...digest, meta: made.meta };
  }
}

/** The languages that have text, trimmed. */
function written(text: Record<string, string>): SummarizeDigestResponse['headline'] {
  const kept: SummarizeDigestResponse['headline'] = {};
  for (const locale of CORE_LOCALES) {
    const trimmed = text[locale]?.trim();
    if (trimmed) kept[locale] = trimmed;
  }
  return kept;
}
