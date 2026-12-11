/**
 * pnpm db:seed: local development only. Safe to run repeatedly.
 *
 * Creates the demo municipality with its own database, its field roles, one staff
 * account per role, and a handful of issues in different states, then copies them
 * to the issue index. Enough for the dashboards to show real data.
 *
 * Every staff account signs in with SEED_STAFF_PASSWORD from .env.
 * The boundary is a placeholder rectangle around Jounieh, NOT real municipal data.
 */
import type { IssueCategory, IssueSeverity, IssueStatus, LocalizedText } from '@nit/shared';
import { eq, sql } from 'drizzle-orm';
import {
  createMainDb,
  createMunicipalityDb,
  envSecretResolver,
  type MunicipalityDb,
} from '../client.js';
import { loadRootEnv, requireEnv } from '../env.js';
import { newId } from '../ids.js';
import { createIssueFromReport, recordIssueChange } from '../issues/issue-writes.js';
import { geoPoint } from '../keyset.js';
import { toLocalizedColumns } from '../localized.js';
import { account, municipality, report, type DbRef } from '../main/schema.js';
import { migrateMunicipality } from '../migrate.js';
import {
  TENANT_META_MUNICIPALITY_ID,
  fieldRole,
  issue,
  staff,
  tenantMeta,
} from '../municipality/schema.js';
import { hashPassword } from '../password.js';
import { syncIssueIndex } from '../sync/index-sync.js';

const DEMO = {
  id: 'mun_demo',
  slug: 'demo',
  // French is left out on purpose: it shows the fallback, and is what the
  // translation model will fill in once it is connected.
  name: { ar: 'بلدية تجريبية', en: 'Demo Municipality' },
  database: 'nit_mun_demo',
  boundaryWkt: 'MULTIPOLYGON(((35.60 33.96, 35.66 33.96, 35.66 34.00, 35.60 34.00, 35.60 33.96)))',
};

const FIELD_ROLES: {
  key: string;
  name: LocalizedText;
  description: LocalizedText;
  categories: IssueCategory[];
}[] = [
  {
    key: 'roads',
    name: { en: 'Roads and sidewalks', ar: 'الطرقات والأرصفة' },
    description: {
      en: 'Potholes, damaged asphalt, broken sidewalks and missing traffic signs.',
      ar: 'الحفر والإسفلت المتضرر والأرصفة المكسورة وإشارات السير المفقودة.',
    },
    categories: ['pothole', 'road_damage', 'sidewalk', 'traffic_sign'],
  },
  {
    key: 'lighting',
    name: { en: 'Street lighting', ar: 'إنارة الشوارع' },
    description: {
      en: 'Street lights that are off, flickering or damaged.',
      ar: 'أعمدة الإنارة المطفأة أو المتقطعة أو المتضررة.',
    },
    categories: ['streetlight'],
  },
  {
    key: 'sanitation',
    name: { en: 'Sanitation and water', ar: 'النظافة والمياه' },
    description: {
      en: 'Garbage, sewage, water leaks, fallen trees and stray animals.',
      ar: 'النفايات والصرف الصحي وتسرب المياه والأشجار المتساقطة والحيوانات الشاردة.',
    },
    categories: ['garbage', 'sewage', 'water_leak', 'fallen_tree', 'stray_animals'],
  },
];

const STAFF: {
  email: string;
  displayName: string;
  role: 'master_admin' | 'municipality_manager' | 'field_officer';
  fieldRole?: string;
}[] = [
  { email: 'admin@demo.test', displayName: 'Platform Admin', role: 'master_admin' },
  { email: 'manager@demo.test', displayName: 'Demo Manager', role: 'municipality_manager' },
  {
    email: 'roads@demo.test',
    displayName: 'Roads Officer',
    role: 'field_officer',
    fieldRole: 'roads',
  },
  {
    email: 'lighting@demo.test',
    displayName: 'Lighting Officer',
    role: 'field_officer',
    fieldRole: 'lighting',
  },
  {
    email: 'sanitation@demo.test',
    displayName: 'Sanitation Officer',
    role: 'field_officer',
    fieldRole: 'sanitation',
  },
];

