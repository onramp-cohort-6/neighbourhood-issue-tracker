import type {
  SummarizeDigestRequest,
  SummarizeDigestResponse,
} from '../contract/summarize-digest.js';
import { templateDigest } from '../domain/digest-figures.js';
import type { DigestWriter } from '../ports/digest-writer.js';

/**
 * Writes the digest from a fixed template, with no model: what the service answers
 * when AI_PROVIDER is the stub. Labels and figures only, so it cannot say anything
 * that was not sent.
 */
export class TemplateDigestWriter implements DigestWriter {
  async summarizeDigest(request: SummarizeDigestRequest): Promise<SummarizeDigestResponse> {
    return templateDigest(request);
  }
}
