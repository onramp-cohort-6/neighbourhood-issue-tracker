import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './context-logger.js';
import { requestIdOf, runWithLogContext, withRequestId } from './log-context.js';

function capture() {
  const lines: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
}

describe('ContextLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Logger.overrideLogger(true);
  });

  it('puts the IDs on lines of any Logger, after awaits too, and never mixes requests', async () => {
    Logger.overrideLogger(createLogger('production'));
    const lines = capture();
    const handle = (requestId: string, ms: number) =>
      runWithLogContext({ requestId }, async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        new Logger('Service').log(`handled ${requestId}`);
      });
    await Promise.all([handle('req_a', 10), handle('req_b', 1)]);
    new Logger('Service').log('outside');

    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed.map(({ message, requestId, context }) => [message, requestId, context])).toEqual([
      ['handled req_b', 'req_b', 'Service'],
      ['handled req_a', 'req_a', 'Service'],
      ['outside', undefined, 'Service'],
    ]);
  });

  it('writes readable lines in development', () => {
    Logger.overrideLogger(createLogger('development'));
    const lines = capture();
    runWithLogContext({ requestId: 'req_a', jobId: '7' }, () => new Logger('Job').log('done'));
    expect(lines[0]).toContain('[req_a 7] ');
    expect(lines[0]).toContain('done');
  });
});

describe('withRequestId', () => {
  it('carries the request ID to a job, and adds nothing outside a request', () => {
    const data = { reportId: 'rep_1' };
    const inside = runWithLogContext({ requestId: 'req_a' }, () => withRequestId(data));
    expect(inside).toEqual({ reportId: 'rep_1', requestId: 'req_a' });
    expect(requestIdOf(inside)).toBe('req_a');
    expect(withRequestId(data)).toEqual(data);
    expect(requestIdOf({ requestId: 5 })).toBeUndefined();
    expect(requestIdOf(null)).toBeUndefined();
  });
});
