// What the app can do, as plain functions over the store, the editor buffers and the backend.
// Components call these; they never talk to the backend for a multi-step action themselves.
import { relativeTo, resolveFrom } from "../shared/paths";
import { documentStart, plainText } from "../features/editor/visualModel";
import { type Reference, appendEntries, entries, formatEntry, makeKey, namedBib, namedBibs, unclosedEntry } from "../features/editor/bib";
import { citeCommand, readStyle, styleChanges } from "../features/editor/citationStyle";
import { PICTURE, figureFor, pictureFolder } from "../features/editor/pictures";
import { type Formula, type Placement, formulaAt, writeFormula } from "../features/editor/equation";
import { packagesFor } from "../features/editor/equationRibbon";
import { type Setup, fieldLatex, fieldText, readSetup, setupChange } from "../features/editor/documentSetup";
import { type Fix, type Help, explain, locate } from "../features/editor/errorHelp";
import { ensurePackage, packageNotice } from "../features/editor/tableModel";
import { type Need, preambleFor } from "../features/editor/formatting";
import { bookmarkProblem, crossReference, headingLine, hyperrefChange, linkFor, linkProblem, moveSection as moveSection_, stepSection as stepSection_ } from "../features/editor/references";
import { changesOnPage } from "../features/editor/trackChanges";
import { bodyProblem, commandProblem, compiledLines, defineCommand, myCommands, packagesExplained, replaceable } from "../features/editor/bridge";
import { openPdf } from "../shared/pdf";
import { countWords } from "../features/editor/spellModel";
import type { EditorView } from "@codemirror/view";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { BuildOutput, Diagnostic, PdfRect } from "../ipc/api";
import type { TreeNode } from "../ipc/bindings/TreeNode";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { buffers } from "../features/editor/buffers";
import { lspActive, nameAt, renameEdits, tellServer } from "../features/editor/lsp";
import { type ServerEdit, changesFor, definesCommand, nameProblem, usesLeft, withChanges } from "../features/editor/rename";
import { loadSpelling } from "../features/editor/spell";
import { type Comment, type OpenedProject, WORKING, api, errorOf } from "../ipc/api";
import { choose, confirm, pick, prompt, store } from "../state/store";
import type { Layout } from "../state/store";
import { coalesced } from "./coalesced";
import { serverFor, serverStops } from "./languageServer";
import { setMacros } from "../features/editor/inlineTex";
import { ownMacros, settingsFiles } from "../features/editor/ownMacros";
import { type BlockPicture } from "../features/editor/visual";
import { pdfUrl, pictureUrl } from "../shared/picture";
import { withoutComments } from "../features/editor/latexComments";

/** Run an action and show any failure to the user instead of losing it. */
export async function guard<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (e) {
    store().notify(errorOf(e).message, true);
    return undefined;
  }
}

const LAYOUTS: Layout[] = ["split", "editor", "pdf"];
export const clampFiles = (px: number) => Math.round(Math.min(480, Math.max(170, px)));
export const clampSplit = (share: number) => Math.min(0.8, Math.max(0.2, share));
export const clampZoom = (zoom: number) => (Number.isFinite(zoom) ? Math.round(Math.min(2, Math.max(0.5, zoom)) * 10) / 10 : 1);

/** What of the window a project remembers from one time to the next. */
interface Remembered {
  tabs?: string[];
  active?: string | null;
  /** Each open file's cursor, and the first place in view. */
  places?: Record<string, { head: number; top?: number }>;
  layout?: Layout;
  filesOpen?: boolean;
  filesWidth?: number;
  closedFolders?: string[];
  split?: number;
  visual?: boolean;
  pageView?: boolean;
  pageZoom?: number;
}

let persistTimer = 0;

export function persistUi(): Promise<void> {
  window.clearTimeout(persistTimer);
  const s = store();
  if (!s.root) return Promise.resolve();
  const { active, layout, filesOpen, filesWidth, closedFolders, split, visual, pageView, pageZoom } = s;
  const places = Object.fromEntries(s.tabs.flatMap((t) => (buffers.placeOf(t.path) ? [[t.path, buffers.placeOf(t.path)!]] : [])));
  const state: Remembered = { tabs: s.tabs.map((t) => t.path), active, places, layout, filesOpen, filesWidth, closedFolders, split, visual, pageView, pageZoom };
  return api.uiStateSave(s.root, JSON.stringify(state)).catch(() => {});
}

/** Remember the window once it has been left alone a moment: for what changes with every key, such as the cursor. */
export function persistSoon() {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => void persistUi(), 1500);
}

async function enter(opening: Promise<OpenedProject>) {
  // A server that stops while its project is still being opened has to be started again too.
  const stopsBefore = serverStops();
  const opened = await opening;
  // Each project keeps versions while writing on its own clock.
  lastKeptAsked = 0;
  window.clearTimeout(persistTimer);
  buffers.closeAll();
  compiledTexts.clear();
  changedElsewhere.clear();
  documentBuild = null;
  buffers.picturesChanged();
  setComments([]);
  // The language server is set up before any file opens, so each file's editor connects to it.
  serverFor(opened.languageServer ? opened.root : null, stopsBefore);
  store().set({
    root: opened.root,
    info: opened.info,
    tree: opened.tree,
    tabs: [],
    active: null,
    build: null,
    alone: null,
    log: [],
    view: "editor",
    highlight: null,
    pdfFind: 0,
    pendingReviews: 0,
    focusBundle: null,
    settings: await api.settingsGet(),
  });
  // The project may check its spelling in a language of its own.
  void applySpelling();
  let remembered: Remembered = {};
  try {
    remembered = JSON.parse(opened.uiState ?? "{}");
  } catch {
    // A damaged state file only costs the remembered tabs.
  }
  if (typeof remembered.filesWidth === "number") store().set({ filesWidth: clampFiles(remembered.filesWidth) });
  if (typeof remembered.split === "number") store().set({ split: clampSplit(remembered.split) });
  // Visual mode as the project was last left, and on for a project never opened before.
  store().set({ visual: remembered.visual ?? true, pageView: remembered.pageView ?? true, pageZoom: clampZoom(remembered.pageZoom ?? 1) });
  const wanted = remembered.tabs?.length ? remembered.tabs : [opened.info.mainFile];
  store().set({
    layout: LAYOUTS.find((l) => l === remembered.layout) ?? "split",
    filesOpen: remembered.filesOpen !== false,
    closedFolders: Array.isArray(remembered.closedFolders) ? remembered.closedFolders.filter((p) => typeof p === "string") : [],
  });
  await refreshMacros();
  // Opened without being shown one after another, so that each is still where it was left when it is.
  for (const path of wanted.filter(Boolean)) {
    await openFile(path, undefined, true, false);
    const place = remembered.places?.[path];
    if (place && typeof place.head === "number") buffers.setPlace(path, place);
  }
  const active = remembered.active && buffers.has(remembered.active) ? remembered.active : store().tabs[0]?.path;
  store().set({ active: active ?? null });
  void refreshIndex();
  void refreshPending();
  void refreshComments();
  // Show the last PDF if one exists from an earlier session; a project never compiled is
  // compiled at once, so its document is there to see from the start.
  store().set({ pdfVersion: store().pdfVersion + 1 });
  // Only with the built-in compiler, which runs nothing from the project: latexmk reads a
  // project's own latexmkrc, so a project from someone else is compiled with it only when asked.
  if (!opened.hasPdf && opened.info.engine !== "latexmk") {
    void api
      .enginesAvailable()
      .then((engines) => {
        if (engines.tectonic && store().root === opened.root) void compile({ alone: null });
      })
      .catch(() => {});
  }
}

// Unsaved edits are saved before another project is opened: once it is, a save would go to it.
export const openProject = async (dir: string) => {
  if (!(await saveAll())) return;
  await persistUi();
  await guard(async () => enter(api.projectOpen(dir)));
};

export async function chooseAndOpenProject() {
  const dir = await openDialog({ directory: true, title: "Open a project folder" });
  if (typeof dir === "string") await openProject(dir);
}

export async function createProject(name: string, template: string) {
  const parent = await openDialog({ directory: true, title: "Choose where to create the project" });
  if (typeof parent !== "string") return;
  if (!(await saveAll())) return;
  await guard(async () => {
    await enter(api.projectCreate(parent, name, template));
    store().set({ dialog: null });
  });
}

/**
 * Whether the window may close: its unsaved edits are saved first, and if they cannot be, the
 * user decides.
 */
export async function mayCloseWindow(): Promise<boolean> {
  await persistUi();
  // A compile goes with its window, and may be holding the files.
  if (store().compiling && store().tabs.some((t) => t.dirty)) await api.compileCancel().catch(() => {});
  if (await saveAll().catch(() => false)) return true;
  return confirm("Close without saving?", "Some changes could not be saved, and will be lost if this window closes.", "Close anyway", true);
}

/** Where the project to open again is kept while the page loads anew. */
const REOPEN = "emquad-reopen";

/** Open `project` once the page has been loaded again, or stay at the start screen. */
export function reopenAfterReload(project: string | null) {
  if (project) sessionStorage.setItem(REOPEN, project);
  else sessionStorage.removeItem(REOPEN);
}

/** Open the project the page was loaded again for, if it was: once. */
export async function reopenProject() {
  const project = sessionStorage.getItem(REOPEN);
  sessionStorage.removeItem(REOPEN);
  if (project) await openProject(project);
}

export async function closeProject() {
  if (!(await saveAll())) return;
  await persistUi();
  await api.projectClose();
  buffers.closeAll();
  setComments([]);
  serverFor(null);
  store().set({ root: null, info: null, tree: [], tabs: [], active: null, view: "start", settings: await api.settingsGet() });
  void applySpelling();
}

/** Every file of the project, by its path. */
export function projectFiles(nodes: TreeNode[] = store().tree): string[] {
  return nodes.flatMap((n) => (n.isDir ? projectFiles(n.children) : [n.path]));
}

/** An example reference for a project's first .bib file, to show how one is written. */
const FIRST_REFERENCE = `% Your references. Each one has a key, here knuth1984, which \\cite{knuth1984} writes in
% the text. Add yours below, or copy them from a reference manager as BibTeX.

@book{knuth1984,
  author    = {Donald E. Knuth},
  title     = {The {\\TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984},
}
`;

/**
 * Put the list of references where the cursor is, made from the project's .bib file. A
 * project with none is given references.bib, with an example to copy.
 */
