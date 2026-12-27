import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from "react";
import { Mark } from "../design/ui";
import { store, useStore } from "../state/store";
import { AskDialog } from "./Dialogs";
import { Toast } from "./Toast";
import { reopenAfterReload, saveAll } from "./actions";
import { recordProblem } from "./problems";
import { isReload } from "./reload";

/**
 * Drawing the window can fail. Without this it would go blank, with no way to save. The text of
 * the open files is kept apart from what is drawn, so it is still there: this says what happened
 * and saves it.
 */
export class CatchCrash extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    recordProblem("The window could not be drawn", error, info.componentStack ?? "");
    // A question that was open can no longer be answered, and what waits for it must go on.
    store().ask?.resolve(null);
    store().set({ ask: null, dialog: null });
  }

  render() {
    return this.state.crashed ? <Crashed /> : this.props.children;
  }
}

function Crashed() {
  const unsaved = useStore((s) => s.tabs).filter((t) => t.dirty).length;
  const root = useStore((s) => s.root);
  const ask = useStore((s) => s.ask);
  const [busy, setBusy] = useState(false);

  // Loading the page again by its keys would lose what is not saved.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => isReload(e) && e.preventDefault();
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const again = async (project: string | null) => {
    setBusy(true);
    try {
      if (!(await saveAll())) return;
      reopenAfterReload(project);
      window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="start">
      <div className="mod start-card" role="alert">
        <div className="start-brand">
          <Mark size={40} />
          <h1 className="crash-title">Emquad ran into a problem</h1>
        </div>
        <p className="crash-text">
          The window could not be drawn.{" "}
          {unsaved === 0
            ? "Everything you wrote is saved."
            : `Your text is still here: ${unsaved === 1 ? "one file has" : `${unsaved} files have`} changes that are not saved yet, and the buttons below save them first.`}{" "}
          What happened was written down, and Help ▸ About Emquad shows it.
        </p>
        <div className="start-acts">
          {root && (
            <button className="btn go" autoFocus disabled={busy} onClick={() => void again(root)}>
              {unsaved ? "Save and open the project again" : "Open the project again"}
            </button>
          )}
          <button className={root ? "btn" : "btn go"} disabled={busy} onClick={() => void again(null)}>
            {unsaved ? "Save and go to the start screen" : "Go to the start screen"}
          </button>
        </div>
      </div>
      {ask && <AskDialog key={ask.title} />}
      <Toast />
    </div>
  );
}
