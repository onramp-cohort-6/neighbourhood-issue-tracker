/**
 * THE TEXT AN ISSUE IS EMBEDDED FROM
 *
 * Three things, most telling first: what the photos show (written by the vision
 * model, always in English), the category in ordinary words, and what the resident
 * wrote, in whatever language. The same function must build the text for every
 * issue: two vectors are comparable only when they were made the same way. So a
 * change here is a change of embedding, exactly like a change of model, and stored
 * vectors have to be made again.
 */
export interface EmbeddingSource {
  category: string;
  sceneDescription: string;
  /** The resident's own words, or an empty string. */
  residentText: string;
}

/**
 * Two of the three candidate models read at most 512 tokens. These bounds keep the
 * whole text under that, including for Arabic, which takes more tokens per word.
 */
const SCENE_MAX_LENGTH = 600;
const RESIDENT_TEXT_MAX_LENGTH = 400;

const oneLine = (text: string, maxLength: number) =>
  text.replace(/\s+/g, ' ').trim().slice(0, maxLength);

export function embeddingText(source: EmbeddingSource): string {
  const scene = oneLine(source.sceneDescription, SCENE_MAX_LENGTH);
  const resident = oneLine(source.residentText, RESIDENT_TEXT_MAX_LENGTH);
  return [
    ...(scene ? [scene] : []),
    // "street light", not "streetlight"; "road damage", not "road_damage".
    `Category: ${source.category.replace(/_/g, ' ')}`,
    ...(resident ? [`Reported as: ${resident}`] : []),
  ].join('\n');
}
