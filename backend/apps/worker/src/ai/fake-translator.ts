import { Injectable } from '@nestjs/common';
import type { Translator } from '@nit/shared';

/**
 * Development stand-in for the translation model: it translates nothing, so missing
 * languages stay missing (and the fallback language is shown) until the AI service
 * is connected. Never invents text a person could mistake for a translation.
 */
@Injectable()
export class FakeTranslator implements Translator {
  async translate(): Promise<{ [locale: string]: string | undefined }> {
    return {};
  }
}
