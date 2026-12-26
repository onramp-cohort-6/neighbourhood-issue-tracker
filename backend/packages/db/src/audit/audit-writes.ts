import { auditTargetTypeOf, type AuditAction } from '@nit/shared';
import type { MunicipalityDb } from '../client.js';
import { auditLog } from '../municipality/schema.js';

type Executor = Pick<MunicipalityDb, 'insert'>;

export interface NewAuditEntry {
  action: AuditAction;
  /** The staff account that made the change. */
  actorId: string;
  targetId: string;
  /** Codes and IDs only: never a password, a token or text for a reader. */
  data?: Record<string, unknown>;
}

/**
 * Appends to the municipality's audit log. Pass the transaction that makes the change,
 * so an entry exists exactly when its change does.
 */
export async function recordAudit(db: Executor, entries: readonly NewAuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await db.insert(auditLog).values(
    entries.map((entry) => ({
      action: entry.action,
      actorId: entry.actorId,
      targetType: auditTargetTypeOf(entry.action),
      targetId: entry.targetId,
      data: entry.data ?? {},
    })),
  );
}
