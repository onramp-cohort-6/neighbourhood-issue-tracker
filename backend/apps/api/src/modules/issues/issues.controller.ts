import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  MUNICIPAL_WRITE_ROLES,
  PHOTO_CONTENT_TYPES,
  REOPEN_WINDOW_DAYS,
  REPORT_PHOTO_MAX_BYTES,
  REPORT_PHOTO_MAX_COUNT,
  TENANT_SCOPED_ROLES,
  assignBodySchema,
  changeStatusBodySchema,
  classifyBodySchema,
  editTextsBodySchema,
  mergeBodySchema,
  transferBodySchema,
  transferResultSchema,
  dashboardSummarySchema,
  issueDetailSchema,
  issueIdParamsSchema,
  issueListQuerySchema,
  issueSummarySchema,
  pageSchema,
  resolveIssueFieldsSchema,
  type AssignBody,
  type ChangeStatusBody,
  type ClassifyBody,
  type EditTextsBody,
  type MergeBody,
  type TransferBody,
  type TransferResult,
  type DashboardSummary,
  type IssueDetail,
  type IssueListQuery,
  type IssueSummary,
  type Page,
  type ResolveIssueFields,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PhotoFilesPipe, type ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import {
  PHOTOS_FIELD,
  PhotoUploadInterceptor,
} from '../../common/upload/photo-upload.interceptor.js';
import { IssueTransferService } from './issue-transfer.service.js';
import { IssuesService } from './issues.service.js';

const MUNICIPAL_STAFF = MUNICIPAL_WRITE_ROLES;
/** Everyone who may read the municipality's issues: the staff who work on them, and viewers. */
const MUNICIPAL_READERS = TENANT_SCOPED_ROLES;

const SUMMARY_EXAMPLE = {
  id: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
  refCode: '7K3Q-9XPA',
  status: 'acknowledged',
  category: 'pothole',
  severity: 'high',
  title: { en: 'Deep pothole on the main road', ar: 'حفرة عميقة على الطريق الرئيسي' },
  location: { lat: 33.981, lng: 35.632 },
  upvoteCount: 4,
  priorityScore: 90,
  fieldRoleId: 'rol_01jf3k8q2m7x9v4t6r1p0s5n8c',
  assigneeId: null,
  areaId: 'are_01jf3k8q2m7x9v4t6r1p0s5n8b',
  needsReview: false,
  heldBack: false,
  version: 3,
  reportedAt: '2026-12-10T08:15:00.000Z',
  updatedAt: '2026-12-11T09:00:00.000Z',
};

const DETAIL_EXAMPLE = {
  ...SUMMARY_EXAMPLE,
  description: { ar: 'حفرة كبيرة قرب الفرن', en: 'Big pothole near the bakery' },
  residentCategory: 'pothole',
  machineTranslated: { title: ['ar', 'en'], description: ['en'] },
  allowedTransitions: ['in_progress', 'rejected', 'duplicate'],
  resolvedAt: null,
  stillThere: { due: false, yes: 2, no: 0, lastAnswerAt: '2026-12-20T08:15:00.000Z' },
  possibleDuplicateOf: null,
  resolutionCheck: null,
  hazards: ['traffic_hazard'],
  priorityReasons: [
    { code: 'life_safety_floor', points: 32 },
    { code: 'severity', points: 30 },
    { code: 'safety_hazard', points: 25 },
    { code: 'upvotes', points: 2.2 },
    { code: 'age', points: 0.8 },
  ],
  duplicateOf: null,
  media: [
    {
      id: 'med_01jf3k8q2m7x9v4t6r1p0s5n8d',
      kind: 'report',
      url: '/v1/media/reports/2026/12/med_01jf3k8q2m7x9v4t6r1p0s5n8d.jpg?exp=1765530000&sig=...',
      thumbnailUrl:
        '/v1/media/reports/2026/12/med_01jf3k8q2m7x9v4t6r1p0s5n8d.jpg.thumb.webp?exp=1765530000&sig=...',
      contentType: 'image/jpeg',
    },
  ],
  history: [
    {
      id: 12,
      type: 'status_changed',
      fromStatus: 'reported',
      toStatus: 'acknowledged',
      actorType: 'staff',
      actorId: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8e',
      note: null,
      reason: null,
      category: null,
      fieldRoleId: null,
      matchedBy: null,
      edited: null,
      ai: null,
      at: '2026-12-11T09:00:00.000Z',
    },
    {
      id: 11,
      type: 'assigned',
      fromStatus: null,
      toStatus: null,
      actorType: 'system',
      actorId: null,
      note: null,
      reason: null,
      category: null,
      fieldRoleId: 'rol_01jf3k8q2m7x9v4t6r1p0s5n8c',
      matchedBy: 'ai',
      ai: {
        confidence: null,
        model: 'google/gemini-3.8-flash',
        promptVersion: 'match-field-role.v1',
        verdict: null,
      },
      at: '2026-12-10T14:05:03.000Z',
    },
    {
      id: 10,
      type: 'classified',
      fromStatus: null,
      toStatus: null,
      actorType: 'system',
      actorId: null,
      note: null,
      reason: null,
      category: 'pothole',
      fieldRoleId: null,
      matchedBy: null,
      edited: null,
      ai: {
        confidence: 0.86,
        model: 'google/gemini-3.8-flash',
        promptVersion: 'analyze-report.v3',
        verdict: null,
      },
      at: '2026-12-10T14:05:02.000Z',
    },
  ],
};

