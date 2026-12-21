import type {
  SummarizeDigestRequest,
  SummarizeDigestResponse,
} from '../contract/summarize-digest.js';

/**
 * WHO WRITES THE WEEKLY DIGEST
 *
 * The route knows only this interface, so the model-backed writer and the one that
 * fills a fixed template are interchangeable, and a test can put anything behind it.
 */
export interface DigestWriter {
  summarizeDigest(request: SummarizeDigestRequest): Promise<SummarizeDigestResponse>;
}
