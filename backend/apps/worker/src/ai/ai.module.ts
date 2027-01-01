import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { AiLinkCheck } from './ai-link-check.js';
import { CIVIC_AI, FakeCivicAI } from './fake-civic-ai.js';
import { FakeTranslator } from './fake-translator.js';
import { HttpCivicAI } from './http-civic-ai.js';

export const TRANSLATOR = Symbol('TRANSLATOR');

/**
 * Chooses the AI: the AI service when `CIVIC_AI_URL` is set, otherwise the fakes.
 * Nothing else in the worker knows which one it got. `AiLinkCheck` says at start which
 * one it is and whether the service answers.
 */
@Global()
@Module({
  providers: [
    HttpCivicAI,
    AiLinkCheck,
    {
      provide: CIVIC_AI,
      inject: [ENV, HttpCivicAI],
      useFactory: (env: Env, http: HttpCivicAI) => (env.CIVIC_AI_URL ? http : new FakeCivicAI()),
    },
    {
      provide: TRANSLATOR,
      inject: [ENV, HttpCivicAI],
      useFactory: (env: Env, http: HttpCivicAI) => (env.CIVIC_AI_URL ? http : new FakeTranslator()),
    },
  ],
  exports: [CIVIC_AI, TRANSLATOR],
})
export class AiModule {}
