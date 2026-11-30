import { describe, expect, it } from 'vitest';
import {
  AVATAR_MAX_BYTES,
  decodeAvatar,
  detectImageMime,
  InvalidAvatarError,
} from './avatarService.js';

/** PNG 1×1 valide. */
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP_START = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBPVP8 '),
]);

const dataUrl = (mime: string, bytes: Buffer) => `data:${mime};base64,${bytes.toString('base64')}`;

describe('detectImageMime', () => {
  it('reconnaît JPEG, PNG et WebP à leur contenu', () => {
    expect(detectImageMime(JPEG_START)).toBe('image/jpeg');
    expect(detectImageMime(Buffer.from(PNG_1PX, 'base64'))).toBe('image/png');
    expect(detectImageMime(WEBP_START)).toBe('image/webp');
  });

  it('refuse les autres contenus (GIF, SVG, texte, vide)', () => {
    expect(detectImageMime(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectImageMime(Buffer.from('bonjour'))).toBeNull();
    expect(detectImageMime(Buffer.alloc(0))).toBeNull();
  });
});

describe('decodeAvatar', () => {
  it('décode une image valide', () => {
    const image = decodeAvatar(`data:image/png;base64,${PNG_1PX}`);
    expect(image.mime).toBe('image/png');
    expect(image.bytes.equals(Buffer.from(PNG_1PX, 'base64'))).toBe(true);
    expect(decodeAvatar(dataUrl('image/jpeg', JPEG_START)).mime).toBe('image/jpeg');
    expect(decodeAvatar(dataUrl('image/webp', WEBP_START)).mime).toBe('image/webp');
  });

  it('refuse le SVG et les formats non pris en charge', () => {
    const svg = Buffer.from('<svg onload="alert(1)"/>');
    expect(() => decodeAvatar(dataUrl('image/svg+xml', svg))).toThrow(InvalidAvatarError);
    expect(() => decodeAvatar(dataUrl('image/gif', Buffer.from('GIF89a')))).toThrow(
      /JPEG, PNG ou WebP/,
    );
    expect(() => decodeAvatar('pas une data url')).toThrow(InvalidAvatarError);
    expect(() => decodeAvatar(`data:image/png;base64,${PNG_1PX} `)).toThrow(InvalidAvatarError);
  });

  it('refuse un contenu qui ne correspond pas au format annoncé', () => {
    // Un fichier renommé : annoncé PNG, contenu JPEG.
    expect(() => decodeAvatar(dataUrl('image/png', JPEG_START))).toThrow(/ne correspond pas/);
    expect(() => decodeAvatar(dataUrl('image/jpeg', Buffer.from('<html>')))).toThrow(
      InvalidAvatarError,
    );
  });

  it('refuse une image vide ou trop lourde', () => {
    expect(() => decodeAvatar('data:image/png;base64,')).toThrow(InvalidAvatarError);
    const heavy = Buffer.concat([JPEG_START, Buffer.alloc(AVATAR_MAX_BYTES)]);
    expect(() => decodeAvatar(dataUrl('image/jpeg', heavy))).toThrow(/trop lourde/);
  });
});