const VISIBILITY =
  'Field officers see issues routed to their field role or assigned to them; managers and viewers see every issue of the municipality. Viewers only read: every route that changes an issue answers FORBIDDEN to them. An issue the caller may not see answers NOT_FOUND.';

@ApiTags('staff: issues')
@Controller('staff')
export class IssuesController {
  constructor(
    @Inject(IssuesService) private readonly issues: IssuesService,
    @Inject(IssueTransferService) private readonly transfers: IssueTransferService,
  ) {}

  @Get('issues')
  @ApiDoc({
    summary: 'List issues',
    description: `Issues of the caller's municipality, filtered and sorted. ${VISIBILITY}`,
    whenToUse: 'The main issue list of the staff dashboard, and its filters.',
    usedBy: ['staff-dashboard'],
    access: MUNICIPAL_READERS,
    query: issueListQuerySchema,
    response: {
      description: 'One page of issues.',
      schema: pageSchema(issueSummarySchema),
      example: { items: [SUMMARY_EXAMPLE], nextCursor: 'eyJ2IjpbImlzc18wMWpm...' },
    },
    notes: [
      'Keep the same filters and sort when you pass `cursor`; changing them needs a fresh first page.',
    ],
  })
  list(
    @CurrentStaff() staff: StaffPrincipal,
    @Query(new ZodValidationPipe(issueListQuerySchema)) query: IssueListQuery,
  ): Promise<Page<IssueSummary>> {
    return this.issues.list(staff, query);
  }

  @Get('dashboard/summary')
  @ApiDoc({
    summary: 'Dashboard numbers',
    description: `Counts by status, category and severity, the resolution rate and speed over the last 30 days, and the latest activity. Covers what the caller can see: ${VISIBILITY}`,
    whenToUse: 'The cards and charts at the top of the staff dashboard.',
    usedBy: ['staff-dashboard'],
    access: MUNICIPAL_READERS,
    response: {
      description: 'The numbers.',
      schema: dashboardSummarySchema,
      example: {
        byStatus: {
          reported: 5,
          acknowledged: 3,
          in_progress: 2,
          resolved: 14,
          rejected: 1,
          duplicate: 2,
        },
        openByCategory: { pothole: 4, streetlight: 3, garbage: 3 },
        openBySeverity: { low: 2, medium: 5, high: 2, critical: 1 },
        needsReview: 1,
        resolvedLast30Days: 9,
        medianHoursToResolve: 31.5,
        averageHoursToResolve: 44.2,
        resolutionRate: 0.643,
        recentActivity: [
          {
            id: 4821,
            type: 'status_changed',
            issueId: SUMMARY_EXAMPLE.id,
            refCode: SUMMARY_EXAMPLE.refCode,
            title: SUMMARY_EXAMPLE.title,
            category: SUMMARY_EXAMPLE.category,
            fromStatus: 'reported',
            toStatus: 'acknowledged',
            actorType: 'staff',
            at: '2026-12-30T09:12:44.000Z',
          },
        ],
      },
    },
    notes: [
      '`resolutionRate` is of the issues reported in the last 30 days, without rejected reports and duplicates. Show it as a percentage.',
      '`recentActivity` holds codes and the issue it is about, never what a person typed. Write your own line for each `type`.',
    ],
  })
  summary(@CurrentStaff() staff: StaffPrincipal): Promise<DashboardSummary> {
    return this.issues.summary(staff);
  }