export async function insertBibliography() {
  await guard(async () => {
    const main = store().info?.mainFile ?? "main.tex";
    // LaTeX looks for the .bib file from the main file's folder.
    const folder = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
    let bib = projectFiles().find((p) => p.toLowerCase().endsWith(".bib"));
    if (!bib) {
      bib = `${folder}references.bib`;
      store().set({ tree: await api.fileCreate(bib, false) });
      await api.fileWrite(bib, FIRST_REFERENCE);
      store().notify(`Added ${bib}, with an example reference. Add yours there, and cite them with Insert ▸ Citation….`);
      void refreshIndex();
    }
    const name = relativeTo(folder, bib);
    const mainText = buffers.text(main) ?? (await api.fileRead(main).catch(() => null))?.text ?? "";
    if (/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bbiblatex\b[^}]*\}/.test(mainText)) {
      // biblatex names its .bib files in the settings and prints the list with \printbibliography.
      if (!/\\addbibresource\s*\{/.test(mainText) && buffers.has(main)) {
        const at = documentStart(mainText);
        if (at >= 0) buffers.change(main, { from: at, insert: `\\addbibresource{${name}}\n` });
      }
      buffers.insert("\\printbibliography\n");
    } else buffers.insert(`\\bibliographystyle{plain}\n\\bibliography{${name.replace(/\.bib$/i, "")}}\n`);
  });
}

// ---------- references ----------

/** The main file's text, from its editor when it is open. */
async function mainText(): Promise<string> {
  const main = store().info?.mainFile;
  if (!main) return "";
  return buffers.text(main) ?? (await api.fileRead(main).catch(() => null))?.text ?? "";
}

/**
 * The .bib file new references go in: the one the document names, made if it is not there yet;
 * for a document that names none, the project's first, else a new references.bib beside the
 * main file. One the document names outside the project is never written: Emquad changes only
 * the project's own files.
 */
async function referencesFile(): Promise<string> {
  const main = store().info?.mainFile ?? "main.tex";
  const folder = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  const files = projectFiles();
  const named = namedBib(await mainText());
  let bib: string;
  if (named) {
    // LaTeX looks for it from the main file's folder.
    const path = resolveFrom(folder, named);
    if (!path) throw new Error(`The document takes its references from ${named}, outside the project. Add them there, in your reference manager or another editor.`);
    const found = files.find((p) => p.toLowerCase() === path.toLowerCase());
    if (found) return found;
    bib = path;
  } else {
    const found = files.find((p) => p.toLowerCase().endsWith(".bib"));
    if (found) return found;
    bib = `${folder}references.bib`;
  }
  store().set({ tree: await api.fileCreate(bib, false) });
  return bib;
}

/**
 * Add BibTeX entries to the project's references, each one whose key is not there already;
 * the keys added and the keys it had. Nothing in the file is changed: they go at its end.
 */
async function addToReferences(bibtex: string): Promise<{ bib: string; added: string[]; kept: string[] }> {
  const bib = await referencesFile();
  const open = buffers.text(bib);
  const existing = open ?? (await api.fileRead(bib)).text;
  if (existing === null) throw new Error(`${bib} is not a text file, so references cannot be added to it.`);
  // What is added after an entry that is never closed would be read as part of it.
  const unclosed = unclosedEntry(existing);
  if (unclosed) throw new Error(`The entry ${unclosed} in ${bib} is never closed: a } is missing. Put it right, then add the reference again.`);
  const { text, added, kept } = appendEntries(existing, bibtex);
  if (added.length) {
    if (open !== undefined) {
      // Added in its editor and saved there, so edits not yet saved in it are kept too.
      buffers.change(bib, { from: open.length, insert: text.slice(open.length) });
      await save(bib);
    } else await api.fileWrite(bib, text);
    await refreshIndex();
  }
  return { bib, added, kept };
}

/** Cite `keys` where the cursor is, written the way the document's citation style reads best. */
export async function cite(keys: string[]) {
  if (!keys.length) return;
  const command = citeCommand(await mainText());
  buffers.insertInline(() => ({ before: `\\${command}{${keys.join(",")}}`, after: "" }));
  // A citation shows only where the document prints a list of references.
  const text = await mainText();
  if (!/\\(bibliography|printbibliography)\b/.test(withoutComments(text))) {
    store().notify("Cited. The document has no list of references yet: add one where it should go with Insert ▸ Bibliography.");
  }
}

/** Whether Zotero's picker is open, so that it is not opened twice. */
let pickingInZotero = false;

/** Pick references in Zotero, add them to the project's .bib file, and cite them where the cursor is. */
export async function citeFromZotero() {
  if (pickingInZotero) return store().notify("Zotero's window is open already: choose the references there.");
  pickingInZotero = true;
  try {
    await guard(async () => {
      store().notify("Choose the references in Zotero's window, then press Enter there.");
      const picked = await api.zoteroPick();
      if (!picked || !picked.keys.length) return;
      const { bib, added, kept } = await addToReferences(picked.bibtex);
      store().set({ dialog: null });
      await cite(picked.keys);
      const known = new Set([...added, ...kept].map((k) => k.toLowerCase()));
      const lost = picked.keys.filter((k) => !known.has(k.toLowerCase()));
      if (lost.length) store().notify(`Zotero gave no entry for ${lost.join(", ")}, so ${lost.length === 1 ? "it is" : "they are"} cited but not in ${bib}.`, true);
      else if (added.length) store().notify(`Added ${added.length === 1 ? "a reference" : `${added.length} references`} from Zotero to ${bib}.`);
    });
  } finally {
    pickingInZotero = false;
  }
}

/** Write a reference from the Add reference form into the project's .bib file, and cite it. */
export async function addReference(ref: Reference) {
  await guard(async () => {
    const bib = await referencesFile();
    const have = entries(buffers.text(bib) ?? (await api.fileRead(bib)).text ?? "").map((e) => e.key);
    const key = makeKey(ref.authors, ref.year, ref.title, [...have, ...store().index.citeKeys]);
    await addToReferences(formatEntry(ref, key));
    store().set({ dialog: null });
    await cite([key]);
    // A web page's address is written with \url, which the url package gives (hyperref too).
    if (ref.kind === "online" && ref.url.trim() && ensurePackage(await mainText(), "hyperref", store().index.stylePackages) !== "present") {
      await needPackage("url", "to print the web address");
    }
  });
}

/**
 * Have the document load a package, in the settings at the top of its main file, and say so;
 * nothing when it loads it already. Where its settings are not certain, the user is told.
 */
export async function needPackage(name: string, why: string) {
  const main = store().info?.mainFile;
  if (!main) return;
  const text = await mainText();
  const need = ensurePackage(text, name, store().index.stylePackages);
  // Where Emquad cannot be sure of the settings, the user is told what to add.
  if (typeof need !== "object") return void (need !== "present" && store().notify(packageNotice(name, need) ?? `Add \\usepackage{${name}} to the settings of ${main}.`, true));
  // In its editor when it is open, so that edits not yet saved there are kept.
  if (buffers.has(main)) buffers.change(main, need);
  else await api.fileWrite(main, text.slice(0, need.from) + need.insert + text.slice(need.to));
  store().notify(`Added \\usepackage{${name}} to the settings at the top of ${main}, ${why}.`);
}

/**
 * Give the document what a formatting tool's commands need, in the settings at the top of its
 * main file: packages (ulem, soul, xcolor, enumitem) and the names of the palette's colours.
 */
export async function needFormatting(needs: Need[]) {
  const main = store().info?.mainFile;
  if (!main || !needs.length) return;
  const text = await mainText();
  const { change, added, notes } = preambleFor(text, needs, store().index.stylePackages);
  for (const note of notes) store().notify(note, true);
  if (!change) return;
  if (buffers.has(main)) buffers.change(main, change);
  else await api.fileWrite(main, text.slice(0, change.from) + change.insert + text.slice(change.to));
  const why = needs.find((n) => n.kind === "package")?.why ?? "for the colour";
  store().notify(`Added ${added.join(", ")} to the settings at the top of ${main}, ${why}.`);
}

// ---------- equations ----------

/** The formula the cursor is in, in the file on screen, for the equation editor to change. */
export function formulaHere(): Formula | null {
  const path = store().active;
  const at = buffers.cursorAt();
  const text = path ? buffers.text(path) : undefined;
  return text === undefined || at === null ? null : formulaAt(text, at);
}

/**
 * Put a formula from the equation editor into the document: in place of the one it was opened
 * on, or where the cursor is. The packages it needs, such as amsmath for matrices and cases,
 * are loaded.
 */
export async function applyFormula(tex: string, placement: Placement, was: Formula | null) {
  const path = store().active;
  if (!path || !tex.trim()) return;
  await guard(async () => {
    if (was) {
      buffers.change(path, { from: was.from, to: was.to, insert: writeFormula(tex, placement, was.label) });
      // A label belongs to a number: a formula no longer numbered loses it, and what refers to it shows ??.
      if (was.label && placement !== "numbered") store().notify(`The formula is no longer numbered, so its label ${was.label} was taken out with the number; references to it show ?? until they are changed.`, true);
    }
    else if (placement === "inline") buffers.insertInline((inMath) => ({ before: inMath ? tex.trim() : writeFormula(tex, "inline"), after: "" }));
    else {
      const block = writeFormula(tex, placement);
      buffers.insertBlock(block, block.length);
    }
    store().set({ dialog: null });
    for (const name of packagesFor(tex)) await needPackage(name, "which the formula needs");
  });
}

// ---------- pictures ----------

/**
 * Files dropped on the window from elsewhere: a bundle is opened; pictures dropped on the text
 * become figures there; anything else is added to the project, as Add files from disk does.
 */
export async function dropFiles(paths: string[], x: number, y: number) {
  if (paths.length === 1 && paths[0].toLowerCase().endsWith(".emquad")) return importBundle(paths[0]);
  if (!store().root || !paths.length) return;
  const at = store().view === "editor" ? buffers.placeAt(x, y) : null;
  const pictures = at === null ? [] : paths.filter((p) => PICTURE.test(p));
  const others = paths.filter((p) => !pictures.includes(p));
  if (pictures.length) await addPictures(pictures.map((source) => ({ source })), at ?? undefined);
  if (others.length) {
    await guard(async () => {
      store().set({ tree: await api.fileImport(others, "") });
      const names = others.map((p) => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1));
      store().notify(`Added ${names.join(", ")} to the project.`);
    });
  }
}

/**
 * Add pictures to the project, beside the main file in figures/ or where \graphicspath says,
 * never over a file that is there, and put each in a figure where the cursor is, or where they
 * were dropped. In a file that is not LaTeX they are only added.
 */
