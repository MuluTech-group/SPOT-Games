import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Keeps a scrolled list still while items come and go above what staff are looking at, for example
 * when another device adds a team on top. Safari has no scroll anchoring of its own. A list that is
 * scrolled to the top stays at the top. The items are the element's children.
 */
export function useSteadyScroll(list: RefObject<HTMLElement | null>): () => void {
  /** The first item in view, and how far its top is from the top of the list. */
  const anchor = useRef<{ item: HTMLElement; offset: number } | null>(null);

  function remember() {
    const box = list.current;
    anchor.current = null;
    if (!box || box.scrollTop <= 0) return;
    for (const item of Array.from(box.children) as HTMLElement[]) {
      if (item.offsetTop + item.offsetHeight > box.scrollTop) {
        anchor.current = { item, offset: item.offsetTop - box.scrollTop };
        return;
      }
    }
  }

  useLayoutEffect(() => {
    const box = list.current;
    const seen = anchor.current;
    if (box && seen && seen.item.parentElement === box) {
      const moved = seen.item.offsetTop - box.scrollTop - seen.offset;
      if (moved !== 0) box.scrollBy(0, moved);
    }
    remember();
  });

  return remember;
}
