import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSE_MS, createSheetLife } from "./sheetLife";

const make = () => {
  const calls: string[] = [];
  const life = createSheetLife({
    onMount: () => calls.push("mount"),
    onUnmount: () => calls.push("unmount"),
    onClaim: () => calls.push("claim"),
    onRelease: () => calls.push("release"),
    closeMs: () => CLOSE_MS,
  });
  return { calls, life };
};

describe("createSheetLife", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("abrir monta e pega a vaga", () => {
    const { calls, life } = make();
    life.setOpen(true);
    expect(calls).toEqual(["mount", "claim"]);
  });
  it("fechar solta já e desmonta só depois de CLOSE_MS", () => {
    const { calls, life } = make();
    life.setOpen(true);
    life.setOpen(false);
    vi.advanceTimersByTime(CLOSE_MS - 1);
    expect(calls).toEqual(["mount", "claim", "release"]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["mount", "claim", "release", "unmount"]);
  });
  it("reabrir durante a descida cancela a desmontagem", () => {
    const { calls, life } = make();
    life.setOpen(true);
    life.setOpen(false);
    vi.advanceTimersByTime(CLOSE_MS / 2);
    life.setOpen(true);
    vi.advanceTimersByTime(CLOSE_MS * 2);
    expect(calls).not.toContain("unmount");
    expect(calls.at(-1)).toBe("claim");
  });
  it("sair da tela aberta solta a vaga", () => {
    const { calls, life } = make();
    life.setOpen(true);
    life.dispose();
    expect(calls).toEqual(["mount", "claim", "release"]);
  });
  it("sair da tela durante a descida não desmonta depois", () => {
    const { calls, life } = make();
    life.setOpen(true);
    life.setOpen(false);
    life.dispose();
    vi.advanceTimersByTime(CLOSE_MS * 2);
    expect(calls).toEqual(["mount", "claim", "release"]);
  });
});