/** Reference codes use only Crockford characters, so `SEED-0001` is a valid one. */
const ISSUES: {
  refCode: string;
  category: IssueCategory;
  severity: IssueSeverity;
  status: IssueStatus;
  title: LocalizedText;
  description?: LocalizedText;
  lat: number;
  lng: number;
  daysAgo: number;
  fieldRole: string | null;
  needsReview?: boolean;
}[] = [
  {
    refCode: 'SEED-0001',
    category: 'pothole',
    severity: 'high',
    status: 'reported',
    title: { en: 'Deep pothole near the school', ar: 'حفرة عميقة قرب المدرسة' },
    description: { ar: 'الحفرة كبيرة والسيارات تتضرر' },
    lat: 33.981,
    lng: 35.631,
    daysAgo: 0,
    fieldRole: 'roads',
  },
  {
    refCode: 'SEED-0002',
    category: 'streetlight',
    severity: 'medium',
    status: 'acknowledged',
    title: { en: 'Street light off on the main road', ar: 'عمود إنارة مطفأ على الطريق العام' },
    lat: 33.975,
    lng: 35.62,
    daysAgo: 2,
    fieldRole: 'lighting',
  },
  {
    refCode: 'SEED-0003',
    category: 'garbage',
    severity: 'medium',
    status: 'in_progress',
    title: { en: 'Garbage not collected for a week', ar: 'النفايات لم تُجمع منذ أسبوع' },
    lat: 33.99,
    lng: 35.645,
    daysAgo: 5,
    fieldRole: 'sanitation',
  },
  {
    refCode: 'SEED-0004',
    category: 'water_leak',
    severity: 'critical',
    status: 'reported',
    title: { en: 'Water pipe burst on the sidewalk', ar: 'انفجار أنبوب مياه على الرصيف' },
    lat: 33.968,
    lng: 35.61,
    daysAgo: 1,
    fieldRole: 'sanitation',
  },
  {
    refCode: 'SEED-0005',
    category: 'sidewalk',
    severity: 'low',
    status: 'resolved',
    title: { en: 'Broken sidewalk tiles', ar: 'بلاط رصيف مكسور' },
    lat: 33.985,
    lng: 35.655,
    daysAgo: 12,
    fieldRole: 'roads',
  },
  {
    refCode: 'SEED-0006',
    category: 'other',
    severity: 'low',
    status: 'reported',
    title: { en: 'Unclear photo, needs a look', ar: 'صورة غير واضحة، تحتاج مراجعة' },
    lat: 33.97,
    lng: 35.64,
    daysAgo: 0,
    fieldRole: null,
    needsReview: true,
  },
  {
    refCode: 'SEED-0007',
    category: 'fallen_tree',
    severity: 'high',
    status: 'cant_fix',
    title: { en: 'Fallen tree on private land', ar: 'شجرة متساقطة في أرض خاصة' },
    lat: 33.995,
    lng: 35.615,
    daysAgo: 20,
    fieldRole: 'sanitation',
  },
];

/** The moves a seeded issue made to reach its status, so its history reads correctly. */
const PATH_TO: Record<IssueStatus, IssueStatus[]> = {
  reported: [],
  acknowledged: ['acknowledged'],
  in_progress: ['acknowledged', 'in_progress'],
  resolved: ['acknowledged', 'in_progress', 'resolved'],
  cant_fix: ['acknowledged', 'cant_fix'],
  rejected: ['rejected'],
  duplicate: ['duplicate'],
};

loadRootEnv();
if (process.env.NODE_ENV === 'production') {
  throw new Error('db:seed creates demo data and must not run in production');
}
const staffPassword = requireEnv('SEED_STAFF_PASSWORD');

const mainUrl = new URL(requireEnv('MAIN_DATABASE_URL'));
const main = createMainDb(mainUrl.toString(), 2);

const dbRef: DbRef = {
  host: mainUrl.hostname,
  port: Number(mainUrl.port || 5432),
  database: DEMO.database,
  user: decodeURIComponent(mainUrl.username),
  passwordSecret: 'TENANT_DB_PASSWORD',
};

async function seedFieldRoles(db: MunicipalityDb): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const role of FIELD_ROLES) {
    const [existing] = await db
      .select({ id: fieldRole.id })
      .from(fieldRole)
      .where(eq(fieldRole.nameEn, role.name.en as string))
      .limit(1);
    if (existing) {
      ids.set(role.key, existing.id);
      continue;
    }
    const id = newId('fieldRole');
    const name = toLocalizedColumns(role.name);
    const description = toLocalizedColumns(role.description);
    await db.insert(fieldRole).values({
      id,
      nameEn: name.en,
      nameAr: name.ar,
      nameFr: name.fr,
      nameI18n: name.i18n,
      descriptionEn: description.en,
      descriptionAr: description.ar,
      descriptionFr: description.fr,
      descriptionI18n: description.i18n,
      categories: role.categories,
    });
    ids.set(role.key, id);
  }
  return ids;
}

