import { useLayoutEffect, useRef } from 'react';

/** 1, 0.975, 0.95 ... 0.4, in em. */
const SIZES = Array.from({ length: 25 }, (_, i) => 1 - i * 0.025);
/** A long word is broken onto the second line only when the name gets larger than this by it. */
const WORTH_BREAKING = 0.05;

export interface FitNameProps {
  text: string;
  className: string;
  /** Selector of the row around the name. The name always stays inside that row. */
  row?: string;
  testId?: string;
}

/**
 * A nickname on the big screen (#350): as large as it fits on one or two lines, and never cut.
 * It starts at the font size of its parent and gets smaller only when it has to.
 */
export function FitName({ text, className, row, testId }: FitNameProps) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const rowEl = row ? el.closest(row) : null;

    const fits = () => {
      if (el.scrollWidth > el.clientWidth) return false;
      const height = el.offsetHeight;
      if (rowEl && height > rowEl.clientHeight - 3) return false;
      return height <= parseFloat(getComputedStyle(el).lineHeight) * 2 + 1;
    };
    const fit = () => {
      if (parent.clientWidth === 0) return;
      const largest = (wrap: string) => {
        el.style.overflowWrap = wrap;
        for (const size of SIZES) {
          el.style.fontSize = size + 'em';
          if (fits()) return size;
        }
        return 0;
      };
      const broken = largest('anywhere');
      const whole = largest('normal');
      if (whole >= broken - WORTH_BREAKING - 0.001) return;
      el.style.overflowWrap = 'anywhere';
      el.style.fontSize = broken + 'em';
    };

    fit();
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) fit();
    });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(rowEl ?? parent);
    return () => {
      alive = false;
      observer?.disconnect();
    };
  });

  return (
    <span ref={ref} className={className} data-testid={testId}>
      {text}
    </span>
  );
}
