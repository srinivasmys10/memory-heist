import { SAVE } from '../config/constants';
import { migrate } from './migrate';
import {
  SAVE_VERSION,
  profileSummary,
  sanitizeRoot,
  type ProfileSave,
  type ProfileSummary,
} from './profile';

/**
 * Save code codec: JSON -> UTF-8 -> LZW -> base64url, with a CRC-32 of the JSON bytes so a
 * corrupted, truncated or hand-edited code is detected. (A checksum, not security.)
 *
 *   code  = "MH1-" + base64url( crc32(4, BE) | jsonByteLength(4, BE) | lzw(json) )
 *
 * Everything here is pure and dependency-free so it behaves identically in every browser and
 * in tests. Decoding never throws: it returns a typed error instead.
 */

export const CODE_PREFIX = 'MH1-';

export type DecodeError = 'format' | 'corrupt' | 'checksum';
export type DecodeResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: DecodeError };

// ---------------------------------------------------------------- CRC-32 (IEEE)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function crc32Hex(text: string): string {
  return crc32(utf8Encode(text)).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------- UTF-8

export function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Returns null on invalid UTF-8. */
export function utf8Decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- base64url (no padding)

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INDEX = (() => {
  const index = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) index[B64.charCodeAt(i)] = i;
  return index;
})();

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    const left = bytes.length - i;
    out += B64[(n >> 18) & 63] ?? '';
    out += B64[(n >> 12) & 63] ?? '';
    if (left > 1) out += B64[(n >> 6) & 63] ?? '';
    if (left > 2) out += B64[n & 63] ?? '';
  }
  return out;
}

/** Returns null on any character outside the alphabet or an impossible length. */
export function base64UrlDecode(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    const chunk = Math.min(4, text.length - i);
    for (let j = 0; j < 4; j++) {
      const code = j < chunk ? text.charCodeAt(i + j) : 65; // 'A' pads
      const v = code < 128 ? (B64_INDEX[code] ?? -1) : -1;
      if (v < 0) return null;
      n = (n << 6) | v;
    }
    out[o++] = (n >> 16) & 0xff;
    if (chunk > 2) out[o++] = (n >> 8) & 0xff;
    if (chunk > 3) out[o++] = n & 0xff;
  }
  return out.subarray(0, o);
}

// ---------------------------------------------------------------- LZW (9-16 bit codes)

const MAX_CODES = 1 << 16;

/** Code width used while the encoder's next free code is `next`. */
function widthFor(next: number): number {
  let w = 9;
  while (w < 16 && next > 1 << w) w++;
  return w;
}

class BitWriter {
  private buf = new Uint8Array(1024);
  private len = 0;
  private acc = 0;
  private bits = 0;

  write(value: number, width: number): void {
    this.acc |= value << this.bits;
    this.bits += width;
    while (this.bits >= 8) {
      this.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.bits -= 8;
    }
  }

  finish(): Uint8Array {
    if (this.bits > 0) this.push(this.acc & 0xff);
    this.acc = 0;
    this.bits = 0;
    return this.buf.slice(0, this.len);
  }

  private push(byte: number): void {
    if (this.len === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.len++] = byte;
  }
}

export function lzwCompress(input: Uint8Array): Uint8Array {
  const out = new BitWriter();
  const dict = new Map<number, number>();
  let next = 256;
  let w = -1;
  for (const c of input) {
    if (w < 0) {
      w = c;
      continue;
    }
    const key = w * 256 + c;
    const found = dict.get(key);
    if (found !== undefined) {
      w = found;
      continue;
    }
    out.write(w, widthFor(next));
    if (next < MAX_CODES) dict.set(key, next++);
    w = c;
  }
  if (w >= 0) out.write(w, widthFor(next));
  return out.finish();
}

/** Returns null if the stream is malformed or does not produce exactly `length` bytes. */
export function lzwDecompress(data: Uint8Array, length: number): Uint8Array | null {
  if (!Number.isInteger(length) || length < 0 || length > 64 * 1024 * 1024) return null;
  const out = new Uint8Array(length);
  if (length === 0) return out;
  const prefix = new Int32Array(MAX_CODES);
  const suffix = new Uint8Array(MAX_CODES);
  const first = new Uint8Array(MAX_CODES);
  const size = new Int32Array(MAX_CODES);
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    size[i] = 1;
  }
  let next = 256;
  let o = 0;
  let acc = 0;
  let bits = 0;
  let pos = 0;
  let prev = -1;

  const writeCode = (code: number): boolean => {
    const n = size[code] ?? 0;
    if (o + n > length) return false;
    let c = code;
    for (let i = n - 1; i >= 0; i--) {
      out[o + i] = suffix[c] ?? 0;
      c = prefix[c] ?? -1;
    }
    o += n;
    return true;
  };

  while (o < length) {
    const width = widthFor(prev < 0 ? next : Math.min(next + 1, MAX_CODES));
    while (bits < width) {
      if (pos >= data.length) return null;
      acc |= (data[pos++] ?? 0) << bits;
      bits += 8;
    }
    const code = acc & ((1 << width) - 1);
    acc >>>= width;
    bits -= width;

    if (prev < 0) {
      if (code > 255) return null;
      if (!writeCode(code)) return null;
      prev = code;
      continue;
    }
    let entryFirst: number;
    if (code < next) entryFirst = first[code] ?? 0;
    else if (code === next && next < MAX_CODES)
      entryFirst = first[prev] ?? 0; // KwKwK
    else return null;
    if (next < MAX_CODES) {
      prefix[next] = prev;
      suffix[next] = entryFirst;
      first[next] = first[prev] ?? 0;
      size[next] = (size[prev] ?? 0) + 1;
      next++;
    }
    if (!writeCode(code)) return null;
    prev = code;
  }
  return out;
}