export async function addPictures(pictures: ({ source: string } | { file: File })[], at?: number) {
  await guard(async () => {
    const main = store().info?.mainFile;
    if (!main || !pictures.length) return;
    // The place, as a line of the file it is in: the file may change while the pictures are copied.
    const target = store().active;
    const line = at === undefined || !target ? null : (buffers.text(target) ?? "").slice(0, at).split("\n").length;
    const folder = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
    const { dir, byName } = pictureFolder(await mainText(), folder);
    const paths: string[] = [];
    for (const p of pictures) {
      if ("source" in p) paths.push(await api.pictureImport(p.source, dir));
      else {
        // A screenshot comes as image.png; the name says where it came from.
        const ext = p.file.type === "image/jpeg" ? "jpg" : "png";
        const name = /^image\.(png|jpe?g)$/i.test(p.file.name) || !p.file.name ? `pasted.${ext}` : p.file.name;
        paths.push(await api.pictureAdd(dir, name, new Uint8Array(await p.file.arrayBuffer())));
      }
    }
    void refreshTree();
    buffers.picturesChanged();
    const active = store().active;
    const activeText = active ? (buffers.text(active) ?? "") : "";
    // Back to a place in the file as it is now, on the same line; the cursor if another file is on screen.
    const lines = activeText.split("\n");
    const place = line !== null && active === target && line <= lines.length ? lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) : undefined;
    if (!active?.toLowerCase().endsWith(".tex")) {
      return store().notify(`Added ${paths.join(", ")} to the project. Open a .tex file to put ${paths.length === 1 ? "it" : "them"} in the document.`);
    }
    // A figure belongs in the text: never among the settings at the top.
    const begin = documentStart(activeText);
    if (begin >= 0 && (place ?? buffers.cursorAt() ?? 0) < begin) {
      return store().notify(`Added ${paths.join(", ")} to the project. Put the cursor in the text of the document to place ${paths.length === 1 ? "it" : "them"} there.`);
    }
    // One block of figures, the cursor in the first caption.
    const labels = [...store().index.labels];
    const files = new Set(projectFiles().map((p) => p.toLowerCase()));
    const figures = paths.map((path) => {
      // LaTeX looks beside the main file before the \graphicspath folders: a picture of the same
      // name there would be shown instead, so this one is named by its folder too.
      const shadowed = files.has(`${folder}${path.slice(path.lastIndexOf("/") + 1)}`.toLowerCase());
      const figure = figureFor(path, folder, byName && !shadowed, labels);
      labels.push(figure.label);
      return figure;
    });
    buffers.insertBlock(figures.map((f) => f.text).join("\n"), figures[0].caret, place);
    await needPackage("graphicx", "which shows pictures");
    store().notify(`Added ${paths.join(", ")} as ${paths.length === 1 ? "a figure" : "figures"}. Type ${paths.length === 1 ? "its" : "the first"} caption.`);
  });
}

/** The citation style the document names now. */
export const currentCitationStyle = async () => readStyle(await mainText());

/** Give the document a citation style, in its main file, and compile to show it. */
export async function setCitationStyle(id: string) {
  const main = store().info?.mainFile;
  if (!main) return;
  await guard(async () => {
    await openFile(main, undefined, true);
    const changes = styleChanges(buffers.text(main) ?? "", id);
    if ("error" in changes) return store().notify(changes.error, true);
    buffers.change(main, changes);
    store().set({ dialog: null });
    await compile();
  });
}


export const refreshTree = () => guard(async () => store().set({ tree: await api.projectTree() }));
/**
 * Read the project index again. Asked for while a reading is under way, it is read once more
 * when that one ends, not once per asking: saves, changes on disk and merges come in bursts.
 */
export const refreshIndex = coalesced(() =>
  guard(async () => {
    const index = await api.projectIndex();
    const before = store().index;
    store().set({ index });
    // A file the document reads now, or no longer does, is drawn from another PDF.
    const apart = JSON.stringify(before.apart) !== JSON.stringify(index.apart);
    if (apart) buffers.newPdf();
    const own = await refreshMacros();
    // Visual mode names references from the index, so it is redrawn when they changed.
    const changed = (pick: (i: typeof index) => unknown) => JSON.stringify(pick(before)) !== JSON.stringify(pick(index));
    if (changed((i) => i.citations) || changed((i) => i.citeKeys) || changed((i) => i.labels) || changed((i) => i.labelNumbers) || own) buffers.redrawVisual();
  }),
);

/**
 * Read the commands of the document's own again, from the settings of its main file and the
 * project's files those take in, for formulas to be drawn with. Whether they changed.
 */
async function refreshMacros(): Promise<boolean> {
  const main = store().info?.mainFile;
  if (!main) return setMacros({});
  const read = async (path: string) => buffers.text(path) ?? (await api.fileRead(path).catch(() => null))?.text ?? "";
  const files = new Map(projectFiles().map((p) => [p.toLowerCase(), p]));
  const base = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  const done = new Set([main]);
  const collect = async (path: string, depth: number): Promise<Record<string, string>> => {
    const text = await read(path);
    const taken: Record<string, string> = {};
    for (const name of depth < 3 ? settingsFiles(text) : []) {
      const found = files.get((resolveFrom(base, name) ?? "").toLowerCase());
      if (!found || done.has(found)) continue;
      done.add(found);
      Object.assign(taken, await collect(found, depth + 1));
    }
    return { ...taken, ...ownMacros(text) };
  };
  return setMacros(await collect(main, 0));
}


/** Count bundles waiting for review, for the History badge. Counting must not start a review. */
export async function refreshPending() {
  await guard(async () => {
    const list = await api.historyList();
    store().set({ pendingReviews: list.versions.filter((v) => v.pending).length });
  });
}

// ---------- files ----------

/** The files that are shown as pictures rather than opened as text. */
const SHOWN = /\.(?:pdf|png|jpe?g|gif|webp)$/i;

export async function openFile(path: string, line?: number, quiet = false, show = true) {
  await guard(async () => {
    const s = store();
    if (!quiet && SHOWN.test(path)) return s.set({ picture: path, dialog: "picture" });
    if (!buffers.has(path)) {
      const content = await api.fileRead(path);
      if (content.text === null) {
        if (!quiet) s.notify(`${path} is neither text nor a picture, so it cannot be shown here`);
        return;
      }
      buffers.open(path, content.text);
      s.set({ tabs: [...store().tabs, { path, dirty: false }] });
    }
    if (!show) return;
    store().set({ active: path, view: "editor" });
    if (line) requestAnimationFrame(() => buffers.goToLine(line));
    void persistUi();
  });
}

/** Show the open file `by` tabs to the right of the one on screen, or to the left, going round. */
export function stepTab(by: number) {
  const { tabs, active } = store();
  if (tabs.length < 2) return;
  const at = tabs.findIndex((t) => t.path === active);
  store().set({ active: tabs[(at + by + tabs.length) % tabs.length].path });
  void persistUi();
}

export async function closeTab(path: string) {
  if (store().tabs.find((t) => t.path === path)?.dirty) {
    // Not saved by itself behind the question, or "Don't save" would come too late.
    closing.add(path);
    try {
      const keep = await choose("Save the changes?", `${path} has changes that are not saved.`, "Save", "Don’t save");
      if (keep === null || (keep && !(await save(path)))) return autosaveSoon();
    } finally {
      closing.delete(path);
    }
  }
  const s = store();
  const at = s.tabs.findIndex((t) => t.path === path);
  if (at < 0) return;
  buffers.close(path);
  changedElsewhere.delete(path);
  const tabs = s.tabs.filter((t) => t.path !== path);
  // The one that takes its place in the row, as in a browser.
  store().set({ tabs, active: s.active === path ? ((tabs[at] ?? tabs[at - 1])?.path ?? null) : s.active });
  void persistUi();
}

/** When a version of the work while writing was last asked for. */
let lastKeptAsked = 0;

/** Files another program has changed while they have changes of their own here: saved only when the user says so. */
const changedElsewhere = new Set<string>();
/** Files the user is being asked about before they are closed. */
const closing = new Set<string>();
/** How long after the last change a file is saved by itself. */
const AUTOSAVE_AFTER = 2000;
/** How long saving by itself waits for a compile. One can go on for ever, and what is written meanwhile must not. */
const WAIT_FOR_COMPILE = 30_000;
let compileBegan = 0;
/** Whether the user was told that this compile keeps a file from being saved. */
let toldOfHold = false;
/** The projects being exported, once for each export under way. */
const exporting: string[] = [];
let autosaveTimer = 0;

/** Save what has changed once typing has paused, when the user has that on. */
export function autosaveSoon() {
  window.clearTimeout(autosaveTimer);
  if (store().settings?.autosave) autosaveTimer = window.setTimeout(() => void autosave(), AUTOSAVE_AFTER);
}

async function autosave() {
  const s = store();
  if (!s.root || !s.settings?.autosave) return;
  // The compiler is reading the files, and a bundle is refused when a file changes while it is
  // checked: they are saved once that is done, or once a compile has gone on for long.
  const compiling = s.compiling && Date.now() - compileBegan < WAIT_FOR_COMPILE;
  if (compiling || exporting.includes(s.root)) return autosaveSoon();
  for (const { path } of s.tabs.filter((t) => t.dirty)) {
    if (closing.has(path) || changedElsewhere.has(path)) continue;
    // An export may have begun while the file before this one was saved.
    if (exporting.includes(s.root)) return autosaveSoon();
    if (!(await save(path, true))) return;
  }
}

/** The save under way, which the next waits for: two at once could leave the older text on disk. */
let saving: Promise<unknown> = Promise.resolve();

/**
 * Save a file, once any save under way has ended. What another program has put there since is
 * never written over without asking; a save that happens by itself, `quietly`, leaves it and
 * says so once. False when it could not be saved, or the user said not now.
 */
export function save(path: string | null = store().active, quietly = false): Promise<boolean> {
  const mine = saving.then(() => saveNow(path, quietly));
  saving = mine.catch(() => {});
  return mine;
}

