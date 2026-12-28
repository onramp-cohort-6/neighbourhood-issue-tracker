/** Makes a recorded body readable: photos and vectors become a short note about them. */
const MAX_TEXT = 20_000;
const MAX_NUMBERS = 16;

export function shorten(value) {
  if (typeof value === 'string') {
    const photo = /^data:([\w/+.-]+);base64,/.exec(value);
    if (photo) {
      const bytes = Math.floor(((value.length - photo[0].length) * 3) / 4);
      return `[${photo[1]}, ${Math.round(bytes / 1024)} KB, sent as base64]`;
    }
    return value.length > MAX_TEXT
      ? `${value.slice(0, MAX_TEXT)}… [${value.length - MAX_TEXT} more characters]`
      : value;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_NUMBERS && value.every((item) => typeof item === 'number')) {
      return `[${value.length} numbers: ${value.slice(0, 4).join(', ')}, …]`;
    }
    return value.map(shorten);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item)]));
  }
  return value;
}
