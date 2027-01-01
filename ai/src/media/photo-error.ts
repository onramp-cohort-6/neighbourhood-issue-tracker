export type PhotoErrorReason =
  'origin_not_allowed' | 'too_large' | 'timed_out' | 'unreachable' | 'not_an_image';

/**
 * A report photo that cannot be used: it could not be downloaded, or it is not a
 * picture the platform accepts.
 *
 * `mayPass` separates the two kinds of failure. A download that timed out, or a server
 * that was busy or not answering, may work in a moment: the route answers 503 and the
 * caller may ask again. A file that is not a picture, is too large or sits at an
 * address we do not fetch from will fail the same way every time: the route answers
 * 422, the worker falls back, and the issue is still created for a person to review.
 */
export class PhotoError extends Error {
  readonly mayPass: boolean;

  constructor(
    readonly reason: PhotoErrorReason,
    detail?: string,
    options: { mayPass?: boolean } = {},
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = 'PhotoError';
    this.mayPass = options.mayPass ?? reason === 'timed_out';
  }
}
