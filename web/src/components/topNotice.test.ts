import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NOTICE_MS, showTopNotice, subscribeTopNotice } from "./topNotice";

let seen: (string | null)[];
let off: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  seen = [];
  off = subscribeTopNotice((t) => seen.push(t));
});
afterEach(() => {
  off();
  vi.runAllTimers();
  vi.useRealTimers();
});

it("avisa o texto e some depois de 1700 ms", () => {
  expect(NOTICE_MS).toBe(1700);
  showTopNotice("A seguir: X");
  expect(seen).toEqual(["A seguir: X"]);
  vi.advanceTimersByTime(1699);
  expect(seen).toEqual(["A seguir: X"]);
  vi.advanceTimersByTime(1);
  expect(seen).toEqual(["A seguir: X", null]);
});
it("um aviso novo reinicia a contagem", () => {
  showTopNotice("A seguir: X");
  vi.advanceTimersByTime(1000);
  showTopNotice("A seguir: Y");
  vi.advanceTimersByTime(1000);
  expect(seen).toEqual(["A seguir: X", "A seguir: Y"]);
  vi.advanceTimersByTime(700);
  expect(seen).toEqual(["A seguir: X", "A seguir: Y", null]);
});
it("quem saiu da assinatura não é mais avisado", () => {
  off();
  showTopNotice("A");
  expect(seen).toEqual([]);
});
