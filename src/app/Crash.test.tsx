// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null, save: async () => null }));
const recorded: string[] = [];
const saved: string[] = [];
const opened: string[] = [];
vi.mock("../ipc/api", async (original) => {
  const real = await original<typeof import("../ipc/api")>();
  const fake: Record<string, unknown> = {
    problemRecord: async (what: string) => void recorded.push(what),
    fileSave: async (_root: string, _path: string, text: string) => (saved.push(text), false),
    projectOpen: async (dir: string) => {
      opened.push(dir);
      throw { code: "not_a_project", message: "enough for this test" };
    },
    fileRead: async () => ({ text: "theirs\n" }),
  };
  return { ...real, api: new Proxy(fake, { get: (all, name: string) => all[name] ?? (async () => null) }) };
});

const { CatchCrash } = await import("./Crash");
const { buffers } = await import("../features/editor/buffers");
const { confirm, store } = await import("../state/store");

function Broken(): never {
  throw new Error("cannot draw this");
}

describe("when the window cannot be drawn", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("says so, writes it down, and saves the text before starting again, asking what it must", async () => {
    buffers.open("a.tex", "one\n");
    store().set({ root: "C:/p", tabs: [{ path: "a.tex", dirty: false }], active: "a.tex" });
    buffers.change("a.tex", { from: 0, insert: "x" });
    const waiting = confirm("A question", "", "Yes");
    render(
      <CatchCrash>
        <Broken />
      </CatchCrash>,
    );
    expect(await waiting).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("one file has changes that are not saved yet");
    expect(recorded[0]).toContain("cannot draw this");

    // jsdom has no showModal; the question is there all the same.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    fireEvent.click(screen.getByRole("button", { name: "Save and open the project again" }));
    // Another program changed the file: the question can be asked and answered here too.
    expect(await screen.findByText("Which version should be kept?")).toBeTruthy();
    expect(saved).toEqual(["xone\n"]);
    expect(buffers.text("a.tex")).toBe("xone\n");
    // Not now: an unanswered question would hold every later save.
    store().ask!.resolve(null);
  });
});

describe("loading the page again", () => {
  it("opens the project it was loaded again for, once", async () => {
    const { reopenAfterReload, reopenProject } = await import("./actions");
    buffers.closeAll();
    store().set({ root: null, tabs: [], active: null, ask: null });
    reopenAfterReload("C:/p");
    await reopenProject();
    await reopenProject();
    reopenAfterReload(null);
    await reopenProject();
    expect(opened).toEqual(["C:/p"]);
  });
});
