import { z } from 'zod';

/** Header that carries an anonymous resident's device ID on every resident request. */
export const DEVICE_ID_HEADER = 'X-Device-Id';

/** Reports one device may submit per report day. */
export const DAILY_REPORT_LIMIT = 10;

/** Issues one device may support (+1) per report day. Far above what a resident does. */
export const DAILY_SUPPORT_LIMIT = 30;

/** "Is it still there?" answers one device may give per report day. */
export const DAILY_STILL_THERE_LIMIT = 30;

/** A report day runs from midnight to midnight, Lebanon time. */
export const REPORT_DAY_TIME_ZONE = 'Asia/Beirut';

/**
 * `dev_`, a random part, a dot and the server's signature of the random part (both
 * base64url). Only the server can make a valid one, so it cannot be guessed or forged.
 */
export const DEVICE_ID_PATTERN = /^dev_[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;

export const deviceIdSchema = z
  .string()
  .regex(DEVICE_ID_PATTERN)
  .describe('Anonymous device ID issued by `POST /v1/devices`. Opaque: store it and send it back.');

export const issuedDeviceSchema = z.object({ deviceId: deviceIdSchema });
export type IssuedDevice = z.infer<typeof issuedDeviceSchema>;

export const reportQuotaSchema = z.object({
  limit: z.number().int().describe('Reports allowed per report day.'),
  used: z.number().int().describe('Reports this device has submitted today.'),
  remaining: z.number().int().describe('Reports it can still submit today.'),
  resetsAt: z
    .string()
    .describe('When `used` goes back to 0: the next midnight in Lebanon, as ISO 8601 UTC.'),
});
export type ReportQuota = z.infer<typeof reportQuotaSchema>;
