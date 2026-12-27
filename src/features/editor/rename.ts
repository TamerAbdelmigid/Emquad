// Renaming a label, citation key or command wherever it is used: what the language server says to
// change, turned into changes to each file's text, and checked against that text first.

/** A change as the language server writes it: places by line and character, both from 0. */
export interface ServerEdit {
  range: { start: Place; end: Place };
  newText: string;
}
interface Place {
  line: number;
  character: number;
}
export interface Change {
  from: number;
  to: number;
  insert: string;
}

/**
 * The server's edits as changes to `text`, or null when any of them is not on the word `was`: the
 * server then has another text in mind than the one there is, and changing it would spoil it.
 */
export function changesFor(text: string, edits: ServerEdit[], was: string): Change[] | null {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const at = (p: Place) => (p.line < starts.length ? starts[p.line] + p.character : -1);
  const changes = edits.map((e) => ({ from: at(e.range.start), to: at(e.range.end), insert: e.newText })).sort((a, b) => a.from - b.from);
  const once = changes.filter((c, i) => i === 0 || c.from !== changes[i - 1].from);
  const fits = once.every((c, i) => c.from >= 0 && text.slice(c.from, c.to) === was && (i === 0 || c.from >= once[i - 1].to));
  return fits ? once : null;
}

/** A text with changes, in order, made to it. */
export function withChanges(text: string, changes: Change[]): string {
  let out = "";
  let at = 0;
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + text.slice(at);
}

/** Whether a text defines the command `name`. */
export const definesCommand = (text: string, name: string): boolean =>
  new RegExp(`\\\\(?:(?:re)?newcommand|providecommand|(?:New|Renew|Provide|Declare)[A-Za-z]+|[egx]?def|let|newcount|newdimen|newskip|newtoks|newlength|newsavebox|newif)\\*?\\s*\\{?\\s*\\\\${name}(?![A-Za-z@])`).test(text);

/**
 * The lines, from 1, where a name that was renamed is still used: the language server knows only
 * the usual commands, and only the files the document reads. A "name" may be a label or a key.
 */
export function usesLeft(text: string, name: string, kind: "command" | "label" | "key" | "name"): number[] {
  // Comments are blanked out, keeping every place where it is.
  const code = text.replace(/(?<!\\)((?:\\\\)*)%[^\r\n]*/g, (all, before: string) => before + " ".repeat(all.length - before.length));
  const at: number[] = [];
  if (kind === "command") {
    for (const m of code.matchAll(new RegExp(`\\\\${name}(?![A-Za-z@])`, "g"))) at.push(m.index);
  } else {
    const [label, key] = [kind !== "key", kind !== "label"];
    const words = [label && "ref|label", key && "cite"].filter(Boolean).join("|");
    // \ref{a}, \cref{a,b}, \crefrange{a}{b}, \citep[p. 2]{a}; \hyperref[a]; label = a, crossref = {a}.
    const forms = [new RegExp(`\\\\[A-Za-z]*(?:${words})[A-Za-z]*\\*?\\s*(?:\\[[^\\]]*\\]\\s*)*((?:\\{[^{}]*\\}\\s*)+)`, "gi")];
    if (label) forms.push(/\\hyperref\s*\[([^\]]*)\]/g, /\blabel\s*=\s*\{?([^{}\],]*)/g);
    if (key) forms.push(/\b(?:crossref|xref|xdata|entryset|related)\s*=\s*[{"]([^{}"]*)/gi);
    for (const form of forms) {
      for (const m of code.matchAll(form)) if (m[1].split(/[{},]/).some((n) => n.trim() === name)) at.push(m.index);
    }
  }
  return at.sort((a, b) => a - b).map((i) => code.slice(0, i).split("\n").length);
}

/** Why a name cannot be given, or null when it can. */
export function nameProblem(name: string, command: boolean): string | null {
  if (command) return /^[A-Za-z@]+$/.test(name) ? null : "The name of a command has only letters in it.";
  return /[\\{}%#$&~^,"=()\s]/.test(name) ? "A label or citation key cannot have spaces, commas, or any of \\ { } % # $ & ~ ^ \" = ( ) in it." : null;
}
