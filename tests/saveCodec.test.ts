import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  crc32,
  decodeSaveCode,
  encodeSaveCode,
  lzwCompress,
  lzwDecompress,
  stableStringify,
  utf8Encode,
} from '../src/logic/saveCodec';
import { mulberry32 } from '../src/logic/rng';

const bytes = (s: string): Uint8Array => utf8Encode(s);

describe('crc32 / base64url', () => {
  it('matches the CRC-32 check value', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('round-trips base64url for every length', () => {
    const rng = mulberry32(3);
    for (let n = 0; n < 40; n++) {
      const data = Uint8Array.from({ length: n }, () => Math.floor(rng() * 256));
      const text = base64UrlEncode(data);
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(base64UrlDecode(text)).toEqual(data);
    }
  });

  it('rejects foreign characters and impossible lengths', () => {
    expect(base64UrlDecode('ab+c')).toBeNull();
    expect(base64UrlDecode('abcde')).toBeNull();
    expect(base64UrlDecode('ab=c')).toBeNull();
  });
});

describe('LZW', () => {
  it('round-trips text, binary and highly repetitive data', () => {
    const rng = mulberry32(11);
    const cases = [
      new Uint8Array(),
      bytes('a'),
      bytes('abababababababababab'),
      bytes('{"history":[' + '{"tier":3,"score":1530,"stars":3},'.repeat(400) + ']}'),
      Uint8Array.from({ length: 5000 }, () => Math.floor(rng() * 256)),
      // Long enough to fill the dictionary (65,536 codes) and keep going.
      Uint8Array.from({ length: 300_000 }, () => Math.floor(rng() * 7)),
    ];
    for (const data of cases) {
      const packed = lzwCompress(data);
      expect(lzwDecompress(packed, data.length)).toEqual(data);
    }
  });

  it('compresses save-like JSON well', () => {
    const json = bytes(
      JSON.stringify({
        history: Array.from({ length: 100 }, (_, i) => ({
          id: `r${i}`,
          tier: 3,
          score: 1000 + i,
          accuracy: 0.9,
        })),
      }),
    );
    expect(lzwCompress(json).length).toBeLessThan(json.length / 2.5);
  });

  it('rejects malformed streams instead of throwing', () => {
    const packed = lzwCompress(bytes('hello hello hello'));
    expect(lzwDecompress(packed.subarray(0, 3), 17)).toBeNull();
    expect(lzwDecompress(Uint8Array.from([0xff, 0xff, 0xff, 0xff]), 10)).toBeNull();
    expect(lzwDecompress(packed, -1)).toBeNull();
  });
});

describe('save code', () => {
  const text = stableStringify({ format: 'x', profile: { name: 'Zoë 🦊', history: [1, 2, 3] } });

  it('round-trips (including non-ASCII names)', () => {
    const code = encodeSaveCode(text);
    expect(code.startsWith('MH1-')).toBe(true);
    expect(decodeSaveCode(code)).toEqual({ ok: true, text });
    // Line breaks and spaces from chat apps are ignored.
    expect(decodeSaveCode(`  ${code.slice(0, 10)}\n${code.slice(10)}  `)).toEqual({
      ok: true,
      text,
    });
  });

  it('detects every single-character change', () => {
    const code = encodeSaveCode(text);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let i = 4; i < code.length; i++) {
      const c = code[i] ?? 'A';
      const swapped = alphabet[(alphabet.indexOf(c) + 17) % alphabet.length] ?? 'A';
      const tampered = code.slice(0, i) + swapped + code.slice(i + 1);
      expect(decodeSaveCode(tampered).ok).toBe(false);
    }
  });

  it('rejects truncated, empty and foreign codes', () => {
    const code = encodeSaveCode(text);
    expect(decodeSaveCode(code.slice(0, -5))).toMatchObject({ ok: false });
    expect(decodeSaveCode('MH1-')).toEqual({ ok: false, error: 'corrupt' });
    expect(decodeSaveCode('hello')).toEqual({ ok: false, error: 'format' });
    expect(decodeSaveCode('MH1-$$$$')).toEqual({ ok: false, error: 'corrupt' });
  });

  it('stableStringify sorts keys at every level', () => {
    expect(stableStringify({ b: 1, a: { d: [{ z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}',
    );
  });
});
