import { describe, expect, it, vi } from "vitest";
import { claimSheet, releaseSheet, topSheet } from "./sheetStore";

describe("sheetStore", () => {
  it("uma folha por vez", () => {
    const a = vi.fn();
    claimSheet("menu", a);
    claimSheet("queue", () => {});
    expect(a).toHaveBeenCalledOnce();
    expect(topSheet()).toBe("queue");
  });
  it("soltar a de cima limpa", () => {
    claimSheet("menu", () => {});
    releaseSheet("menu");
    expect(topSheet()).toBeNull();
  });
  it("reabrir a mesma não fecha ela mesma", () => {
    const a = vi.fn();
    claimSheet("menu", a);
    claimSheet("menu", a);
    expect(a).not.toHaveBeenCalled();
  });
  it("soltar uma folha que já foi trocada não mexe na de cima", () => {
    claimSheet("menu", () => {});
    claimSheet("queue", () => {});
    releaseSheet("menu");
    expect(topSheet()).toBe("queue");
  });
});
