import { create } from "zustand";
import type { BuildOutput, Comment, ProjectIndex, ProjectInfo, Settings, TreeNode } from "../ipc/api";

export type View = "start" | "editor" | "history";
export type Layout = "split" | "editor" | "pdf";

export interface Tab {
  path: string;
  dirty: boolean;
}

/** A question the app is asking: a text prompt or a yes/no confirmation. */
export interface Ask {
  title: string;
  message?: string;
  /** Present for text prompts: the initial value. */
  value?: string;
  /** Present for a choice from a list, in place of typing: each with what it is called. */
  choices?: { value: string; label: string }[];
  /** Another way to say yes, answered as "other". */
  otherLabel?: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (answer: string | null) => void;
}

export interface Highlight {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Changes on every jump so the same place can be highlighted twice in a row. */
  nonce: number;
}

export interface State {
  settings: Settings | null;
  view: View;
  layout: Layout;
  filesOpen: boolean;
  /** texlab is running for the open project. */
  languageServer: boolean;
  /** The editor draws the source with headings, emphasis and typeset mathematics. */
  visual: boolean;
  /** Visual mode draws the page view (a page that stays drawn under the cursor) rather than the draft view. */
  pageView: boolean;
  /** How large the page view draws the page, 1 being its printed size. */
  pageZoom: number;
  /** The page view shows LaTeX marks: the commands faintly around formatted text. */
  latexMarks: boolean;
  /** The page view shows the LaTeX beside the page. */
  splitLatex: boolean;
  /** The page view shows comments as balloons beside the page. */
  balloons: boolean;
  /** The format painter holds formatting to put on the next text selected. */
  painting: boolean;
  /** The Symbol panel is open. */
  symbols: boolean;
  /** What the side panel shows when it is open. */
  sidePanel: "files" | "search" | "comments";
  /** The project's comments, without the deleted ones. */
  comments: Comment[];
  /** The comment picked out in the panel and in the text. */
  comment: string | null;
  /** Width of the file panel in pixels. */
  filesWidth: number;
  /** Share of the remaining width given to the source pane, from 0 to 1. */
  split: number;
  root: string | null;
  info: ProjectInfo | null;
  tree: TreeNode[];
  index: ProjectIndex;
  tabs: Tab[];
  active: string | null;
  cursor: { line: number; column: number };
  /** Some text is selected in the editor. */
  selecting: boolean;
  compiling: boolean;
  /** What the last compile gave of what the PDF pane shows. */
  build: BuildOutput | null;
  /** The file whose own PDF, from compiling it on its own, the PDF pane shows; null for the document's. */
  alone: string | null;
  log: string[];
  /** Bumped whenever there is a new PDF to show. */
  pdfVersion: number;
  highlight: Highlight | null;
  /** The PDF panel's search box is open; another number each time it is asked for, 0 when it is shut. */
  pdfFind: number;
  /** Imported bundles still waiting for review. */
  pendingReviews: number;
  /** Bundle to select when History opens. */
  focusBundle: string | null;
  dialog: null | "export" | "logs" | "settings" | "newProject" | "shortcuts" | "setup" | "cite" | "reference" | "citationStyle" | "equation" | "crossReference" | "link" | "packages" | "myCommands" | "picture" | "about";
  /** The picture or PDF of the project the picture dialog shows. */
  picture: string | null;
  /** Folders shut in the file tree. */
  closedFolders: string[];
  ask: Ask | null;
  toast: { text: string; error: boolean; action?: ToastAction } | null;
  set: (patch: Partial<State>) => void;
  notify: (text: string, error?: boolean, action?: ToastAction) => void;
}

/** Something the user can do about what a message says. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export const useStore = create<State>((set) => ({
  settings: null,
  view: "start",
  layout: "split",
  filesOpen: true,
  languageServer: false,
  // Visual mode is what a newcomer expects; the source is a click away.
  visual: true,
  pageView: true,
  pageZoom: 1,
  latexMarks: false,
  balloons: true,
  splitLatex: false,
  painting: false,
  symbols: false,
  sidePanel: "files",
  comments: [],
  comment: null,
  filesWidth: 244,
  split: 0.52,
  root: null,
  info: null,
  tree: [],
  index: { labels: [], labelPlaces: [], citeKeys: [], citations: [], stylePackages: {}, labelNumbers: {}, documentClass: "", apart: [] },
  tabs: [],
  active: null,
  cursor: { line: 1, column: 1 },
  selecting: false,
  compiling: false,
  build: null,
  alone: null,
  log: [],
  pdfVersion: 0,
  highlight: null,
  pdfFind: 0,
  pendingReviews: 0,
  focusBundle: null,
  dialog: null,
  picture: null,
  closedFolders: [],
  ask: null,
  toast: null,
  set: (patch) => set(patch),
  notify: (text, error = false, action) => set({ toast: { text, error, action } }),
}));

export const store = () => useStore.getState();

/** Ask for a line of text. Resolves to null when cancelled. */
export function prompt(title: string, value = "", confirmLabel = "OK", message?: string) {
  return new Promise<string | null>((resolve) =>
    putAsk({ title, value, confirmLabel, message, resolve }),
  );
}

/** Show a question. One still open is answered as cancelled, so that nothing waits for it for ever. */
function putAsk(ask: Ask) {
  store().ask?.resolve(null);
  store().set({ ask });
}

/** Ask for one of `choices`. Resolves to null when cancelled. */
export function pick(title: string, message: string, choices: { value: string; label: string }[], value: string, confirmLabel: string) {
  return new Promise<string | null>((resolve) => putAsk({ title, message, choices, value, confirmLabel, resolve }));
}

/** Ask a question with two ways to go on: true for `yes`, false for `no`, null when cancelled. */
export async function choose(title: string, message: string, yes: string, no: string): Promise<boolean | null> {
  const answer = await new Promise<string | null>((resolve) => putAsk({ title, message, confirmLabel: yes, otherLabel: no, resolve }));
  return answer === null ? null : answer !== "other";
}

/** Ask a yes/no question. */
export async function confirm(title: string, message: string, confirmLabel: string, danger = false) {
  const answer = await new Promise<string | null>((resolve) =>
    putAsk({ title, message, confirmLabel, danger, resolve }),
  );
  return answer !== null;
}
