import { describe, expect, it } from "vitest";
import { COMMENT_START, commentRanges, hasComment, uncommented, withoutComments } from "./latexComments";

describe("comments", () => {
  it("start at a % that no backslash escapes: after \\\\, a line break, one does", () => {
    // a \% b \\% c, then d \\\% e % f
    const text = "a \\% b \\\\% c\nd \\\\\\% e % f";
    expect(uncommented(text)).toBe("a \\% b \\\\   \nd \\\\\\% e    ");
    expect(withoutComments(text)).toBe("a \\% b \\\\\nd \\\\\\% e ");
    expect(commentRanges(text)).toEqual([
      { from: text.indexOf("% c"), to: text.indexOf("\n") },
      { from: text.indexOf("% f"), to: text.length },
    ]);
    expect([hasComment("50\\% off"), hasComment("a\\\\% b"), hasComment("% b")]).toEqual([false, true, true]);
  });

  it("can be found inside a longer regular expression", () => {
    const gap = new RegExp(`^(?:\\s|${COMMENT_START}[^\\n]*\\n)*x`);
    expect(gap.test("  % note\n  x")).toBe(true);
    expect(gap.test("\\% x")).toBe(false);
  });
});
