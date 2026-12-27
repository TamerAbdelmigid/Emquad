// The connection to texlab, the LaTeX language server, when it is installed. It adds completion
// that knows the packages in use, hover information, go to definition, find references and
// rename. Without it the editor falls back to its built-in completion.
import {
  LSPClient,
  LSPPlugin,
  type Transport,
  Workspace,
  type WorkspaceFile,
  findReferencesKeymap,
  hoverTooltips,
  jumpToDefinitionKeymap,
} from "@codemirror/lsp-client";
import type { ChangeSet, Extension, Text } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import type { ServerEdit } from "./rename";

let client: LSPClient | null = null;
let root = "";
const handlers = new Set<(message: string) => void>();
/** Opens a project file in the editor and gives its view; set by the app. */
let display: (path: string) => Promise<EditorView | null> = async () => null;
/** The project's paths as the app already spells them: its open tabs, then its files. */
let knownPaths: () => readonly string[] = () => [];

/** Renames what the cursor is on in every file; set by the app, since it changes files not open here. */
let rename: (view: EditorView) => void = () => {};
export function setRename(run: (view: EditorView) => void) {
  rename = run;
}

/** How the app puts a project file in front of the user when the server points into it. */
export function setDisplay(open: (path: string) => Promise<EditorView | null>, known: () => readonly string[]) {
  display = open;
  knownPaths = known;
}

/**
 * The project path a file URI from the server names, or null for a file outside the project.
 * File names on Windows ignore case, and the server keeps the spelling of the `\input` that
 * led it there, so the path is given as the app already spells it when it knows the file:
 * otherwise the same file would open in two tabs, each saving over the other.
 */
export function pathFromUri(projectRoot: string, uri: string, known: readonly string[] = []): string | null {
  const parts = (u: string) => {
    try {
      return decodeURIComponent(u).replace(/^file:\/\/\/?/, "").replace(/\\/g, "/").split("/");
    } catch {
      return null;
    }
  };
  const base = parts(fileUri(projectRoot, ""))?.filter((p) => p !== "");
  const target = parts(uri);
  if (!base || !target || target.length <= base.length) return null;
  // The server may write the drive letter in either case, and its colon encoded or not.
  if (!base.every((part, i) => part.toUpperCase() === target[i].toUpperCase())) return null;
  const rest = target.slice(base.length);
  if (rest.some((part) => part === "" || part === "." || part === "..")) return null;
  const rel = rest.join("/");
  return known.find((path) => path === rel) ?? known.find((path) => path.toUpperCase() === rel.toUpperCase()) ?? rel;
}

/**
 * The files the server knows are open. The app shows one file at a time in one editor, so a
 * file the server points to that is not shown (a definition in another file) is opened in its
 * tab and shown, through `display`.
 */
class ProjectWorkspace extends Workspace {
  files: (WorkspaceFile & { view: EditorView })[] = [];
  private versions: Record<string, number> = {};

  private nextVersion(uri: string) {
    return (this.versions[uri] = (this.versions[uri] ?? -1) + 1);
  }

  syncFiles() {
    const out: { changes: ChangeSet; file: WorkspaceFile; prevDoc: Text }[] = [];
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view);
      if (!plugin) continue;
      const changes = plugin.unsyncedChanges;
      if (!changes.empty) {
        out.push({ changes, file, prevDoc: file.doc });
        file.doc = file.view.state.doc;
        file.version = this.nextVersion(file.uri);
        plugin.clear();
      }
    }
    return out;
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    if (this.getFile(uri)) return;
    const file = { uri, languageId, version: this.nextVersion(uri), doc: view.state.doc as Text, view, getView: () => view };
    this.files.push(file);
    this.client.didOpen(file);
  }

  closeFile(uri: string) {
    if (!this.getFile(uri)) return;
    this.files = this.files.filter((f) => f.uri !== uri);
    this.client.didClose(uri);
  }

  async displayFile(uri: string): Promise<EditorView | null> {
    const path = pathFromUri(root, uri, knownPaths());
    return path === null ? null : display(path);
  }
}

/** Called with each message the server sends. */
export function lspReceive(message: string) {
  handlers.forEach((handle) => handle(message));
}

