import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  LOGIN_MAX_FAILURES,
  REFRESH_TOKEN_TTL_DAYS,
  STAFF_ROLES,
  changePasswordBodySchema,
  loginBodySchema,
  setupPasswordBodySchema,
  refreshBodySchema,
  signInResponseSchema,
  staffProfileSchema,
  tokenPairSchema,
  type ChangePasswordBody,
  type LoginBody,
  type SetupPasswordBody,
  type RefreshBody,
  type SignInResponse,
  type StaffProfile,
  type TokenPair,
} from '@nit/shared';
import { z } from 'zod';
import type { StaffPrincipal } from '../../common/auth/access-token.service.js';
import { CurrentStaff } from '../../common/auth/current-staff.decorator.js';
import { ApiDoc } from '../../common/docs/api-doc.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';

const PROFILE_EXAMPLE = {
  id: 'acc_01jf3k8q2m7x9v4t6r1p0s5n8b',
  email: 'manager@demo.test',
  displayName: 'Demo Manager',
  role: 'municipality_manager',
  municipalityId: 'mun_demo',
};
const TOKENS_EXAMPLE = {
  accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhY2NfMDFqZjNrOHEy...',
  accessTokenExpiresAt: '2026-12-12T10:15:00.000Z',
  refreshToken: 'ses_01jf3k8q2m7x9v4t6r1p0s5n8b.Hc4pQ2nR8sT6uV1wX3yZ5aB7cD9eF0gH2iJ4kL6mN8o',
  refreshTokenExpiresAt: '2027-01-11T10:00:00.000Z',
};

const signedOutSchema = z.object({ signedOut: z.literal(true) });
const passwordChangedSchema = z.object({ passwordChanged: z.literal(true) });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('sign-in')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Sign in a staff member',
    description:
      'Checks email and password and starts a session. Returns a short-lived access token, a refresh token and who signed in.',
    whenToUse:
      'On the dashboard sign-in screen. Use `staff.role` and `staff.municipalityId` to decide which screens to show.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: 'public',
    body: loginBodySchema,
    response: {
      description: 'Signed in.',
      schema: signInResponseSchema,
      example: { ...TOKENS_EXAMPLE, staff: PROFILE_EXAMPLE },
    },
    errors: [
      {
        code: 'INVALID_CREDENTIALS',
        when: 'Wrong email or password, or the account is disabled. Which one is never said.',
      },
      {
        code: 'RATE_LIMITED',
        when: `${LOGIN_MAX_FAILURES} failed sign-ins for this email in 15 minutes. \`Retry-After\` says when to try again.`,
      },
    ],
    notes: [
      `The access token lasts ${ACCESS_TOKEN_TTL_SECONDS / 60} minutes. Send it as \`Authorization: Bearer <accessToken>\`.`,
      `The refresh token lasts ${REFRESH_TOKEN_TTL_DAYS} days. Keep it out of reach of scripts (not in localStorage on a shared machine).`,
      'Email is not case-sensitive.',
    ],
  })
  signIn(@Body(new ZodValidationPipe(loginBodySchema)) body: LoginBody): Promise<SignInResponse> {
    return this.auth.signIn(body);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Get a new access token',
    description:
      'Exchanges the refresh token for a new access token and a new refresh token. The old refresh token stops working.',
    whenToUse:
      'When a request returns `UNAUTHENTICATED` (or just before the access token expires). Replace both stored tokens with the new ones.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: 'public',
    body: refreshBodySchema,
    response: { description: 'New tokens.', schema: tokenPairSchema, example: TOKENS_EXAMPLE },
    errors: [
      {
        code: 'UNAUTHENTICATED',
        when: 'The session expired, was signed out, or the token was already used. Send the user to sign in.',
      },
    ],
    notes: [
      'Each refresh token works once. Using one twice signs the session out everywhere, because it means the token was copied.',
      'If several requests fail at once, refresh once and retry them all; do not refresh in parallel.',
    ],
  })
  refresh(@Body(new ZodValidationPipe(refreshBodySchema)) body: RefreshBody): Promise<TokenPair> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('sign-out')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Sign out',
    description: 'Ends the current session: its refresh token stops working.',
    whenToUse: 'When the user signs out. Delete both stored tokens afterwards.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: STAFF_ROLES,
    response: { description: 'Signed out.', schema: signedOutSchema, example: { signedOut: true } },
    notes: ['The access token in hand keeps working until it expires (at most 15 minutes).'],
  })
  async signOut(@CurrentStaff() staff: StaffPrincipal): Promise<{ signedOut: true }> {
    await this.auth.signOut(staff);
    return { signedOut: true };
  }

  @Get('me')
  @ApiDoc({
    summary: 'Who is signed in?',
    description: 'The signed-in staff member: name, email, role and municipality.',
    whenToUse: 'When the dashboard loads with a stored token, to restore the user and their menus.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: STAFF_ROLES,
    response: {
      description: 'The staff member.',
      schema: staffProfileSchema,
      example: PROFILE_EXAMPLE,
    },
  })
  me(@CurrentStaff() staff: StaffPrincipal): Promise<StaffProfile> {
    return this.auth.profile(staff);
  }

  @Post('setup-password')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Choose a password from a setup link',
    description:
      'Sets the password of a new staff member (invitation) or of one who forgot theirs (reset), then signs them in. The link works once.',
    whenToUse:
      'On the page the setup link opens: read `token` from the link, ask for the new password twice, send it once.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: 'public',
    body: setupPasswordBodySchema,
    response: {
      description: 'Password set and signed in, exactly as after sign-in.',
      schema: signInResponseSchema,
      example: { ...TOKENS_EXAMPLE, staff: PROFILE_EXAMPLE },
    },
    errors: [
      {
        code: 'INVALID_SETUP_TOKEN',
        when: 'The link is unknown, already used, replaced by a newer link, or expired (invitations last 7 days, resets 24 hours).',
      },
    ],
    notes: ['Every other session of the account ends.'],
  })
  setupPassword(
    @Body(new ZodValidationPipe(setupPasswordBodySchema)) body: SetupPasswordBody,
  ): Promise<SignInResponse> {
    return this.auth.setupPassword(body);
  }

  @Post('password')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Change my password',
    description: "Changes the signed-in staff member's password, after checking the current one.",
    whenToUse: 'On the account settings screen.',
    usedBy: ['staff-dashboard', 'admin-dashboard'],
    access: STAFF_ROLES,
    body: changePasswordBodySchema,
    response: {
      description: 'Changed.',
      schema: passwordChangedSchema,
      example: { passwordChanged: true },
    },
    errors: [
      {
        code: 'RATE_LIMITED',
        when: `${LOGIN_MAX_FAILURES} wrong passwords in 15 minutes, counted together with sign-in.`,
      },
    ],
    notes: [
      'A wrong current password is `VALIDATION_FAILED` on `currentPassword` with code `INVALID`, not 401: keep the person signed in.',
      'Every other session ends; this one continues with the same tokens.',
    ],
  })
  async changePassword(
    @CurrentStaff() staff: StaffPrincipal,
    @Body(new ZodValidationPipe(changePasswordBodySchema)) body: ChangePasswordBody,
  ): Promise<{ passwordChanged: true }> {
    await this.auth.changePassword(staff, body);
    return { passwordChanged: true };
  }
}
