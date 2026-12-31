import { CORE_LOCALES } from '@nit/shared';
import { z } from 'zod';
import { HAZARDS } from '../domain/hazards.js';

/**
 * WHAT /analyze-report ANSWERS BEYOND CONTRACT v1
 *
 * Optional fields of the answer. The backend's contract names them too and checks each
 * leniently: one it cannot use is dropped, and the analysis stays.
 *
 * Every field is optional, and none of them can cost the answer itself: when one is
 * malformed, the route sends the contract's own fields without the extras.
 *
 * In the contract (backend/packages/shared/src/ai-contract.ts) since the backend
 * started to read them:
 *
 *   hazards          for the priority score
 *   detectedLocale   the language the resident really wrote in, when it is not `locale`
 *   sceneDescription for the duplicate check, which compares two of them
 *   instructionsInInput  the report tries to give the model orders: worth a person's look
 *   embedding        for the duplicate search: the issue as a vector, with the model's name
 *   meta             for the issue's history: what produced this analysis
 */
export const analysisExtrasSchema = z.object({
  hazards: z.array(z.enum(HAZARDS)).optional(),
  detectedLocale: z.enum(CORE_LOCALES).optional(),
  sceneDescription: z.string().trim().min(1).max(600).optional(),
  instructionsInInput: z.boolean().optional(),
  embedding: z
    .object({
      model: z.string().min(1).max(200),
      dimensions: z.number().int().min(1).max(8192),
      vector: z.array(z.number()).min(1).max(8192),
    })
    .refine((embedding) => embedding.vector.length === embedding.dimensions, {
      message: 'the vector does not have the length it states',
    })
    .optional(),
  meta: z
    .object({
      model: z.string().min(1).max(200),
      promptVersion: z.string().min(1).max(100),
      latencyMs: z.number().int().min(0),
    })
    .optional(),
});
export type AnalysisExtras = z.infer<typeof analysisExtrasSchema>;
