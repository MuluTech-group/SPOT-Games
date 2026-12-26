import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { QrCode } from './QrCode';

/** Standard QR alignment pattern centers (versions 1..10). */
/** [group1 blocks, group1 data codewords, group2 blocks, group2 data codewords] for ECC M, versions 1..10. */
const DATA_BLOCKS_M: Record<number, readonly [number, number, number, number]> = {
  1: [1, 16, 0, 0],
  2: [1, 28, 0, 0],
  3: [1, 44, 0, 0],
  4: [2, 32, 0, 0],
  5: [2, 43, 0, 0],
  6: [4, 27, 0, 0],
  7: [4, 31, 0, 0],
  8: [2, 38, 2, 39],
  9: [3, 36, 2, 37],
  10: [4, 43, 1, 44],
};

function deinterleaveDataBits(rawBits: number[], version: number): number[] {
  const [g1Count, g1Len, g2Count, g2Len] = DATA_BLOCKS_M[version];
  const blockLengths = [...Array(g1Count).fill(g1Len), ...Array(g2Count).fill(g2Len)];
  const blocks: number[][] = blockLengths.map(() => []);
  const maxLen = Math.max(...blockLengths);
  let byteIdx = 0;
  for (let pos = 0; pos < maxLen; pos++) {
    for (let b = 0; b < blockLengths.length; b++) {
      if (pos < blockLengths[b]) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          byte = (byte << 1) | (rawBits[byteIdx * 8 + bit] ?? 0);
        }
        blocks[b].push(byte);
        byteIdx++;
      }
    }
  }
  const out: number[] = [];
  for (const block of blocks) {
    for (const byte of block) {
      for (let bit = 7; bit >= 0; bit--) out.push((byte >> bit) & 1);
    }
  }
  return out;
}

const ALIGNMENT_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error('Invalid QR mask: ' + mask);
  }
}

/**
 * Decodes a byte-mode QR code directly from the rendered <svg> element:
 * verifies white background, black modules, 4-module white quiet zone,
 * 3 finder patterns, format mask, and decodes the UTF-8 payload.
 */
function decodeRenderedQrSvg(svg: SVGSVGElement): string {
  const viewBox = svg.getAttribute('viewBox') ?? '';
  const [, , wStr, hStr] = viewBox.split(' ');
  const dim = Number(wStr);
  expect(dim).toBe(Number(hStr));
  expect(dim).toBeGreaterThanOrEqual(21 + 8);

  // Must stay black on white with a white edge in both themes
  const rect = svg.querySelector('rect');
  const path = svg.querySelector('path');
  expect(rect).not.toBeNull();
  expect(path).not.toBeNull();
  expect(rect?.getAttribute('fill')?.toLowerCase()).toBe('#ffffff');
  expect(Number(rect?.getAttribute('width'))).toBe(dim);
  expect(Number(rect?.getAttribute('height'))).toBe(dim);
  expect(path?.getAttribute('fill')?.toLowerCase()).toBe('#000000');
  expect(svg.style.backgroundColor).toMatch(/^(#ffffff|rgb\(255,\s*255,\s*255\))$/i);

  // Parse dark modules from path "Mx yh1v1h-1z"
  const fullGrid: boolean[][] = Array.from({ length: dim }, () => Array(dim).fill(false));
  const d = path?.getAttribute('d') ?? '';
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    fullGrid[y][x] = true;
  }

  // Verify 4-module white quiet zone on all 4 sides
  const quiet = 4;
  for (let y = 0; y < dim; y++) {
    for (let x = 0; x < dim; x++) {
      if (x < quiet || y < quiet || x >= dim - quiet || y >= dim - quiet) {
        expect(fullGrid[y][x], `quiet zone module (${x},${y}) must be white`).toBe(false);
      }
    }
  }

  const size = dim - quiet * 2;
  const version = (size - 17) / 4;
  expect(Number.isInteger(version) && version >= 1 && version <= 10).toBe(true);

  const grid: boolean[][] = Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => fullGrid[y + quiet][x + quiet]),
  );

  // Verify 3 finder patterns (7x7 outer ring dark, inner 5x5 white, 3x3 center dark)
  for (const [fy, fx] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        const expected =
          dy === 0 || dy === 6 || dx === 0 || dx === 6 || (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4);
        expect(grid[fy + dy][fx + dx]).toBe(expected);
      }
    }
  }

  // Read 15-bit format info around top-left finder
  const formatCoords: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let formatBits = 0;
  for (let i = 0; i < 15; i++) {
    const [r, c] = formatCoords[i];
    if (grid[r][c]) formatBits |= 1 << (14 - i);
  }
  const unmaskedFormat = formatBits ^ 0x5412;
  const mask = (unmaskedFormat >> 10) & 0x7;

  // Build function-module mask so we skip non-data modules
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const markRect = (r0: number, c0: number, h: number, w: number) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) {
        if (r >= 0 && r < size && c >= 0 && c < size) isFunction[r][c] = true;
      }
    }
  };
  // Finders + separators + format info
  markRect(0, 0, 9, 9);
  markRect(0, size - 8, 9, 8);
  markRect(size - 8, 0, 8, 9);
  // Timing patterns
  for (let i = 0; i < size; i++) {
    isFunction[6][i] = true;
    isFunction[i][6] = true;
  }
  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version] ?? [];
  for (const r of centers) {
    for (const c of centers) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
      markRect(r - 2, c - 2, 5, 5);
    }
  }
  // Version info (version >= 7)
  if (version >= 7) {
    markRect(0, size - 11, 6, 3);
    markRect(size - 11, 0, 3, 6);
  }

  // Read unmasked bits in standard zig-zag order
  const bits: number[] = [];
  let upward = true;
  for (let col = size - 1; col >= 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (c < 0 || isFunction[row][c]) continue;
        const dark = grid[row][c] !== maskBit(mask, row, c);
        bits.push(dark ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const dataBits = deinterleaveDataBits(bits, version);
  const readInt = (offset: number, count: number) => {
    let v = 0;
    for (let i = 0; i < count; i++) v = (v << 1) | dataBits[offset + i];
    return v;
  };

  const mode = readInt(0, 4);
  expect(mode).toBe(0b0100); // Byte mode
  const lenBits = version <= 9 ? 8 : 16;
  const byteLen = readInt(4, lenBits);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = readInt(4 + lenBits + i * 8, 8);
  }
  return new TextDecoder().decode(bytes);
}

describe('QrCode', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
  });

  it.each(['light', 'dark'] as const)(
    'decodes to the exact team URL and stays black on white with a quiet zone in %s theme',
    (theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      const url = 'https://example.test/team/SPOT-42';
      const { container } = render(<QrCode value={url} size={220} label="QR code for team Red-1" />);
      const svg = container.querySelector('svg.qr-code') as SVGSVGElement | null;
      expect(svg).not.toBeNull();
      expect(decodeRenderedQrSvg(svg as SVGSVGElement)).toBe(url);
    },
  );

  it('decodes short and longer URLs across QR versions', () => {
    for (const url of ['https://a.test/t/1', 'https://example.test/team/LONG-CODE-1234567890?ref=checkin']) {
      const { container, unmount } = render(<QrCode value={url} />);
      const svg = container.querySelector('svg.qr-code') as SVGSVGElement;
      expect(decodeRenderedQrSvg(svg)).toBe(url);
      unmount();
    }
  });
});
