// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { katexReady, setMacros, typeset } from "./inlineTex";
import { ownMacros, settingsFiles } from "./ownMacros";

const r = String.raw;

describe("the document's own commands in formulas", () => {
  it("reads each way of defining one, and leaves out what KaTeX has nothing for", () => {
    const text = [
      r`\newcommand{\A}{\mathbf{A}}`,
      r`\newcommand*\B{\mathbf{B}} % \newcommand{\no}{x}`,
      r`\renewcommand{\vec}[1]{\mathbf{#1}}`,
      r`\newcommand{\half}[2][1]{\frac{#1}{#2}}`,
      r`\def\K{K}`,
      r`\def\pair#1#2{(#1,#2)}`,
      r`\DeclareMathOperator*{\argmin}{arg\,min}`,
      r`\DeclareMathOperator{\tr}{tr}`,
      r`\NewDocumentCommand{\norm}{m}{\|#1\|}`,
      r`\NewDocumentCommand{\opt}{O{x} m}{#1#2}`,
      r`\newcommand{\Ainf}{A_{\infty}}`,
    ].join("\n");
    expect(ownMacros(text)).toEqual({
      [r`\A`]: r`\mathbf{A}`,
      [r`\B`]: r`\mathbf{B}`,
      [r`\vec`]: r`\mathbf{#1}`,
      [r`\K`]: "K",
      [r`\pair`]: "(#1,#2)",
      [r`\argmin`]: r`\operatorname*{arg\,min}`,
      [r`\tr`]: r`\operatorname{tr}`,
      [r`\norm`]: r`\|#1\|`,
      [r`\Ainf`]: r`A_{\infty}`,
    });
  });

  it("names the files the settings take in", () => {
    expect(settingsFiles(r`\documentclass[a4paper]{my}\usepackage{amsmath,macros}\input{defs/math}` + "\n" + r`\begin{document}\input{one}\end{document}`)).toEqual([
      "defs/math.tex",
      "amsmath.sty",
      "macros.sty",
      "my.cls",
    ]);
  });

  it("draws a formula written with them, again once they are known, and one that defines itself in terms of itself only fails", async () => {
    await katexReady;
    const draw = (tex: string) => {
      const el = document.createElement("span");
      typeset(el, tex, false);
      return el;
    };
    expect(draw(r`\Ainf(\omega)`).classList.contains("cm-v-math-bad")).toBe(true);
    expect(setMacros(ownMacros(r`\newcommand{\Ainf}{A_{\infty}}\newcommand{\loop}{\loop}`))).toBe(true);
    expect(draw(r`\Ainf(\omega)`).querySelector(".katex")).not.toBeNull();
    expect(draw(r`\loop`).classList.contains("cm-v-math-bad")).toBe(true);
    // A command defined inside one formula is not carried into the next.
    draw(r`\gdef\kept{x}\kept`);
    expect(draw(r`\kept`).classList.contains("cm-v-math-bad")).toBe(true);
    expect(setMacros(ownMacros(r`\newcommand{\Ainf}{A_{\infty}}\newcommand{\loop}{\loop}`))).toBe(false);
    setMacros({});
  });
});
