// @vitest-environment jsdom
// Saving, against a disk that other programs write to as well: nothing of theirs is written over
// without asking, and nothing typed here is lost.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => "C:/out.emquad" }));

/** Ends the export under way, as the backend does when the bundle is made. */
let finishExport: () => void = () => {};
const disk = new Map<string, string>();
/** Set while the compiler holds the files so that they cannot be written. */
let held = false;
let endCompile: () => void = () => {};
vi.mock("../ipc/api", async (original) => {
  const real = await original<typeof import("../ipc/api")>();
  const fake: Record<string, unknown> = {
    fileRead: async (path: string) => {
      if (!disk.has(path)) throw new Error("gone");
      return { text: disk.get(path)! };
    },
    fileWrite: async (path: string, text: string) => void disk.set(path, text),
    compileRun: () => new Promise<null>((done) => (endCompile = () => done(null))),
    compileCancel: async () => endCompile(),
    bundleExport: () => new Promise<void>((done) => (finishExport = done)),
    fileSave: async (_root: string, path: string, text: string, was: string) => {
      if (held) throw { code: "io", message: "Access is denied. (os error 5)" };
      const [now] = [disk.get(path)];
      await new Promise((r) => setTimeout(r, 5));
      if (now !== was) return false;
      disk.set(path, text);
      return true;
    },
  };
  // Everything else the app would ask of the backend answers nothing.
  return { ...real, api: new Proxy(fake, { get: (all, name: string) => all[name] ?? (async () => null) }) };
});

const { autosaveSoon, closeTab, compile, exportBundle, filesChangedOnDisk, mayCloseWindow, save, saveAll } = await import("./actions");
const { buffers } = await import("../features/editor/buffers");
const { store } = await import("../state/store");

const PATH = "a.tex";
const open = (text: string) => {
  disk.set(PATH, text);
  buffers.closeAll();
  buffers.open(PATH, text);
  store().set({ root: "C:/p", tabs: [{ path: PATH, dirty: false }], active: PATH, ask: null, settings: null, info: null });
};
const type = (text: string) => buffers.change(PATH, { from: 0, to: 0, insert: text });
const dirty = () => store().tabs[0]?.dirty;
const asked = async () => {
  await vi.waitFor(() => expect(store().ask).not.toBeNull());
  return store().ask!;
};
const answer = async (value: string | null) => {
  const ask = await asked();
  store().set({ ask: null });
  ask.resolve(value);
};

