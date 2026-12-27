// What goes wrong in the window is written down in a record on this computer, which the About
// window shows, so that there is something to say when reporting a problem.
import { api, errorOf } from "../ipc/api";

/** How many are written down until the window is loaded again: one that repeats says nothing new. */
let left = 20;

export function recordProblem(what: string, error: unknown, more = "") {
  if (left <= 0) return;
  left -= 1;
  const said = error instanceof Error && error.stack ? error.stack : errorOf(error).message;
  void api.problemRecord([`${what}: ${said}`, more.trim().slice(0, 1500)].filter(Boolean).join("\n")).catch(() => {});
}

/** Write down what nothing else in the app has caught. */
export function recordUncaught() {
  window.addEventListener("error", (e) => {
    // The browser's word for a panel measured again in the next frame; nothing has gone wrong.
    if (!e.message.startsWith("ResizeObserver loop")) recordProblem("Error", e.error ?? e.message);
  });
  window.addEventListener("unhandledrejection", (e) => recordProblem("Error", e.reason));
}
