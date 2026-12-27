// Pictures of the project as addresses an <img> can show, for figures in visual mode and for
// looking at a file from the tree.
import type { PDFPageProxy } from "pdfjs-dist";
import { api } from "../ipc/api";
import { openPdf } from "./pdf";

function startsWith(bytes: Uint8Array, ...codes: number[]) {
  return codes.every((code, i) => bytes[i] === code);
}

/** A page of a PDF as a picture. */
async function drawPage(page: PDFPageProxy): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, 900 / base.width) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/** The part of a picture that is not blank, with a little room around it. */
function trimmed(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = canvas;
  const data = canvas.getContext("2d")?.getImageData(0, 0, width, height).data;
  if (!data) return canvas;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i + 3] === 0 || (data[i] > 250 && data[i + 1] > 250 && data[i + 2] > 250)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return canvas;
  const room = 8;
  [left, top] = [Math.max(0, left - room), Math.max(0, top - room)];
  const out = document.createElement("canvas");
  out.width = Math.min(width, right + room + 1) - left;
  out.height = Math.min(height, bottom + room + 1) - top;
  out.getContext("2d")?.drawImage(canvas, -left, -top);
  return out;
}

/** Page `number` of a PDF as a picture's address, with how many pages there are; null when it cannot be read. */
export async function pdfUrl(bytes: Uint8Array, number = 1, trim = false): Promise<{ url: string; pages: number } | null> {
  const task = await openPdf(bytes);
  try {
    const doc = await task.promise;
    const canvas = await drawPage(await doc.getPage(Math.min(number, doc.numPages)));
    return { url: (trim ? trimmed(canvas) : canvas).toDataURL("image/png"), pages: doc.numPages };
  } catch {
    return null;
  } finally {
    void task.destroy();
  }
}

/**
 * The picture `path` names, which may leave its ending out as LaTeX allows, as an address: for a
 * PDF, its page `number`. Null when there is none to show.
 */
export async function pictureUrl(path: string, number = 1, trim = false): Promise<{ url: string; pages: number } | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await api.projectImage(path));
  } catch {
    return null;
  }
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) return pdfUrl(bytes, number, trim);
  const type = startsWith(bytes, 0x89, 0x50, 0x4e, 0x47)
    ? "image/png"
    : startsWith(bytes, 0xff, 0xd8)
      ? "image/jpeg"
      : startsWith(bytes, 0x47, 0x49, 0x46)
        ? "image/gif"
        : startsWith(bytes, 0x52, 0x49, 0x46, 0x46)
          ? "image/webp"
          : null;
  return type ? { url: URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type })), pages: 1 } : null;
}
