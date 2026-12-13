import type { OpenImage } from './optimizeImage';

/** Decodes an image to draw WebP copies of it, using the browser alone. */
export const openImage: OpenImage = async (file) => {
  // Turned the way its camera held it.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  return {
    width: bitmap.width,
    encode: (width, quality) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width));
      const context = canvas.getContext('2d');
      if (!context) return Promise.resolve(null);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve) =>
        // A browser that cannot encode WebP gives a PNG instead.
        canvas.toBlob((blob) => resolve(blob?.type === 'image/webp' ? blob : null), 'image/webp', quality),
      );
    },
    close: () => bitmap.close(),
  };
};
