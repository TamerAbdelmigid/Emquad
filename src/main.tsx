import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/hanken-grotesk/800.css";
import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "@fontsource/dm-mono/500.css";
import "./design/tokens.css";
import "./design/themes.css";
import "./design/base.css";
import "./design/app.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
import { CatchCrash } from "./app/Crash";
import * as act from "./app/actions";
import { recordUncaught } from "./app/problems";
import { store } from "./state/store";
import { getAllWebviewWindows, getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

// A handle for end-to-end scripts (scripts/e2e.js), present in development builds only.
if (import.meta.env.DEV) Object.assign(window, { emquad: { act, store, windows: async () => (await getAllWebviewWindows()).map((w) => w.label) } });

recordUncaught();
// Closing the window saves what is not saved yet. Asked for here, not where the window is drawn,
// so that it holds even when drawing fails.
void getCurrentWebviewWindow().onCloseRequested(async (e) => {
  if (!(await act.mayCloseWindow().catch(() => true))) e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <CatchCrash>
      <App />
    </CatchCrash>
  </React.StrictMode>,
);
