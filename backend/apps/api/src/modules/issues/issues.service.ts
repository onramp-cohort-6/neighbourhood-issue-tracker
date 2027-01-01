import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  localizedFrom,
  localizedSet,
  recordIssueChange,
  translatedFrom,
  type MunicipalityDb,
} from '@nit/db';
import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  REOPEN_WINDOW_DAYS,
  applyHumanEdit,
  isOpen,
  presentLocales,
  staffAllowedTransitions,
  toPage,
  toStillThere,
  type AssignBody,
  type ChangeStatusBody,
  type ClassifyBody,
  type MergeBody,
  type DashboardActivity,
  type DashboardSummary,
  type EditTextsBody,
  type IssueDetail,
  type IssueListQuery,
  type IssueStatus,
  type IssueSummary,
  type LocalizedText,
  type Page,
  type ResolveIssueFields,
  type TenantScopedRole,
  DAY_MS,
  issuePriority,
  RESOLUTION_VERDICTS,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import type { TenantStaff } from '../../common/auth/current-staff.decorator.js';
import { AppError, fieldError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { cursorValues } from '../../common/pagination/cursor.js';
import { TenantDb } from '../../common/tenancy/tenant-db.service.js';
import type { ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import { JobQueue } from '../../infra/queue/job-queue.js';
import { MediaUrlSigner } from '../../infra/storage/media-url-signer.js';
import { PhotoStorage } from '../../infra/storage/photo-storage.js';
import { TeamService } from '../team/team.service.js';
import { historyEntry } from './history-entry.js';
import {
  IssuesRepository,
  type IssueDetailRow,
  type IssueScope,
  type IssueSummaryRow,
} from './issues.repository.js';

type StaffRole = TenantScopedRole;

const notFound = () => new AppError('NOT_FOUND', 'Issue not found');

const resolutionCheckSchema = z.object({
  verdict: z.enum(RESOLUTION_VERDICTS),
  confidence: z.number().min(0).max(1),
});

function toSummary(row: IssueSummaryRow): IssueSummary {
  return {
    id: row.id,
    refCode: row.refCode,
    status: row.status,
    category: row.category,
    severity: row.severity,
    title: localizedFrom(row, 'title'),
    location: { lat: row.lat, lng: row.lng },
    upvoteCount: row.upvoteCount,
    priorityScore: row.priorityScore,
    fieldRoleId: row.fieldRoleId,
    assigneeId: row.assigneeId,
    areaId: row.areaId,
    needsReview: row.needsReview,
    heldBack: row.heldBack,
    version: row.version,
    reportedAt: row.reportedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  } as IssueSummary;
}

/**
 * STAFF WORK ON ISSUES
 *
 * - Visibility: field officers see issues routed to their field role or assigned to
 *   them; managers see the whole municipality. Anything else is NOT_FOUND, so the
 *   existence of an issue is never leaked.
 * - Every change is optimistic: the caller sends the `version` they read, and a stale
 *   one gets VERSION_CONFLICT instead of silently overwriting someone else's work.
 * - Moves follow the status machine in @nit/shared; rejecting and closing as duplicate
 *   are manager-only; resolving needs a photo (the resolve endpoint).
 * - Every change writes its history entry and outbox row in the same transaction,
 *   then asks the worker to update the issue index.
 */
@Injectable()
export class IssuesService {
  constructor(
    @Inject(IssuesRepository) private readonly repo: IssuesRepository,
    @Inject(TenantDb) private readonly tenants: TenantDb,
    @Inject(TeamService) private readonly team: TeamService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(PhotoStorage) private readonly storage: PhotoStorage,
    @Inject(MediaUrlSigner) private readonly signer: MediaUrlSigner,
    @Inject(ENV) private readonly env: Pick<Env, 'STILL_THERE_AFTER_DAYS'>,
  ) {}

  async list(caller: StaffPrincipal, query: IssueListQuery): Promise<Page<IssueSummary>> {
    // A cursor holds the sort's keys: the ID alone, or the numbers before it.
    const kinds = {
      newest: ['string'],
      oldest: ['string'],
      most_upvoted: ['number', 'string'],
      priority: ['number', 'number', 'number', 'string'],
    } as const;
    cursorValues(query.cursor, kinds[query.sort]);
    const { db, staff, scope } = await this.context(caller);
    const rows = await this.repo.list(db, query, scope, staff.accountId);
    return toPage(rows, query.limit, toSummary, (row) => this.repo.cursorOf(row, query.sort));
  }

  async get(caller: StaffPrincipal, issueId: string): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);
    return this.detail(db, issueId, scope, staff.role as StaffRole);
  }

  async changeStatus(
    caller: StaffPrincipal,
    issueId: string,
    body: ChangeStatusBody,
  ): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);
    const role = staff.role as StaffRole;
    if (body.to === 'duplicate') {
      throw new AppError('INVALID_TRANSITION', 'Close as duplicate through the merge endpoint', {
        to: 'duplicate',
        reason: 'DUPLICATE_NEEDS_TARGET',
      });
    }
    if (body.to === 'resolved') {
      throw new AppError(
        'INVALID_TRANSITION',
        'Resolve through the resolve endpoint, with a photo',
        {
          to: 'resolved',
          reason: 'RESOLVE_NEEDS_PHOTO',
        },
      );
    }

    await db.transaction(async (tx) => {
      const current = await this.repo.find(tx, issueId, scope);
      if (!current) throw notFound();
      this.checkVersion(current, body.version);
      this.checkMove(current, body.to, role);

      const applied = await this.repo.updateIfVersion(tx, issueId, body.version, {
        status: body.to,
        ...(current.status === 'resolved' ? { resolvedAt: null } : {}),
      });
      if (!applied) throw conflict(body.version);
      await recordIssueChange(tx, issueId, [
        {
          type: 'status_changed',
          actorType: 'staff',
          actorId: staff.accountId,
          fromStatus: current.status,
          toStatus: body.to,
          note: body.note ?? null,
        },
      ]);
    });

    await this.jobs.requestIndexSync(staff.municipalityId);
    return this.detail(db, issueId, scope, role);
  }

  async resolve(
    caller: StaffPrincipal,
    issueId: string,
    fields: ResolveIssueFields,
    photos: readonly ValidatedPhoto[],
  ): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);
    const role = staff.role as StaffRole;

    // Checked before saving photos, so a stale or invalid request leaves no files behind.
    const before = await this.repo.find(db, issueId, scope);
    if (!before) throw notFound();
    this.checkVersion(before, fields.version);
    this.checkMove(before, 'resolved', role);

    const stored = await Promise.all(
      photos.map((photo) => this.storage.save('resolutions', photo)),
    );
    try {
      await db.transaction(async (tx) => {
        const applied = await this.repo.updateIfVersion(tx, issueId, fields.version, {
          status: 'resolved',
          resolvedAt: new Date(),
        });
        if (!applied) throw conflict(fields.version);
        await this.repo.addMedia(tx, issueId, 'resolution', stored);
        await recordIssueChange(tx, issueId, [
          {
            type: 'status_changed',
            actorType: 'staff',
            actorId: staff.accountId,
            fromStatus: before.status,
            toStatus: 'resolved',
            note: fields.note,
            data: { photos: stored.length },
          },
        ]);
      });
    } catch (error) {
      // Lost a race or failed to save: the photos belong to nothing, so remove them.
      await this.storage.remove(stored.map((photo) => photo.path));
      throw error;
    }

    await this.jobs.requestPhotoProcessing(stored);
    await this.jobs.requestIndexSync(staff.municipalityId);
    await this.jobs.requestResolutionCheck(staff.municipalityId, issueId);
    return this.detail(db, issueId, scope, role);
  }

  async assign(caller: StaffPrincipal, issueId: string, body: AssignBody): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);

    if (body.fieldRoleId && !(await this.team.roleExists(db, body.fieldRoleId))) {
      throw fieldError('fieldRoleId', 'INVALID_VALUE', 'No such active field role');
    }
    if (body.assigneeId && !(await this.team.findActiveMember(db, body.assigneeId))) {
      throw fieldError('assigneeId', 'INVALID_VALUE', 'No such active staff member');
    }

    await db.transaction(async (tx) => {
      const current = await this.repo.find(tx, issueId, scope);
      if (!current) throw notFound();
      this.checkVersion(current, body.version);
      const applied = await this.repo.updateIfVersion(tx, issueId, body.version, {
        ...(body.fieldRoleId === undefined ? {} : { fieldRoleId: body.fieldRoleId }),
        ...(body.assigneeId === undefined ? {} : { assigneeId: body.assigneeId }),
      });
      if (!applied) throw conflict(body.version);
      await recordIssueChange(tx, issueId, [
        {
          type: 'assigned',
          actorType: 'staff',
          actorId: staff.accountId,
          data: {
            fieldRoleId: body.fieldRoleId === undefined ? current.fieldRoleId : body.fieldRoleId,
            assigneeId: body.assigneeId === undefined ? current.assigneeId : body.assigneeId,
          },
        },
      ]);
    });

    await this.jobs.requestIndexSync(staff.municipalityId);
    return this.detail(db, issueId, scope, staff.role as StaffRole);
  }

  /**
   * Staff correct the category or severity the AI chose. The issue no longer needs
   * review, and the history keeps what the AI had said. Routing is not changed: a
   * manager moves the issue with the assignment endpoint if needed.
   */
  async classify(
    caller: StaffPrincipal,
    issueId: string,
    body: ClassifyBody,
  ): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);

    await db.transaction(async (tx) => {
      const current = await this.repo.find(tx, issueId, scope);
      if (!current) throw notFound();
      this.checkVersion(current, body.version);
      const category = body.category ?? current.category;
      const severity = body.severity ?? current.severity;
      // Sent: the whole list, each code once. Not sent: the list stays out of this correction.
      const hazards = body.hazards && [...new Set(body.hazards)];
      const applied = await this.repo.updateIfVersion(tx, issueId, body.version, {
        category,
        severity,
        ...(hazards ? { hazards } : {}),
        needsReview: false,
      });
      if (!applied) throw conflict(body.version);
      await recordIssueChange(tx, issueId, [
        {
          type: 'classified',
          actorType: 'staff',
          actorId: staff.accountId,
          data: {
            category,
            severity,
            ...(hazards ? { hazards } : {}),
            previous: {
              category: current.category,
              severity: current.severity,
              ...(hazards ? { hazards: current.hazards } : {}),
            },
          },
        },
      ]);
    });

    await this.jobs.requestIndexSync(staff.municipalityId);
    return this.detail(db, issueId, scope, staff.role as StaffRole);
  }

  /**
   * Staff rewrite some languages of the title or the description. Those languages are a
   * person's from then on; the other languages the AI wrote are dropped, and the worker
   * is asked to write them again from the new text. The history keeps what the rewritten
   * languages said before.
   */
  async editTexts(
    caller: StaffPrincipal,
    issueId: string,
    body: EditTextsBody,
  ): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);

    await db.transaction(async (tx) => {
      const current = await this.repo.find(tx, issueId, scope);
      if (!current) throw notFound();
      this.checkVersion(current, body.version);
      const fields = { title: body.title, description: body.description };
      const set: Parameters<IssuesRepository['updateIfVersion']>[3] = {};
      const edited: Record<string, string[]> = { title: [], description: [] };
      const previous: Record<string, LocalizedText> = {};
      for (const field of ['title', 'description'] as const) {
        const edit = fields[field];
        if (!edit) continue;
        const before = translatedFrom(current, field);
        const after = applyHumanEdit(before, edit);
        Object.assign(set, localizedSet(field, after.text, after.machineTranslated));
        edited[field] = presentLocales(edit);
        const said = Object.fromEntries(
          edited[field].flatMap((locale) =>
            before.text[locale] === undefined ? [] : [[locale, before.text[locale]]],
          ),
        );
        if (Object.keys(said).length > 0) previous[field] = said;
      }
      const applied = await this.repo.updateIfVersion(tx, issueId, body.version, set);
      if (!applied) throw conflict(body.version);
      await recordIssueChange(tx, issueId, [
        {
          type: 'edited',
          actorType: 'staff',
          actorId: staff.accountId,
          data: { edited, previous },
        },
      ]);
    });

    await this.jobs.requestTranslation(staff.municipalityId, 'issue', issueId);
    await this.jobs.requestIndexSync(staff.municipalityId);
    return this.detail(db, issueId, scope, staff.role as StaffRole);
  }

  /**
   * Closes an issue as a duplicate of another open one in the same municipality. The
   * kept issue gains the duplicate's supporters (its count plus its first report) and
   * its reports, so residents who reported the duplicate follow the kept issue in
   * "My reports". Both get a history entry; the duplicate's records the kept issue.
   */
  async merge(caller: StaffPrincipal, issueId: string, body: MergeBody): Promise<IssueDetail> {
    const { db, staff, scope } = await this.context(caller);
    const role = staff.role as StaffRole;
    if (body.intoIssueId === issueId) {
      throw fieldError('intoIssueId', 'INVALID_VALUE', 'An issue cannot be merged into itself');
    }

    await db.transaction(async (tx) => {
      const pair = await this.repo.lockPair(tx, [issueId, body.intoIssueId], scope);
      const current = pair.get(issueId);
      if (!current) throw notFound();
      this.checkVersion(current, body.version);
      this.checkMove(current, 'duplicate', role);
      const kept = pair.get(body.intoIssueId);
      if (!kept || !isOpen(kept.status)) {
        throw fieldError('intoIssueId', 'INVALID_VALUE', 'No such open issue to merge into');
      }

      const applied = await this.repo.updateIfVersion(tx, issueId, body.version, {
        status: 'duplicate',
      });
      if (!applied) throw conflict(body.version);
      await this.repo.moveReports(tx, issueId, kept.id);
      await this.repo.addUpvotes(tx, kept.id, current.upvoteCount + 1);
      await recordIssueChange(tx, issueId, [
        {
          type: 'status_changed',
          actorType: 'staff',
          actorId: staff.accountId,
          fromStatus: current.status,
          toStatus: 'duplicate',
          note: body.note ?? null,
          data: { duplicateOf: kept.id },
        },
      ]);
      await recordIssueChange(tx, kept.id, [
        {
          type: 'upvoted',
          actorType: 'staff',
          actorId: staff.accountId,
          data: { mergedFrom: issueId, added: current.upvoteCount + 1 },
        },
      ]);
    });

    await this.repo.moveReportsInMain(issueId, body.intoIssueId);
    await this.jobs.requestIndexSync(staff.municipalityId);
    return this.detail(db, issueId, scope, role);
  }

  async summary(caller: StaffPrincipal): Promise<DashboardSummary> {
    const { db, scope } = await this.context(caller);
    const { byStatus, byCategory, bySeverity, totals, activity } = await this.repo.summary(
      db,
      scope,
    );
    const oneDecimal = (hours: number | null | undefined) =>
      hours === null || hours === undefined ? null : Math.round(Number(hours) * 10) / 10;
    const zeroes = <K extends string>(keys: readonly K[]) =>
      Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
    return {
      byStatus: {
        ...zeroes(ISSUE_STATUSES),
        ...Object.fromEntries(byStatus.map((r) => [r.key, r.count])),
      },
      openByCategory: Object.fromEntries(byCategory.map((r) => [r.key, r.count])) as Record<
        (typeof ISSUE_CATEGORIES)[number],
        number
      >,
      openBySeverity: {
        ...zeroes(ISSUE_SEVERITIES),
        ...Object.fromEntries(bySeverity.map((r) => [r.key, r.count])),
      },
      needsReview: totals?.needsReview ?? 0,
      resolvedLast30Days: totals?.resolved30 ?? 0,
      medianHoursToResolve: oneDecimal(totals?.medianHours),
      averageHoursToResolve: oneDecimal(totals?.averageHours),
      resolutionRate: totals?.reportedLately
        ? Math.round((totals.resolvedOfThose / totals.reportedLately) * 1000) / 1000
        : null,
      recentActivity: activity.map((entry) => ({
        id: entry.id,
        type: entry.type as DashboardActivity['type'],
        issueId: entry.issueId,
        refCode: entry.refCode,
        title: localizedFrom(entry, 'title'),
        category: entry.category,
        fromStatus: entry.fromStatus,
        toStatus: entry.toStatus,
        actorType: entry.actorType,
        at: entry.at.toISOString(),
      })) as DashboardActivity[],
    };
  }

  private async context(caller: StaffPrincipal): Promise<{
    db: MunicipalityDb;
    staff: TenantStaff;
    scope: IssueScope;
  }> {
    const { db, staff } = await this.tenants.for(caller);
    const member = await this.team.activeMember(db, staff);
    const scope: IssueScope =
      staff.role === 'field_officer'
        ? { accountId: staff.accountId, fieldRoleId: member.fieldRoleId }
        : null;
    return { db, staff, scope };
  }

  private checkVersion(current: { version: number }, version: number): void {
    if (current.version !== version) throw conflict(version, current.version);
  }

  private checkMove(current: IssueDetailRow, to: IssueStatus, role: StaffRole): void {
    const allowed = staffAllowedTransitions(role, current.status);
    if (!allowed.includes(to)) {
      throw new AppError('INVALID_TRANSITION', `Cannot move from ${current.status} to ${to}`, {
        from: current.status,
        to,
        allowed,
      });
    }
    if (current.status === 'resolved' && current.resolvedAt) {
      const deadline = current.resolvedAt.getTime() + REOPEN_WINDOW_DAYS * DAY_MS;
      if (Date.now() > deadline) {
        throw new AppError(
          'INVALID_TRANSITION',
          `Can only reopen within ${REOPEN_WINDOW_DAYS} days`,
          {
            from: current.status,
            to,
            allowed: [],
            reason: 'REOPEN_WINDOW_PASSED',
          },
        );
      }
    }
  }

  /**
   * Whether the caller could still merge into this issue: it is in this municipality
   * (a transfer leaves the other one behind), in their scope and open.
   */
  private async isOpenFor(db: MunicipalityDb, id: string, scope: IssueScope): Promise<boolean> {
    const other = await this.repo.find(db, id, scope);
    return other !== null && isOpen(other.status);
  }

  private async detail(
    db: MunicipalityDb,
    issueId: string,
    scope: IssueScope,
    role: StaffRole,
  ): Promise<IssueDetail> {
    const [row, media, history] = await Promise.all([
      this.repo.find(db, issueId, scope),
      this.repo.media(db, issueId),
      this.repo.history(db, issueId),
    ]);
    if (!row) throw notFound();
    const suggested = isOpen(row.status) ? possibleDuplicateOf(history) : null;
    const description = localizedFrom(row, 'description');
    // Computed now, so the reasons always add up to the score shown next to them.
    const priority = issuePriority(row);
    return {
      ...toSummary(row),
      priorityScore: priority.score,
      priorityReasons: priority.reasons,
      hazards: row.hazards,
      description: Object.keys(description).length > 0 ? description : null,
      residentCategory: row.residentCategory,
      machineTranslated: { title: row.titleMt, description: row.descriptionMt },
      allowedTransitions: staffAllowedTransitions(role, row.status),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      stillThere: toStillThere(row, this.env.STILL_THERE_AFTER_DAYS),
      duplicateOf: row.status === 'duplicate' ? duplicateOf(history) : null,
      resolutionCheck: row.status === 'resolved' ? resolutionCheck(history) : null,
      possibleDuplicateOf:
        suggested && (await this.isOpenFor(db, suggested, scope)) ? suggested : null,
      media: media.map((item) => ({
        id: item.id,
        kind: item.kind,
        ...this.signer.links(item.path),
        contentType: item.contentType,
      })),
      history: history.map((event) => historyEntry(event, role)),
    } as IssueDetail;
  }
}

