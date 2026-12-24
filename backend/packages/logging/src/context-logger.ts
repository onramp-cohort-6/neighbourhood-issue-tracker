import { ConsoleLogger } from '@nestjs/common';
import { currentLogContext } from './log-context.js';

/**
 * Nest's console logger, with the request and job ID on every line. Code keeps using
 * `new Logger(name)`; the IDs come from the surrounding `runWithLogContext`.
 *
 * Production writes one JSON object per line, for log tools to search by field.
 */
export class ContextLogger extends ConsoleLogger {
  protected override formatMessage(...args: Parameters<ConsoleLogger['formatMessage']>): string {
    const ids = Object.values(currentLogContext()).filter(Boolean);
    if (ids.length > 0) args[4] = `${args[4]}[${ids.join(' ')}] `;
    return super.formatMessage(...args);
  }

  protected override getJsonLogObject(
    ...args: Parameters<ConsoleLogger['getJsonLogObject']>
  ): ReturnType<ConsoleLogger['getJsonLogObject']> {
    return { ...super.getJsonLogObject(...args), ...currentLogContext() };
  }
}

export function createLogger(nodeEnv: string | undefined): ContextLogger {
  return new ContextLogger({ json: nodeEnv === 'production' });
}
