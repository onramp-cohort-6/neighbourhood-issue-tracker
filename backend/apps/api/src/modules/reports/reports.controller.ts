import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAILY_REPORT_LIMIT,
  PHOTO_CONTENT_TYPES,
  REPORT_PHOTO_MAX_BYTES,
  REPORT_PHOTO_MAX_COUNT,
  myReportSchema,
  myReportsQuerySchema,
  pageSchema,
  reportReceiptSchema,
  submitReportFieldsSchema,
  type MyReport,
  type Page,
  type PageQuery,
  type ReportReceipt,
  type SubmitReportFields,
} from '@nit/shared';
import { CurrentDevice } from '../../common/auth/access.guard.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PhotoFilesPipe, type ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import {
  PHOTOS_FIELD,
  PhotoUploadInterceptor,
} from '../../common/upload/photo-upload.interceptor.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Post()
  @HttpCode(202)
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiDoc({
    summary: 'Send a report',
    description:
      'Stores a report (photos, location, optional description) and answers at once. Classification, duplicate detection and routing to the right team happen in the background within seconds.',
    whenToUse:
      'When the resident taps Send. Send `multipart/form-data`: the photos in `photos`, the other fields as text fields.',
    usedBy: ['resident-app'],
    access: 'device',
    body: submitReportFieldsSchema,
    upload: {
      field: PHOTOS_FIELD,
      minFiles: 1,
      maxFiles: REPORT_PHOTO_MAX_COUNT,
      maxBytes: REPORT_PHOTO_MAX_BYTES,
      contentTypes: PHOTO_CONTENT_TYPES,
    },
    response: {
      status: 202,
      description:
        'Accepted. `status` is `received` (being processed) or `unassigned` (no municipality covers the location yet).',
      schema: reportReceiptSchema,
      example: {
        reportId: 'rep_01jf3k8q2m7x9v4t6r1p0s5n8b',
        refCode: '7K3Q-9XPA',
        status: 'received',
        municipality: { id: 'mun_demo', slug: 'demo', name: { en: 'Demo Municipality' } },
      },
    },
    errors: [
      {
        code: 'RATE_LIMITED',
        when: `The device already sent ${DAILY_REPORT_LIMIT} reports today. \`Retry-After\` says when the limit resets.`,
      },
    ],
    notes: [
      `Counts against the daily limit of ${DAILY_REPORT_LIMIT}: check \`GET /v1/devices/me/report-quota\` before the resident takes a photo.`,
      'A report near an open issue of the same kind becomes an upvote on that issue instead of a new one.',
      'Photos are checked by their content: a renamed non-image is refused with `UNSUPPORTED_FILE_TYPE`.',
    ],
  })
  submit(
    @CurrentDevice() deviceId: string,
    @Body(new ZodValidationPipe(submitReportFieldsSchema)) fields: SubmitReportFields,
    @UploadedFiles(new PhotoFilesPipe({ min: 1 })) photos: ValidatedPhoto[],
  ): Promise<ReportReceipt> {
    return this.reports.submit(deviceId, fields, photos);
  }

  @Get('mine')
  @ApiDoc({
    summary: "This device's reports",
    description:
      'Reports sent from this device, newest first, with the progress of the issue each became part of.',
    whenToUse: 'On the "My reports" screen. Only this device can see them: there is no account.',
    usedBy: ['resident-app'],
    access: 'device',
    query: myReportsQuerySchema,
    response: {
      description: 'One page of reports.',
      schema: pageSchema(myReportSchema),
      example: {
        items: [
          {
            reportId: 'rep_01jf3k8q2m7x9v4t6r1p0s5n8b',
            refCode: '7K3Q-9XPA',
            status: 'routed',
            issueStatus: 'in_progress',
            issueId: 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b',
            title: { en: 'Pothole near the bakery', ar: 'حفرة قرب المخبز' },
            municipalityId: 'mun_demo',
            submittedAt: '2026-12-12T09:30:00.000Z',
          },
        ],
        nextCursor: null,
      },
    },
    notes: [
      '`issueStatus` can lag a change by staff by a few seconds: it is read from the issue index.',
    ],
  })
  mine(
    @CurrentDevice() deviceId: string,
    @Query(new ZodValidationPipe(myReportsQuerySchema)) query: PageQuery,
  ): Promise<Page<MyReport>> {
    return this.reports.mine(deviceId, query);
  }
}
