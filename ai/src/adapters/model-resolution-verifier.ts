import type { VerifyResolutionRequest, VerifyResolutionResponse } from '@nit/shared';
import { ProviderError } from '../ports/llm-provider.js';
import type { ResolutionVerifier } from '../ports/resolution-verifier.js';
import {
  VERIFY_RESOLUTION_SYSTEM,
  VERIFY_RESOLUTION_VERSION,
  resolutionSchema,
  verifyResolutionUserText,
} from '../prompts/verify-resolution.v1.js';
import { inTurn, Made, NO_MODEL, type ModelWork } from './model-work.js';
import { usablePhotos, type PhotoLoader } from './photo-loader.js';

/** Photos compared from each side. More would cost more and rarely say more. */
const PHOTOS_PER_SIDE = 2;

/** Nothing was looked at: the answer that sends a person to look. */
export const NOT_LOOKED_AT: VerifyResolutionResponse = { verdict: 'cannot_tell', confidence: 0 };

/**
 * The check of a fix with a vision model: one call that sees the photos from before
 * and the photos from after.
 *
 * When either side has no photo that can be used, the answer is "cannot_tell"
 * without asking the model: one side alone proves nothing. A model that fails is a
 * failure (502/503/504), never a verdict.
 */
export class ModelResolutionVerifier implements ResolutionVerifier {
  constructor(private readonly options: ModelWork & { loadPhotos: PhotoLoader }) {}

  async verifyResolution(request: VerifyResolutionRequest): Promise<VerifyResolutionResponse> {
    const made = new Made(VERIFY_RESOLUTION_VERSION);
    return { ...(await this.check(request, made)), meta: made.meta };
  }

  private check(
    request: VerifyResolutionRequest,
    made: Made,
  ): Promise<Omit<VerifyResolutionResponse, 'meta'>> {
    return inTurn(this.options, async (deadline) => {
      const { loadPhotos } = this.options;
      const [before, after] = await Promise.all([
        usablePhotos(loadPhotos, request.beforePhotoUrls, PHOTOS_PER_SIDE),
        usablePhotos(loadPhotos, request.afterPhotoUrls, PHOTOS_PER_SIDE),
      ]);
      if (!before || !after) return NOT_LOOKED_AT;

      const { value } = made.by(
        await this.options.llm.generate({
          task: 'verify-resolution',
          promptVersion: VERIFY_RESOLUTION_VERSION,
          system: VERIFY_RESOLUTION_SYSTEM,
          userText: verifyResolutionUserText(request, before.length, after.length),
          images: [...before, ...after],
          schemaName: 'resolution_check',
          schema: resolutionSchema,
          maxOutputTokens: this.options.maxOutputTokens,
          deadline,
        }),
      );
      // Checked again here: not every provider holds a model to the schema it was given.
      const checked = resolutionSchema.safeParse(value);
      if (!checked.success) {
        throw new ProviderError('bad_output', 'the check is not one of the five verdicts');
      }
      const { verdict, confidence } = checked.data;
      return { verdict, confidence: Math.min(1, Math.max(0, confidence)) };
    });
  }
}

/**
 * The check of a fix without a model (AI_PROVIDER=stub): nothing can look at a
 * photo, so the answer is always "cannot_tell", and never a guess from the words.
 */
export class NoModelResolutionVerifier implements ResolutionVerifier {
  async verifyResolution(): Promise<VerifyResolutionResponse> {
    return { ...NOT_LOOKED_AT, meta: NO_MODEL };
  }
}
