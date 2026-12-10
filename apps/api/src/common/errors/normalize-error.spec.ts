import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { TenantNotFoundError } from '@nit/db';
import { describe, expect, it } from 'vitest';
import { AppError } from './app-error.js';
import { normalizeError } from './normalize-error.js';

describe('normalizeError', () => {
  it('keeps the code, status and details of an AppError', () => {
    const error = new AppError('RATE_LIMITED', 'Daily limit reached', { dailyLimit: 10 });

    expect(normalizeError(error)).toEqual({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Daily limit reached',
      details: { dailyLimit: 10 },
    });
  });

  it('maps framework 404s to NOT_FOUND', () => {
    expect(normalizeError(new NotFoundException('Cannot GET /v1/nope'))).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('maps an unknown municipality to NOT_FOUND', () => {
    expect(normalizeError(new TenantNotFoundError('mun_x'))).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('never leaks the message of an unexpected error', () => {
    const result = normalizeError(new Error('password authentication failed for user "nit"'));

    expect(result).toEqual({ status: 500, code: 'INTERNAL', message: 'Something went wrong' });
  });

  it('hides the message of framework 5xx errors too', () => {
    expect(normalizeError(new BadGatewayException('upstream 10.0.0.4 refused'))).toEqual({
      status: 502,
      code: 'INTERNAL',
      message: 'Something went wrong',
    });
  });
});
