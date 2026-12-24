export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface LabColor {
  l: number;
  a: number;
  b: number;
}

export function parseHexRgb(hex: string | null | undefined): RgbColor | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  };
}

export function rgbToHex(rgb: RgbColor): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return [clamp(rgb.r), clamp(rgb.g), clamp(rgb.b)]
    .map((v) => v.toString(16).padStart(2, '0').toUpperCase())
    .join('');
}

function srgbChannelToLinear(c: number): number {
  const v = Math.max(0, Math.min(255, c)) / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function rgbToLab(rgb: RgbColor): LabColor {
  const r = srgbChannelToLinear(rgb.r);
  const g = srgbChannelToLinear(rgb.g);
  const b = srgbChannelToLinear(rgb.b);

  // sRGB D65 -> XYZ
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = (r * 0.2126729 + g * 0.7151522 + b * 0.072175) / 1.0;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;

  const f = (t: number) =>
    t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/**
 * Perceptual color distance tailored for LEGO bricks photographed under room lighting.
 * - Compresses extreme white/black catalog target lightness slightly to match real camera exposure.
 * - Weights hue/chroma differences slightly stronger than brightness shifts for colored bricks.
 */
export function colorDistanceForBrickMatch(
  scanned: RgbColor,
  target: RgbColor
): number {
  const sLab = rgbToLab(scanned);
  const tLab = rgbToLab(target);

  const tChroma = Math.hypot(tLab.a, tLab.b);
  let effectiveTargetL = tLab.l;
  if (tChroma < 10) {
    if (effectiveTargetL > 94) effectiveTargetL = 90;
    else if (effectiveTargetL < 10) effectiveTargetL = 14;
  }

  const dL = sLab.l - effectiveTargetL;
  const dA = sLab.a - tLab.a;
  const dB = sLab.b - tLab.b;

  const lWeight = tChroma > 16 ? 0.75 : 1.0;
  const cWeight = tChroma > 16 ? 1.15 : 1.05;

  return Math.hypot(dL * lWeight, dA * cWeight, dB * cWeight);
}

interface SampledPixel {
  r: number;
  g: number;
  b: number;
  lum: number;
}

function medianSorted(values: number[]): number {
  if (values.length === 0) return 0;
  const mid = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[mid];
  return (values[mid - 1] + values[mid]) / 2;
}

function computeCoreMedianRgb(pixels: SampledPixel[]): RgbColor | null {
  if (pixels.length === 0) return null;

  const sortedByLum = [...pixels].sort((x, y) => x.lum - y.lum);
  // Trim darkest 20% (edge shadows / stud crevices) and brightest 10% (glossy lamp glare)
  const startIdx = pixels.length >= 10 ? Math.floor(pixels.length * 0.2) : 0;
  const endIdx =
    pixels.length >= 10
      ? Math.max(startIdx + 1, Math.ceil(pixels.length * 0.9))
      : pixels.length;

  const core = sortedByLum.slice(startIdx, endIdx);
  const rs = core.map((p) => p.r).sort((a, b) => a - b);
  const gs = core.map((p) => p.g).sort((a, b) => a - b);
  const bs = core.map((p) => p.b).sort((a, b) => a - b);

  return {
    r: Math.round(medianSorted(rs)),
    g: Math.round(medianSorted(gs)),
    b: Math.round(medianSorted(bs)),
  };
}

/**
 * Extracts the representative RGB color of a LEGO brick from RGBA image bytes.
 * When `bgData` (calibrated empty table of the same dimensions) is present, uses foreground
 * subtraction. Otherwise estimates background from the outer frame or falls back to the center crop.
 */
export function extractDominantBrickColor(params: {
  imageData: Uint8ClampedArray;
  width: number;
  height: number;
  bgData?: Uint8ClampedArray | null;
}): RgbColor | null {
  const { imageData, width, height, bgData } = params;
  const totalPixels = width * height;
  if (width < 4 || height < 4 || imageData.length < totalPixels * 4) {
    return null;
  }

  const hasMatchingBg = Boolean(bgData && bgData.length >= totalPixels * 4);

  if (hasMatchingBg && bgData) {
    const diffs: Array<{ pixel: SampledPixel; diff: number }> = [];
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      const r = imageData[idx];
      const g = imageData[idx + 1];
      const b = imageData[idx + 2];
      const diff =
        (Math.abs(r - bgData[idx]) +
          Math.abs(g - bgData[idx + 1]) +
          Math.abs(b - bgData[idx + 2])) /
        3;
      diffs.push({
        pixel: { r, g, b, lum: 0.2126 * r + 0.7152 * g + 0.0722 * b },
        diff,
      });
    }

    let fg = diffs.filter((d) => d.diff >= 20).map((d) => d.pixel);
    if (fg.length < Math.max(12, totalPixels * 0.015)) {
      fg = diffs.filter((d) => d.diff >= 10).map((d) => d.pixel);
    }
    if (fg.length >= 8) {
      return computeCoreMedianRgb(fg);
    }
  }

  // Fallback without calibrated background: estimate background from outer 10% border
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const bx = Math.max(1, Math.floor(width * 0.1));
  const by = Math.max(1, Math.floor(height * 0.1));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < bx || x >= width - bx || y < by || y >= height - by) {
        const idx = (y * width + x) * 4;
        borderR.push(imageData[idx]);
        borderG.push(imageData[idx + 1]);
        borderB.push(imageData[idx + 2]);
      }
    }
  }

  borderR.sort((a, b) => a - b);
  borderG.sort((a, b) => a - b);
  borderB.sort((a, b) => a - b);
  const bgR = medianSorted(borderR);
  const bgG = medianSorted(borderG);
  const bgB = medianSorted(borderB);

  let borderMadSum = 0;
  for (let i = 0; i < borderR.length; i++) {
    borderMadSum +=
      (Math.abs(borderR[i] - bgR) +
        Math.abs(borderG[i] - bgG) +
        Math.abs(borderB[i] - bgB)) /
      3;
  }
  const borderMad = borderR.length > 0 ? borderMadSum / borderR.length : 999;

  // Inspect central 64% region where the scanned brick sits
  const minX = Math.floor(width * 0.18);
  const maxX = Math.ceil(width * 0.82);
  const minY = Math.floor(height * 0.18);
  const maxY = Math.ceil(height * 0.82);

  const centerPixels: Array<{ pixel: SampledPixel; diff: number }> = [];
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const idx = (y * width + x) * 4;
      const r = imageData[idx];
      const g = imageData[idx + 1];
      const b = imageData[idx + 2];
      const diff =
        (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)) / 3;
      centerPixels.push({
        pixel: { r, g, b, lum: 0.2126 * r + 0.7152 * g + 0.0722 * b },
        diff,
      });
    }
  }

  if (borderMad <= 35) {
    const fg = centerPixels.filter((c) => c.diff >= 18).map((c) => c.pixel);
    if (fg.length >= Math.max(10, centerPixels.length * 0.03)) {
      return computeCoreMedianRgb(fg);
    }
  }

  // Fallback for busy background or low-contrast brick filling center: inner 35% patch
  const cMinX = Math.floor(width * 0.325);
  const cMaxX = Math.ceil(width * 0.675);
  const cMinY = Math.floor(height * 0.325);
  const cMaxY = Math.ceil(height * 0.675);
  const innerPatch: SampledPixel[] = [];

  for (let y = cMinY; y < cMaxY; y++) {
    for (let x = cMinX; x < cMaxX; x++) {
      const idx = (y * width + x) * 4;
      const r = imageData[idx];
      const g = imageData[idx + 1];
      const b = imageData[idx + 2];
      innerPatch.push({
        r,
        g,
        b,
        lum: 0.2126 * r + 0.7152 * g + 0.0722 * b,
      });
    }
  }

  return computeCoreMedianRgb(innerPatch);
}
