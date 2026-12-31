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
  CATEGORY_SUGGESTIONS_PER_MINUTE,
  CATEGORY_SUGGESTION_MIN_CONFIDENCE,
  DAILY_REPORT_LIMIT,
  PHOTO_CONTENT_TYPES,
  REPORT_PHOTO_MAX_BYTES,
  REPORT_PHOTO_MAX_COUNT,
  categorySuggestionBodySchema,
  categorySuggestionSchema,
  myReportSchema,
  myReportsQuerySchema,
  pageSchema,
  reportReceiptSchema,
  submitReportFieldsSchema,
  type CategorySuggestion,
  type CategorySuggestionBody,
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
import { CategorySuggestionService } from './category-suggestion.service.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(CategorySuggestionService) private readonly suggestions: CategorySuggestionService,
  ) {}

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

  @Post('category-suggestion')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Suggest a category while the resident types',
    description:
      'Reads what the resident has typed and suggests the category it describes. With `lat` and `lng` it also names the team that handles that category there, when exactly one does. A suggestion only: the category and the team of the issue are still decided from the photos after the report is sent. Stores nothing. Send the category the resident keeps or changes as `category` with the report.',
    whenToUse: `While the description field of the report form is filled, after the resident pauses typing (debounce about one second). Preselect the category when \`confidence\` is at least ${CATEGORY_SUGGESTION_MIN_CONFIDENCE}; otherwise suggest nothing.`,
    usedBy: ['resident-app'],
    access: 'device',
    body: categorySuggestionBodySchema,
    response: {
      description: 'The suggestion. `category` is null when the text does not say enough.',
      schema: categorySuggestionSchema,
      example: {
        category: 'pothole',
        confidence: 0.82,
        team: { name: { en: 'Roads and sidewalks', ar: 'الطرقات والأرصفة' } },
      },
    },
    errors: [
      {
        code: 'RATE_LIMITED',
        when: `More than ${CATEGORY_SUGGESTIONS_PER_MINUTE} suggestions in a minute from one device. \`Retry-After\` says when to ask again; keep the form usable meanwhile.`,
      },
    ],
    notes: [
      'Always answers, even when the AI service is down: it then suggests from keywords.',
      'Does not count against the daily report limit.',
    ],
  })
  suggestCategory(
    @CurrentDevice() deviceId: string,
    @Body(new ZodValidationPipe(categorySuggestionBodySchema)) body: CategorySuggestionBody,
  ): Promise<CategorySuggestion> {
    return this.suggestions.suggest(deviceId, body);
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
            heldBack: false,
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
      'An issue nobody has checked yet (`heldBack: true`) is in this list and nowhere else a resident can look: not in the public list, the map or the nearby search, and it has no public page.',
    ],
  })
  mine(
    @CurrentDevice() deviceId: string,
    @Query(new ZodValidationPipe(myReportsQuerySchema)) query: PageQuery,
  ): Promise<Page<MyReport>> {
    return this.reports.mine(deviceId, query);
  }
}
