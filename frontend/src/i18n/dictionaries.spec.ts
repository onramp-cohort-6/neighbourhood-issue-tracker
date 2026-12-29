import { describe, expect, it } from "vitest";
import { locales } from "./config";
import { getDictionary } from "./dictionaries";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((all, [key, value]) =>
    typeof value === "string" ? { ...all, [prefix + key]: value } : { ...all, ...flatten(value, `${prefix}${key}.`) }, {});
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
const english = flatten(getDictionary("en"));

describe.each(locales.filter(locale => locale !== "en"))("the %s dictionary", locale => {
  const translated = flatten(getDictionary(locale));

  it("has exactly the keys of the English one", () => {
    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort());
  });

  it("keeps every placeholder", () => {
    const different = Object.keys(english).filter(key => placeholders(english[key]).join() !== placeholders(translated[key] ?? "").join());
    expect(different).toEqual([]);
  });

  it("leaves no text empty", () => {
    expect(Object.keys(translated).filter(key => !translated[key].trim())).toEqual([]);
  });
});
