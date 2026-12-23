import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './auth.js';
import { idSchema } from './ids.js';
import { localizedTextSchema, type LocalizedText } from './locale.js';
import { TENANT_SCOPED_ROLES } from './roles.js';
import { staffMemberSchema } from './staff.js';

/**
 * STAFF ACCOUNTS AND MUNICIPALITY ONBOARDING
 *
 * Nobody types a password for someone else. Creating an account returns a one-time
 * setup token; the new staff member opens the setup link and chooses their password.
 * The same flow resets a forgotten password: a manager (or the admin) asks for a new
 * setup link. No email is needed for now: the link is handed over by the person who
 * created it. Email delivery is added on top later without changing this contract.
 */
export const ACCOUNT_STATUSES = ['invited', 'active', 'disabled'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const ACCOUNT_TOKEN_PURPOSES = ['invite', 'reset'] as const;
export type AccountTokenPurpose = (typeof ACCOUNT_TOKEN_PURPOSES)[number];

/** How long a setup link works. */
export const ACCOUNT_TOKEN_TTL_HOURS: Record<AccountTokenPurpose, number> = {
  invite: 7 * 24,
  reset: 24,
};

export const SETUP_TOKEN_PATTERN = /^tok_[0-9a-z]{26}\.[A-Za-z0-9_-]{43}$/;

const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .describe(`${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`);

const email = z
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());

const displayName = z.string().trim().min(1).max(120);

/** What the API answers when it creates a setup link. Show it once; it is not stored. */
export const setupLinkSchema = z.object({
  setupToken: z
    .string()
    .describe(
      'One-time secret. Build the link to your setup page with it, e.g. `/setup?token=...`, and hand it to the person. It is never shown again.',
    ),
  purpose: z.enum(ACCOUNT_TOKEN_PURPOSES),
  expiresAt: z.iso.datetime(),
});
export type SetupLink = z.infer<typeof setupLinkSchema>;

// ---- Staff, managed by a municipality manager --------------------------------------

export const createStaffBodySchema = z
  .object({
    email,
    displayName,
    role: z.enum(TENANT_SCOPED_ROLES),
    fieldRoleId: idSchema('fieldRole')
      .nullable()
      .default(null)
      .describe('The team of a field officer. Ignored for managers and viewers.'),
  })
  .strict();
export type CreateStaffBody = z.output<typeof createStaffBodySchema>;

export const updateStaffBodySchema = z
  .object({
    displayName: displayName.optional(),
    role: z.enum(TENANT_SCOPED_ROLES).optional(),
    fieldRoleId: idSchema('fieldRole').nullable().optional(),
    active: z
      .boolean()
      .optional()
      .describe('`false` signs the person out everywhere and stops them signing in.'),
  })
  .strict();
export type UpdateStaffBody = z.output<typeof updateStaffBodySchema>;

export const staffIdParamsSchema = z.object({ accountId: idSchema('account') }).strict();

export const createdStaffSchema = z.object({
  member: staffMemberSchema,
  setupLink: setupLinkSchema,
});
export type CreatedStaff = z.infer<typeof createdStaffSchema>;

// ---- Passwords --------------------------------------------------------------------

export const setupPasswordBodySchema = z
  .object({
    token: z.string().regex(SETUP_TOKEN_PATTERN).describe('The `setupToken` from the link.'),
    password,
  })
  .strict();
export type SetupPasswordBody = z.output<typeof setupPasswordBodySchema>;

export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    newPassword: password,
  })
  .strict();
export type ChangePasswordBody = z.output<typeof changePasswordBodySchema>;

// ---- Municipalities, managed by the platform admin --------------------------------

export const MUNICIPALITY_STATUSES = ['onboarding', 'active', 'suspended'] as const;
export type MunicipalityStatus = (typeof MUNICIPALITY_STATUSES)[number];

/** Rings above this are refused: real municipal boundaries fit easily. */
export const BOUNDARY_MAX_POINTS = 20_000;

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z
  .array(position)
  .min(4)
  .refine(
    (points) => {
      const first = points[0]!;
      const last = points[points.length - 1]!;
      return first[0] === last[0] && first[1] === last[1];
    },
    {
      message: 'A ring must end where it starts',
      params: { code: 'INVALID_FORMAT', format: 'ring' },
    },
  );
const polygon = z.array(ring).min(1);

/** GeoJSON (longitude, latitude), as exported by any GIS tool. */
export const boundarySchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('Polygon'), coordinates: polygon }),
    z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1) }),
  ])
  .refine(
    (shape) =>
      (shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates).flat(2).length <=
      BOUNDARY_MAX_POINTS,
    {
      message: 'Boundary has too many points',
      params: { code: 'TOO_BIG', maximum: BOUNDARY_MAX_POINTS },
    },
  )
  .meta({
    description: 'GeoJSON Polygon or MultiPolygon, coordinates as [longitude, latitude].',
    example: {
      type: 'Polygon',
      coordinates: [
        [
          [35.6, 33.96],
          [35.66, 33.96],
          [35.66, 34.0],
          [35.6, 34.0],
          [35.6, 33.96],
        ],
      ],
    },
  });
export type Boundary = z.infer<typeof boundarySchema>;

export const MUNICIPALITY_SLUG_PATTERN = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;

export const createMunicipalityBodySchema = z
  .object({
    slug: z
      .string()
      .regex(MUNICIPALITY_SLUG_PATTERN)
      .describe('Lower-case letters, digits and dashes, 3 to 40. Fixed for good.'),
    name: localizedTextSchema,
    boundary: boundarySchema.optional().describe('Can be added later; needed before activating.'),
  })
  .strict();
export type CreateMunicipalityBody = z.output<typeof createMunicipalityBodySchema>;

export const updateMunicipalityBodySchema = z
  .object({
    name: localizedTextSchema.optional(),
    boundary: boundarySchema.optional(),
    status: z
      .enum(MUNICIPALITY_STATUSES)
      .optional()
      .describe('`active`: receives reports. `suspended`: stops receiving and staff lose access.'),
  })
  .strict();
export type UpdateMunicipalityBody = z.output<typeof updateMunicipalityBodySchema>;

export const municipalityIdParamsSchema = z
  .object({ municipalityId: z.string().regex(/^mun_[a-z0-9-]{3,40}$/) })
  .strict();

export const adminMunicipalitySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: localizedTextSchema,
  status: z.enum(MUNICIPALITY_STATUSES),
  hasBoundary: z.boolean(),
  staffCount: z.number().int().describe('Accounts that work for it, of any status.'),
  createdAt: z.iso.datetime(),
});
export type AdminMunicipality = Omit<z.infer<typeof adminMunicipalitySchema>, 'name'> & {
  name: LocalizedText;
};

export const createManagerBodySchema = z.object({ email, displayName }).strict();
export type CreateManagerBody = z.output<typeof createManagerBodySchema>;

export const createdManagerSchema = z.object({
  accountId: idSchema('account'),
  setupLink: setupLinkSchema,
});
