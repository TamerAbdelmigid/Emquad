import { Icon } from "../design/ui";
import { useStore } from "../state/store";

/** The message at the foot of the window. */
export function Toast() {
  const toast = useStore((s) => s.toast);
  const set = useStore((s) => s.set);
  if (!toast) return null;
  return (
    <div className={`toast${toast.error ? " error" : ""}`} role={toast.error ? "alert" : "status"}>
      <span>{toast.text}</span>
      {toast.action && (
        <button
          className="toast-act"
          onClick={() => {
            set({ toast: null });
            toast.action!.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button className="ib" aria-label="Dismiss" onClick={() => set({ toast: null })}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}
