import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../design/ui";
import { type Match, type PageText, findAll, pageText } from "./pdfSearch";

/** Where a piece of text is on its page, from its top left corner, in the page's own size. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SearchedPage extends PageText {
  boxes: Box[];
}

/** The text of every page, read once for each PDF, when it is first searched. */
async function readPages(doc: PDFDocumentProxy, stale: () => boolean): Promise<SearchedPage[] | null> {
  const pages: SearchedPage[] = [];
  // One after another, so that the pages on screen are still drawn meanwhile.
  for (let n = 1; n <= doc.numPages; n++) {
    const read = await doc
      .getPage(n)
      .then(async (page) => ({ content: await page.getTextContent(), viewport: page.getViewport({ scale: 1 }) }))
      .catch(() => null);
    if (stale()) return null;
    // A page whose text cannot be read is no reason not to search the others.
    if (!read) {
      pages.push({ ...pageText([]), boxes: [] });
      continue;
    }
    const { content, viewport } = read;
    const pieces = content.items.flatMap((item) => ("str" in item ? [item] : []));
    const boxes = pieces.map((p) => {
      const [x, foot] = viewport.convertToViewportPoint(p.transform[4], p.transform[5]);
      const height = Math.hypot(p.transform[2], p.transform[3]);
      return { x, y: foot - height, width: p.width, height };
    });
    pages.push({ ...pageText(pieces), boxes });
  }
  return pages;
}

/** What was typed last, so that it is there again when the panel is put away and brought back. */
let lastQuery = "";
/** The last asking that put the keyboard in the box: shown again with the panel, it does not take it. */
let answered = 0;

export interface Found {
  pages: SearchedPage[];
  matches: Match[];
  /** Which of them was gone to. */
  at: number;
}

/**
 * The PDF panel's search box. It says what was found through `onFound`, for the pages to mark,
 * and asks for a place to be shown through `onShow`.
 */
export function FindBar(p: {
  doc: PDFDocumentProxy | null;
  /** Changes each time the box is asked for. */
  asked: number;
  /** The page in view, which a new search begins from. */
  page: () => number;
  onFound: (found: Found | null) => void;
  onShow: (match: Match, pages: SearchedPage[]) => void;
  onClose: () => void;
}) {
  const { doc, page, onFound, onShow } = p;
  const [query, setQuery] = useState(lastQuery);
  const [read, setRead] = useState<{ doc: PDFDocumentProxy; pages: SearchedPage[] } | null>(null);
  const [chosen, setChosen] = useState<{ matches: Match[]; at: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const wanted = query.trim() !== "";

  useEffect(() => {
    lastQuery = query;
  }, [query]);

  useEffect(() => {
    if (p.asked === answered) return;
    answered = p.asked;
    field.current?.focus();
    field.current?.select();
  }, [p.asked]);

  useEffect(() => {
    if (!doc || !wanted || read?.doc === doc) return;
    let stale = false;
    void readPages(doc, () => stale).then((pages) => pages && setRead({ doc, pages }));
    return () => {
      stale = true;
    };
  }, [doc, wanted, read]);

  const pages = read && read.doc === doc ? read.pages : null;
  const matches = useMemo(() => (pages && wanted ? findAll(pages, query) : null), [pages, query, wanted]);
  // A new search is at the first place from the page in view on, until another is chosen.
  const first = useMemo(() => (matches ? Math.max(0, matches.findIndex((m) => m.page >= page())) : 0), [matches, page]);
  const at = chosen && chosen.matches === matches ? chosen.at : first;

  useEffect(() => {
    onFound(pages && matches ? { pages, matches, at } : null);
  }, [pages, matches, at, onFound]);
  useEffect(() => () => onFound(null), [onFound]);

  // Gone to as it is typed; a compile that finds the same words again leaves the page where it is.
  const shownFor = useRef("");
  useEffect(() => {
    if (!pages || !matches || shownFor.current === query) return;
    shownFor.current = query;
    if (matches.length) onShow(matches[first], pages);
  }, [pages, matches, first, query, onShow]);

  const step = (by: number) => {
    if (!pages || !matches?.length) return;
    const next = (at + by + matches.length) % matches.length;
    setChosen({ matches, at: next });
    onShow(matches[next], pages);
  };

  const said = !wanted || !doc ? "" : !matches ? "Searching…" : !matches.length ? "Not found" : `${at + 1} of ${matches.length}`;
  return (
    <div className="pstrip pdf-find" role="search">
      <input
        ref={field}
        type="text"
        aria-label="Find in the PDF"
        placeholder="Find in the PDF"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") step(e.shiftKey ? -1 : 1);
          else if (e.key === "Escape") p.onClose();
          else return;
          e.preventDefault();
        }}
      />
      <span className="pdf-count" role="status">
        {said}
      </span>
      <button className="ib" aria-label="Previous place" title="Previous place (Shift+Enter)" disabled={!matches?.length} onClick={() => step(-1)}>
        <Icon name="chevup" />
      </button>
      <button className="ib" aria-label="Next place" title="Next place (Enter)" disabled={!matches?.length} onClick={() => step(1)}>
        <Icon name="chev" />
      </button>
      <button className="ib" aria-label="Close the search" title="Close the search (Esc)" onClick={p.onClose}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}
