// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const starts: string[] = [];
let starting: () => Promise<boolean> = async () => true;
vi.mock("../ipc/api", () => ({ api: { lspSend: async () => {}, lspRestart: (root: string) => (starts.push(root), starting()) } }));
vi.mock("../features/editor/lsp", () => ({ startLsp: vi.fn(), stopLsp: vi.fn(), lspActive: () => false, lspFor: () => [] }));

const { serverFor, serverStopped, serverStops } = await import("./languageServer");
const { store } = await import("../state/store");
const on = () => store().languageServer;

describe("the language server", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    starts.length = 0;
    starting = async () => true;
    store().set({ root: "C:/p", toast: null });
    serverFor("C:/p");
    return () => vi.useRealTimers();
  });

  it("is started again when it stops by itself", async () => {
    serverStopped();
    expect(on()).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect([starts, on(), store().toast]).toEqual([["C:/p"], true, null]);
  });

  it("is left off, and the user told, when it keeps stopping", async () => {
    for (let i = 0; i < 4; i++) {
      serverStopped();
      await vi.advanceTimersByTimeAsync(20_000);
    }
    expect([starts.length, on()]).toEqual([3, false]);
    expect(store().toast?.text).toContain("keeps stopping");
  });

  it("has its tries again once it has run well for a while", async () => {
    for (let i = 0; i < 6; i++) {
      serverStopped();
      await vi.advanceTimersByTimeAsync(6 * 60_000);
    }
    expect([starts.length, on()]).toEqual([6, true]);
  });

  it("is tried again when it does not start, and not for a project closed meanwhile", async () => {
    starting = async () => false;
    serverStopped();
    await vi.advanceTimersByTimeAsync(4000);
    expect(starts).toHaveLength(2);
    store().set({ root: null });
    serverFor(null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(starts).toHaveLength(2);
  });

  it("is started again when it stopped while its project was being opened", async () => {
    serverFor(null);
    const before = serverStops();
    serverStopped();
    serverFor("C:/q", before);
    expect(on()).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect([starts, on()]).toEqual([["C:/q"], true]);
  });

  it("is not taken to run when it stops while it is being started", async () => {
    let started: (running: boolean) => void = () => {};
    starting = () => new Promise((r) => (started = r));
    serverStopped();
    await vi.advanceTimersByTimeAsync(600);
    serverStopped();
    started(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(on()).toBe(false);
  });
});
