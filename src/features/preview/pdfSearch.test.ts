import { describe, expect, it } from "vitest";
import { findAll, pageText, piecesOf } from "./pdfSearch";

const line = (str: string) => ({ str, hasEOL: true });
const part = (str: string) => ({ str, hasEOL: false });
const pages = [
  pageText([line("The wave-"), line("length of a well-"), line("known wave"), part("isn’t"), part(" "), part("long – 5 m.")]),
  pageText([]),
  pageText([part("Wavelength (λ)"), part(" "), line("again; WAVE")]),
];
const said = (query: string) => findAll(pages, query).map((m) => [m.page, pages[m.page - 1].text.slice(m.from, m.to)]);

describe("searching a PDF", () => {
  it("finds words in any case, on every page, in order", () => {
    expect(said("wave")).toEqual([[1, "wave"], [1, "wave"], [3, "Wave"], [3, "WAVE"]]);
  });
  it("finds a word cut in two at a line's end, and one with a hyphen of its own there", () => {
    expect(said("wavelength")).toEqual([[1, "wave-\nlength"], [3, "Wavelength"]]);
    expect(said("well-known")).toEqual([[1, "well-\nknown"]]);
  });
  it("finds words over a line's end, but does not run two lines' words together", () => {
    expect(said("known  wave isn't")).toEqual([[1, "known wave\nisn’t"]]);
    expect(said("waveisn")).toEqual([]);
  });
  it("finds the quotes and dashes LaTeX prints by those a keyboard has", () => {
    expect(said("isn't long - 5")).toEqual([[1, "isn’t long – 5"]]);
  });
  it("takes what is typed as it is, not as a pattern", () => {
    expect(said("(λ)")).toEqual([[3, "(λ)"]]);
    expect(said("5 m.")).toEqual([[1, "5 m."]]);
    expect(said("w.ve")).toEqual([]);
    expect(said("  ")).toEqual([]);
  });
  it("stops at a limit", () => {
    expect(findAll(pages, "e", 3)).toHaveLength(3);
  });
  it("tells which pieces of the page a match covers", () => {
    const [first] = findAll(pages, "wavelength");
    expect(piecesOf(pages[0], first)).toEqual([
      { piece: 0, from: 4, to: 10 },
      { piece: 1, from: 0, to: 6 },
    ]);
    const [last] = findAll(pages, "m.");
    expect(piecesOf(pages[0], last)).toEqual([{ piece: 5, from: 9, to: 11 }]);
  });
});
