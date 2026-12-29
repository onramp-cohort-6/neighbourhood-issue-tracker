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
});