  @Get('issues/:issueId')
  @ApiDoc({
    summary: 'One issue, in full',
    description:
      'Everything about an issue: description, photos (signed links), history, and which status buttons to show (`allowedTransitions`).',
    whenToUse: 'On the issue page. Reload it after a VERSION_CONFLICT.',
    usedBy: ['staff-dashboard'],
    access: MUNICIPAL_READERS,
    params: issueIdParamsSchema,
    response: { description: 'The issue.', schema: issueDetailSchema, example: DETAIL_EXAMPLE },
    errors: [{ code: 'NOT_FOUND', when: 'No such issue, or the caller may not see it.' }],
    notes: [
      'Photo links expire after one hour: reload the issue for fresh ones.',
      'The history says why the system decided: a `classified` entry has the category, an `assigned` entry the team and `matchedBy`, a merged report and a `POSSIBLE_DUPLICATE` note have `matchedBy`. What the AI said (`ai`: confidence, verdict, model, prompt) is filled for managers only.',
    ],
  })
  get(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
  ): Promise<IssueDetail> {
    return this.issues.get(staff, params.issueId);
  }

  @Post('issues/:issueId/status')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Change the status',
    description:
      'Moves the issue to another status and records it in the history. Send the `version` you last read.',
    whenToUse:
      'When staff press a status button. Offer only the statuses in `allowedTransitions`. To resolve, use the resolve endpoint: it needs a photo.',
    usedBy: ['staff-dashboard'],
    access: MUNICIPAL_STAFF,
    params: issueIdParamsSchema,
    body: changeStatusBodySchema,
    response: {
      description: 'The issue after the change.',
      schema: issueDetailSchema,
      example: DETAIL_EXAMPLE,
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or the caller may not see it.' },
      {
        code: 'INVALID_TRANSITION',
        when: `The move is not allowed now. \`details.allowed\` lists the moves that are. \`details.reason\`: \`RESOLVE_NEEDS_PHOTO\` (use the resolve endpoint), \`DUPLICATE_NEEDS_TARGET\` (use the merge endpoint) or \`REOPEN_WINDOW_PASSED\` (resolved more than ${REOPEN_WINDOW_DAYS} days ago).`,
      },
      {
        code: 'VERSION_CONFLICT',
        when: 'Someone changed the issue since you read it: reload it and try again.',
      },
    ],
    notes: [
      'Only managers can reject an issue or close it as a duplicate.',
      'Residents who reported the issue see the new status in "My reports" within seconds.',
    ],
  })
  changeStatus(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(changeStatusBodySchema)) body: ChangeStatusBody,
  ): Promise<IssueDetail> {
    return this.issues.changeStatus(staff, params.issueId, body);
  }

  @Post('issues/:issueId/transfer')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Hand an issue to another municipality',
    description:
      'Moves an open issue to another municipality, for a report that reached the wrong one. The issue keeps its ID, reference code, photos, supporters and history, and the residents who reported it keep following it in "My reports". In the other municipality it starts again as `reported`, without a team or an assignee. It leaves this municipality: its staff can no longer open it.',
    whenToUse:
      'When a manager sees the problem is not in their area. Offer the municipalities of `GET /v1/municipalities`, without their own. Ask for confirmation: only the other municipality can send it back.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: issueIdParamsSchema,
    body: transferBodySchema,
    response: {
      description: 'Where the issue is now. Remove it from the list on screen.',
      schema: transferResultSchema,
      example: {
        issueId: DETAIL_EXAMPLE.id,
        refCode: DETAIL_EXAMPLE.refCode,
        municipalityId: 'mun_01jf3k8q2m7x9v4t6r1p0s5n8b',
      },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue in this municipality.' },
      {
        code: 'INVALID_TRANSITION',
        when: 'The issue is closed (resolved, rejected or a duplicate). `details.reason` is `ISSUE_CLOSED`.',
      },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [
      'A `toMunicipalityId` that is this municipality, unknown or not active is a VALIDATION_FAILED on `toMunicipalityId` with `INVALID_VALUE`.',
      'The history of the issue gains an entry with the reason code `TRANSFERRED`.',
    ],
  })
  transfer(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(transferBodySchema)) body: TransferBody,
  ): Promise<TransferResult> {
    return this.transfers.transfer(staff, params.issueId, body);
  }

  @Post('issues/:issueId/merge')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Close as a duplicate of another issue',
    description:
      'Closes this issue as `duplicate` of another open issue of the same municipality. The kept issue gains this issue\'s supporters and reports, so the residents who reported this one follow the kept issue in "My reports". `duplicateOf` on this issue names the kept one.',
    whenToUse:
      'When `duplicate` is in `allowedTransitions` and staff find the same problem was reported as another issue. The "duplicate" button calls this, not the status endpoint.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: issueIdParamsSchema,
    body: mergeBodySchema,
    response: {
      description: 'This issue after the merge.',
      schema: issueDetailSchema,
      example: {
        ...DETAIL_EXAMPLE,
        status: 'duplicate',
        allowedTransitions: [],
        duplicateOf: 'iss_01jf3k8q2m7x9v4t6r1p0s5n9z',
        version: 4,
      },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue in this municipality.' },
      {
        code: 'INVALID_TRANSITION',
        when: 'This issue cannot be closed as a duplicate now. `details.allowed` lists the moves that are.',
      },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [
      'An `intoIssueId` that is this issue, unknown, closed or in another municipality is a VALIDATION_FAILED on `intoIssueId` with `INVALID_VALUE`.',
    ],
  })
  merge(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(mergeBodySchema)) body: MergeBody,
  ): Promise<IssueDetail> {
    return this.issues.merge(staff, params.issueId, body);
  }

  @Post('issues/:issueId/resolve')
  @HttpCode(200)
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiDoc({
    summary: 'Resolve with proof',
    description:
      'Marks the issue resolved, with at least one photo of the fix and a note. Send `multipart/form-data`.',
    whenToUse: 'When the work is done on the ground.',
    usedBy: ['staff-dashboard'],
    access: MUNICIPAL_STAFF,
    params: issueIdParamsSchema,
    body: resolveIssueFieldsSchema,
    upload: {
      field: PHOTOS_FIELD,
      minFiles: 1,
      maxFiles: REPORT_PHOTO_MAX_COUNT,
      maxBytes: REPORT_PHOTO_MAX_BYTES,
      contentTypes: PHOTO_CONTENT_TYPES,
    },
    response: {
      description: 'The resolved issue.',
      schema: issueDetailSchema,
      example: DETAIL_EXAMPLE,
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or the caller may not see it.' },
      { code: 'INVALID_TRANSITION', when: 'The issue cannot be resolved from its current status.' },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [`A resolved issue can be reopened within ${REOPEN_WINDOW_DAYS} days.`],
  })
  resolve(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(resolveIssueFieldsSchema)) fields: ResolveIssueFields,
    @UploadedFiles(new PhotoFilesPipe({ min: 1 })) photos: ValidatedPhoto[],
  ): Promise<IssueDetail> {
    return this.issues.resolve(staff, params.issueId, fields, photos);
  }

  @Patch('issues/:issueId/assignment')
  @ApiDoc({
    summary: 'Route or assign',
    description:
      'Sets the field role the issue is routed to, the staff member it is assigned to, or both. `null` clears one.',
    whenToUse: 'When a manager corrects the AI routing or hands an issue to someone.',
    usedBy: ['staff-dashboard'],
    access: ['municipality_manager'],
    params: issueIdParamsSchema,
    body: assignBodySchema,
    response: {
      description: 'The issue after the change.',
      schema: issueDetailSchema,
      example: DETAIL_EXAMPLE,
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue in this municipality.' },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [
      'An unknown or inactive field role or staff member is a VALIDATION_FAILED on that field with `INVALID_VALUE`.',
    ],
  })
  assign(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(assignBodySchema)) body: AssignBody,
  ): Promise<IssueDetail> {
    return this.issues.assign(staff, params.issueId, body);
  }

  @Patch('issues/:issueId/texts')
  @ApiDoc({
    summary: 'Correct the title or the description',
    description:
      "Rewrites some languages of the title, of the description, or of both. Send only the languages to change. A language sent is a person's from then on and no translation ever writes over it. The other languages a person wrote stay as they are; the ones the AI wrote are removed at once and written again from the new text a few seconds later, so they can be missing in the answer. The history gets an `edited` entry by this staff member.",
    whenToUse:
      'When the AI wrote a wrong title, or a translation reads badly. `machineTranslated` on the issue says which languages no person has checked.',
    usedBy: ['staff-dashboard'],
    access: [...MUNICIPAL_STAFF],
    params: issueIdParamsSchema,
    body: editTextsBodySchema,
    response: {
      description: 'The issue after the change.',
      schema: issueDetailSchema,
      example: {
        ...DETAIL_EXAMPLE,
        title: { en: 'Open manhole on the main road' },
        machineTranslated: { title: [], description: ['en'] },
        version: 4,
      },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or one the caller may not see.' },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [
      'A language cannot be removed, only rewritten.',
      "The resident's report keeps the words as they were sent; this changes the issue's text only.",
    ],
  })
  editTexts(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(editTextsBodySchema)) body: EditTextsBody,
  ): Promise<IssueDetail> {
    return this.issues.editTexts(staff, params.issueId, body);
  }

  @Patch('issues/:issueId/classification')
  @ApiDoc({
    summary: 'Correct category, severity or hazards',
    description:
      'Sets the category, the severity, the hazards or several of them, when the AI got them wrong. `hazards` is the whole right list and replaces the one the AI gave; left out, the list stays. The issue stops needing review (`needsReview: false`), the priority score is computed again at once, and the history gets a `classified` entry by this staff member. Routing does not change.',
    whenToUse:
      'On an issue flagged `needsReview`, or whenever staff see the AI chose the wrong category or severity, or missed or imagined a danger.',
    usedBy: ['staff-dashboard'],
    access: [...MUNICIPAL_STAFF],
    params: issueIdParamsSchema,
    body: classifyBodySchema,
    response: {
      description: 'The issue after the change.',
      schema: issueDetailSchema,
      example: { ...DETAIL_EXAMPLE, severity: 'critical', version: 4 },
    },
    errors: [
      { code: 'NOT_FOUND', when: 'No such issue, or one the caller may not see.' },
      { code: 'VERSION_CONFLICT', when: 'Someone changed the issue since you read it.' },
    ],
    notes: [
      'To send the issue to another team after a category change, use the assignment endpoint.',
      'A hazard that can kill (`traffic_hazard`, `electrical`, `fire_risk`, `structural`) lifts the issue to a priority of at least 90; removing it takes that away.',
    ],
  })
  classify(
    @CurrentStaff() staff: StaffPrincipal,
    @Param(new ZodValidationPipe(issueIdParamsSchema)) params: { issueId: string },
    @Body(new ZodValidationPipe(classifyBodySchema)) body: ClassifyBody,
  ): Promise<IssueDetail> {
    return this.issues.classify(staff, params.issueId, body);
  }
}
