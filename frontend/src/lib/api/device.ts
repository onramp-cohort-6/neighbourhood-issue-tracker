import { publicApi } from "./client";
import { hasCode, unwrap } from "./errors";

const storageKey = "baladi-device";

let creating: Promise<string> | null = null;

function saved(): string | null {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

async function create(): Promise<string> {
  const { deviceId } = await unwrap(publicApi.POST("/v1/devices"));
  try { localStorage.setItem(storageKey, deviceId); } catch { /* Works until the page closes. */ }
  return deviceId;
}

/** The anonymous ID that stands for this browser. Created the first time it is needed. */
function deviceId(): Promise<string> {
  const existing = saved();
  if (existing) return Promise.resolve(existing);
  creating ??= create().catch(error => { creating = null; throw error; });
  return creating;
}

export const hasDevice = () => saved() !== null;

/** Runs a resident call with the device ID, and once more with a new ID if the API refuses it. */
export async function withDevice<T>(call: (header: { "X-Device-Id": string }) => Promise<T>): Promise<T> {
  try {
    return await call({ "X-Device-Id": await deviceId() });
  } catch (error) {
    if (!hasCode(error, "INVALID_DEVICE_ID")) throw error;
    try { localStorage.removeItem(storageKey); } catch { /* Nothing was stored. */ }
    creating = null;
    return call({ "X-Device-Id": await deviceId() });
  }
}
