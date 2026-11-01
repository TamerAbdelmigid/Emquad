// LaTeX comments, found one way everywhere. A module of its own, importing nothing, so that any
// other can use it.

/**
 * Where a comment starts, as a regular expression: a % that no backslash escapes. One after \\,
 * a line break, starts one, as in LaTeX: the backslashes before it are paired off.
 */
export const COMMENT_START = String.raw`(?<=(?<!\\)(?:\\\\)*)%`;
const COMMENTS = new RegExp(`${COMMENT_START}[^\n]*`, "g");
const HAS_COMMENT = new RegExp(COMMENT_START);

/** The text with comments blanked out, every offset kept. */
export function uncommented(text: string): string {
  return text.replace(COMMENTS, (c) => " ".repeat(c.length));
}

/** The text with comments taken out. */
export function withoutComments(text: string): string {
  return text.replace(COMMENTS, "");
}

/** Whether the text has a comment in it. */
export function hasComment(text: string): boolean {
  return HAS_COMMENT.test(text);
}

/** Each comment in the text, from its % to the end of its line. */
export function commentRanges(text: string): { from: number; to: number }[] {
  return [...text.matchAll(COMMENTS)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
}
