import { describe, expect, it } from 'vitest';
import { toSrcSet, variantsFor } from './responsive-image';

describe('toSrcSet', () => {
  it('lists the copies narrowest first with their widths', () => {
    expect(
      toSrcSet([
        { width: 1280, url: 'https://cdn/a/w1280.webp' },
        { width: 320, url: 'https://cdn/a/w320.webp' },
      ]),
    ).toBe('https://cdn/a/w320.webp 320w, https://cdn/a/w1280.webp 1280w');
  });

  it('is undefined when there is nothing to choose from', () => {
    expect(toSrcSet(undefined)).toBeUndefined();
    expect(toSrcSet(null)).toBeUndefined();
    expect(toSrcSet([])).toBeUndefined();
    expect(toSrcSet([{ width: 0, url: 'x' }, { width: 320, url: '' }])).toBeUndefined();
  });
});

describe('variantsFor', () => {
  const files = [
    { url: 'https://cdn/a', variants: [{ width: 320, url: 'https://cdn/a/w320.webp' }] },
    { url: 'https://cdn/audio.mp3', variants: [] },
  ];

  it('finds the variants of the file at that URL', () => {
    expect(variantsFor('https://cdn/a', files)).toEqual([{ width: 320, url: 'https://cdn/a/w320.webp' }]);
  });

  it('is undefined for an unknown URL or no files', () => {
    expect(variantsFor('https://cdn/b', files)).toBeUndefined();
    expect(variantsFor('https://cdn/a', undefined)).toBeUndefined();
  });
});
