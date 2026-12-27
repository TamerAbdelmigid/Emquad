import type { PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon, Menu } from "../../design/ui";
import { openPdf, pdfLibrary } from "../../shared/pdf";
import type { Highlight } from "../../state/store";
import { FindBar, type Found, type SearchedPage } from "./FindBar";
import { mark } from "./marks";
import { type Match, type PageText, piecesOf } from "./pdfSearch";

interface Props {
  /** Changes whenever there is a new PDF to load. */
  version: number;
  load: () => Promise<ArrayBuffer>;
  /** What the PDF is of, so that each is found again where it was left. */
  of: string;
  /** The file whose own PDF this is; null when it is the document's. */
  alone: string | null;
  /** The file that compiling now compiles on its own; null when it compiles the document. */
  target: string | null;
  onShowDocument: () => void;
  /** A link to a web or mail address was clicked. */
  onLink: (url: string) => void;
  compiling: boolean;
  errors: number;
  warnings: number;
  highlight: Highlight | null;
  /** The search box is open; another number each time it is asked for, 0 when it is shut. */
  find: number;
  onFind: (open: boolean) => void;
  onCompile: () => void;
  onCancel: () => void;
  onLogs: () => void;
  onSavePdf: () => void;
  onJumpToSource: (page: number, x: number, y: number) => void;
  onJumpToPdf: () => void;
}

interface PageSize {
  width: number;
  height: number;
}

type Zoom = "page" | "width" | number;

/** How far down each PDF was left, as a share of its length, and how large it was: the pane is taken away and put back as the window's layout changes. */
const places = new Map<string, number>();
let lastZoom: Zoom = "page";
/** The last place asked for that was gone to: each is gone to once. */
let gone = 0;

