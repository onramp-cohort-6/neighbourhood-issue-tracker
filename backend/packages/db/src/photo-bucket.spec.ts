import { describe, expect, it } from 'vitest';
import { STORED_PATH_PATTERN, logoFolderOf } from './photo-bucket.js';

const ID = `med_${'0'.repeat(26)}`;

describe('stored paths', () => {
  it('accepts photos by month and logos by owner', () => {
    for (const path of [
      `reports/2026/12/${ID}.jpg`,
      `resolutions/2026/01/${ID}.webp`,
      `${logoFolderOf('mun_demo')}/${ID}.png`,
      `${logoFolderOf('mun_e2e-my7hzpjfjerv')}/${ID}.png`,
      `${logoFolderOf('platform')}/${ID}.png`,
      // Where logos were kept before.
      `branding/2026/12/${ID}.png`,
    ]) {
      expect(STORED_PATH_PATTERN.test(path), path).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const path of [
      `branding/${ID}.png`,
      `branding/../reports/${ID}.png`,
      `branding/mun_demo/extra/${ID}.png`,
      `branding/Mun_Demo/${ID}.png`,
      `reports/mun_demo/${ID}.jpg`,
      `other/2026/12/${ID}.jpg`,
      `branding/mun_demo/${ID}.svg`,
    ]) {
      expect(STORED_PATH_PATTERN.test(path), path).toBe(false);
    }
  });
});
