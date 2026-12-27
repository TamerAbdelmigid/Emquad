import { describe, expect, it } from "vitest";
import { changesFor, definesCommand, nameProblem, usesLeft, withChanges } from "./rename";

const edit = (line: number, from: number, to: number, newText = "sec:new") => ({ range: { start: { line, character: from }, end: { line, character: to } }, newText });

describe("the language server's edits", () => {
  // As texlab 5.26 answers for this text: places count UTF-16 units, and a line may end in \r\n.
  const text = "Two: é𝒜 \\ref{sec:my-one}, \\cref{sec:my-one,sec:b}\r\nmore \\ref{sec:my-one}\r\n";
  const edits = [edit(1, 10, 20), edit(0, 14, 24), edit(0, 33, 43)];

  it("become changes to the text, its line endings kept", () => {
    const changes = changesFor(text, edits, "sec:my-one");
    expect(changes).toHaveLength(3);
    expect(withChanges(text, changes!)).toBe("Two: é𝒜 \\ref{sec:new}, \\cref{sec:new,sec:b}\r\nmore \\ref{sec:new}\r\n");
  });

  it("are refused, all of them, when one is not on the name", () => {
    expect(changesFor(`x${text}`, edits, "sec:my-one")).toBeNull();
    expect(changesFor("x\n", edits, "sec:my-one")).toBeNull();
    expect(changesFor(text, [...edits, edit(9, 0, 3)], "sec:my-one")).toBeNull();
  });

  it("are made once when said twice", () => {
    expect(changesFor(text, [...edits, edits[0]], "sec:my-one")).toHaveLength(3);
  });
});

describe("what is left of a renamed name", () => {
  const text = "\\nameref{sec:a} \\ref{sec:ab}\n% \\ref{sec:a}\n\\hyperref[sec:a]{see} 5\\% \\crefrange{sec:b}{sec:a}\n\\input{sec:a}\n\\begin{lstlisting}[caption=x, label=sec:a]\n\\citep[2]{x, sec:a}\n";
  it("is found by line, in the commands that take such a name", () => {
    expect(usesLeft(text, "sec:a", "label")).toEqual([1, 3, 3, 5]);
    expect(usesLeft(text, "sec:a", "key")).toEqual([6]);
    expect(usesLeft("@book{b,\n  crossref = {a},\n}\n", "a", "key")).toEqual([2]);
    expect(usesLeft(text, "gone", "name")).toEqual([]);
  });
  it("is found for a command, whole names only", () => {
    expect(usesLeft("\\eps\n\\epsilon \\eps@x\n$\\eps_1$", "eps", "command")).toEqual([1, 3]);
  });
  it("a command counts as the document's own when it is defined there", () => {
    expect(definesCommand("\\newcommand{\\eps}{x}", "eps")).toBe(true);
    expect(definesCommand("\\DeclareMathOperator*{\\eps}{x}", "eps")).toBe(true);
    expect(definesCommand("\\providecommand{\\eps}{x}", "eps")).toBe(true);
    expect(definesCommand("\\newdimen\\eps", "eps")).toBe(true);
    expect(definesCommand("\\def\\epsilon{x} \\eps", "eps")).toBe(false);
  });
});

describe("a new name", () => {
  it("is refused when LaTeX would not read it as one", () => {
    expect(nameProblem("fig:plot_2-b", false)).toBeNull();
    expect(nameProblem("Müller2024", false)).toBeNull();
    for (const bad of ["a,b", "a}b", "a b", "50%", "a\\b"]) expect(nameProblem(bad, false)).not.toBeNull();
    expect(nameProblem("mycmd", true)).toBeNull();
    expect(nameProblem("my2", true)).not.toBeNull();
  });
});
