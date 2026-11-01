// @vitest-environment jsdom
// KaTeX arrives after the app has started: a formula asked for before then is shown as written,
// and typeset once it has.
import { expect, it, vi } from "vitest";

it("shows a formula as written until KaTeX has arrived, then typesets it", async () => {
  vi.resetModules();
  const { katexNow, katexReady, typeset } = await import("./inlineTex");
  expect(katexNow()).toBeNull();
  const el = document.createElement("span");
  typeset(el, "x^2", false);
  expect(el.textContent).toBe("x^2");
  expect(el.querySelector(".katex")).toBeNull();
  await katexReady;
  expect(el.querySelector(".katex")).not.toBeNull();
  // Once there, a formula is typeset at once.
  const now = document.createElement("span");
  typeset(now, "y", false);
  expect(now.querySelector(".katex")).not.toBeNull();
});
