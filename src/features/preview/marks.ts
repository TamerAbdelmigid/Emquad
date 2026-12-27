// Marking the found words on a page: the browser's own highlights over the page's unseen text, so
// that nothing is added to the page and they fit the words at any size.

/** The browser's highlights by name (see `::highlight` in app.css), made when first used. */
const named = new Map<string, Highlight>();

/** Mark stretches of text under a name; gives what takes the marks away again. */
export function mark(name: "pdf-found" | "pdf-found-here", ranges: Range[]): () => void {
  if (!ranges.length || typeof Highlight === "undefined") return () => {};
  let set = named.get(name);
  if (!set) {
    set = new Highlight();
    // The one gone to is drawn over the others.
    set.priority = name === "pdf-found-here" ? 1 : 0;
    named.set(name, set);
    CSS.highlights.set(name, set);
  }
  const marks = set;
  ranges.forEach((r) => marks.add(r));
  return () => ranges.forEach((r) => marks.delete(r));
}
