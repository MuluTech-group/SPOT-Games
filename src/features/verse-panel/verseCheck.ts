/** The words of a text. Hyphens and apostrophes inside a word are dropped: "to-morrow" is "tomorrow". */
export function verseWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\p{L})[-\u2010\u2011'\u2018\u2019\u02bc`](?=\p{L})/gu, '$1')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