/** Put a file on disk, or find out why not: whether what is on disk is now what the editor has. */
async function writeOut(path: string, text: string, quietly: boolean): Promise<"written" | "theirs" | "not"> {
  const root = store().root ?? "";
  if (await api.fileSave(root, path, text, buffers.savedText(path) ?? "")) return "written";
  // Taken away, or not text any more: there is nothing of another's to lose by writing.
  const theirs = (await api.fileRead(path).catch(() => null))?.text ?? null;
  if (theirs !== null && buffers.same(path, theirs)) {
    buffers.markSaved(path, theirs);
    return "theirs";
  }
  if (quietly) {
    if (!changedElsewhere.has(path)) {
      changedElsewhere.add(path);
      store().notify(`${path} was changed by another program, so your changes to it are not being saved by themselves. Save it (Ctrl+S) to choose which to keep.`, true);
    }
    return "not";
  }
  if (theirs !== null) {
    const keep = await choose(
      "Which version should be kept?",
      `Another program has changed ${path} since you opened it, and you have changes of your own. Saving yours replaces theirs. Taking theirs replaces yours; Undo (Ctrl+Z) brings yours back.`,
      "Save mine",
      "Take theirs",
    );
    if (keep === null || store().root !== root) return "not";
    if (!keep) {
      buffers.replace(path, theirs);
      return "theirs";
    }
  }
  await api.fileWrite(path, text);
  return "written";
}

async function saveNow(path: string | null, quietly: boolean): Promise<boolean> {
  if (!path) return true;
  const text = buffers.text(path);
  if (text === undefined) return true;
  const root = store().root;
  const done = await guard(async () => {
    const wrote = await writeOut(path, text, quietly).catch((e: unknown) => {
      // Refused, or in use: anything else, such as a full disk, is told as it is.
      if (!store().compiling || !/os error (5|32)\b/.test(errorOf(e).message)) throw e;
      return "held" as const;
    });
    if (wrote === "held") return heldByCompile(quietly);
    // One left alone by itself is no reason to leave the others.
    if (wrote === "not") return quietly;
    changedElsewhere.delete(path);
    // Another project was opened, or the file closed, while it was being written.
    if (store().root !== root || !buffers.has(path)) return true;
    if (wrote === "written") buffers.markSaved(path, text);
    // A file the last compile did not read from the editor, saved now, may differ from what it read.
    if (!compiledTexts.has(path)) compiledTexts.set(path, null);
    const s = store();
    // What was typed while it was being written is not saved yet.
    const dirty = buffers.unsaved(path);
    s.set({ tabs: s.tabs.map((t) => (t.path === path ? { ...t, dirty } : t)) });
    if (dirty) autosaveSoon();
    // Comments remember the words they are on; record where the edits have taken them.
    const known = new Map(s.comments.map((c) => [c.id, c]));
    const moved = buffers.commentAnchors(path).filter((a) => {
      const c = known.get(a.id);
      return c && (c.quote !== a.quote || c.before !== a.before || c.after !== a.after || c.line !== a.line);
    });
    if (moved.length) setComments(await api.commentsReanchor(moved));
    return true;
  });
  if (done) {
    void refreshIndex();
    // A version of the work is kept every ten minutes or so of saving, so History has it even
    // when no snapshot was ever taken. Asked for no more often: working out whether one is due
    // can read the whole project.
    if (Date.now() - lastKeptAsked > 10 * 60 * 1000) {
      lastKeptAsked = Date.now();
      void api.historyKeepWhileWriting().catch(() => {});
    }
  }
  return done === true;
}

/**
 * The compiler has a file open in a way that keeps it from being written, as latexmk's do: say so
 * once, with the way out, and try again until the compile ends.
 */
function heldByCompile(quietly: boolean): false {
  if (!quietly || !toldOfHold) {
    toldOfHold = true;
    store().notify("The compile is still running and is using your files, so your changes cannot be saved until it ends.", true, {
      label: "Stop compiling",
      run: () => void api.compileCancel(),
    });
  }
  autosaveSoon();
  return false;
}

export async function saveAll(): Promise<boolean> {
  for (const tab of store().tabs.filter((t) => t.dirty)) {
    if (!(await save(tab.path))) return false;
  }
  // A name being changed in several files is written whole before anything else, such as going to
  // another project, which would leave it half done.
  await saving;
  return true;
}

export async function saveAndMaybeCompile() {
  // Saving goes on where the writing is: an error elsewhere is told, not gone to.
  if ((await save()) && store().settings?.compileOnSave) await compile({ follow: false });
}

export async function newEntry(isDir: boolean, parent = "") {
  const name = await prompt(isDir ? "New folder" : "New file", isDir ? "" : "untitled.tex", "Create");
  if (!name?.trim()) return;
  const path = parent ? `${parent}/${name.trim()}` : name.trim();
  await guard(async () => {
    store().set({ tree: await api.fileCreate(path, isDir) });
    if (!isDir) await openFile(path);
  });
}

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Give a file or folder another name, where it is. */
export async function renameEntry(path: string) {
  const to = (await prompt("Rename", nameOf(path), "Rename", folderOf(path) ? `It stays in ${folderOf(path)}.` : undefined))?.trim();
  if (!to || to === nameOf(path)) return;
  if (/[\\/]/.test(to)) return store().notify("A name has no slashes in it. To put it in another folder, use Move to….", true);
  await relocateEntry(path, [folderOf(path), to].filter(Boolean).join("/"));
}

/** Put a file or folder into another folder of the project. */
export async function moveEntry(path: string) {
  const folders = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.isDir && n.path !== path ? [n.path, ...folders(n.children)] : []));
  const choices = ["", ...folders(store().tree)].map((value) => ({ value, label: value || "The project’s own folder" }));
  const to = await pick(`Move ${nameOf(path)}`, "Choose the folder it goes to. New folder… in the File menu makes another.", choices, folderOf(path), "Move");
  if (to === null || to === folderOf(path)) return;
  await relocateEntry(path, [to, nameOf(path)].filter(Boolean).join("/"));
}

async function relocateEntry(path: string, target: string) {
  if (!(await saveAll())) return;
  await guard(async () => {
    const tree = await api.fileRename(path, target);
    const s = store();
    // Open tabs follow the file, including files inside a renamed folder.
    const moved = (p: string) => (p === path ? target : p.startsWith(`${path}/`) ? target + p.slice(path.length) : p);
    for (const tab of s.tabs) if (moved(tab.path) !== tab.path) buffers.rename(tab.path, moved(tab.path));
    // A PDF of a file on its own is kept under the file's name of then.
    if (s.alone && moved(s.alone) !== s.alone) showDocument();
    s.set({
      tree,
      tabs: s.tabs.map((t) => ({ ...t, path: moved(t.path) })),
      active: s.active ? moved(s.active) : null,
    });
    if (s.info?.mainFile && moved(s.info.mainFile) !== s.info.mainFile) {
      store().set({ info: await api.projectSetMain(moved(s.info.mainFile)) });
    }
    await refreshComments();
    void refreshIndex();
    void persistUi();
  });
}

export async function deleteEntry(path: string) {
  if (!(await confirm("Delete?", `${path} will be removed from the project. A snapshot can bring it back.`, "Delete", true))) return;
  await guard(async () => {
    const tree = await api.fileDelete(path);
    const s = store();
    const gone = (p: string) => p === path || p.startsWith(`${path}/`);
    s.tabs.filter((t) => gone(t.path)).forEach((t) => buffers.close(t.path));
    const tabs = s.tabs.filter((t) => !gone(t.path));
    s.set({ tree, tabs, active: s.active && gone(s.active) ? (tabs[0]?.path ?? null) : s.active });
    if (s.alone && gone(s.alone)) showDocument();
    void persistUi();
  });
}

export async function addFilesFromDisk(folder = "") {
  const picked = await openDialog({ multiple: true, title: folder ? `Add files to ${folder}` : "Add files to the project" });
  const sources = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (sources.length) await guard(async () => store().set({ tree: await api.fileImport(sources, folder) }));
}

/** Open or shut a folder of the file tree. */
export function toggleFolder(path: string) {
  const { closedFolders } = store();
  store().set({ closedFolders: closedFolders.includes(path) ? closedFolders.filter((p) => p !== path) : [...closedFolders, path] });
  void persistUi();
}

export async function setMainFile(path: string) {
  await guard(async () => store().set({ info: await api.projectSetMain(path) }));
  // Which files the document reads goes by it.
  void refreshIndex();
}

/**
 * Rename the label, citation key or command at the cursor in every file of the document. All of
 * it is worked out and checked against the files before any is changed, so that it is done
 * everywhere or nowhere.
 */
export async function renameEverywhere(view: EditorView) {
  const { root, active } = store();
  if (!root || !active) return;
  if (!lspActive()) return store().notify("Renaming everywhere needs texlab, the LaTeX language server, which is not running.", true);
  await guard(async () => {
    const found = await nameAt(view);
    if (!found) return store().notify("Put the cursor in the name of a label, a reference, a citation or a command to rename it.");
    const was = found.name;
    const name = (await prompt("Rename everywhere", was, "Rename", "It is changed in every file of the document that uses it."))?.trim();
    if (!name || name === was) return;
    const problem = nameProblem(name, found.command);
    if (problem) return store().notify(problem, true);
    const { labels, citeKeys } = store().index;
    const kind = found.command ? "command" : labels.includes(was) === citeKeys.includes(was) ? "name" : labels.includes(was) ? "label" : "key";
    const taken = found.command
      ? commandProblem(name.replace(/@/g, ""), await mainText()) !== null
      : [labels, citeKeys].some((all) => all.includes(was) && all.includes(name));
    if (taken) {
      const sure = await confirm("Use a name that is taken?", `There is already a ${found.command ? "\\" : ""}${name}. LaTeX could no longer tell the two apart, and renaming it back would rename both.`, "Rename anyway", true);
      if (!sure) return;
    }
    // The server answers for the files as they are on disk, but for the one on screen.
    if (!(await saveAll())) return;
    const moved = () => store().root !== root || store().active !== active || buffers.text(active)?.slice(found.from, found.to) !== was;
    if (moved()) return store().notify("The text changed meanwhile, so nothing was renamed. Try again.", true);
    for (const { path } of store().tabs) if (path !== active) tellServer(path, buffers.text(path) ?? "");

    const files: Renamed[] = [];
    for (const { path, edits } of await renameEdits(view, found.from, name)) {
      if (path === null) throw new Error(`${was} is also used in a file outside the project, which Emquad does not change. Nothing was renamed.`);
      const open = buffers.has(path);
      const text = open ? buffers.text(path)! : (await api.fileRead(path)).text;
      if (text === null) throw new Error(`${path} uses ${was}, but is not saved as UTF-8 text, so Emquad cannot change it. Nothing was renamed.`);
      const changes = changesFor(text, edits, was);
      if (!changes) throw new Error(`${path} has changed since the language server read it. Nothing was renamed; try again in a moment.`);
      files.push({ path, open, text, edits, places: changes.length, was: open ? (buffers.savedText(path) ?? text) : text, now: withChanges(text, changes) });
    }
    if (!files.length) return store().notify(`${was} is not used anywhere the language server knows of, so nothing was renamed.`);
    if (found.command && !files.some((f) => definesCommand(f.text, was))) {
      return store().notify(`\\${was} is not defined in this project, so giving it another name would leave LaTeX without it. Nothing was renamed.`, true);
    }

    const closed = files.filter((f) => !f.open);
    // Undo reaches the open files only.
    if (closed.length) await api.historySnapshot(`Before renaming ${was} to ${name}`);
    // In turn with the saves, so that none finds a file half way through.
    const writing = saving.then(() => writeRenamed(root, files, was));
    saving = writing.catch(() => {});
    const failed = await writing;
    if (failed) return store().notify(failed, true);
    for (const f of closed) tellServer(f.path, f.now);
    // On disk already: this records what goes with a save, such as where comments are now.
    for (const f of files) if (f.open) await save(f.path);
    // One opened just now may have been read before it was written.
    await filesChangedOnDisk(closed.map((f) => f.path));
    void refreshIndex();

    const left: { path: string; line: number }[] = [];
    for (const path of projectFiles().filter((p) => /\.(tex|ltx|tikz|sty|cls|bib)$/i.test(p))) {
      const text = buffers.text(path) ?? (await api.fileRead(path).catch(() => null))?.text ?? "";
      left.push(...usesLeft(text, was, kind).map((line) => ({ path, line })));
    }
    const count = (n: number) => `${n} ${n === 1 ? "place" : "places"}`;
    const places = files.reduce((n, f) => n + f.places, 0);
    const done = `Renamed ${was} to ${name} in ${count(places)}, in ${files.length === 1 ? files[0].path : `${files.length} files`}.${closed.length ? " History has the project from before." : ""}`;
    if (!left.length) return store().notify(done);
    const [first] = left;
    store().notify(`${done} The old name is still in ${count(left.length)} the language server does not follow, the first in ${first.path}, line ${first.line}. Change ${left.length === 1 ? "it" : "them"} by hand.`, true, {
      label: "Go to it",
      run: () => void openFile(first.path, first.line),
    });
  });
}

