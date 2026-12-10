import { latLngSchema } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { AppError } from '../errors/app-error.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(latLngSchema);

  it('returns the parsed value, coercing query strings to numbers', () => {
    expect(pipe.transform({ lat: '33.98', lng: '35.63' })).toEqual({ lat: 33.98, lng: 35.63 });
  });

  it('throws VALIDATION_FAILED naming each bad field', () => {
    let thrown: unknown;
    try {
      pipe.transform({ lat: '120', lng: 'abc' });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppError);
    const error = thrown as AppError;
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.status).toBe(400);
    const fields = error.details?.fields as { path: string }[];
    expect(fields.map((field) => field.path)).toEqual(['lat', 'lng']);
  });
});
