// @vitest-environment jsdom
// The outline is read on a timer; the app is drawn again only when the outline changes.
import { act, renderHook } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useOutline } from "./useOutline";

afterEach(() => vi.useRealTimers());

it("is drawn again when a heading changes, not at every reading of changed text", () => {
  vi.useFakeTimers();
  let text = "\\section{One}\nSome words.";
  const read = () => text;
  // Each time what uses the outline is drawn again: an effect runs once per drawing put on screen.
  let drawn = 0;
  const { result } = renderHook(() => {
    const sections = useOutline("main.tex", read);
    useEffect(() => void drawn++);
    return sections;
  });
  expect(result.current.map((s) => s.title)).toEqual(["One"]);
  const before = drawn;
  for (let i = 0; i < 5; i++) {
    text += " more";
    act(() => void vi.advanceTimersByTime(800));
  }
  expect(drawn).toBe(before);
  text = text.replace("{One}", "{Two}");
  act(() => void vi.advanceTimersByTime(800));
  expect(result.current.map((s) => s.title)).toEqual(["Two"]);
  expect(drawn).toBe(before + 1);
});