/** A file a name is being changed in. */
interface Renamed {
  path: string;
  open: boolean;
  text: string;
  edits: ServerEdit[];
  places: number;
  /** What is on disk before and after. */
  was: string;
  now: string;
}

/**
 * Write a renamed name's files and change those open in the editor, all or none: what went wrong,
 * or null when it is done.
 */
async function writeRenamed(root: string, files: Renamed[], name: string): Promise<string | null> {
  const written: Renamed[] = [];
  try {
    for (const f of files) {
      if (!(await api.fileSave(root, f.path, f.now, f.was))) throw new Error(`${f.path} was changed by another program meanwhile.`);
      written.push(f);
    }
    // Nothing is waited for from here to the end, so nothing can be typed in between.
    const shown = files.filter((f) => store().root === root && buffers.has(f.path) && !(!f.open && buffers.same(f.path, f.now)));
    if (shown.some((f) => !buffers.same(f.path, f.text))) throw new Error("The text changed meanwhile.");
    for (const f of shown) {
      const changes = changesFor(buffers.text(f.path)!, f.edits, name) ?? [];
      buffers.markSaved(f.path, f.now);
      buffers.change(f.path, changes);
    }
    return null;
  } catch (e) {
    const stuck: string[] = [];
    for (const f of written) if (!(await api.fileSave(root, f.path, f.was, f.now).catch(() => false))) stuck.push(f.path);
    return `${errorOf(e).message} ${stuck.length ? `The new name could not be taken back out of ${stuck.join(", ")}.` : "Nothing was renamed; try again."}`;
  }
}

/** Files changed outside the app: reload clean buffers, leave edited ones alone. */
export async function filesChangedOnDisk(paths: string[]) {
  void refreshTree();
  if (paths.some((p) => /\.(pdf|png|jpe?g|gif|webp)$/i.test(p))) buffers.picturesChanged();
  // Labels and references may have changed with them.
  if (paths.some((p) => /\.(tex|bib)$/i.test(p))) void refreshIndex();
  const s = store();
  for (const tab of s.tabs.filter((t) => paths.includes(t.path))) {
    const content = await api.fileRead(tab.path).catch(() => null);
    if (!content || content.text === null) continue;
    // Asked again: it may have been edited while the file was read. The same text in both is no change.
    if (!buffers.unsaved(tab.path) || buffers.same(tab.path, content.text)) {
      buffers.replace(tab.path, content.text);
      changedElsewhere.delete(tab.path);
    }
    else if (content.text !== buffers.savedText(tab.path)) {
      changedElsewhere.add(tab.path);
      s.notify(`${tab.path} changed on disk. Your unsaved edits were kept. When you save, Emquad asks which to keep.`);
    }
  }
}

/** Re-read every open file after an operation rewrote the working copy (restore, merge). */
export async function reloadOpenFiles() {
  await refreshTree();
  for (const tab of store().tabs) {
    const content = await api.fileRead(tab.path).catch(() => null);
    if (content && content.text !== null) buffers.replace(tab.path, content.text);
    else {
      buffers.close(tab.path);
      const s = store();
      const tabs = s.tabs.filter((t) => t.path !== tab.path);
      s.set({ tabs, active: s.active === tab.path ? (tabs[0]?.path ?? null) : s.active });
    }
  }
  changedElsewhere.clear();
  const s = store();
  s.set({ tabs: s.tabs.map((t) => ({ ...t, dirty: false })) });
  void refreshIndex();
}

// ---------- compile and source/PDF lookup ----------

/** The last compile asked for: it ends once the one before it has ended and it has run, or given way. */
let lastCompile: Promise<void> = Promise.resolve();
/** Each file's text as the last compile that succeeded read it; null for one saved since without a compile. */
const compiledTexts = new Map<string, string | null>();

/** What the last compile of the document gave, while the PDF pane shows a file's own. */
let documentBuild: BuildOutput | null = null;

/** The file a compile is of now: the one on screen when the document does not read it, else null for the document. */
export function compileTarget(): string | null {
  const { active, index } = store();
  return active && index.apart.includes(active) ? active : null;
}

/** Show the document's PDF again, after that of a file compiled on its own. */
export function showDocument() {
  const s = store();
  if (s.alone === null) return;
  s.set({ alone: null, build: documentBuild, pdfVersion: s.pdfVersion + 1, highlight: null });
  buffers.setDiagnostics(documentBuild?.diagnostics ?? [], helpFor, (fix) => void applyFix(fix));
}

/**
 * Compile the document, or the file on screen on its own when the document does not read it, or
 * the file `alone`. `follow` goes to the first error.
 */
export async function compile({ follow = true, alone = compileTarget() }: { follow?: boolean; alone?: string | null } = {}) {
  // One at a time, the newest asked for winning: a compile running is stopped, and waited for,
  // since on Windows the files it has open cannot be saved over until it has ended, and any
  // asked for in between gives way to this one.
  const before = lastCompile;
  let done = () => {};
  const mine = new Promise<void>((resolve) => (done = resolve));
  lastCompile = mine;
  void api.compileCancel().catch(() => {});
  await before;
  try {
    if (lastCompile !== mine) return;
    await compileNow(() => lastCompile === mine, follow, alone);
  } finally {
    done();
  }
}

async function compileNow(newest: () => boolean, follow: boolean, alone: string | null) {
  if (!(await saveAll())) {
    // A compile this one stopped left the status saying so; nothing compiles now.
    if (newest()) store().set({ compiling: false });
    return;
  }
  store().set({ compiling: true, log: [] });
  [compileBegan, toldOfHold] = [Date.now(), false];
  // What each open file says as this compile reads it, to tell later whether its pages still fit it.
  const read = new Map(store().tabs.map((t) => [t.path, buffers.text(t.path) ?? ""]));
  const out = await guard(() => api.compileRun(alone));
  if (newest()) store().set({ compiling: false });
  if (!out || out.cancelled) return;
  if (alone === null) documentBuild = out;
  if (out.ok && alone === null) {
    compiledTexts.clear();
    for (const [path, text] of read) compiledTexts.set(path, text);
  }
  // An error the compiler gave no line for is placed where something begun was never ended.
  for (const d of out.diagnostics) {
    const found = locate(d, (path) => buffers.text(path));
    if (found?.kind === "go") d.line = found.line;
  }
  buffers.setDiagnostics(out.diagnostics, helpFor, (fix) => void applyFix(fix));
  const s = store();
  // The pane is of what was compiled, with a PDF or without: its errors and warnings are.
  const switched = s.alone !== alone;
  s.set({ build: out, alone: switched ? alone : s.alone, pdfVersion: out.hasPdf || switched ? s.pdfVersion + 1 : s.pdfVersion, ...(switched ? { highlight: null } : {}) });
  // References are numbered by the compile, so visual mode can show their numbers now, and the page view where the pages break.
  if (out.hasPdf) buffers.newPdf();
  void refreshIndex();
  void refreshPages();
  const first = out.diagnostics.find((d) => d.severity === "error" && d.line > 0);
  if (!first) return;
  if (follow) return openFile(first.file, first.line, true);
  // Saving while writing: the error is marked where it is, and going to it is the user's to say.
  if (first.file !== store().active) {
    store().notify(`There is an error in ${first.file}, line ${first.line}: ${helpFor(first)?.text ?? first.message}`, true, {
      label: "Go to it",
      run: () => void openFile(first.file, first.line, true),
    });
  }
}

/** Whether the document loads a package, as its main file's settings say. */
function packageLoaded(name: string): boolean {
  const main = store().info?.mainFile;
  const text = main ? buffers.text(main) : undefined;
  return text !== undefined && ensurePackage(text, name, store().index.stylePackages) === "present";
}

/** A compile message in plain words, with its fix when one is certain. */
export function helpFor(d: Diagnostic): Help | null {
  return explain(d, (path) => buffers.text(path), packageLoaded);
}

/** How the document is set now, read from its main file; null when that has no settings of its own. */
export async function currentSetup(): Promise<Setup | null> {
  const main = store().info?.mainFile;
  if (!main) return null;
  await openFile(main, undefined, true);
  return readSetup(buffers.text(main) ?? "");
}