/**
 * The AI's opinion on the photos of the fix: the newest check, and only when it came
 * after the issue was last resolved (a reopened and re-resolved issue gets a new one).
 */
function resolutionCheck(
  history: { toStatus: string | null; data: Record<string, unknown> }[],
): IssueDetail['resolutionCheck'] {
  for (const event of history) {
    if (event.toStatus === 'resolved') return null;
    if (event.data.reason !== 'RESOLUTION_CHECK') continue;
    const parsed = resolutionCheckSchema.safeParse(event.data);
    return parsed.success ? parsed.data : null;
  }
  return null;
}

/** The open issue the AI suggested this one may repeat, from the newest such note. */
function possibleDuplicateOf(history: { data: Record<string, unknown> }[]) {
  const note = history.find((event) => event.data.reason === 'POSSIBLE_DUPLICATE');
  return typeof note?.data.possibleDuplicateOf === 'string' ? note.data.possibleDuplicateOf : null;
}

/** The issue this one was merged into: the newest entry that closed it as a duplicate. */
function duplicateOf(history: { toStatus: string | null; data: Record<string, unknown> }[]) {
  const merged = history.find((event) => event.toStatus === 'duplicate');
  return typeof merged?.data.duplicateOf === 'string' ? merged.data.duplicateOf : null;
}

function conflict(sent: number, current?: number): AppError {
  return new AppError('VERSION_CONFLICT', 'The issue was changed by someone else; reload it', {
    sentVersion: sent,
    ...(current === undefined ? {} : { currentVersion: current }),
  });
}
