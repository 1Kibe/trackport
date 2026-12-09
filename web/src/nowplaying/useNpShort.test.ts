import { expect, it, vi } from "vitest";
import { frameCoalesced } from "./useNpShort";

it("vários resizes no mesmo quadro medem uma vez só", () => {
  const frames: (() => void)[] = [];
  const measure = vi.fn();
  const f = frameCoalesced(measure, (cb) => frames.push(cb), () => {});
  f.run();
  f.run();
  f.run();
  expect(measure).not.toHaveBeenCalled();
  expect(frames).toHaveLength(1);
  frames[0]();
  expect(measure).toHaveBeenCalledTimes(1);
  f.run();
  expect(frames).toHaveLength(2);
});

it("cancelar tira o quadro pendente", () => {
  const cancel = vi.fn();
  const measure = vi.fn();
  const f = frameCoalesced(measure, () => 7, cancel);
  f.run();
  f.cancel();
  expect(cancel).toHaveBeenCalledWith(7);
  f.cancel();
  expect(cancel).toHaveBeenCalledTimes(1);
});
