export type PhotoErrorCode = "type" | "size" | "read" | "preview" | "decode";

export class PhotoError extends Error {
  constructor(public code: PhotoErrorCode) {
    super(code);
  }
}

const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
const maxBytes = 8 * 1024 * 1024;
const maxDimension = 1000;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new PhotoError("read"));
    reader.readAsDataURL(file);
  });
}

function resize(source: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const ratio = Math.min(1, maxDimension / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = image.width * ratio;
      canvas.height = image.height * ratio;
      const context = canvas.getContext("2d");
      if (!context) return reject(new PhotoError("preview"));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.75));
    };
    image.onerror = () => reject(new PhotoError("decode"));
    image.src = source;
  });
}

/** Validates an uploaded photo and returns a resized JPEG data URL. Throws `PhotoError`. */
export async function readPhoto(file: File): Promise<string> {
  if (!allowedTypes.includes(file.type)) throw new PhotoError("type");
  if (file.size > maxBytes) throw new PhotoError("size");
  return resize(await readAsDataUrl(file));
}
