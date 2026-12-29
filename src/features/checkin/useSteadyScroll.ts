import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

interface Anchor {
  item: HTMLElement;
  top: number;
}

/** The first item in view and where it is in the list. Null when the list is at the top. */
function firstInView(box: HTMLElement | null): Anchor | null {
  if (!box || box.scrollTop <= 0) return null;
  const items = Array.from(box.children) as HTMLElement[];
  const item = items.find((el) => el.offsetTop + el.offsetHeight > box.scrollTop);
  return item ? { item, top: item.offsetTop } : null;
}

/**
 * Keeps a scrolled list still while items come and go above what staff are looking at, for example
 * when another device adds a team on top. Safari has no scroll anchoring of its own, and the CSS turns
 * it off in the others (`overflow-anchor: none`). A list that is scrolled to the top stays at the top.
 * The items are the element's children. Call `remember` on every scroll event, and right after
 * scrolling the list from code: the event comes later, and a render before it would use the old place.
 */
export function useSteadyScroll<T extends HTMLElement>(): { list: RefObject<T | null>; remember: () => void } {
  const list = useRef<T>(null);
  const anchor = useRef<Anchor | null>(null);
  const remember = useCallback(() => {
    anchor.current = firstInView(list.current);
  }, []);

  useLayoutEffect(() => {
    const box = list.current;
    const seen = anchor.current;
    if (box && seen && seen.item.parentElement === box) {
      // Only what the new content moved, never how far staff scrolled since the last event.
      const moved = seen.item.offsetTop - seen.top;
      if (moved !== 0) box.scrollBy(0, moved);
    }
    remember();
  });

  return { list, remember };
}
