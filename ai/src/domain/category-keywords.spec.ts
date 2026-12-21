import { describe, expect, it } from 'vitest';
import { categoryFromKeywords } from './category-keywords.js';

describe('the category a text names by keyword', () => {
  it('finds a category in English, Arabic and French', () => {
    expect(categoryFromKeywords('There is a deep pothole near the school')).toBe('pothole');
    expect(categoryFromKeywords('نفايات متراكمة منذ أسبوع')).toBe('garbage');
    expect(categoryFromKeywords('Le lampadaire ne marche plus')).toBe('streetlight');
    expect(categoryFromKeywords('STRAY DOGS AT NIGHT')).toBe('stray_animals');
  });

  it('takes the first category in its order when the text names two', () => {
    // "hole in the road" is a pothole, although "road" is a word of road damage.
    expect(categoryFromKeywords('a hole in the road')).toBe('pothole');
    expect(categoryFromKeywords('the road is cracked')).toBe('road_damage');
  });

  it('finds nothing in a text that names no category', () => {
    expect(categoryFromKeywords('hello')).toBeNull();
    expect(categoryFromKeywords('مرحبا')).toBeNull();
    expect(categoryFromKeywords('')).toBeNull();
  });
});
