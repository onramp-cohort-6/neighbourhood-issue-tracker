import type {
  VerifyResolutionRequest,
  VerifyResolutionResponse,
} from '../contract/verify-resolution.js';

/**
 * WHO LOOKS AT THE PROOF OF A FIX
 *
 * The route knows only this interface. Behind it is either a vision model that
 * compares the photos from before and after, or nothing that can look, which
 * answers "cannot_tell" every time.
 */
export interface ResolutionVerifier {
  verifyResolution(request: VerifyResolutionRequest): Promise<VerifyResolutionResponse>;
}
