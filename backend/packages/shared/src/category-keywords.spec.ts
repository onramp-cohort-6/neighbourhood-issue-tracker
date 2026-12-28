import { describe, expect, it } from 'vitest';
import { categoryFromKeywords } from './category-keywords.js';

describe('categoryFromKeywords', () => {
  it.each([
    ['There is a deep pothole near the school', 'pothole'],
    ['A hole in the road', 'pothole'],
    ['Two POTHOLES on our street', 'pothole'],
    ['Un nid-de-poule devant la banque', 'pothole'],
    ['في حفرة كبيرة بالطريق', 'pothole'],
    ['Broken street light', 'streetlight'],
    ['The streetlights are off', 'streetlight'],
    ['Le lampadaire est éteint', 'streetlight'],
    ['الضو مطفي', 'streetlight'],
    ['في زبالة بالشارع', 'garbage'],
    ['والنفايات مكدسة', 'garbage'],
    ['Water leaking from a pipe', 'water_leak'],
    ['المي عم تفوت عالبيت', 'water_leak'],
    ['المجارير طايفة عالطريق', 'sewage'],
    ['مشكلة بالصرف الصحي', 'sewage'],
    ['Le trottoir est cassé', 'sidewalk'],
    ['شجرة واقعة', 'fallen_tree'],
    ['Stop sign knocked down', 'traffic_sign'],
    ['Stray dogs at night', 'stray_animals'],
    ['The asphalt is cracked along the whole street', 'road_damage'],
    ['مطبات عالطريق', 'road_damage'],
  ])('reads "%s" as %s', (text, category) => {
    expect(categoryFromKeywords(text)).toBe(category);
  });

  it.each([
    'The whole street is dirty',
    'A bench is broken, located near the school',
    'The design of the crossing is dangerous',
    'There is a slight smell',
    'An unidentified object',
    'المقعد مكسور امام المبنى الجميل',
    'رمي مخلفات بناء',
    'The traffic light is stuck',
    'hello',
    '',
  ])('finds no category in "%s"', (text) => {
    expect(categoryFromKeywords(text)).toBeNull();
  });
});
