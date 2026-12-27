// The document's own commands for mathematics, as KaTeX takes them, so that a formula written
// with them is drawn. Pure: reads the text, and gives each command with what it stands for.
import { uncommented } from "./latexComments";
import { closingBrace, documentStart } from "./visualModel";

const DEFINES =
  /\\(?:(?:re|provide)?newcommand|DeclareRobustCommand|DeclareMathOperator|(?:New|Renew|Provide|Declare)DocumentCommand|def|gdef)(\*?)\s*(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))/g;

/**
 * The commands `text` defines, by name with its backslash: those KaTeX can stand in for. One
 * with an optional argument is left out, as KaTeX has none.
 */
export function ownMacros(text: string): Record<string, string> {
  const code = uncommented(text);
  const out: Record<string, string> = {};
  for (const m of code.matchAll(DEFINES)) {
    const name = `\\${m[2] ?? m[3]}`;
    const kind = /^\\([a-zA-Z]+)/.exec(m[0])![1];
    let at = m.index + m[0].length;
    const after = (pattern: RegExp) => {
      pattern.lastIndex = at;
      const found = pattern.exec(code);
      if (found) at += found[0].length;
      return found;
    };
    if (kind === "def" || kind === "gdef") {
      // \def\name#1#2{…}: anything else between the name and the brace is matched as text.
      if (!after(/\s*(?:#\d)*(?=\{)/y)) continue;
    } else if (kind.endsWith("DocumentCommand")) {
      if (!after(/\s*\{[m\s]*\}\s*(?=\{)/y)) continue;
    } else if (kind !== "DeclareMathOperator") {
      after(/\s*\[\d\]/y);
      if (after(/\s*\[/y)) continue;
      after(/\s*/y);
    } else after(/\s*/y);
    if (code[at] !== "{") continue;
    const end = closingBrace(code, at);
    if (end < 0) continue;
    const body = code.slice(at + 1, end - 1);
    out[name] = kind === "DeclareMathOperator" ? `\\operatorname${m[1]}{${body}}` : body;
  }
  return out;
}

/** The files of the project's own the settings at the top of `text` take in, as they are named there. */
export function settingsFiles(text: string): string[] {
  const begin = documentStart(text);
  const settings = uncommented(begin < 0 ? text : text.slice(0, begin));
  const out: string[] = [];
  for (const m of settings.matchAll(/\\(?:input|include)\s*\{\s*([^{}\\]+?)\s*\}/g)) out.push(/\.\w+$/.test(m[1]) ? m[1] : `${m[1]}.tex`);
  for (const m of settings.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^{}\\]+)\}/g)) out.push(...m[1].split(",").map((p) => `${p.trim()}.sty`));
  for (const m of settings.matchAll(/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{\s*([^{}\\]+?)\s*\}/g)) out.push(`${m[1]}.cls`);
  return out;
}
