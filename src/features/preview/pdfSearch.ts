// Searching the text of a PDF: pages as one string each, and where in the page's pieces of text a
// match lies. pdf.js gives a page as pieces, a word or a line each, some of them ending a line.

export interface PageText {
  text: string;
  /** Where each piece begins in `text`. */
  starts: number[];
}

/** A place where the words were found: a page, from 1, and a stretch of its text. */
export interface Match {
  page: number;
  from: number;
  to: number;
}

/** A page's pieces as one string, a line's end as a line break. */
export function pageText(pieces: { str: string; hasEOL: boolean }[]): PageText {
  let text = "";
  const starts: number[] = [];
  for (const piece of pieces) {
    starts.push(text.length);
    text += piece.str + (piece.hasEOL ? "\n" : "");
  }
  return { text, starts };
}

/** Characters LaTeX prints for what a keyboard types, found by either. */
const ALIKE = ["'’‘ʼ′", "\"“”„«»", "-‐‑‒–—−"];
const HYPHEN = "-\\u00AD\\u2010";

/** What finds the words typed, in any case, over the end of a line and a word cut in two there; null for none. */
export function patternFor(query: string): RegExp | null {
  const words = query.normalize("NFC").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const word = (w: string) => {
    const chars = Array.from(w);
    return chars
      .map((ch, i) => {
        const alike = ALIKE.find((set) => set.includes(ch));
        const one = alike ? `[${alike.replace("-", "\\-")}]` : ch.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
        if (i === chars.length - 1) return one;
        // A line may end after a hyphen that is typed, or after one LaTeX put in.
        return one + (alike?.includes("-") ? "\\n?" : `(?:[${HYPHEN}]\\n)?`);
      })
      .join("");
  };
  return new RegExp(words.map(word).join("\\s+"), "giu");
}

/** Every place the words are found, in reading order, up to `most`. */
export function findAll(pages: PageText[], query: string, most = 10_000): Match[] {
  const pattern = patternFor(query);
  const found: Match[] = [];
  if (!pattern) return found;
  for (const [i, page] of pages.entries()) {
    for (const m of page.text.matchAll(pattern)) {
      found.push({ page: i + 1, from: m.index, to: m.index + m[0].length });
      if (found.length >= most) return found;
    }
  }
  return found;
}

/** The parts of a page's pieces that a match covers. */
export function piecesOf(page: PageText, match: { from: number; to: number }): { piece: number; from: number; to: number }[] {
  const out: { piece: number; from: number; to: number }[] = [];
  // The last piece that begins at or before the match.
  let [low, high] = [0, page.starts.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (page.starts[middle] <= match.from) low = middle;
    else high = middle - 1;
  }
  for (let i = low; i < page.starts.length && page.starts[i] < match.to; i++) {
    const end = page.starts[i + 1] ?? page.text.length;
    const from = Math.max(match.from, page.starts[i]) - page.starts[i];
    const to = Math.min(match.to, end) - page.starts[i];
    if (to > from) out.push({ piece: i, from, to });
  }
  return out;
}
