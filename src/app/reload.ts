/** Whether a key press would load the window's page again, which loses what is not saved. */
export const isReload = (e: KeyboardEvent) => e.key === "F5" || e.key === "BrowserRefresh" || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "r");
