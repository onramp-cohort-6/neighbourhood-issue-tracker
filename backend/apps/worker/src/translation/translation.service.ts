import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  municipalitySchema,
  or,
  recordIssueChange,
  sql,
  localizedSet,
  localizedFrom,
  type LocalizedRow,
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

/** A row's multilingual field, with the languages the model filled. */
function translatedFrom<P extends string>(
  row: LocalizedRow<P> & { [K in `${P}Mt`]: string[] },
  prefix: P,
): TranslatedText {
  const machineTranslated = (row as unknown as Record<string, string[]>)[`${prefix}Mt`] ?? [];
  return { text: localizedFrom(row, prefix), machineTranslated };
}

/** Database columns for a translated text, under a column prefix such as `title`. */
function columnsOf<P extends string>(prefix: P, value: TranslatedText) {
  return localizedSet(prefix, value.text, value.machineTranslated);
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

    const title = translatedFrom(row, 'title');
    const description = translatedFrom(row, 'description');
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
    const name = translatedFrom(row, 'name');
    const description = translatedFrom(row, 'description');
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

  /**
   * Recent records still missing a core language, for the sweep: in the title, or in a
   * description that exists. An issue the AI did not analyse has a title in every
   * language (the fallback) and the resident's words in one.
   */
  async missing(db: MunicipalityDb): Promise<{ target: 'issue' | 'field_role'; id: string }[]> {
    const hasDescription = or(
      isNotNull(issue.descriptionEn),
      isNotNull(issue.descriptionAr),
      isNotNull(issue.descriptionFr),
      sql`${issue.descriptionI18n} <> '{}'::jsonb`,
    );
    const [issues, roles] = await Promise.all([
      db
        .select({ id: issue.id })
        .from(issue)
        .where(
          and(
            gte(issue.reportedAt, sql`now() - make_interval(days => ${SWEEP_WINDOW_DAYS})`),
            or(
              isNull(issue.titleEn),
              isNull(issue.titleAr),
              isNull(issue.titleFr),
              and(
                hasDescription,
                or(
                  isNull(issue.descriptionEn),
                  isNull(issue.descriptionAr),
                  isNull(issue.descriptionFr),
                ),
              ),
            ),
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
