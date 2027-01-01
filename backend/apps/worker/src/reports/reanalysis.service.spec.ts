import { JOB_PAYLOADS, JOB_SCHEDULES, QUEUES } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { failureKind } from './reanalysis.service.js';

describe('whose failure it is, when the AI could not analyse again', () => {
  it.each([
    'TypeError ECONNREFUSED',
    'TypeError',
    'status 401',
    'status 429 BUDGET_REACHED',
    'status 429',
    'status 503 BUSY',
    'status 503 PROVIDER_UNAVAILABLE',
  ])('"%s" is the service: the run stops and no try is counted', (reason) => {
    expect(failureKind(reason)).toBe('service');
  });

  // Either the service hangs or this report is slow: it cannot be told apart, so the
  // try is counted (the report cannot hold the queue for ever) and the run stops (a
  // hanging service is not asked ten times).
  it.each(['TimeoutError', 'timed out after 20000 ms', 'status 504 PROVIDER_TIMEOUT'])(
    '"%s" is counted, and the run stops',
    (reason) => {
      expect(failureKind(reason)).toBe('slow');
    },
  );

  it.each([
    'status 422 PHOTO_UNUSABLE',
    'status 503 PHOTO_UNREACHABLE',
    'status 502 BAD_MODEL_OUTPUT',
    'status 400 VALIDATION_FAILED',
    'status 500',
    'status 503',
    'answer does not match the contract',
    'threw',
  ])('"%s" is about that report: a try is counted and the run goes on', (reason) => {
    expect(failureKind(reason)).toBe('own');
  });
});

describe('the job that analyses again', () => {
  it('is a payload of the report queue, run every hour', () => {
    const payload = { reanalyse: true };
    expect(JOB_PAYLOADS[QUEUES.reportProcessing].safeParse(payload).success).toBe(true);
    expect(JOB_SCHEDULES.reanalysisSweep).toMatchObject({
      queue: QUEUES.reportProcessing,
      everyMs: 3600_000,
      data: payload,
    });
  });
});