/** Set the document's page as the Document setup dialog says, in its main file, and compile to show it. */
export async function applySetup(setup: Setup) {
  const main = store().info?.mainFile;
  if (!main) return;
  await guard(async () => {
    await openFile(main, undefined, true);
    const change = setupChange(buffers.text(main) ?? "", setup);
    // A setting written in a way that cannot be changed for certain is left, and the dialog says why.
    if (change && "error" in change) return store().notify(change.error, true);
    if (change) buffers.change(main, change);
    store().set({ dialog: null });
    // The header and footer show at once; the pages break anew after the compile.
    void refreshPages();
    if (change) await compile();
  });
}

/** A setting from the Layout tab (margins, size, orientation, columns, line numbers…): for the whole document, as Document setup sets it. */
export async function applyLayout(patch: Partial<Setup>) {
  const setup = await currentSetup();
  if (!setup) return store().notify("The page is set in the settings at the top of the main file, and they could not be read.", true);
  if (Object.entries(patch).some(([k, v]) => setup[k as keyof Setup] !== v)) await applySetup({ ...setup, ...patch });
}

/** Type the header's or the footer's text, written with fancyhdr in the settings at the top. */
export async function editHeaderFooter(which: "header" | "footer") {
  const setup = await currentSetup();
  if (!setup) return store().notify("The header and footer are set in the settings at the top of the main file, and they could not be read.", true);
  const now = fieldText(setup[which]);
  if (now === null) return store().notify(`This ${which} is written with LaTeX commands of its own; change it in the settings at the top (Code).`, true);
  const name = which === "header" ? "Header" : "Footer";
  const typed = await prompt(name, now, "Set", which === "header" ? "Printed at the top right of every page. Leave it empty for none." : "Printed in the middle of the foot of every page, with the page number beside it. Leave it empty for none.");
  if (typed === null) return;
  await applyLayout({ [which]: fieldLatex(typed.trim()) });
}

/**
 * Draw the page breaks of the last compile in the file on screen, with the header and footer
 * its settings print. Nothing is drawn before the first compile.
 */
export async function refreshPages() {
  const path = store().active;
  if (!path || !store().root) return;
  const main = store().info?.mainFile;
  const setup = readSetup(buffers.text(path) ?? "") ?? readSetup((main && buffers.text(main)) || "");
  let breaks: { page: number; line: number }[] | null = [];
  try {
    breaks = await api.synctexPageStarts(path);
  } catch {
    // No project, or nothing compiled: no breaks to draw.
  }
  if (!buffers.has(path)) return;
  // The compile's lines fit the text only as the compile read it; once it has been changed, the
  // breaks drawn already, which followed the changes, are kept. A file not compiled in this
  // session is taken to be as the last compile read it while it has no unsaved changes.
  const read = compiledTexts.get(path);
  const fits = read !== undefined ? read !== null && read === buffers.text(path) : !store().tabs.some((t) => t.path === path && t.dirty);
  if (!fits) breaks = null;
  buffers.setPages(path, { breaks, header: setup?.header ?? "", footer: setup?.footer ?? "", numbers: setup?.pageNumbers ?? true });
}

/** Line spacing from the ribbon: for the whole document, as Document setup sets it. */
export async function setLineSpacing(spacing: Setup["spacing"]) {
  const setup = await currentSetup();
  if (!setup) return store().notify("The line spacing is set in the settings at the top of the main file, and they could not be read.", true);
  if (setup.spacing !== spacing) await applySetup({ ...setup, spacing });
}

/** Put a compile error right as its fix says, then compile again to show it is gone. */
export async function applyFix(fix: Fix) {
  await guard(async () => {
    if (fix.kind === "go") return void (await openFile(fix.file, fix.line));
    if (fix.kind === "package") {
      const main = store().info?.mainFile;
      if (!main) return;
      await openFile(main, undefined, true);
      const need = ensurePackage(buffers.text(main) ?? "", fix.name, store().index.stylePackages);
      if (typeof need !== "object") {
        return store().notify(packageNotice(fix.name, need) ?? `The document loads ${fix.name} already.`, need !== "present");
      }
      buffers.change(main, need);
      store().notify(`Added \\usepackage{${fix.name}} to the settings at the top of ${main}.`);
    } else {
      await openFile(fix.file, fix.line, true);
      const text = buffers.text(fix.file) ?? "";
      const lines = text.split("\n");
      const at = lines.slice(0, fix.line - 1).reduce((n, l) => n + l.length + 1, 0) + fix.column - 1;
      if (text[at] !== fix.char) return store().notify("The text there has changed since the compile; compile again to see what is wrong now.", true);
      buffers.change(fix.file, { from: at, insert: "\\" });
    }
    await compile();
  });
}

/** Open a link in the PDF, in the browser or the mail program, once the user has seen where it goes. */
export async function openLink(url: string) {
  if (await confirm("Open this link?", url, "Open")) await guard(() => api.linkOpen(url));
}

const HOME = "https://github.com/TamerAbdelmigid/Emquad";

/** Open one of Emquad's own pages in the browser. The app itself never goes there. */
export async function openWeb(page: "guide" | "releases" | "report") {
  await guard(async () => {
    const pages = {
      guide: `${HOME}/blob/main/docs/user-guide.md`,
      releases: `${HOME}/releases/latest`,
      report: `${HOME}/issues/new?body=Emquad%20${await api.appVersion()}`,
    };
    await api.linkOpen(pages[page]);
  });
}

let findsAsked = 0;

/** Open the PDF panel's search box, or go back to it when it is open. */
export function findInPdf() {
  const { layout } = store();
  store().set({ pdfFind: ++findsAsked, layout: layout === "editor" ? "split" : layout });
}

export async function jumpToPdf() {
  const s = store();
  if (!s.active) return;
  await guard(async () => {
    // A file the document does not read is found in its own PDF.
    const alone = compileTarget();
    if (alone && s.alone !== alone && !(await api.synctexForward(alone, s.cursor.line, alone).catch(() => null))) {
      return s.notify(`The document does not read ${alone}, so it has no place in the PDF.`, false, { label: "Compile it on its own", run: () => void compile({ alone }) });
    }
    const rect = await api.synctexForward(s.active!, s.cursor.line, alone);
    if (!rect) return s.notify("That line has no matching place in the PDF");
    if (alone === null) showDocument();
    else if (s.alone !== alone) s.set({ alone, pdfVersion: s.pdfVersion + 1 });
    store().set({ highlight: { ...rect, nonce: Date.now() }, layout: s.layout === "editor" ? "split" : s.layout });
  });
}

export async function jumpToSource(page: number, x: number, y: number) {
  await guard(async () => {
    const pos = await api.synctexInverse(page, x, y, store().alone);
    if (!pos) return store().notify("Nothing in the source matches that place");
    const s = store();
    if (s.layout === "pdf") s.set({ layout: "split" });
    await openFile(pos.file, pos.line);
  });
}

// ---------- history and bundles ----------

export async function saveSnapshot() {
  const label = await prompt("Save snapshot", "", "Save", "Name this version so you can find it later, for example “Draft 2”.");
  if (label === null) return;
  if (!(await saveAll())) return;
  await guard(async () => {
    await api.historySnapshot(label);
    store().notify("Snapshot saved");
  });
}

export async function restoreVersion(version: string, label: string) {
  if (version === WORKING) return;
  if (!(await confirm(`Restore “${label}”?`, "Your current files are saved as a snapshot first, so this can be undone from History.", "Restore"))) return;
  if (!(await saveAll())) return;
  await guard(async () => {
    await api.historyRestore(version);
    await reloadOpenFiles();
    store().notify(`Restored “${label}”`);
  });
}

export async function exportBundle(note: string, include: { pdf: boolean; packages: boolean; comments: boolean }) {
  const s = store();
  if (!s.info) return;
  const dest = await saveDialog({
    title: "Export bundle",
    defaultPath: `${s.info.name}.emquad`,
    filters: [{ name: "Emquad bundle", extensions: ["emquad"] }],
  });
  const root = store().root;
  if (!dest || !root) return;
  // The dialog can be closed and the writing go on while the bundle is made.
  exporting.push(root);
  try {
    if (!(await saveAll())) return;
    await guard(async () => {
      await api.bundleExport(dest, note, include);
      // Only its own dialog: another may have been opened meanwhile, with work in it.
      if (store().dialog === "export") store().set({ dialog: null });
      store().notify("Bundle exported");
    });
  } finally {
    exporting.splice(exporting.indexOf(root), 1);
  }
}

/** Open a `.emquad` file: review it in its project, or make a new project from it. */
export async function importBundle(path?: string) {
  const picked =
    path ??
    (await openDialog({ title: "Import bundle", filters: [{ name: "Emquad bundle", extensions: ["emquad"] }] }));
  if (typeof picked !== "string") return;
  await guard(async () => {
    const info = await api.bundleInspect(picked);
    const from = info.manifest.author.name;
    if (!info.matchesOpenProject && info.knownPath) {
      if (!(await saveAll())) return;
      await enter(api.projectOpen(info.knownPath));
    } else if (!info.matchesOpenProject) {
      const ok = await confirm(
        `Open “${info.manifest.project.name}” from ${from}?`,
        "This bundle does not belong to a project on this computer. It will be opened as a new project in a folder you choose.",
        "Choose folder",
      );
      if (!ok) return;
      const parent = await openDialog({ directory: true, title: "Choose where to put the project" });
      if (typeof parent !== "string") return;
      if (!(await saveAll())) return;
      await enter(api.bundleImportNew(picked, parent));
      store().notify(`Opened ${info.manifest.project.name} from ${from}`);
      return;
    }
    if (!(await saveAll())) return;
    const bundleId = await api.bundleImport(picked);
    await refreshPending();
    // A bundle's comments arrive with it, before any of its text is accepted.
    await refreshComments();
    store().set({ view: "history", focusBundle: bundleId });
  });
}

// ---------- Word, and PDFs with notes ----------

/** Whether Pandoc is here; when it is not, the user is told how to get it. */
async function havePandoc(): Promise<boolean> {
  if (await api.pandocAvailable()) return true;
  await confirm(
    "Pandoc is needed",
    "Sending to Word and opening Word files use Pandoc, a free program installed separately from pandoc.org. Install it, then try again; Emquad finds it by itself.",
    "OK",
  );
  return false;
}

/** The .bib files the document takes its references from, as project paths, those it has there. */
async function referencesForWord(): Promise<string[]> {
  const main = store().info?.mainFile ?? "";
  const folder = main.includes("/") ? main.slice(0, main.lastIndexOf("/") + 1) : "";
  const files = new Set(projectFiles().map((p) => p.toLowerCase()));
  return namedBibs(await mainText())
    .map((b) => resolveFrom(folder, b))
    .filter((p): p is string => !!p && files.has(p.toLowerCase()));
}

