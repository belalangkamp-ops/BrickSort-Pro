import test from 'node:test';
import assert from 'node:assert/strict';
import {
  colorDistanceForBrickMatch,
  extractDominantBrickColor,
  parseHexRgb,
  rgbToHex,
  type RgbColor,
} from './colorDetection';

function makeSolidImage(
  width: number,
  height: number,
  bg: RgbColor,
  rect?: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    color: RgbColor;
    glareRect?: { x0: number; y0: number; x1: number; y1: number };
  }
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let c = bg;
      if (
        rect &&
        x >= rect.x0 &&
        x < rect.x1 &&
        y >= rect.y0 &&
        y < rect.y1
      ) {
        c = rect.color;
        if (
          rect.glareRect &&
          x >= rect.glareRect.x0 &&
          x < rect.glareRect.x1 &&
          y >= rect.glareRect.y0 &&
          y < rect.glareRect.y1
        ) {
          c = { r: 255, g: 255, b: 255 };
        }
      }
      data[idx] = c.r;
      data[idx + 1] = c.g;
      data[idx + 2] = c.b;
      data[idx + 3] = 255;
    }
  }
  return data;
}

test('parseHexRgb and rgbToHex handle standard 6-digit hex colors', () => {
  assert.deepEqual(parseHexRgb('C91A09'), { r: 201, g: 26, b: 9 });
  assert.deepEqual(parseHexRgb('#0055bf'), { r: 0, g: 85, b: 191 });
  assert.equal(parseHexRgb('invalid'), null);
  assert.equal(rgbToHex({ r: 201, g: 26, b: 9 }), 'C91A09');
});

test('colorDistanceForBrickMatch accurately matches LEGO colors under real lighting shifts', () => {
  const redTarget = parseHexRgb('C91A09')!;
  const darkRedTarget = parseHexRgb('720E0F')!;
  const blueTarget = parseHexRgb('0055BF')!;
  const whiteTarget = parseHexRgb('FFFFFF')!;
  const lightGrayTarget = parseHexRgb('A0A5A9')!;
  const darkGrayTarget = parseHexRgb('6C6E68')!;
  const blackTarget = parseHexRgb('05131D')!;

  // Slightly dimmer red under indoor lamp
  const scannedRed = { r: 185, g: 35, b: 25 };
  assert.ok(
    colorDistanceForBrickMatch(scannedRed, redTarget) <
      colorDistanceForBrickMatch(scannedRed, darkRedTarget)
  );
  assert.ok(
    colorDistanceForBrickMatch(scannedRed, redTarget) <
      colorDistanceForBrickMatch(scannedRed, blueTarget)
  );

  // White brick photographed around #D0CECA due to auto-exposure
  const scannedWhite = { r: 208, g: 206, b: 202 };
  assert.ok(
    colorDistanceForBrickMatch(scannedWhite, whiteTarget) <
      colorDistanceForBrickMatch(scannedWhite, lightGrayTarget)
  );

  // Light Bluish Gray brick
  const scannedLightGray = { r: 162, g: 165, b: 168 };
  assert.ok(
    colorDistanceForBrickMatch(scannedLightGray, lightGrayTarget) <
      colorDistanceForBrickMatch(scannedLightGray, whiteTarget)
  );
  assert.ok(
    colorDistanceForBrickMatch(scannedLightGray, lightGrayTarget) <
      colorDistanceForBrickMatch(scannedLightGray, darkGrayTarget)
  );

  // Black brick with slight ambient reflection
  const scannedBlack = { r: 30, g: 32, b: 36 };
  assert.ok(
    colorDistanceForBrickMatch(scannedBlack, blackTarget) <
      colorDistanceForBrickMatch(scannedBlack, darkGrayTarget)
  );
});

test('extractDominantBrickColor uses calibrated background subtraction and ignores glare', () => {
  const bgColor = { r: 220, g: 215, b: 210 };
  const blueBrick = { r: 12, g: 88, b: 186 };
  const bgData = makeSolidImage(40, 30, bgColor);
  const imgData = makeSolidImage(40, 30, bgColor, {
    x0: 12,
    y0: 8,
    x1: 28,
    y1: 22,
    color: blueBrick,
    glareRect: { x0: 15, y0: 10, x1: 18, y1: 12 }, // small white specular reflection
  });

  const detected = extractDominantBrickColor({
    imageData: imgData,
    width: 40,
    height: 30,
    bgData,
  });

  assert.ok(detected);
  assert.equal(detected.r, blueBrick.r);
  assert.equal(detected.g, blueBrick.g);
  assert.equal(detected.b, blueBrick.b);
});

test('extractDominantBrickColor detects brick color without calibrated background', () => {
  const desk = { r: 242, g: 242, b: 242 };
  const redBrick = { r: 196, g: 28, b: 18 };
  const imgData = makeSolidImage(40, 30, desk, {
    x0: 12,
    y0: 8,
    x1: 28,
    y1: 22,
    color: redBrick,
  });

  const detected = extractDominantBrickColor({
    imageData: imgData,
    width: 40,
    height: 30,
    bgData: null,
  });

  assert.ok(detected);
  assert.equal(detected.r, redBrick.r);
  assert.equal(detected.g, redBrick.g);
  assert.equal(detected.b, redBrick.b);
});
