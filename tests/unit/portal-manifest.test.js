import { describe, it, expect } from 'vitest';
import { isSafeClientId, isSafeFileId, safeFilename, resolveContentType } from '../../netlify/functions/utils/portal-manifest.js';

describe('key validation', () => {
  it.each(['client-1', 'wedding_johnson', 'a.b', 'A1'])('accepts client id %j', (id) => {
    expect(isSafeClientId(id)).toBe(true);
  });
  it.each(['', '..', '.', '../x', 'a/b', 'a\\b', 'a b', 'a%2fb', 'x'.repeat(65), null, undefined, 5])('rejects client id %j', (id) => {
    expect(isSafeClientId(id)).toBe(false);
  });
  it.each(['photo-1', 'DJI_1.jpg'])('accepts file id %j', (id) => {
    expect(isSafeFileId(id)).toBe(true);
  });
  it.each(['', '..', '../a', 'a/b', '.hidden', 'manifest.json/..', 'x'.repeat(100), null])('rejects file id %j', (id) => {
    expect(isSafeFileId(id)).toBe(false);
  });
});

describe('safeFilename', () => {
  it('strips quotes, separators and control characters', () => {
    expect(safeFilename('we"ird\r\nname/../x.jpg')).toMatch(/^[A-Za-z0-9._ -]+$/);
  });
  it('falls back for empty input', () => {
    expect(safeFilename('')).toBe('download');
    expect(safeFilename(undefined)).toBe('download');
    expect(safeFilename('///')).toBe('download');
  });
  it('limits length', () => {
    expect(safeFilename('a'.repeat(500)).length).toBeLessThanOrEqual(100);
  });
});

describe('resolveContentType', () => {
  it('allows known media types and downgrades everything else', () => {
    expect(resolveContentType('image/jpeg')).toBe('image/jpeg');
    expect(resolveContentType('video/mp4')).toBe('video/mp4');
    expect(resolveContentType('text/html')).toBe('application/octet-stream');
    expect(resolveContentType('image/svg+xml')).toBe('application/octet-stream');
    expect(resolveContentType(undefined)).toBe('application/octet-stream');
  });
});