/** Turn the document into a Word file, for someone who works in Word. */
export async function sendToWord() {
  const s = store();
  if (!s.info || !(await havePandoc())) return;
  const dest = await saveDialog({ title: "Send to Word", defaultPath: `${s.info.name}.docx`, filters: [{ name: "Word document", extensions: ["docx"] }] });
  if (!dest || !(await saveAll())) return;
  await guard(async () => {
    store().notify("Making the Word file…");
    const warnings = await api.wordExport(dest, await referencesForWord());
    store().notify(
      warnings.length
        ? `Saved ${dest}. Pandoc could not carry ${warnings.length === 1 ? "one thing" : `${warnings.length} things`} over exactly; check the Word file.`
        : `Saved ${dest}.`,
    );
  });
}

/** Make a new project from a Word file, and open it. */
export async function openWordFile() {
  if (!(await havePandoc())) return;
  const source = await openDialog({ title: "Open a Word file", filters: [{ name: "Word document", extensions: ["docx"] }] });
  if (typeof source !== "string") return;
  const parent = await openDialog({ directory: true, title: "Choose where to put the new project" });
  if (typeof parent !== "string") return;
  if (!(await saveAll())) return;
  await guard(async () => {
    store().notify("Turning the Word file into LaTeX…");
    const importing = api.wordImport(source, parent);
    await enter(importing.then((m) => m.opened));
    const made = await importing;
    const pictures = projectFiles().some((p) => p.startsWith("media/"));
    const parts = ["Opened the Word file as a new project."];
    if (pictures) parts.push("Its pictures are in the media folder.");
    if (made.warnings.length) parts.push(`Pandoc could not carry ${made.warnings.length === 1 ? "one thing" : `${made.warnings.length} things`} over exactly; compare it with the Word file.`);
    store().notify(parts.join(" "), made.warnings.length > 0);
  });
}

/**
 * Compile, so a PDF with notes on it is of the text as it is now: whether this compile made a
 * PDF, with no errors. An older PDF would put the notes on the wrong lines.
 */
async function freshPdf(): Promise<boolean> {
  const before = store().pdfVersion;
  // The document, whatever file is on screen: the notes go on its PDF.
  await compile({ alone: null });
  const build = store().build;
  const fresh = store().pdfVersion > before && !!build?.hasPdf && !build.diagnostics.some((d) => d.severity === "error");
  if (!fresh) store().notify("The document has to compile without errors before a PDF with notes can be made from it.", true);
  return fresh;
}