/** A file URI for a path inside the project, as the server expects it. */
export function fileUri(projectRoot: string, path: string) {
  const full = `${projectRoot.replace(/\\/g, "/")}/${path}`;
  // A network share, //server/share/..., keeps its server as the URI's host.
  const share = full.startsWith("//");
  const parts = full.split("/").filter((p) => p !== "");
  const encoded = parts.map((p, i) => (i === 0 && (share || /^[A-Za-z]:$/.test(p)) ? p : encodeURIComponent(p)));
  return `${share ? "file://" : "file:///"}${encoded.join("/")}`;
}

/**
 * Server text is shown as HTML, and it can quote the user's documents, which may have come from
 * someone else. Keep formatting only: nothing that loads, runs, submits or navigates.
 */
export function sanitize(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, iframe, object, embed, link, meta, base, form, img, svg, video, audio").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      // A link would take the whole window away from the app, so links keep their text only.
      const dangerous = attr.name.startsWith("on") || ["style", "href", "src", "srcset", "action", "formaction"].includes(attr.name);
      if (dangerous) el.removeAttribute(attr.name);
    }
  });
  return doc.body.innerHTML;
}

export function startLsp(projectRoot: string, send: (message: string) => void) {
  stopLsp();
  root = projectRoot;
  const transport: Transport = {
    send,
    subscribe: (handler) => void handlers.add(handler),
    unsubscribe: (handler) => void handlers.delete(handler),
  };
  client = new LSPClient({
    rootUri: fileUri(projectRoot, "").replace(/\/$/, ""),
    timeout: 10000,
    sanitizeHTML: sanitize,
    workspace: (c) => new ProjectWorkspace(c),
    extensions: [hoverTooltips(), keymap.of([...jumpToDefinitionKeymap, ...findReferencesKeymap, { key: "F2", run: (v) => (rename(v), true), preventDefault: true }])],
  }).connect(transport);
}

export function stopLsp() {
  client?.disconnect();
  client = null;
  handlers.clear();
}

export const lspActive = () => client !== null;

/** What an editor for this file needs in order to talk to the server; nothing when it is absent. */
export function lspFor(path: string): Extension {
  return client ? client.plugin(fileUri(root, path), languageOf(path)) : [];
}

/** What the server reads a file as: a .bib file read as LaTeX would have no citation keys in it. */
export const languageOf = (path: string) => (/\.bib$/i.test(path) ? "bibtex" : "latex");

/**
 * Tell the server what a file not on screen says now. It would find out by itself, but a while
 * after the file was saved, and until then answer for the text before.
 */
export function tellServer(path: string, text: string) {
  const uri = fileUri(root, path);
  if (!client || client.workspace.getFile(uri)) return;
  client.notification("textDocument/didOpen", { textDocument: { uri, languageId: languageOf(path), version: 0, text } });
  client.didClose(uri);
}

/** The name at the cursor that can be renamed, and whether it is a command's; null for other text. */
export async function nameAt(view: EditorView): Promise<{ from: number; to: number; name: string; command: boolean } | null> {
  const plugin = LSPPlugin.get(view);
  if (!plugin) return null;
  plugin.client.sync();
  const doc = view.state.doc;
  const { head } = view.state.selection.main;
  // Just before the name, as on a command's backslash, or just after it, counts as on it.
  for (const pos of [head, head - 1, head + 1]) {
    if (pos < 0 || pos > doc.length) continue;
    const params = { textDocument: { uri: plugin.uri }, position: plugin.toPosition(pos, doc) };
    const range = await plugin.client.request<typeof params, ServerEdit["range"] | null>("textDocument/prepareRename", params);
    if (!range) continue;
    const [from, to] = [plugin.fromPosition(range.start, doc), plugin.fromPosition(range.end, doc)];
    return { from, to, name: doc.sliceString(from, to), command: doc.sliceString(from - 1, from) === "\\" };
  }
  return null;
}

/** What the server would change to rename the name at `at`, for each file; a file outside the project has no path. */
export async function renameEdits(view: EditorView, at: number, newName: string): Promise<{ path: string | null; edits: ServerEdit[] }[]> {
  const plugin = LSPPlugin.get(view);
  if (!plugin) return [];
  plugin.client.sync();
  const params = { textDocument: { uri: plugin.uri }, position: plugin.toPosition(at), newName };
  const answer = await plugin.client.request<typeof params, { changes?: Record<string, ServerEdit[]> } | null>("textDocument/rename", params);
  return Object.entries(answer?.changes ?? {}).flatMap(([uri, edits]) => (edits.length ? [{ path: pathFromUri(root, uri, knownPaths()), edits }] : []));
}
