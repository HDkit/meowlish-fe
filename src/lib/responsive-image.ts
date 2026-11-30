/** A resized copy of an uploaded image, as the API returns it (narrowest first). */
export type ImageVariant = { width: number; url: string };

/** A file the API returns with the resized copies of its image (exam `files`). */
export type FileAsset = { url: string; variants?: ImageVariant[] };

/**
 * `srcset` value for an image's resized copies (`"…/w320.webp 320w, …/w640.webp 640w"`), or
 * undefined when there are none (old files, non-images, not processed yet), so `<img>` falls back
 * to `src` alone. The original stays the `src`: browsers that need more pixels than the widest
 * copy still get it.
 */
export const toSrcSet = (variants?: readonly ImageVariant[] | null): string | undefined => {
  const usable = (variants ?? []).filter(v => v && v.url && v.width > 0);
  if (usable.length === 0) return undefined;
  return [...usable]
    .sort((a, b) => a.width - b.width)
    .map(v => `${v.url} ${v.width}w`)
    .join(', ');
};

/** The variants of the file shown at `url`, looked up in an exam `files` list. */
export const variantsFor = (url: string, files?: readonly FileAsset[] | null): ImageVariant[] | undefined =>
  files?.find(f => f.url === url)?.variants;
