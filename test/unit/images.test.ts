import { describe, expect, it } from 'vitest';
import { directImageUrl, imageAttribute, imageSize } from '../../src/changes/images';

const png = (w: number, h: number) => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const jpeg = (w: number, h: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    // An APP0 segment first, as real files have.
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    // Start of frame: length, precision, height, width.
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    0x03,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

describe('listing image links', () => {
  it('turns Imgur and Dropbox share links into direct image links', () => {
    expect(directImageUrl('https://imgur.com/AbC123x')).toBe('https://i.imgur.com/AbC123x.jpg');
    expect(directImageUrl('https://i.imgur.com/AbC123x.png')).toBe(
      'https://i.imgur.com/AbC123x.png',
    );
    expect(directImageUrl('https://www.dropbox.com/scl/fi/abc/harness.jpg?rlkey=xyz&dl=0')).toBe(
      'https://www.dropbox.com/scl/fi/abc/harness.jpg?rlkey=xyz&raw=1',
    );
    expect(directImageUrl('https://cdn.example.com/a/b.jpg')).toBe(
      'https://cdn.example.com/a/b.jpg',
    );
  });
  it('refuses links Amazon cannot use or that point inside the network', () => {
    expect(() => directImageUrl('https://imgur.com/a/AbC123x')).toThrow('album');
    expect(() => directImageUrl('https://drive.google.com/file/d/1/view')).toThrow('Imgur');
    expect(() => directImageUrl('http://i.imgur.com/AbC123x.jpg')).toThrow('https');
    expect(() => directImageUrl('not a link')).toThrow('web address');
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.2',
      '169.254.169.254',
      '[::1]',
    ])
      expect(() => directImageUrl(`https://${host}/x.jpg`)).toThrow('public');
  });
  it('reads the size of PNG, JPEG and GIF images', () => {
    expect(imageSize(png(2000, 1500))).toEqual({ format: 'png', width: 2000, height: 1500 });
    expect(imageSize(jpeg(1600, 1200))).toEqual({ format: 'jpeg', width: 1600, height: 1200 });
    expect(
      imageSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0xe8, 0x03, 0xe8, 0x03])),
    ).toEqual({
      format: 'gif',
      width: 1000,
      height: 1000,
    });
    expect(imageSize(new TextEncoder().encode('<html>'))).toBeNull();
  });
  it('maps slots to Amazon listing attributes', () => {
    expect(imageAttribute('main')).toBe('main_product_image_locator');
    expect(imageAttribute('3')).toBe('other_product_image_locator_3');
    expect(imageAttribute('swatch')).toBe('swatch_product_image_locator');
  });
});
