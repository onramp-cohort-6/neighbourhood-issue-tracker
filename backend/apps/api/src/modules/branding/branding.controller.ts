import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  Patch,
  Put,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  LOGO_MAX_BYTES,
  PHOTO_CONTENT_TYPES,
  brandingSchema,
  updateBrandingBodySchema,
  type Branding,
  type UpdateBrandingBody,
} from '@nit/shared';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc, type ApiDocOptions } from '../../common/docs/api-doc.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PhotoFilesPipe, type ValidatedPhoto } from '../../common/upload/photo-files.pipe.js';
import {
  PHOTOS_FIELD,
  PhotoUploadInterceptor,
} from '../../common/upload/photo-upload.interceptor.js';
import type { BrandingOwner } from './branding.repository.js';
import { BrandingService } from './branding.service.js';

const EXAMPLE = {
  themeColor: '#1b5e3c',
  logoUrl: '/v1/media/branding/2026/12/med_01jf3k8q2m7x9v4t6r1p0s5n8b.png?exp=1766400000&sig=…',
};

const MANAGER = ['municipality_manager'] as const;
const ADMIN = ['master_admin'] as const;

const LOGO_UPLOAD = {
  field: PHOTOS_FIELD,
  minFiles: 1,
  maxFiles: 1,
  maxBytes: LOGO_MAX_BYTES,
  contentTypes: PHOTO_CONTENT_TYPES,
};

const response = (description: string): ApiDocOptions['response'] => ({
  description,
  schema: brandingSchema,
  example: EXAMPLE,
});

const LOGO_NOTES = [
  `Send \`multipart/form-data\` with the image in \`${PHOTOS_FIELD}\`. Shrink it first: a logo is shown small.`,
  'The previous logo is deleted. SVG is not accepted.',
];

/** Staff of a municipality act on their own municipality, never on one named in the request. */
function ownMunicipality(staff: StaffPrincipal): BrandingOwner {
  if (!staff.municipalityId) throw new AppError('FORBIDDEN', 'Not staff of a municipality');
  return { municipalityId: staff.municipalityId };
}

@Controller()
export class BrandingController {
  constructor(@Inject(BrandingService) private readonly branding: BrandingService) {}

  @Get('branding')
  @ApiTags('municipalities')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiDoc({
    summary: 'The logo and colour of the platform',
    description:
      'How the platform itself looks, where no municipality is chosen. Each municipality has its own in `GET /v1/municipalities`.',
    whenToUse: 'On the sign-in page and in the admin dashboard.',
    usedBy: ['resident-app', 'staff-dashboard', 'admin-dashboard'],
    access: 'public',
    response: response('The platform branding. Both fields are null until the admin sets them.'),
  })
  platform(): Promise<Branding> {
    return this.branding.get('platform');
  }

  @Patch('staff/branding')
  @ApiTags('staff: team')
  @ApiDoc({
    summary: 'Set the colour of your municipality',
    description:
      'Residents and staff of the municipality see the app in this colour. Any colour is accepted: the apps choose readable text for it.',
    whenToUse: 'On the settings screen of a municipality.',
    usedBy: ['staff-dashboard'],
    access: MANAGER,
    body: updateBrandingBodySchema,
    response: response('The branding after the change.'),
  })
  setColor(
    @CurrentStaff() staff: StaffPrincipal,
    @Body(new ZodValidationPipe(updateBrandingBodySchema)) body: UpdateBrandingBody,
  ): Promise<Branding> {
    return this.branding.setColor(ownMunicipality(staff), body);
  }

  @Put('staff/branding/logo')
  @ApiTags('staff: team')
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiDoc({
    summary: 'Set the logo of your municipality',
    description: 'Replaces the logo residents and staff of the municipality see.',
    whenToUse: 'On the settings screen of a municipality.',
    usedBy: ['staff-dashboard'],
    access: MANAGER,
    upload: LOGO_UPLOAD,
    response: response('The branding with the new logo.'),
    errors: ['FILE_TOO_LARGE', 'UNSUPPORTED_FILE_TYPE'],
    notes: LOGO_NOTES,
  })
  setLogo(
    @CurrentStaff() staff: StaffPrincipal,
    @UploadedFiles(new PhotoFilesPipe({ min: 1, max: 1 })) logos: ValidatedPhoto[],
  ): Promise<Branding> {
    return this.branding.setLogo(ownMunicipality(staff), logos[0] as ValidatedPhoto);
  }

  @Delete('staff/branding/logo')
  @ApiTags('staff: team')
  @ApiDoc({
    summary: 'Remove the logo of your municipality',
    description: 'Goes back to the default mark. Calling again changes nothing.',
    whenToUse: 'On the settings screen of a municipality.',
    usedBy: ['staff-dashboard'],
    access: MANAGER,
    response: response('The branding without a logo.'),
  })
  removeLogo(@CurrentStaff() staff: StaffPrincipal): Promise<Branding> {
    return this.branding.removeLogo(ownMunicipality(staff));
  }

  @Patch('admin/branding')
  @ApiTags('admin')
  @ApiDoc({
    summary: 'Set the colour of the platform',
    description: 'The colour of the sign-in page and the admin dashboard.',
    whenToUse: 'On the settings screen of the admin dashboard.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    body: updateBrandingBodySchema,
    response: response('The platform branding after the change.'),
  })
  setPlatformColor(
    @Body(new ZodValidationPipe(updateBrandingBodySchema)) body: UpdateBrandingBody,
  ): Promise<Branding> {
    return this.branding.setColor('platform', body);
  }

  @Put('admin/branding/logo')
  @ApiTags('admin')
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiDoc({
    summary: 'Set the logo of the platform',
    description: 'Replaces the logo of the sign-in page and the admin dashboard.',
    whenToUse: 'On the settings screen of the admin dashboard.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    upload: LOGO_UPLOAD,
    response: response('The platform branding with the new logo.'),
    errors: ['FILE_TOO_LARGE', 'UNSUPPORTED_FILE_TYPE'],
    notes: LOGO_NOTES,
  })
  setPlatformLogo(
    @UploadedFiles(new PhotoFilesPipe({ min: 1, max: 1 })) logos: ValidatedPhoto[],
  ): Promise<Branding> {
    return this.branding.setLogo('platform', logos[0] as ValidatedPhoto);
  }

  @Delete('admin/branding/logo')
  @ApiTags('admin')
  @ApiDoc({
    summary: 'Remove the logo of the platform',
    description: 'Goes back to the default mark. Calling again changes nothing.',
    whenToUse: 'On the settings screen of the admin dashboard.',
    usedBy: ['admin-dashboard'],
    access: ADMIN,
    response: response('The platform branding without a logo.'),
  })
  removePlatformLogo(): Promise<Branding> {
    return this.branding.removeLogo('platform');
  }
}