async function seedStaff(db: MunicipalityDb, roleIds: Map<string, string>): Promise<void> {
  const passwordHash = await hashPassword(staffPassword);
  for (const person of STAFF) {
    const municipalityId = person.role === 'master_admin' ? null : DEMO.id;
    const [row] = await main.db
      .insert(account)
      .values({
        id: newId('account'),
        email: person.email,
        passwordHash,
        displayName: person.displayName,
        role: person.role,
        municipalityId,
      })
      .onConflictDoUpdate({
        target: account.email,
        set: { passwordHash, status: 'active', updatedAt: sql`now()` },
      })
      .returning({ id: account.id });
    if (!row || person.role === 'master_admin') continue;

    const fieldRoleId = person.fieldRole ? (roleIds.get(person.fieldRole) ?? null) : null;
    await db
      .insert(staff)
      .values({
        accountId: row.id,
        displayName: person.displayName,
        role: person.role,
        fieldRoleId,
      })
      .onConflictDoUpdate({ target: staff.accountId, set: { fieldRoleId, active: true } });
  }
}

async function seedIssues(db: MunicipalityDb, roleIds: Map<string, string>): Promise<number> {
  let created = 0;
  for (const seed of ISSUES) {
    const [exists] = await main.db
      .select({ id: report.id })
      .from(report)
      .where(eq(report.refCode, seed.refCode))
      .limit(1);
    if (exists) continue;

    const reportedAt = new Date(Date.now() - seed.daysAgo * 86_400_000);
    const reportId = newId('report', reportedAt.getTime());
    const photos = [
      { path: `seed/${seed.refCode}.jpg`, contentType: 'image/jpeg' as const, bytes: 0 },
    ];
    await main.db.insert(report).values({
      id: reportId,
      refCode: seed.refCode,
      deviceKey: 'seed-device',
      municipalityId: DEMO.id,
      location: geoPoint(seed),
      description: seed.description ? Object.values(seed.description)[0] : null,
      locale: 'ar',
      photos,
      createdAt: reportedAt,
    });

    const issueId = await db.transaction(async (tx) => {
      const result = await createIssueFromReport(tx, {
        reportId,
        refCode: seed.refCode,
        status: 'reported',
        category: seed.category,
        severity: seed.severity,
        title: seed.title,
        description: seed.description ?? null,
        location: seed,
        fieldRoleId: seed.fieldRole ? (roleIds.get(seed.fieldRole) ?? null) : null,
        needsReview: seed.needsReview ?? false,
        reportedAt,
        photos,
      });
      let from: IssueStatus = 'reported';
      for (const to of PATH_TO[seed.status]) {
        await tx
          .update(issue)
          .set({
            status: to,
            version: sql`${issue.version} + 1`,
            resolvedAt: to === 'resolved' ? sql`now()` : undefined,
            updatedAt: sql`now()`,
          })
          .where(eq(issue.id, result.issueId));
        await recordIssueChange(tx, result.issueId, [
          {
            type: 'status_changed',
            actorType: 'system',
            fromStatus: from,
            toStatus: to,
            note: 'Seeded',
          },
        ]);
        from = to;
      }
      return result.issueId;
    });

    await main.db
      .update(report)
      .set({ status: 'routed', issueId, routedAt: sql`now()` })
      .where(eq(report.id, reportId));
    created++;
  }
  return created;
}

try {
  const existing = await main.pool.query('select 1 from pg_database where datname = $1', [
    DEMO.database,
  ]);
  if (existing.rowCount === 0) {
    // The identifier is the constant above, not user input.
    await main.pool.query(`create database "${DEMO.database}"`);
    console.log(`created database ${DEMO.database}`);
  }

  const name = toLocalizedColumns(DEMO.name);
  const boundary = sql<string>`ST_GeogFromText(${DEMO.boundaryWkt})`;
  await main.db
    .insert(municipality)
    .values({
      id: DEMO.id,
      slug: DEMO.slug,
      nameEn: name.en,
      nameAr: name.ar,
      nameFr: name.fr,
      nameI18n: name.i18n,
      status: 'active',
      dbRef,
      boundary,
    })
    .onConflictDoUpdate({
      target: municipality.id,
      set: { status: 'active', dbRef, boundary, updatedAt: sql`now()` },
    });

  const tenant = createMunicipalityDb(dbRef, envSecretResolver, { max: 2 });
  try {
    await migrateMunicipality(tenant.pool);
    await tenant.db
      .insert(tenantMeta)
      .values({ key: TENANT_META_MUNICIPALITY_ID, value: DEMO.id })
      .onConflictDoUpdate({ target: tenantMeta.key, set: { value: DEMO.id } });

    const roleIds = await seedFieldRoles(tenant.db);
    await seedStaff(tenant.db, roleIds);
    const created = await seedIssues(tenant.db, roleIds);
    const sync = await syncIssueIndex({
      mainDb: main.db,
      tenantDb: tenant.db,
      municipalityId: DEMO.id,
    });
    console.log(
      `seeded ${DEMO.id}: ${FIELD_ROLES.length} field roles, ${STAFF.length} staff, ${created} new issues, ${sync.upserted} index rows updated`,
    );
  } finally {
    await tenant.pool.end();
  }
} finally {
  await main.pool.end();
}
