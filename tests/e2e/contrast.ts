import type { Page } from '@playwright/test';

/**
 * Automatic WCAG 2.1 contrast check for visible text and team color chips/banners
 * (including White, Black, and Yellow on both light and dark backgrounds).
 */
export async function contrastProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Rgba = { r: number; g: number; b: number; a: number };

    function parseColor(raw: string): Rgba | null {
      if (!raw || raw === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      const m =
        /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
          raw.trim(),
        );
      if (!m) return null;
      let a = 1;
      if (m[4] !== undefined) {
        a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      }
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
    }

    function composite(fg: Rgba, bg: Rgba): Rgba {
      const a = fg.a + bg.a * (1 - fg.a);
      if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a,
      };
    }

    function luminance(c: Rgba): number {
      const [r, g, b] = [c.r, c.g, c.b].map((ch) => {
        const v = Math.max(0, Math.min(255, ch)) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function ratio(a: Rgba, b: Rgba): number {
      const la = luminance(a);
      const lb = luminance(b);
      const hi = Math.max(la, lb);
      const lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    }

    function fmt(c: Rgba): string {
      return 'rgb(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ')';
    }

    function label(el: Element): string {
      const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim() : '';
      const shortCls = cls ? '.' + cls.split(/\s+/).slice(0, 2).join('.') : '';
      const tid = el.getAttribute('data-testid');
      const txt = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 36);
      return el.tagName.toLowerCase() + (tid ? '[' + tid + ']' : shortCls) + (txt ? ' "' + txt + '"' : '');
    }

    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const rootFallback: Rgba =
      theme === 'dark' ? { r: 18, g: 21, b: 26, a: 1 } : { r: 251, g: 250, b: 248, a: 1 };

    function effectiveBg(el: Element | null): Rgba {
      const chain: Element[] = [];
      let cur: Element | null = el;
      while (cur) {
        chain.push(cur);
        cur = cur.parentElement;
      }
      chain.reverse();
      let bg: Rgba = rootFallback;
      for (const node of chain) {
        const cs = getComputedStyle(node);
        const parsed = parseColor(cs.backgroundColor);
        const op = Number(cs.opacity);
        if (parsed && parsed.a > 0) {
          bg = composite({ ...parsed, a: parsed.a * (Number.isFinite(op) ? op : 1) }, bg);
        }
      }
      return bg;
    }

    function effectiveOpacity(el: Element): number {
      let op = 1;
      let cur: Element | null = el;
      while (cur) {
        const o = Number(getComputedStyle(cur).opacity);
        if (Number.isFinite(o)) op *= o;
        cur = cur.parentElement;
      }
      return op;
    }

    function isVisuallyHidden(el: Element): boolean {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return true;
      if (r.width <= 1 && r.height <= 1 && getComputedStyle(el).overflow === 'hidden') return true;
      let cur: Element | null = el;
      while (cur) {
        const cs = getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true;
        if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath === 'inset(50%)') return true;
        cur = cur.parentElement;
      }
      let p = el.parentElement;
      while (p && p !== document.body) {
        const pcs = getComputedStyle(p);
        if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') {
          const pr = p.getBoundingClientRect();
          if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) {
            return true;
          }
        }
        p = p.parentElement;
      }
      return false;
    }

    function parseBoxShadowRing(shadow: string): Rgba | null {
      if (!shadow || shadow === 'none') return null;
      const m = /rgba?\([^)]+\)/.exec(shadow);
      return m ? parseColor(m[0]) : null;
    }

    const out: string[] = [];
    let checkedText = 0;

    // 1. Visible text contrast (WCAG AA: 4.5:1 normal, 3.0:1 large text).
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      if (el.closest('[aria-hidden="true"]')) continue;
      if (isVisuallyHidden(el)) continue;
      // Skip disabled controls (WCAG 1.4.3 exempts inactive UI components).
      if (el.matches(':disabled') || el.closest(':disabled, [aria-disabled="true"]')) continue;
      const ownText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0,
      );
      if (!ownText) continue;

      const cs = getComputedStyle(el);
      const fgRaw = parseColor(cs.color);
      if (!fgRaw) {
        out.push('unparsed text color "' + cs.color + '" on ' + label(el));
        continue;
      }
      checkedText++;
      const bg = effectiveBg(el);
      const op = effectiveOpacity(el);
      const fg = composite({ ...fgRaw, a: fgRaw.a * op }, bg);
      const fontSize = parseFloat(cs.fontSize) || 16;
      const fontWeight = parseInt(cs.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const min = isLarge ? 3.0 : 4.5;
      const cr = ratio(fg, bg);
      if (cr < min - 0.01) {
        out.push(
          'low text contrast (' +
            cr.toFixed(2) +
            ':1 < ' +
            min +
            ':1) ' +
            label(el) +
            ' fg=' +
            fmt(fg) +
            ' bg=' +
            fmt(bg),
        );
      }
    }

    if (checkedText === 0) {
      out.push('contrast check found 0 visible text elements');
    }

    // 2. Team color swatches, chips, squares, and banners (White, Black, Yellow, etc.).
    // WCAG 1.4.11 non-text contrast: either the swatch fill OR its ring/border must have >= 3.0:1
    // against the surrounding background so White on light, Black on dark, and Yellow on light
    // remain clearly visible.
    const swatchSelector = [
      '.team-color-square',
      '.checkin-swatch',
      '.color-swatch',
      '.winners-swatch',
      '.host-team-swatch',
      '.board-swatch',
      '[data-testid="team-color-square"]',
      '[data-testid="team-banner"]',
    ].join(', ');

    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>(swatchSelector))) {
      if (isVisuallyHidden(el)) continue;
      const cs = getComputedStyle(el);
      const fillRaw = parseColor(cs.backgroundColor);
      if (!fillRaw || fillRaw.a === 0) continue;

      const parentBg = effectiveBg(el.parentElement);
      const fill = composite(fillRaw, parentBg);
      const fillContrast = ratio(fill, parentBg);

      // Check border or inset box-shadow ring (--chip-ring).
      let ringContrast = 0;
      const bw = parseFloat(cs.borderTopWidth) || 0;
      if (bw > 0) {
        const bc = parseColor(cs.borderTopColor);
        if (bc && bc.a > 0) {
          const ringOnParent = composite(bc, parentBg);
          ringContrast = Math.max(ringContrast, ratio(ringOnParent, parentBg));
        }
      }
      const shadowColor = parseBoxShadowRing(cs.boxShadow);
      if (shadowColor && shadowColor.a > 0) {
        const ringOnParent = composite(shadowColor, parentBg);
        const ringOnFill = composite(shadowColor, fill);
        ringContrast = Math.max(ringContrast, ratio(ringOnParent, parentBg), ratio(ringOnFill, parentBg));
      }

      const best = Math.max(fillContrast, ringContrast);
      if (best < 3.0 - 0.01) {
        out.push(
          'low team-color contrast (' +
            best.toFixed(2) +
            ':1 < 3.0:1, fill=' +
            fillContrast.toFixed(2) +
            ', ring=' +
            ringContrast.toFixed(2) +
            ') ' +
            label(el) +
            ' fill=' +
            fmt(fill) +
            ' bg=' +
            fmt(parentBg),
        );
      }
    }

    return out;
  });
}
