// Fast client-side image compression + dominant color extraction (runs locally in browser)

export interface PreparedSearchImage {
  dataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dominantColors: string[];
  width: number;
  height: number;
}

const COLOR_PALETTE: { name: string; rgb: [number, number, number] }[] = [
  { name: 'black', rgb: [24, 24, 28] },
  { name: 'white', rgb: [238, 238, 235] },
  { name: 'grey', rgb: [130, 134, 140] },
  { name: 'red', rgb: [185, 42, 42] },
  { name: 'maroon', rgb: [115, 30, 42] },
  { name: 'orange', rgb: [215, 115, 35] },
  { name: 'yellow', rgb: [220, 190, 55] },
  { name: 'green', rgb: [45, 125, 72] },
  { name: 'teal', rgb: [35, 125, 122] },
  { name: 'blue', rgb: [42, 92, 178] },
  { name: 'navy', rgb: [28, 42, 82] },
  { name: 'purple', rgb: [115, 62, 145] },
  { name: 'pink', rgb: [212, 110, 145] },
  { name: 'brown', rgb: [118, 76, 48] },
  { name: 'beige', rgb: [204, 182, 148] },
];

function nearestColorName(r: number, g: number, b: number): string {
  let best = COLOR_PALETTE[0].name;
  let bestDist = Infinity;
  for (const c of COLOR_PALETTE) {
    const dr = r - c.rgb[0];
    const dg = g - c.rgb[1];
    const db = b - c.rgb[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = c.name;
    }
  }
  return best;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to read image file.'));
    img.src = src;
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes uploaded/camera photos to max 1024px JPEG for fast upload and extracts
 * top dominant colors from the center region (clothing/subject cue fallback).
 */
export async function preparePhotoForSearch(file: File): Promise<PreparedSearchImage> {
  const rawUrl = await readAsDataUrl(file);
  const img = await loadImageElement(rawUrl);

  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: rawUrl,
      mimeType: (file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg'),
      dominantColors: [],
      width,
      height,
    };
  }
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);

  // Sample central 60% of the frame on a tiny 32x32 canvas to estimate main colors fast
  const sampleSize = 32;
  const sCanvas = document.createElement('canvas');
  sCanvas.width = sampleSize;
  sCanvas.height = sampleSize;
  const sCtx = sCanvas.getContext('2d');
  const counts = new Map<string, number>();

  if (sCtx) {
    const sx = Math.round(width * 0.2);
    const sy = Math.round(height * 0.25);
    const sw = Math.max(1, Math.round(width * 0.6));
    const sh = Math.max(1, Math.round(height * 0.6));
    sCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sampleSize, sampleSize);
    const pixels = sCtx.getImageData(0, 0, sampleSize, sampleSize).data;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3];
      if (a < 128) continue;
      const name = nearestColorName(pixels[i], pixels[i + 1], pixels[i + 2]);
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }

  const dominantColors = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name);

  return {
    dataUrl,
    mimeType: 'image/jpeg',
    dominantColors,
    width,
    height,
  };
}
