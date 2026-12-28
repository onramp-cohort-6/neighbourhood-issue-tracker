import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  auditLogPageSchema,
  auditLogQuerySchema,
  type AuditLogPage,
  type AuditLogQuery,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuditService } from './audit.service.js';

@ApiTags('staff: audit log')
@Controller('staff')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get('audit-log')
  @ApiDoc({
    summary: 'Who changed what, and when',
    description:
      'Every change staff made in the municipality, newest first: status changes, assignments, corrected categories, merged and transferred issues, invited and updated staff, new setup links, changes to field roles, and each staff member’s own sign-ins and password changes. Entries are never edited or removed. An issue that was transferred away keeps its entry here, although the issue itself is gone.',
    whenToUse:
      'On the audit screen. With `targetId`, to show everything staff did to one issue or one staff member; with `actorId`, everything one person did.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    query: auditLogQuerySchema,
    response: {
      description: 'One page of entries, newest first.',
      schema: auditLogPageSchema,
      example: {
        items: [
          {
            id: 42,
            action: 'issue.status_changed',
            actor: { id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8e', displayName: 'Roads Officer' },
            target: { type: 'issue', id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8c' },
            data: { refCode: 'DEMO-7K2M4', fromStatus: 'reported', toStatus: 'acknowledged' },
            at: '2026-12-11T09:00:00.000Z',
          },
          {
            id: 41,
            action: 'staff.updated',
            actor: { id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b', displayName: 'Demo Manager' },
            target: { type: 'staff', id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8e' },
            data: { changed: ['role'], role: 'viewer', active: true },
            at: '2026-12-11T08:40:00.000Z',
          },
        ],
        nextCursor: null,
      },
    },
    notes: [
      '`staff.signed_in`: signed in with email and password. `staff.password_set`: chose a password through a setup link, which also signs them in. `staff.password_changed`: changed it while signed in. Failed sign-ins and sign-outs are not recorded.',
      'What residents and the system did (new reports, supports, automatic classification) is in each issue’s own `history`, not here.',
      'Notes staff typed stay in the issue’s `history`; the log carries codes and IDs only.',
    ],
  })
  list(
    @CurrentStaff() staff: StaffPrincipal,
    @Query(new ZodValidationPipe(auditLogQuerySchema)) query: AuditLogQuery,
  ): Promise<AuditLogPage> {
    return this.audit.list(staff, query);
  }
}
