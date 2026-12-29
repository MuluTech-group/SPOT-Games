/**
 * Finds the same answer typed in more than one Family Feud box (#259). It compares only what the
 * team typed, never the answers of the question. Two different words for the same board answer
 * can't be found here; the scoring counts them once.
 */

/** The answer without upper case, accents, spaces and punctuation. Numbers count. */
export function repeatKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

/** Groups of boxes (index from 0) with the same answer. Empty boxes never count. */
export function repeatedBoxes(boxes: readonly string[]): number[][] {
  const groups = new Map<string, number[]>();
  boxes.forEach((box, i) => {
    const key = repeatKey(box);
    if (key) groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}

/** "Boxes 1 and 3 have the same answer. Change it, then submit." */
export function repeatsMessage(groups: readonly number[][]): string {
  return (
    groups
      .map((group) => {
        const numbers = group.map((i) => String(i + 1));
        return 'Boxes ' + numbers.slice(0, -1).join(', ') + ' and ' + numbers[numbers.length - 1] + ' have the same answer.';
      })
      .join(' ') + ' Each answer counts once. Change it, then submit.'
  );
}
