import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  isNull,
  municipalitySchema,
  or,
  recordIssueChange,
  sql,
  toLocalizedColumns,
  toLocalizedText,
  type MunicipalityDb,
} from '@nit/db';
import {
  CORE_LOCALES,
  completeTranslations,
  type TranslatedText,
  type Translator,
} from '@nit/shared';
import { TRANSLATOR } from '../ai/ai.module.js';

const { issue, fieldRole } = municipalitySchema;

/** Issues older than this are not swept: their languages are settled. */
const SWEEP_WINDOW_DAYS = 30;
const SWEEP_BATCH = 100;

type Columns = {
  en: string | null;
  ar: string | null;
  fr: string | null;
  i18n: Record<string, string>;
  mt: string[];
};

function toTranslated(columns: Columns): TranslatedText {
  return { text: toLocalizedText(columns), machineTranslated: columns.mt };
}

/** Database columns for a translated text, under a column prefix such as `title`. */
function columnsOf<P extends string>(prefix: P, value: TranslatedText) {
  const c = toLocalizedColumns(value.text);
  return {
    [`${prefix}En`]: c.en,
    [`${prefix}Ar`]: c.ar,
    [`${prefix}Fr`]: c.fr,
    [`${prefix}I18n`]: c.i18n,
    [`${prefix}Mt`]: value.machineTranslated,
  };
}

function changed(before: TranslatedText, after: TranslatedText): boolean {
  return after.machineTranslated.length !== before.machineTranslated.length;
}

/**
 * Fills the languages nobody entered, through the translation model. Text a person
 * wrote is never overwritten (`completeTranslations` in @nit/shared), and a language
 * the model could not do stays missing until the next sweep.
 */
@Injectable()
export class TranslationService {
  constructor(@Inject(TRANSLATOR) private readonly translator: Translator) {}

  /** Returns true when something was added. */
  async translateIssue(db: MunicipalityDb, id: string): Promise<boolean> {
    const [row] = await db
      .select({
        version: issue.version,
        titleEn: issue.titleEn,
        titleAr: issue.titleAr,
        titleFr: issue.titleFr,
        titleI18n: issue.titleI18n,
        titleMt: issue.titleMt,
        descriptionEn: issue.descriptionEn,
        descriptionAr: issue.descriptionAr,
        descriptionFr: issue.descriptionFr,
        descriptionI18n: issue.descriptionI18n,
        descriptionMt: issue.descriptionMt,
      })
      .from(issue)
      .where(eq(issue.id, id))
      .limit(1);
    if (!row) return false;

    const title = toTranslated({
      en: row.titleEn,
      ar: row.titleAr,
      fr: row.titleFr,
      i18n: row.titleI18n,
      mt: row.titleMt,
    });
    const description = toTranslated({
      en: row.descriptionEn,
      ar: row.descriptionAr,
      fr: row.descriptionFr,
      i18n: row.descriptionI18n,
      mt: row.descriptionMt,
    });
    // The model is called outside the transaction: it is slow, and holds no lock.
    const [newTitle, newDescription] = await Promise.all([
      completeTranslations(title, this.translator, CORE_LOCALES),
      completeTranslations(description, this.translator, CORE_LOCALES),
    ]);
    if (!changed(title, newTitle) && !changed(description, newDescription)) return false;

    return db.transaction(async (tx) => {
      // Only if nobody changed the issue meanwhile; otherwise the next sweep retries.
      const updated = await tx
        .update(issue)
        .set({
          ...columnsOf('title', newTitle),
          ...columnsOf('description', newDescription),
          version: sql`${issue.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(issue.id, id), eq(issue.version, row.version)))
        .returning({ id: issue.id });
      if (updated.length === 0) return false;
      // No history entry (nobody acted), but the index must get the new languages.
      await recordIssueChange(tx, id, []);
      return true;
    });
  }

  async translateFieldRole(db: MunicipalityDb, id: string): Promise<boolean> {
    const [row] = await db.select().from(fieldRole).where(eq(fieldRole.id, id)).limit(1);
    if (!row) return false;
    const name = toTranslated({
      en: row.nameEn,
      ar: row.nameAr,
      fr: row.nameFr,
      i18n: row.nameI18n,
      mt: row.nameMt,
    });
    const description = toTranslated({
      en: row.descriptionEn,
      ar: row.descriptionAr,
      fr: row.descriptionFr,
      i18n: row.descriptionI18n,
      mt: row.descriptionMt,
    });
    const [newName, newDescription] = await Promise.all([
      completeTranslations(name, this.translator, CORE_LOCALES),
      completeTranslations(description, this.translator, CORE_LOCALES),
    ]);
    if (!changed(name, newName) && !changed(description, newDescription)) return false;

    // Only if a person did not edit it meanwhile (their edit wins).
    const updated = await db
      .update(fieldRole)
      .set({
        ...columnsOf('name', newName),
        ...columnsOf('description', newDescription),
        updatedAt: sql`now()`,
      })
      // Compared to the millisecond: the database keeps microseconds, a JS date does not.
      .where(
        and(
          eq(fieldRole.id, id),
          sql`date_trunc('milliseconds', ${fieldRole.updatedAt}) = ${row.updatedAt.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: fieldRole.id });
    return updated.length === 1;
  }

  /** Recent records still missing a core language, for the sweep. */
  async missing(db: MunicipalityDb): Promise<{ target: 'issue' | 'field_role'; id: string }[]> {
    const [issues, roles] = await Promise.all([
      db
        .select({ id: issue.id })
        .from(issue)
        .where(
          and(
            gte(issue.reportedAt, sql`now() - make_interval(days => ${SWEEP_WINDOW_DAYS})`),
            or(isNull(issue.titleEn), isNull(issue.titleAr), isNull(issue.titleFr)),
          ),
        )
        // Newest first (IDs sort by time): a few records the model keeps failing on
        // cannot hold the batch and keep newer ones from ever being reached.
        .orderBy(desc(issue.id))
        .limit(SWEEP_BATCH),
      db
        .select({ id: fieldRole.id })
        .from(fieldRole)
        .where(or(isNull(fieldRole.nameEn), isNull(fieldRole.nameAr), isNull(fieldRole.nameFr)))
        .orderBy(desc(fieldRole.id))
        .limit(SWEEP_BATCH),
    ]);
    return [
      ...issues.map(({ id }) => ({ target: 'issue' as const, id })),
      ...roles.map(({ id }) => ({ target: 'field_role' as const, id })),
    ];
  }
}
