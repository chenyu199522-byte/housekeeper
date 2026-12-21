import { useSyncExternalStore } from 'react';

export type AppIdentity = Readonly<{ name: string; icon: string }>;
export const defaultIdentity: AppIdentity = Object.freeze({ name: 'Housekeeper', icon: '' });
export const nameLimit = 24;
const storageKey = 'housekeeper.appIdentity.v1';
const pngPrefix = 'data:image/png;base64,';
const maxSide = 256;
const maxIconLength = 400_000;

// Count UTF-16 units like the desktop bridge. Never truncate a surrogate pair.
export function validAppName(name: string) {
  return typeof name === 'string' && name.length <= nameLimit &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(name);
}

function isPng(data: Uint8Array) {
  return [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((v, i) => data[i] === v);
}

function validIcon(value: string) {
  if (value === '') return true;
  if (value.length > maxIconLength || !value.startsWith(pngPrefix)) return false;
  const payload = value.slice(pngPrefix.length);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(payload) || payload.length % 4) return false;
  const decoded = atob(payload);
  if (btoa(decoded) !== payload) return false;
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  if (bytes.length < 57 || !isPng(bytes)) return false;
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > maxSide || height > maxSide) return false;
  let pixels = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    offset += size + 12;
    if (type === 'acTL' || type === 'fdAT') return false;
    if (type === 'IDAT' && size > 0) pixels = true;
    if (type === 'IEND') return pixels && size === 0 && offset === bytes.length;
  }
  return false;
}

/** Accept only local raster files. Re-encode the decoded pixels without EXIF or the file path. */
export async function makeAppIcon(file: File): Promise<string> {
  if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('size');
  const header = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  const matches = (file.type === 'image/png' && isPng(header)) ||
    (file.type === 'image/jpeg' && header[0] === 255 && header[1] === 216 && header[2] === 255) ||
    (file.type === 'image/webp' && String.fromCharCode(...header.slice(0, 4), ...header.slice(8, 12)) === 'RIFFWEBP');
  if (!matches) throw new Error('format');
  const image = await createImageBitmap(file);
  try {
    const side = Math.max(image.width, image.height);
    if (!image.width || !image.height || side > 8192 || image.width * image.height > 32_000_000) throw new Error('size');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(side, maxSide);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('format');
    const scale = canvas.width / side;
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, Math.floor((canvas.width - width) / 2), Math.floor((canvas.height - height) / 2), width, height);
    const icon = canvas.toDataURL('image/png');
    if (!icon || !validIcon(icon)) throw new Error('format');
    return icon;
  } finally {
    image.close();
  }
}

// Shared between local profiles, independent of account data and artwork packs.
// Demo windows must not even read the real preference.
const demo = () => typeof window !== 'undefined' && window.katanos?.demoMode === true;
let demoIdentity = defaultIdentity;
let saved: AppIdentity | undefined;
const listeners = new Set<() => void>();
function read(): AppIdentity {
  if (demo()) return demoIdentity;
  if (saved) return saved;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw && raw.length <= maxIconLength + 256) {
      const value = JSON.parse(raw);
      if (typeof value?.name === 'string' && validAppName(value.name) &&
          typeof value.icon === 'string' && validIcon(value.icon)) {
        return saved = { name: value.name.trim() || defaultIdentity.name, icon: value.icon };
      }
    }
  } catch { /* Unavailable or corrupted local settings cannot block startup. */ }
  return saved = defaultIdentity;
}
function storageChanged(event: StorageEvent) {
  if (demo() || (event.key !== null && event.key !== storageKey)) return;
  saved = undefined;
  listeners.forEach(notify => notify());
}
function subscribe(notify: () => void) {
  if (!listeners.size) window.addEventListener('storage', storageChanged);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.removeEventListener('storage', storageChanged);
      saved = undefined;
    }
  };
}
export function useAppIdentity(): AppIdentity {
  return useSyncExternalStore(subscribe, read, () => defaultIdentity);
}

export function saveAppIdentity({ name, icon }: AppIdentity) {
  if (!validAppName(name) || !validIcon(icon)) throw new Error('invalid');
  const next = { name: name.trim() || defaultIdentity.name, icon };
  if (demo()) demoIdentity = next;
  else {
    if (next.name === defaultIdentity.name && !icon) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify(next));
    saved = next;
  }
  listeners.forEach(notify => notify());
}
