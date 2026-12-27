// @vitest-environment jsdom
// Renaming everywhere, against files on disk and a language server that says what to change: all
// of it is done, or none.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));

const disk = new Map<string, string>();
const snapshots: string[] = [];
/** Files another program changes just before they are written. */
const raced = new Set<string>();
/** Files that cannot be written. */
const refused = new Set<string>();
/** What happens while the snapshot is taken. */
let meanwhile: () => void = () => {};
/** What a write waits for first. */
let slow: () => Promise<void> = async () => {};
vi.mock("../ipc/api", async (original) => {
  const real = await original<typeof import("../ipc/api")>();
  const fake: Record<string, unknown> = {
    fileRead: async (path: string) => ({ text: disk.get(path) ?? null }),
    fileSave: async (_root: string, path: string, text: string, was: string) => {
      await slow();
      if (refused.has(path)) throw { code: "read_only", message: `${path} is marked read-only.` };
      if (raced.delete(path)) disk.set(path, "theirs\n");
      if (disk.get(path) !== was) return false;
      disk.set(path, text);
      return true;
    },
    historySnapshot: async (label: string) => (meanwhile(), void snapshots.push(label)),
    projectTree: async () => store().tree,
    projectIndex: async () => (await import("../state/store")).store().index,
  };
  return { ...real, api: new Proxy(fake, { get: (all, name: string) => all[name] ?? (async () => null) }) };
});

type Edits = Awaited<ReturnType<typeof import("../features/editor/lsp").renameEdits>>;
let command = false;
let answer: (name: string) => Edits = () => [];
const told: [string, string][] = [];
vi.mock("../features/editor/lsp", async (original) => ({
  ...(await original<typeof import("../features/editor/lsp")>()),
  lspActive: () => true,
  nameAt: async () => ({ from: 7, to: 10, name: "old", command }),
  tellServer: (path: string, text: string) => void told.push([path, text]),
  renameEdits: async (_view: unknown, _at: number, name: string) => answer(name),
}));

const { renameEverywhere, saveAll } = await import("./actions");
const { buffers } = await import("../features/editor/buffers");
const { store } = await import("../state/store");

const at = (line: number, from: number, newText: string) => ({ range: { start: { line, character: from }, end: { line, character: from + 3 } }, newText });
const rename = async (to: string | null) => {
  const done = renameEverywhere(null as never);
  await vi.waitFor(() => expect(store().ask).not.toBeNull());
  const { ask } = store();
  store().set({ ask: null });
  ask!.resolve(to);
  await done;
};

describe("renaming everywhere", () => {
  beforeEach(() => {
    disk.clear();
    snapshots.length = told.length = 0;
    raced.clear();
    refused.clear();
    meanwhile = () => {};
    slow = async () => {};
    buffers.closeAll();
    for (const [path, text] of [["main.tex", "\\label{old}\n"], ["open.tex", "\\ref{old}\n"], ["a.tex", "\\ref{old}\r\n"], ["b.tex", "x\n\\ref{old}\n"]]) disk.set(path, text);
    for (const path of ["main.tex", "open.tex"]) buffers.open(path, disk.get(path)!);
    store().set({ root: "C:/p", active: "main.tex", tabs: ["main.tex", "open.tex"].map((path) => ({ path, dirty: false })), tree: ["main.tex", "open.tex", "a.tex", "b.tex", "apart.tex"].map((path) => ({ name: path, path, isDir: false, children: [] })), index: { ...store().index, labels: ["old"], citeKeys: [] }, ask: null, toast: null, settings: null, info: null });
    answer = (name) => [
      { path: "main.tex", edits: [at(0, 7, name)] },
      { path: "open.tex", edits: [at(0, 5, name)] },
      { path: "a.tex", edits: [at(0, 5, name)] },
      { path: "b.tex", edits: [at(1, 5, name)] },
    ];
  });
  const all = () => ["main.tex", "open.tex", "a.tex", "b.tex"].map((p) => disk.get(p));
  const before = ["\\label{old}\n", "\\ref{old}\n", "\\ref{old}\r\n", "x\n\\ref{old}\n"];

  it("changes files open and not, saves them, and keeps the project from before in History", async () => {
    // Text not saved yet in a file behind the one on screen is saved, and the server told of it.
    buffers.change("open.tex", { from: 10, insert: "more\n" });
    await rename("new");
    expect(all()).toEqual(["\\label{new}\n", "\\ref{new}\nmore\n", "\\ref{new}\r\n", "x\n\\ref{new}\n"]);
    expect(told[0]).toEqual(["open.tex", "\\ref{old}\nmore\n"]);
    expect(snapshots).toEqual(["Before renaming old to new"]);
    expect(store().tabs.some((t) => t.dirty)).toBe(false);
    expect(store().toast?.text).toContain("4 places, in 4 files");
  });

  it("changes nothing when one file is not as the server read it", async () => {
    disk.set("b.tex", "\\ref{old}\n");
    await rename("new");
    expect(all()).toEqual([...before.slice(0, 3), "\\ref{old}\n"]);
    expect([snapshots.length, store().toast?.error]).toEqual([0, true]);
  });

  it("puts back what it wrote when a later file cannot be written", async () => {
    raced.add("b.tex");
    await rename("new");
    expect(all()).toEqual([...before.slice(0, 3), "theirs\n"]);
    expect([buffers.text("main.tex"), buffers.text("open.tex")]).toEqual(before.slice(0, 2));
    expect(store().toast?.text).toContain("Nothing was renamed");
  });

  it("changes nothing when an open file cannot be written, and says why", async () => {
    refused.add("open.tex");
    await rename("new");
    expect(all()).toEqual(before);
    expect([buffers.text("main.tex"), buffers.text("open.tex")]).toEqual(before.slice(0, 2));
    expect([store().toast?.error, store().toast?.text]).toEqual([true, "open.tex is marked read-only. Nothing was renamed; try again."]);
  });

  it("reaches a file opened while it is under way", async () => {
    meanwhile = () => {
      buffers.open("a.tex", disk.get("a.tex")!);
      store().set({ tabs: [...store().tabs, { path: "a.tex", dirty: false }] });
    };
    await rename("new");
    expect([disk.get("a.tex"), buffers.text("a.tex"), buffers.unsaved("a.tex")]).toEqual(["\\ref{new}\r\n", "\\ref{new}\n", false]);
  });

  it("is finished before the project can be left", async () => {
    let going: Promise<boolean> | null = null;
    slow = async () => {
      going ??= saveAll().then(() => disk.get("b.tex") === "x\n\\ref{new}\n");
      await new Promise((r) => setTimeout(r, 5));
    };
    await rename("new");
    expect(await going).toBe(true);
  });

  it("says where the old name is still used", async () => {
    disk.set("apart.tex", "x\n\\nameref{old}\n");
    await rename("new");
    expect(store().toast?.text).toContain("still in 1 place the language server does not follow, the first in apart.tex, line 2");
    expect(store().toast?.action?.label).toBe("Go to it");
  });

  it("does not rename a command the project does not define", async () => {
    command = true;
    await rename("fresh");
    command = false;
    expect(all()).toEqual(before);
    expect(store().toast?.text).toContain("is not defined in this project");
  });

  it("changes nothing when the name is used outside the project, cannot be one, or is not given", async () => {
    const inside = answer;
    answer = (name) => [...inside(name), { path: null, edits: [at(0, 0, name)] }];
    await rename("new");
    expect(store().toast?.text).toContain("outside the project");
    await rename("a,b");
    await rename(null);
    expect(all()).toEqual(before);
  });
});
