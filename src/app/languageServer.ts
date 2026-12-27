// Looks after the connection to texlab: started with each project, and started again when it
// stops by itself. Editing never waits for it; without it completion comes from the built-in lists.
import { buffers } from "../features/editor/buffers";
import { startLsp, stopLsp } from "../features/editor/lsp";
import { api } from "../ipc/api";
import { store } from "../state/store";

/** How long to wait before each new start: longer each time, then no more. */
const AGAIN_AFTER = [500, 3000, 15000];
/** One that ran this long was well; when it stops, the waits begin from the shortest again. */
const STEADY = 5 * 60 * 1000;

let tries = 0;
let startedAt = 0;
let timer = 0;
/** How often it has stopped, to tell whether it did while it was being started. */
let stops = 0;
export const serverStops = () => stops;
/** The open project's folder. The store has it only once the project is on screen. */
let project: string | null = null;

function connect(root: string) {
  startedAt = Date.now();
  startLsp(root, (message) => void api.lspSend(message).catch(() => {}));
  store().set({ languageServer: true });
  buffers.languageServerChanged();
}

function disconnect() {
  window.clearTimeout(timer);
  stopLsp();
  store().set({ languageServer: false });
  buffers.languageServerChanged();
}

/**
 * Another project is open, or none: connect to the server started with it, if there is one.
 * `stopsBefore` is how often one had stopped when the project began to be opened: if one has
 * since, it may be the new one, so it is started again.
 */
export function serverFor(root: string | null, stopsBefore = stops) {
  disconnect();
  tries = 0;
  project = root;
  if (root && stops === stopsBefore) connect(root);
  else again();
}

/** The server has stopped by itself: start it again in a moment, unless it keeps stopping. */
export function serverStopped() {
  stops += 1;
  if (startedAt && Date.now() - startedAt > STEADY) tries = 0;
  disconnect();
  again();
}

function again() {
  const root = project;
  if (!root) return;
  if (tries >= AGAIN_AFTER.length) {
    return store().notify("The LaTeX language server (texlab) keeps stopping, so it is left off. Writing and compiling go on as usual, with simpler completion. Opening the project again tries once more.", true);
  }
  timer = window.setTimeout(async () => {
    const before = stops;
    const running = await api.lspRestart(root).catch(() => false);
    // Another project was opened meanwhile, or this server has stopped already.
    if (project !== root || stops !== before) return;
    if (running) connect(root);
    else again();
  }, AGAIN_AFTER[tries]);
  tries += 1;
}