export function Preview(p: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [zoom, setZoom] = useState<Zoom>(lastZoom);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [current, setCurrent] = useState(1);
  const stage = useRef<HTMLDivElement>(null);
  /** What the pages on screen are of. */
  const shown = useRef("");
  /** The place in a page to keep under the same point of the pane while the size changes. */
  const anchor = useRef<{ page: number; share: number; across: number; x: number; y: number } | null>(null);
  /** Where a link was followed from, to go back to. */
  const [back, setBack] = useState<{ page: number; top: number } | null>(null);
  const { load, version, of } = p;
  useEffect(() => void (lastZoom = zoom), [zoom]);

  // Load from bytes, never from a file URL, so the compiler can rewrite the PDF on disk.
  useEffect(() => {
    let stale = false;
    load()
      .then(async (bytes) => (await openPdf(new Uint8Array(bytes))).promise)
      .then(async (next) => {
        // Asked for all at once: one after another takes long on a long document.
        const pages = await Promise.all(Array.from({ length: next.numPages }, (_, i) => next.getPage(i + 1)));
        const dims: PageSize[] = pages.map((page) => {
          const view = page.getViewport({ scale: 1 });
          return { width: view.width, height: view.height };
        });
        if (stale) return void next.loadingTask.destroy();
        if (shown.current !== of) setBack(null);
        shown.current = of;
        setSizes(dims);
        setDoc((previous) => {
          void previous?.loadingTask.destroy();
          return next;
        });
      })
      .catch(() => {
        // No PDF yet: the empty state below explains what to do. One of something else goes away,
        // or it would pass for this one's.
        if (stale || shown.current === of) return;
        shown.current = of;
        setBack(null);
        setSizes([]);
        setDoc((previous) => {
          void previous?.loadingTask.destroy();
          return null;
        });
      });
    return () => {
      stale = true;
    };
  }, [load, version, of]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let timer = 0;
    const measure = () => {
      const [width, height] = [el.clientWidth, el.clientHeight];
      setBox((now) => (now.width === width && now.height === height ? now : { width, height }));
    };
    // While the pane is dragged wider or narrower, the pages are drawn again at the new size
    // once it stops, not at every step: each drawing of a page at a new scale takes a while.
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 150);
    });
    measure();
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  const first = sizes[0];
  const fitWidth = first ? (box.width - 40) / first.width : 1;
  const fit = first ? Math.min((box.width - 56) / first.width, (box.height - 40) / first.height) : 1;
  const scale = Math.max(0.2, zoom === "page" ? fit : zoom === "width" ? fitWidth : zoom);

  // Put the reader back where they were after a recompile swaps the document.
  useLayoutEffect(() => {
    const el = stage.current;
    if (el) el.scrollTop = (places.get(shown.current) ?? 0) * el.scrollHeight;
  }, [doc]);

  /** The place in the document at a point of the window. */
  const placeAt = useCallback((x: number, y: number) => {
    const pages = Array.from(stage.current?.querySelectorAll<HTMLElement>("[data-page]") ?? []);
    const at = pages.find((pg) => pg.getBoundingClientRect().bottom >= y) ?? pages[pages.length - 1];
    if (!at) return null;
    const r = at.getBoundingClientRect();
    return { page: Number(at.dataset.page), share: (y - r.top) / r.height, across: (x - r.left) / r.width, x, y };
  }, []);
  /** Where the middle of the pane is in the document, taken before the size changes. */
  const middle = useRef<ReturnType<typeof placeAt>>(null);

  // A page made larger or smaller stays where it was: at the pointer, or in the middle.
  const sized = useRef(doc);
  useLayoutEffect(() => {
    const el = stage.current;
    const keep = anchor.current ?? middle.current;
    anchor.current = null;
    // Another PDF is where it was left, put there above.
    if (sized.current !== doc) return void (sized.current = doc);
    const page = keep && el?.querySelector<HTMLElement>(`[data-page="${keep.page}"]`);
    if (!el || !page || !keep) return;
    const r = page.getBoundingClientRect();
    el.scrollTop += r.top + keep.share * r.height - keep.y;
    el.scrollLeft += r.left + keep.across * r.width - keep.x;
  }, [scale, doc]);

  // Ctrl and the wheel make it larger or smaller about the pointer, as in a browser.
  const scaleNow = useRef(scale);
  useEffect(() => void (scaleNow.current = scale), [scale]);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const next = Math.min(4, Math.max(0.3, scaleNow.current * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 400)));
      if (Math.abs(next - scaleNow.current) < 0.001) return;
      anchor.current = placeAt(e.clientX, e.clientY);
      scaleNow.current = next;
      setZoom(next);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [placeAt]);

  // Each place asked for is gone to when the PDF it is in is the one on screen.
  useEffect(() => {
    const h = p.highlight;
    if (!h || h.nonce === gone || shown.current !== of) return;
    const el = stage.current?.querySelector<HTMLElement>(`[data-page="${h.page}"]`);
    const pane = stage.current;
    if (!el || !pane) return;
    gone = h.nonce;
    const r = el.getBoundingClientRect();
    const line = r.top - pane.getBoundingClientRect().top + (h.y + h.height / 2) * scaleNow.current;
    pane.scrollTo({ top: pane.scrollTop + line - pane.clientHeight / 2, behavior: "smooth" });
  }, [p.highlight, doc, of]);

  const step = (by: number) => setZoom(Math.round(Math.min(4, Math.max(0.3, scale + by)) * 10) / 10);
  const goTo = (n: number) =>
    stage.current?.querySelector<HTMLElement>(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });

  const onScroll = useCallback(() => {
    const el = stage.current;
    if (!el) return;
    if (el.scrollHeight > 0) places.set(shown.current, el.scrollTop / el.scrollHeight);
    const r = el.getBoundingClientRect();
    middle.current = placeAt(r.left + el.clientWidth / 2, r.top + el.clientHeight / 2);
    if (middle.current) setCurrent(middle.current.page);
  }, [placeAt]);
  useEffect(onScroll, [onScroll, doc, scale]);

  /** Follow a link within the PDF, to its page and the place on it. */
  const follow = useCallback(
    async (dest: unknown) => {
      if (!doc) return;
      const to = typeof dest === "string" ? await doc.getDestination(dest) : Array.isArray(dest) ? dest : null;
      if (!to) return;
      const index = typeof to[0] === "number" ? to[0] : await doc.getPageIndex(to[0]);
      const page = await doc.getPage(index + 1);
      const pane = stage.current;
      const el = pane?.querySelector<HTMLElement>(`[data-page="${index + 1}"]`);
      if (!pane || !el) return;
      const kind = (to[1] as { name?: string } | undefined)?.name ?? "";
      const top = kind === "XYZ" ? to[3] : kind === "FitH" || kind === "FitBH" ? to[2] : null;
      const y = typeof top === "number" ? page.getViewport({ scale: 1 }).convertToViewportPoint(0, top)[1] : 0;
      setBack({ page: middle.current?.page ?? 1, top: pane.scrollTop / pane.scrollHeight });
      pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top + Math.max(0, y * scaleNow.current - 24);
    },
    [doc],
  );
  const { onLink } = p;
  const onFollow = useCallback((link: { url?: string; dest?: unknown }) => (link.url ? onLink(link.url) : void follow(link.dest).catch(() => {})), [follow, onLink]);

  const [found, setFound] = useState<Found | null>(null);
  /** The page a search begins from: the one in view. */
  const pageInView = useCallback(() => middle.current?.page ?? 1, []);
  /** Bring a found place into view, moving nothing when it is there already. */
  const showMatch = useCallback((match: Match, pages: SearchedPage[]) => {
    const pane = stage.current;
    const el = pane?.querySelector<HTMLElement>(`[data-page="${match.page}"]`);
    const page = pages[match.page - 1];
    const [first] = piecesOf(page, match);
    if (!pane || !el || !first) return;
    const box = page.boxes[first.piece];
    const length = (page.starts[first.piece + 1] ?? page.text.length) - page.starts[first.piece];
    const [r, view] = [el.getBoundingClientRect(), pane.getBoundingClientRect()];
    const x = r.left - view.left + (box.x + (box.width * first.from) / Math.max(1, length)) * scaleNow.current;
    const y = r.top - view.top + box.y * scaleNow.current;
    if (y < 24 || y > pane.clientHeight - 48) pane.scrollTop += y - pane.clientHeight / 3;
    if (x < 8 || x > pane.clientWidth - 80) pane.scrollLeft += x - pane.clientWidth / 3;
  }, []);
  /** Each page's own found places, the same list until the search changes. */
  const marked = useMemo(() => {
    const pages = new Map<number, Match[]>();
    for (const m of found?.matches ?? []) pages.set(m.page, [...(pages.get(m.page) ?? []), m]);
    return pages;
  }, [found?.matches]);
  const here = found?.matches[found.at] ?? null;
  const closeFind = () => {
    p.onFind(false);
    stage.current?.focus({ preventScroll: true });
  };

  /** The page number being typed. */
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <section
      className="mod pdf"
      aria-label="PDF preview"
      onKeyDown={(e) => {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
        e.preventDefault();
        e.stopPropagation();
        p.onFind(true);
      }}
    >
      <div className="phead">
        <button className="ib" aria-label="Go to this place in the PDF" title="Go to this place in the PDF (Ctrl+Alt+J)" onClick={p.onJumpToPdf}>
          <Icon name="right" />
        </button>
        {p.compiling ? (
          <button className="btn" onClick={p.onCancel}>
            Stop compiling
          </button>
        ) : (
          <button
            className="btn go"
            onClick={p.onCompile}
            title={p.target ? `The document does not read ${p.target}, so it is compiled on its own (Ctrl+Enter)` : "Recompile (Ctrl+Enter)"}
          >
            <Icon name="play" />
            {p.target ? "Compile this file" : "Recompile"}
          </button>
        )}
        <button className="ib" aria-label="Logs and messages" title="Logs and messages" onClick={p.onLogs}>
          <Icon name="log" />
        </button>
        {p.errors > 0 && <i className="badge">{p.errors}</i>}
        {p.errors === 0 && p.warnings > 0 && (
          <button className="tag warn" title="See what the warnings are" onClick={p.onLogs}>
            {p.warnings} {p.warnings === 1 ? "warning" : "warnings"}
          </button>
        )}
        <button className="ib" aria-label="Save a copy of the PDF" title="Save a copy of the PDF" disabled={!doc} onClick={p.onSavePdf}>
          <Icon name="down" />
        </button>
        <button
          className="ib"
          aria-label="Find in the PDF"
          title="Find in the PDF (Ctrl+F, once you have clicked in it)"
          aria-expanded={p.find > 0}
          disabled={!doc}
          onClick={() => (p.find ? closeFind() : p.onFind(true))}
        >
          <Icon name="search" />
        </button>
        <div className="r">
          <button className="ib" aria-label="Previous page" disabled={current <= 1} onClick={() => goTo(current - 1)}>
            <Icon name="chevup" />
          </button>
          <button className="ib" aria-label="Next page" disabled={current >= sizes.length} onClick={() => goTo(current + 1)}>
            <Icon name="chev" />
          </button>
          <input
            className="pgbox"
            aria-label="Page"
            title="Type a page number and press Enter"
            inputMode="numeric"
            disabled={!sizes.length}
            value={typed ?? (sizes.length ? current : 0)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 5))}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setTyped(null);
              if (e.key !== "Enter") return;
              if (typed) goTo(Math.min(sizes.length, Math.max(1, Number(typed))));
              setTyped(null);
            }}
          />
          / {sizes.length}
          <button className="ib" aria-label="Zoom out" style={{ marginLeft: 8 }} onClick={() => step(-0.1)}>
            −
          </button>
          <button className="ib" aria-label="Zoom in" onClick={() => step(0.1)}>
            +
          </button>
          <Menu
            className="zoomv"
            ariaLabel={`Size of the page: ${Math.round(scale * 100)}%`}
            buttonProps={{ title: "Size of the page (Ctrl and the mouse wheel change it too)" }}
            label={`${Math.round(scale * 100)}%`}
            items={[
              { label: "Fit the whole page", checked: zoom === "page", run: () => setZoom("page") },
              { label: "Fit the width", checked: zoom === "width", run: () => setZoom("width") },
              "separator",
              ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((z) => ({ label: `${z * 100}%`, checked: zoom === z, run: () => setZoom(z) })),
            ]}
          />
        </div>
      </div>
      {p.find > 0 && <FindBar doc={doc} asked={p.find} page={pageInView} onFound={setFound} onShow={showMatch} onClose={closeFind} />}
      {p.alone && (
        <div className="pstrip">
          <span title={p.alone}>
            <b>{p.alone}</b> on its own
          </span>
          <button className="btn" onClick={p.onShowDocument}>
            Show the document
          </button>
        </div>
      )}
      {back && (
        <div className="pstrip">
          <span>You followed a link from page {back.page}.</span>
          <button
            className="btn"
            onClick={() => {
              const el = stage.current;
              if (el) el.scrollTop = back.top * el.scrollHeight;
              setBack(null);
            }}
          >
            Go back
          </button>
        </div>
      )}
      <div className="ruler" aria-hidden="true" />
      <div className="stage" ref={stage} onScroll={onScroll} tabIndex={0} role="region" aria-label="Pages of the PDF">
        {!doc && (
          <div className="pdf-empty">
            <p>{p.compiling ? "Compiling…" : "No PDF yet."}</p>
            {!p.compiling && <p>Press {p.target ? "Compile this file" : "Recompile"} to typeset {p.target ? "it" : "the document"}.</p>}
          </div>
        )}
        {doc &&
          // Kept across a recompile, so each page is drawn over with the new one rather than
          // going blank first.
          sizes.map((size, i) => (
            <Page
              key={i}
              doc={doc}
              number={i + 1}
              size={size}
              scale={scale}
              highlight={p.highlight?.page === i + 1 ? p.highlight : null}
              text={found?.pages[i] ?? null}
              found={marked.get(i + 1) ?? NONE}
              here={here?.page === i + 1 ? here : null}
              onJump={p.onJumpToSource}
              onFollow={onFollow}
            />
          ))}
      </div>
    </section>
  );
}

