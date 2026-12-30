export type PhotoErrorCode = "type" | "size" | "read";

export class PhotoError extends Error {
  constructor(public code: PhotoErrorCode) {
    super(code);
  }
}

export const photoTypes = "image/jpeg,image/png,image/webp";
/** The API takes 1 to 3 photos, up to 8 MB each. */
export const maxPhotos = 3;
const maxBytes = 8 * 1024 * 1024;
const maxDimension = 2000;

/**
 * Checks a photo and redraws it as a smaller JPEG. Redrawing also drops the hidden data phones
 * add, such as where the photo was taken. Throws `PhotoError`.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!photoTypes.split(",").includes(file.type)) throw new PhotoError("type");
  if (file.size > maxBytes) throw new PhotoError("size");
  const bitmap = await createImageBitmap(file).catch(() => { throw new PhotoError("read"); });
  const ratio = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * ratio);
  canvas.height = Math.round(bitmap.height * ratio);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new PhotoError("read");
  return blob;
}

const logoDimension = 512;
/** The API takes a logo up to 1 MB. */
const logoBytes = 1024 * 1024;

/**
 * Checks a logo and redraws it small. It stays a PNG, so a see-through background survives
 * and the logo sits well on light and dark pages. Throws `PhotoError`.
 */
export async function prepareLogo(file: File): Promise<Blob> {
  if (!photoTypes.split(",").includes(file.type)) throw new PhotoError("type");
  if (file.size > maxBytes) throw new PhotoError("size");
  const bitmap = await createImageBitmap(file).catch(() => { throw new PhotoError("read"); });
  const ratio = Math.min(1, logoDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new PhotoError("read");
  if (blob.size > logoBytes) throw new PhotoError("size");
  return blob;
}
