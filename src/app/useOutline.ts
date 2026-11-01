import { useEffect, useState } from "react";
import { type OutlineItem, outline } from "../features/editor/latex";

/**
 * The outline of the file on screen. It is read on a timer, which keeps typing cheap, and what
 * uses it is drawn again only when the outline itself changes, not whenever the text has.
 */
export function useOutline(active: string | null, read: (path: string) => string | undefined): OutlineItem[] {
  const [sections, setSections] = useState<OutlineItem[]>([]);
  useEffect(() => {
    const update = () => {
      const next = outline((active && read(active)) || "");
      setSections((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    update();
    const timer = window.setInterval(update, 800);
    return () => window.clearInterval(timer);
  }, [active, read]);
  return sections;
}