const NONE: Match[] = [];

function Page(p: {
  doc: PDFDocumentProxy;
  number: number;
  size: PageSize;
  scale: number;
  highlight: Highlight | null;
  /** The page's text and the places found in it, while it is searched. */
  text: PageText | null;
  found: Match[];
  here: Match | null;
  onJump: (page: number, x: number, y: number) => void;
  onFollow: (link: { url?: string; dest?: unknown }) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const words = useRef<HTMLDivElement>(null);
  /** The pieces of text laid over the page, once they all are. */
  const [pieces, setPieces] = useState<HTMLElement[] | null>(null);
  const [links, setLinks] = useState<{ box: number[]; url?: string; dest?: unknown; name: string }[]>([]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "400px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    if (!visible) {
      // A page well out of view gives back the memory its picture took; it is drawn again
      // when it comes near.
      target.width = target.height = 0;
      return;
    }
    let task: RenderTask | null = null;
    let stale = false;
    void p.doc.getPage(p.number).then((page) => {
      if (stale) return;
      const viewport = page.getViewport({ scale: p.scale * window.devicePixelRatio });
      // Drawn aside and copied in when complete, so the page never shows blank in between.
      const aside = document.createElement("canvas");
      aside.width = Math.floor(viewport.width);
      aside.height = Math.floor(viewport.height);
      task = page.render({ canvas: aside, viewport });
      task.promise.then(
        () => {
          if (stale) return;
          target.width = aside.width;
          target.height = aside.height;
          target.getContext("2d")?.drawImage(aside, 0, 0);
          aside.width = aside.height = 0;
        },
        () => {
          // Cancelled by a newer render.
        },
      );
    });
    return () => {
      stale = true;
      task?.cancel();
    };
  }, [visible, p.doc, p.number, p.scale]);

  // The page's words, unseen over its picture, so they can be selected and copied; and its links.
  useEffect(() => {
    const layer = words.current;
    if (!layer || !visible) return;
    let drawn: TextLayer | null = null;
    let stale = false;
    void (async () => {
      const [pdfjs, page] = await Promise.all([pdfLibrary(), p.doc.getPage(p.number)]);
      if (stale) return;
      const viewport = page.getViewport({ scale: 1 });
      drawn = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      await drawn.render();
      if (!stale) setPieces(drawn.textDivs);
      const notes: { subtype?: string; rect?: number[]; url?: string; dest?: unknown }[] = await page.getAnnotations();
      if (stale) return;
      setLinks(
        notes.flatMap((n) => {
          if (n.subtype !== "Link" || !n.rect || (!n.url && !n.dest)) return [];
          const [x1, y1] = viewport.convertToViewportPoint(n.rect[0], n.rect[1]);
          const [x2, y2] = viewport.convertToViewportPoint(n.rect[2], n.rect[3]);
          const box = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
          return [{ box, url: n.url, dest: n.dest, name: n.url ?? "Go to where this points" }];
        }),
      );
    })().catch(() => {
      // Cancelled, or a page whose words cannot be read: its picture is there all the same.
    });
    return () => {
      stale = true;
      drawn?.cancel();
      layer.replaceChildren();
      setPieces(null);
      setLinks([]);
    };
  }, [visible, p.doc, p.number]);

  const { text, found, here } = p;
  useEffect(() => {
    if (!pieces || !text) return;
    const ranges = (match: Match) =>
      piecesOf(text, match).flatMap(({ piece, from, to }) => {
        const node = pieces[piece]?.firstChild;
        // A line's end is part of the text searched, not of the piece.
        const end = Math.min(to, node?.textContent?.length ?? 0);
        if (!node || end <= from) return [];
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, end);
        return [range];
      });
    const off = [mark("pdf-found", found.flatMap(ranges)), mark("pdf-found-here", here ? ranges(here) : [])];
    return () => off.forEach((take) => take());
  }, [pieces, text, found, here]);

  const h = p.highlight;
  return (
    <div
      ref={wrap}
      className="pdf-page"
      data-page={p.number}
      style={{ width: p.size.width * p.scale, height: p.size.height * p.scale }}
      onDoubleClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        p.onJump(p.number, (e.clientX - r.left) / p.scale, (e.clientY - r.top) / p.scale);
      }}
    >
      <canvas ref={canvas} />
      <div ref={words} className="pdf-words" style={{ "--total-scale-factor": p.scale } as React.CSSProperties} />
      {links.map((l, i) => (
        <button
          key={i}
          className="pdf-link"
          aria-label={l.name}
          title={l.name}
          style={{ left: l.box[0] * p.scale, top: l.box[1] * p.scale, width: l.box[2] * p.scale, height: l.box[3] * p.scale }}
          onClick={() => p.onFollow(l)}
        />
      ))}
      {h && (
        <div
          key={h.nonce}
          className="pdf-hl"
          style={{ left: h.x * p.scale - 3, top: h.y * p.scale - 2, width: h.width * p.scale + 6, height: h.height * p.scale + 4 }}
        />
      )}
    </div>
  );
}