/** Save a copy of the PDF with the open comments on it, as PDF viewers show comments. */
export async function savePdfWithComments() {
  const s = store();
  if (!s.info) return;
  if (!s.comments.some((c) => !c.resolved)) return s.notify("There are no open comments to put on the PDF.");
  if (!(await freshPdf())) return;
  const dest = await saveDialog({ title: "Save PDF with comments", defaultPath: `${s.info.name} with comments.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!dest) return;
  await guard(async () => {
    const count = await api.pdfSaveWithComments(dest);
    store().notify(`Saved ${dest}, with ${count === 1 ? "one comment" : `${count} comments`} on it.`);
  });
}

/** Save a copy of the PDF with everything changed since a version marked on it. */
export async function savePdfWithChanges(version: string, label: string) {
  const s = store();
  if (!s.info || !(await freshPdf())) return;
  const dest = await saveDialog({ title: "Save PDF with changes", defaultPath: `${s.info.name} changes since ${label}.pdf`.replace(/[\\/:*?"<>|]/g, "-"), filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!dest) return;
  await guard(async () => {
    const count = await api.pdfSaveWithChanges(version, label, dest);
    store().notify(count ? `Saved ${dest}, with the changes since “${label}” marked.` : `Saved ${dest}. Nothing in the PDF changed since “${label}”.`);
  });
}

// ---------- comments ----------

function setComments(comments: Comment[]) {
  store().set({ comments });
  buffers.setComments(comments);
}

export const refreshComments = () => guard(async () => setComments(await api.commentsList()));

/** Open the comments panel, ready to write a comment on the selected text. */
export function startComment() {
  if (!buffers.selectionAnchor()) return store().notify("Select the text you want to comment on first");
  store().set({ filesOpen: true, sidePanel: "comments" });
  requestAnimationFrame(() => document.getElementById("comment-draft")?.focus());
}

export async function addComment(text: string): Promise<boolean> {
  const at = buffers.selectionAnchor();
  if (!at) {
    store().notify("Select the text you want to comment on first");
    return false;
  }
  const done = await guard(async () => {
    const before = new Set(store().comments.map((c) => c.id));
    const all = await api.commentAdd(at.path, at.anchor, text);
    setComments(all);
    const added = all.find((c) => !before.has(c.id));
    if (added) {
      store().set({ comment: added.id });
      buffers.showComment(added.id);
    }
    return true;
  });
  return done === true;
}

export async function replyToComment(id: string, text: string): Promise<boolean> {
  return (await guard(async () => (setComments(await api.commentReply(id, text)), true))) === true;
}

export const resolveComment = (id: string, resolved: boolean) =>
  guard(async () => {
    setComments(await api.commentResolve(id, resolved));
    // A resolved comment is put away: its passage is no longer picked out.
    if (resolved && store().comment === id) {
      store().set({ comment: null });
      buffers.showComment(null);
    }
  });

export async function deleteComment(id: string) {
  if (!(await confirm("Delete this comment?", "The comment and its replies are removed for everyone who merges your next bundle.", "Delete", true))) return;
  await guard(async () => setComments(await api.commentDelete(id)));
}

/** Pick a comment out and show the passage it is on. */
export async function pickComment(comment: Comment) {
  await openFile(comment.path, undefined, true);
  store().set({ comment: comment.id });
  // The editor shows the file on the next frame.
  requestAnimationFrame(() => {
    if (!buffers.showComment(comment.id)) store().notify("The text this comment was on is no longer in the file");
  });
}

/**
 * Pick out the next comment in the file on screen (`by` 1), or the one before (-1): after the one
 * picked out already, or else after the cursor.
 */
export function stepComment(by: 1 | -1) {
  const path = store().active;
  if (!path) return;
  const placed = buffers.commentAnchors(path);
  const all = store().comments.filter((c) => c.path === path && !c.resolved);
  const state = buffers.current(path);
  const lineOf = (line: number) => (state ? state.doc.line(Math.max(1, Math.min(line, state.doc.lines))).from : 0);
  const places = all
    .map((c) => ({ c, from: lineOf(placed.find((p) => p.id === c.id)?.line ?? c.line) }))
    .sort((a, b) => a.from - b.from || a.c.createdAt.localeCompare(b.c.createdAt));
  if (!places.length) return store().notify("This file has no comments.");
  const picked = places.findIndex((p) => p.c.id === store().comment);
  let next;
  if (picked >= 0) next = places[(picked + by + places.length) % places.length];
  else {
    const at = buffers.cursorAt() ?? 0;
    next = by > 0 ? (places.find((p) => p.from > at) ?? places[0]) : ([...places].reverse().find((p) => p.from < at) ?? places[places.length - 1]);
  }
  store().set({ comment: next.c.id });
  buffers.showComment(next.c.id);
}

/** Show the comments as balloons beside the page, or not. */
export function setBalloons(on: boolean) {
  store().set({ balloons: on });
  buffers.setBalloons(on);
}

// ---------- references, links and sections ----------

/** Put a cross-reference to `key` at the cursor, written as `as` says, with what it needs loaded. */
export async function insertCrossReference(key: string, as: "named" | "number" | "page") {
  const { tex, packages } = crossReference(key, as);
  buffers.insertInline(() => ({ before: tex, after: "" }));
  if (packages.length) await needFormatting(packages.map((name) => ({ kind: "package" as const, name, why: "which names what a cross-reference points to" })));
}

/** The selection as it is written, for My commands to make a command of. */
export function selectedSource(): string {
  return buffers.selectedText();
}

/** The selected words as they print, for the Link dialog to show. */
export function selectedWords(): string {
  return plainText(buffers.selectedText());
}

/**
 * Put a link at the cursor: around the selected words when the words to show are those, else in
 * place of the selection. Only around words a command can hold, in the document's text.
 * hyperref, which links need, is loaded before cleveref, in the main file, which stays where it is.
 */
export async function insertLink(address: string, words: string) {
  const path = store().active;
  const state = path ? buffers.current(path) : undefined;
  if (!path || !state) return;
  const { from, to } = state.selection.main;
  const problem = linkProblem(state.doc.toString(), from, to);
  if (problem) return store().notify(problem, true);
  const selected = state.sliceDoc(from, to);
  const tex = linkFor(address, words);
  if (!tex) return store().notify("Give the address the link goes to.", true);
  const url = linkFor(address, "x")!.replace(/\{x\}$/, "");
  if (selected && words === plainText(selected)) buffers.insert(`${url}{`, "}");
  else buffers.replaceSelection(tex);
  const main = store().info?.mainFile;
  if (!main) return;
  const text = await mainText();
  const change = hyperrefChange(text);
  if (!change) return;
  if (buffers.has(main)) buffers.change(main, change);
  else await api.fileWrite(main, text.slice(0, change.from) + change.insert + text.slice(change.to));
  store().notify(`Added \\usepackage{hyperref} to the settings at the top of ${main}, which makes links.`);
}

/** Name the place at the cursor, so a cross-reference can point at it: \label. */
export async function addBookmark() {
  const name = await prompt("Bookmark", "", "Add", "A name for this place, such as sec:results, so a cross-reference can point at it.");
  if (name === null) return;
  // The labels the index knows, and those written in the file on screen since it was read.
  const path = store().active;
  const here = path ? [...(buffers.text(path) ?? "").matchAll(/\\label\s*\{([^}]+)\}/g)].map((m) => m[1].trim()) : [];
  const problem = bookmarkProblem(name.trim(), [...store().index.labels, ...here]);
  if (problem) return store().notify(problem, true);
  buffers.insertInline(() => ({ before: `\\label{${name.trim()}}`, after: "" }));
}

/**
 * Move the section headed on line `from` of the file on screen before the heading on line
 * `before`, or to the end. The headings are found again by their titles, since the outline they
 * were read from may be a moment old.
 */
export function moveSection(from: number, before: number | null, fromTitle?: string, beforeTitle?: string) {
  const path = store().active;
  const text = path ? buffers.text(path) : undefined;
  if (!path || text === undefined) return;
  const start = fromTitle === undefined ? from : headingLine(text, from, fromTitle);
  const target = before === null || beforeTitle === undefined ? before : headingLine(text, before, beforeTitle);
  const changes = start === null || target === null && before !== null ? null : moveSection_(text, start, target);
  if (!changes) return store().notify("This section cannot go there: not into itself or where it is, nor apart from an environment it begins and the next section ends.");
  buffers.change(path, changes);
}

/** Move the section headed on `line` one step up or down among the headings of its level, from the keyboard. */
export function stepSection(line: number, by: -1 | 1, title?: string) {
  const path = store().active;
  const text = path ? buffers.text(path) : undefined;
  if (!path || text === undefined) return;
  const at = title === undefined ? line : headingLine(text, line, title);
  const changes = at === null ? null : stepSection_(text, at, by);
  if (!changes) return store().notify(`This section cannot go ${by < 0 ? "up" : "down"}: it is the ${by < 0 ? "first" : "last"} of its level here, or the appendix, the bibliography or an environment it begins stands in the way.`);
  buffers.change(path, changes);
}

/** The snapshots the page view can show the changes since, newest first. */
export async function snapshotsToCompare(): Promise<{ id: string; label: string }[]> {
  const list = await api.historyList();
  return list.versions.filter((v) => v.kind === "snapshot" && v.onMain).map((v) => ({ id: v.id, label: v.label }));
}

/**
 * Draw on the page the changes made to the file on screen since a snapshot, each in its author's
 * colour, or stop drawing them (null). The file is saved first: History compares what is on disk.
 */
export async function showChangesSince(version: { id: string; label: string } | null) {
  const path = store().active;
  if (!path) return;
  if (!version) return buffers.showChanges(path, null);
  await guard(async () => {
    if (!(await save(path))) return;
    const diff = await api.historyFileDiff(WORKING, version.id, path);
    // The other author's latest version since the snapshot, to tell whose each change is.
    const list = await api.historyList();
    const me = store().settings?.authorId ?? "";
    const since = list.versions.find((v) => v.id === version.id)?.time ?? 0;
    const theirs = list.versions.filter((v) => v.authorId !== me && v.time >= since).sort((a, b) => b.time - a.time)[0];
    const theirBlocks = theirs ? (await api.historyFileDiff(theirs.id, version.id, path)).blocks : null;
    const changes = changesOnPage(diff.blocks, buffers.text(path) ?? "", theirBlocks);
    buffers.showChanges(path, { since: version.label, changes });
    store().notify(changes.length ? `${changes.length} ${changes.length === 1 ? "change" : "changes"} since “${version.label}”.` : `No changes since “${version.label}”.`);
  });
}

/** How many words the file on screen has, as Word's Word count says. */
export function wordCount() {
  const path = store().active;
  const text = path ? (buffers.text(path) ?? "") : "";
  store().notify(`${countWords(text).toLocaleString()} words in ${path ?? "this file"}, not counting commands, mathematics, comments or the settings at the top.`);
}

// ---------- the bridge to LaTeX ----------

/** Blocks of LaTeX drawn from the PDF of one compile, by file and the lines the compile read. */
const blockPictures = new Map<string, Promise<string | null>>();
/** That compile's PDF, opened once for all its blocks. */
let blockPdf: { version: number; task: Promise<Awaited<ReturnType<typeof openPdf>>> } | null = null;

/**
 * A block of LaTeX, `source` beginning on line `line` of the file on screen, as it prints: from
 * the last compile's PDF, or for a file the document does not read, from the picture there is of
 * that file.
 */
export async function blockPicture(source: string, line: number): Promise<BlockPicture> {
  const alone = compileTarget();
  if (alone) return drawingOf(alone, source, line);
  const url = await printedBlock(source, line);
  return { url, note: url ? "As it printed in the last compile." : "Drawn as it prints after the next compile." };
}

/** The same, for the file `path`, which the document does not read. */
async function drawingOf(path: string, source: string, line: number): Promise<BlockPicture> {
  const action = { label: "Compile this file", run: () => void compile({ alone: path }) };
  const found = await api.drawingFind(path).catch(() => null);
  if (!found) return { url: null, note: "The document does not read this file, so compiling the document does not draw it.", action };
  const text = buffers.text(path) ?? "";
  const changed = found.outdated || buffers.unsaved(path);
  const name = /^\\begin\{[^}]*\}/.exec(source)?.[0] ?? source;
  let url: string | null = null;
  if (withoutComments(text).split(name).length === 2) {
    // The only drawing in the file: the whole of its picture.
    url = (await (found.file ? pictureUrl(found.file, 1, true) : api.pdfRead(path).then((bytes) => pdfUrl(new Uint8Array(bytes), 1, true))).catch(() => null))?.url ?? null;
  } else if (!found.file && !changed) {
    const rect = await api.synctexBlock(path, line, line + source.split("\n").length - 1, path).catch(() => null);
    if (rect) {
      const task = await openPdf(new Uint8Array(await api.pdfRead(path)));
      url = await cropped(await task.promise, rect).catch(() => null);
      void task.destroy();
    }
  }
  if (!url) return { url, note: found.file ? `${found.file} shows this file whole. Compile the file to see each drawing in its place.` : "This drawing has changed since the file was last compiled.", action };
  const from = found.file ? `From ${found.file}` : "As it printed when this file was last compiled";
  return changed ? { url, note: `${from}. The file has changed since.`, action } : { url, note: `${from}.` };
}

/** A place on a page of a PDF as a picture's address, with a little room around it. */
async function cropped(doc: PDFDocumentProxy, rect: PdfRect): Promise<string> {
  const page = await doc.getPage(rect.page);
  const scale = 2;
  const pad = 4;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((rect.width + 2 * pad) * scale);
  canvas.height = Math.ceil((rect.height + 2 * pad) * scale);
  await page.render({ canvas, viewport, transform: [1, 0, 0, 1, -(rect.x - pad) * scale, -(rect.y - pad) * scale] }).promise;
  return canvas.toDataURL("image/png");
}

/**
 * A block of LaTeX, `source` beginning on line `line` of the file on screen, as it prints in the
 * last compile's PDF, cropped out of its page where SyncTeX says it was set, as an image's
 * address. SyncTeX speaks of the lines the compile read, so the block is found in the text as it
 * was read. Null before a compile, once the block has changed since, or when the PDF has no
 * place for it.
 */
function printedBlock(source: string, line: number): Promise<string | null> {
  const path = store().active;
  if (!path) return Promise.resolve(null);
  // A file not compiled in this session is taken to be as the last compile read it while it has no unsaved changes.
  const known = compiledTexts.get(path);
  const read = known !== undefined ? known : store().tabs.some((t) => t.path === path && t.dirty) ? null : (buffers.text(path) ?? null);
  const lines = read === null ? null : compiledLines(read, source, line);
  if (!lines) return Promise.resolve(null);
  const version = store().pdfVersion;
  if (blockPdf?.version !== version) {
    blockPictures.clear();
    const old = blockPdf;
    void old?.task.then((t) => t.destroy(), () => {});
    blockPdf = { version, task: api.pdfRead().then((bytes) => openPdf(new Uint8Array(bytes))) };
    // A PDF that cannot be read draws no blocks; each finds that out for itself.
    blockPdf.task.catch(() => {});
  }
  const pdf = blockPdf.task;
  const key = `${path}:${lines.from}:${lines.to}`;
  let found = blockPictures.get(key);
  if (!found) {
    found = (async () => {
      try {
        const rect = await api.synctexBlock(path, lines.from, lines.to);
        if (!rect) return null;
        return await cropped(await (await pdf).promise, rect);
      } catch {
        return null;
      }
    })();
    blockPictures.set(key, found);
  }
  return found;
}

/** The commands the main file defines, for the LaTeX tab's buttons. */
export async function myCommandsNow() {
  return myCommands(await mainText());
}

/**
 * Make a command of the document's own, `\name`, printing `body`: written once in the main
 * file's settings, and put in place of the selection when that is what it prints.
 */
export async function makeCommand(name: string, body: string) {
  const main = store().info?.mainFile;
  if (!main) return;
  const text = await mainText();
  const problem = commandProblem(name, text) ?? bodyProblem(body);
  if (problem) return store().notify(problem, true);
  const change = defineCommand(text, name, body);
  if (!change) return store().notify("Commands are written in the settings at the top of the main file, and it has none.", true);
  // The selection becomes the command only where it is the words it prints, cutting nothing.
  const path = store().active;
  const state = path ? buffers.current(path) : undefined;
  const { from, to } = state?.selection.main ?? { from: 0, to: 0 };
  const use = state && replaceable(state.doc.toString(), from, to, body) ? { from, to, insert: `\\${name}{}` } : null;
  // The definition is written first; in the main file, with the use, as one step to undo.
  if (path === main && buffers.has(main)) buffers.change(main, use ? [change, use] : change);
  else {
    if (buffers.has(main)) buffers.change(main, change);
    else {
      const wrote = await api.fileWrite(main, text.slice(0, change.from) + change.insert + text.slice(change.to)).then(() => true, () => false);
      if (!wrote) return store().notify(`Could not write \\${name} in ${main}; nothing was changed.`, true);
    }
    if (use && path) buffers.change(path, use);
  }
  store().set({ dialog: null });
  store().notify(`Made \\${name}. It is written once in the settings at the top, and is a button on the LaTeX tab; changing it there changes every use.`);
}

/** Put a command of the document's own in at the cursor. */
export function insertMyCommand(name: string) {
  buffers.insertInline(() => ({ before: `\\${name}{}`, after: "" }));
}

/** The packages the main file loads, each explained. */
export async function packagesNow() {
  return packagesExplained(await mainText());
}

// ---------- symbols ----------

/** Remember a symbol as used lately, first in the list. */
export function symbolUsed(id: string) {
  const settings = store().settings;
  if (!settings) return;
  const recentSymbols = [id, ...settings.recentSymbols.filter((x) => x !== id)].slice(0, 20);
  store().set({ settings: { ...settings, recentSymbols } });
  void guard(async () => {
    store().set({ settings: await api.settingsUpdate({ recentSymbols }) });
  });
}

// ---------- spelling ----------

/** Make the spelling checker match the settings: its language and the user's own words. */
export async function applySpelling() {
  const settings = store().settings;
  if (!settings) return;
  // The project's own language when it has one, the app's otherwise.
  const language = store().info?.spellcheck || settings.spellcheck;
  await guard(async () => {
    await loadSpelling(language, settings.dictionary, (word) => {
      void guard(async () => {
        store().set({ settings: await api.dictionaryAdd(word) });
        await applySpelling();
      });
    });
    buffers.setSpelling(language !== "off");
  });
}