describe("saving", () => {
  beforeEach(() => open("one\n"));

  it("writes what was typed, and says the file is saved", async () => {
    type("x");
    expect(dirty()).toBe(true);
    expect(await save()).toBe(true);
    expect(disk.get(PATH)).toBe("xone\n");
    expect(dirty()).toBe(false);
  });

  it("asks before writing over another program's change, and does what is answered", async () => {
    type("x");
    disk.set(PATH, "theirs\n");
    const cancelled = saveAll();
    await answer(null);
    expect(await cancelled).toBe(false);
    expect([disk.get(PATH), buffers.text(PATH), dirty()]).toEqual(["theirs\n", "xone\n", true]);

    const mine = saveAll();
    await answer("");
    expect(await mine).toBe(true);
    expect([disk.get(PATH), dirty()]).toEqual(["xone\n", false]);

    type("y");
    disk.set(PATH, "theirs\r\nagain\r\n");
    const theirs = save();
    await answer("other");
    expect(await theirs).toBe(true);
    expect([disk.get(PATH), buffers.text(PATH), dirty()]).toEqual(["theirs\r\nagain\r\n", "theirs\nagain\n", false]);
    // Known now as it is on disk, so the next save has nothing to ask.
    type("z");
    expect(await save()).toBe(true);
    expect(disk.get(PATH)).toBe("ztheirs\nagain\n");
  });

  it("by itself, leaves another program's change alone, and keeps what was typed", async () => {
    type("x");
    disk.set(PATH, "theirs\n");
    expect(await save(PATH, true)).toBe(true);
    expect([disk.get(PATH), buffers.text(PATH), dirty(), store().ask]).toEqual(["theirs\n", "xone\n", true, null]);
  });

  it("writes a file again that was taken away meanwhile", async () => {
    type("x");
    disk.delete(PATH);
    expect(await save()).toBe(true);
    expect(disk.get(PATH)).toBe("xone\n");
  });

  it("takes saves in turn, so two at once end with the newest text and no question", async () => {
    type("x");
    const first = save(PATH, true);
    type("y");
    const second = save();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect([disk.get(PATH), dirty(), store().ask]).toEqual(["yxone\n", false, null]);
  });

  it("follows a change made elsewhere to a file with Windows line endings, not edited here", async () => {
    open("one\r\ntwo\r\n");
    expect(buffers.unsaved(PATH)).toBe(false);
    disk.set(PATH, "one\r\nthree\r\n");
    await filesChangedOnDisk([PATH]);
    expect([buffers.text(PATH), buffers.unsaved(PATH)]).toEqual(["one\nthree\n", false]);
    type("x");
    expect(await save(PATH, true)).toBe(true);
    expect(disk.get(PATH)).toBe("xone\nthree\n");
  });

  it("leaves the files alone while a bundle is made, and saves what was typed meanwhile after it", async () => {
    vi.useFakeTimers();
    try {
      store().set({ settings: { autosave: true } as never, info: { name: "p" } as never });
      type("x");
      store().set({ dialog: "export" });
      const exported = exportBundle("", { pdf: false, packages: true, comments: false });
      await vi.advanceTimersByTimeAsync(100);
      expect(disk.get(PATH)).toBe("xone\n");
      type("y");
      // As the window asks for with every edit.
      autosaveSoon();
      await vi.advanceTimersByTimeAsync(30_000);
      expect([disk.get(PATH), dirty()]).toEqual(["xone\n", true]);
      // Another window opened meanwhile stays open when the export ends.
      store().set({ dialog: "settings" });
      finishExport();
      await exported;
      expect(store().dialog).toBe("settings");
      store().set({ dialog: null });
      await vi.advanceTimersByTimeAsync(3000);
      expect([disk.get(PATH), dirty()]).toEqual(["yxone\n", false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves what is typed during a compile that goes on and on, once it has waited a while", async () => {
    vi.useFakeTimers();
    try {
      store().set({ settings: { autosave: true } as never, info: { name: "p" } as never, toast: null });
      const compiled = compile({ alone: null });
      await vi.advanceTimersByTimeAsync(100);
      type("x");
      autosaveSoon();
      await vi.advanceTimersByTimeAsync(20_000);
      expect([disk.get(PATH), store().compiling]).toEqual(["one\n", true]);
      // The compiler has the file open in a way that lets nobody write it: said once, and tried again.
      held = true;
      await vi.advanceTimersByTimeAsync(20_000);
      expect([disk.get(PATH), dirty(), store().toast?.action?.label]).toEqual(["one\n", true, "Stop compiling"]);
      store().set({ toast: null });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(store().toast).toBeNull();
      held = false;
      await vi.advanceTimersByTimeAsync(5000);
      expect([disk.get(PATH), dirty(), store().compiling]).toEqual(["xone\n", false, true]);
      // Closing the window ends the compile, which may hold the files, then saves.
      type("y");
      const closing = mayCloseWindow();
      await vi.advanceTimersByTimeAsync(1000);
      expect([await closing, disk.get(PATH)]).toEqual([true, "yxone\n"]);
      await compiled;
    } finally {
      held = false;
      vi.useRealTimers();
    }
  });

  it("closes a file with changes as the user says", async () => {
    type("x");
    const stay = closeTab(PATH);
    await answer(null);
    await stay;
    expect(store().tabs).toHaveLength(1);
    const drop = closeTab(PATH);
    await answer("other");
    await drop;
    expect(store().tabs).toHaveLength(0);
    expect(disk.get(PATH)).toBe("one\n");
  });
});
