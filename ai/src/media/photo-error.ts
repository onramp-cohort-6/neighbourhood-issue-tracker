export type PhotoErrorReason =
  'origin_not_allowed' | 'too_large' | 'timed_out' | 'unreachable' | 'not_an_image';

/**
 * A report photo that cannot be used: it could not be downloaded, or it is not a
 * picture the platform accepts. The route answers 422, the worker falls back, and
 * the issue is still created for a person to review.
 */
export class PhotoError extends Error {
  constructor(
    readonly reason: PhotoErrorReason,
    detail?: string,
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = 'PhotoError';
  }
}
