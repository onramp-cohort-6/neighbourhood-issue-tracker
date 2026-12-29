import { describe, expect, it } from 'vitest';
import { submitReportFieldsSchema } from './report.js';

describe('submitReportFieldsSchema', () => {
  const place = { lat: '33.98', lng: '35.63' };

  it('treats a report as not separate unless the form says so', () => {
    expect(submitReportFieldsSchema.parse(place).separate).toBe(false);
    expect(submitReportFieldsSchema.parse({ ...place, separate: 'false' }).separate).toBe(false);
  });

  it('reads the text field "true" as separate', () => {
    expect(submitReportFieldsSchema.parse({ ...place, separate: 'true' }).separate).toBe(true);
  });

  it('refuses any other value', () => {
    expect(submitReportFieldsSchema.safeParse({ ...place, separate: 'yes' }).success).toBe(false);
  });

  it('takes an address to follow the issue with, cleaned up, and reads an empty field as none', () => {
    const parsed = submitReportFieldsSchema.parse({ ...place, followEmail: '  Lina@Example.ORG ' });
    expect(parsed.followEmail).toBe('lina@example.org');
    expect(
      submitReportFieldsSchema.parse({ ...place, followEmail: '' }).followEmail,
    ).toBeUndefined();
    expect(submitReportFieldsSchema.parse(place).followEmail).toBeUndefined();
  });

  it('refuses a follow address that is not an email', () => {
    expect(submitReportFieldsSchema.safeParse({ ...place, followEmail: 'lina' }).success).toBe(
      false,
    );
  });
});