// ---------------------------------------------------------------- save code

function u32(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)) >>>
    0
  );
}

export function encodeSaveCode(text: string): string {
  const json = utf8Encode(text);
  const packed = lzwCompress(json);
  const out = new Uint8Array(8 + packed.length);
  const crc = crc32(json);
  const len = json.length;
  out.set([
    crc >>> 24,
    (crc >>> 16) & 0xff,
    (crc >>> 8) & 0xff,
    crc & 0xff,
    len >>> 24,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
  ]);
  out.set(packed, 8);
  return CODE_PREFIX + base64UrlEncode(out);
}

/** Whitespace and line breaks (from chat apps, email) are ignored. */
export function decodeSaveCode(code: string): DecodeResult {
  const compact = code.replace(/\s+/g, '');
  if (!compact.startsWith(CODE_PREFIX)) return { ok: false, error: 'format' };
  const bytes = base64UrlDecode(compact.slice(CODE_PREFIX.length));
  if (bytes === null || bytes.length < 9) return { ok: false, error: 'corrupt' };
  const crc = u32(bytes, 0);
  const len = u32(bytes, 4);
  const json = lzwDecompress(bytes.subarray(8), len);
  if (json === null) return { ok: false, error: 'corrupt' };
  if (crc32(json) !== crc) return { ok: false, error: 'checksum' };
  const text = utf8Decode(json);
  return text === null ? { ok: false, error: 'corrupt' } : { ok: true, text };
}

/** JSON.stringify with object keys sorted, so checksums survive key reordering. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) sorted[k] = (v as Record<string, unknown>)[k];
    return sorted;
  });
}

// ---------------------------------------------------------------- export / import envelope

export const EXPORT_FORMAT = 'memory-heist-save';

export interface ExportBundle {
  /** Compressed code for the clipboard. */
  readonly code: string;
  /** Pretty JSON for the downloadable file (includes its own checksum). */
  readonly file: string;
  readonly fileName: string;
}

function slug(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .slice(0, 24);
  return s.length > 0 ? s : 'player';
}

function dateStamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The in-progress heist is device-specific and is never exported. */
export function exportProfile(profile: ProfileSave, now: number): ExportBundle {
  const envelope = {
    format: EXPORT_FORMAT,
    schema: SAVE_VERSION,
    exportedAt: now,
    profile: { ...profile, activeRun: null },
  };
  const canonical = stableStringify(envelope);
  return {
    code: encodeSaveCode(canonical),
    file: JSON.stringify({ ...envelope, checksum: crc32Hex(canonical) }, null, 2),
    fileName: `memory-heist-${slug(profile.name)}-${dateStamp(now)}.json`,
  };
}

export type ImportError =
  'empty' | 'too-large' | 'format' | 'corrupt' | 'checksum' | 'newer' | 'invalid';

export const IMPORT_MESSAGES: Readonly<Record<ImportError, string>> = {
  empty: 'Paste a save code or choose a save file first.',
  'too-large': 'That is far too large to be a Memory Heist save.',
  format: "That doesn't look like a Memory Heist save code or save file.",
  corrupt: 'This save code is incomplete or damaged. Copy the whole code and try again.',
  checksum:
    "This save doesn't match its checksum, so it was changed or damaged. Nothing was imported.",
  newer:
    'This save was made by a newer version of Memory Heist. Reload to update the game, then try again.',
  invalid: 'This save is missing its profile data, so it cannot be imported.',
};

export type ImportResult =
  | {
      readonly ok: true;
      readonly profile: ProfileSave;
      readonly summary: ProfileSummary;
      readonly source: 'code' | 'file';
      readonly exportedAt: number | null;
    }
  | { readonly ok: false; readonly error: ImportError; readonly message: string };

const fail = (error: ImportError): ImportResult => ({
  ok: false,
  error,
  message: IMPORT_MESSAGES[error],
});

function readEnvelope(value: unknown, source: 'code' | 'file', now: number): ImportResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('format');
  const env = value as Record<string, unknown>;
  if (env['format'] !== EXPORT_FORMAT) return fail('format');
  const schema = env['schema'];
  const migrated = migrate({
    version: schema,
    activeProfileId: null,
    profiles: [env['profile']],
    persistRequested: false,
  });
  if (!migrated.ok) return fail(migrated.reason === 'newer' ? 'newer' : 'invalid');
  const profile = sanitizeRoot(migrated.data, now).profiles[0];
  if (profile === undefined) return fail('invalid');
  const exportedAt = env['exportedAt'];
  return {
    ok: true,
    profile,
    summary: profileSummary(profile),
    source,
    exportedAt: typeof exportedAt === 'number' && Number.isFinite(exportedAt) ? exportedAt : null,
  };
}

/** Validates a pasted code or a file's text. Pure: never touches the existing save. */
export function parseImport(text: string, now: number): ImportResult {
  if (text.length > SAVE.maxImportChars) return fail('too-large');
  const trimmed = text.trim();
  if (trimmed.length === 0) return fail('empty');

  if (trimmed.startsWith('{')) {
    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      return fail('corrupt');
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('format');
    const { checksum, ...rest } = value as Record<string, unknown>;
    if (rest['format'] !== EXPORT_FORMAT) return fail('format');
    if (typeof checksum !== 'string' || checksum !== crc32Hex(stableStringify(rest)))
      return fail('checksum');
    return readEnvelope(rest, 'file', now);
  }

  const decoded = decodeSaveCode(trimmed);
  if (!decoded.ok) return fail(decoded.error);
  let value: unknown;
  try {
    value = JSON.parse(decoded.text);
  } catch {
    return fail('corrupt');
  }
  return readEnvelope(value, 'code', now);
}
