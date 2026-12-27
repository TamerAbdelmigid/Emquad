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

/** Why a name cannot be given, or null when it can. */
export function nameProblem(name: string, command: boolean): string | null {
  if (command) return /^[A-Za-z@]+$/.test(name) ? null : "The name of a command has only letters in it.";
  return /[\\{}%#$&~^,"=()\s]/.test(name) ? "A label or citation key cannot have spaces, commas, or any of \\ { } % # $ & ~ ^ \" = ( ) in it." : null;
}
