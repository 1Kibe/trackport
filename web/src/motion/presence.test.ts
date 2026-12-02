import { describe, expect, it } from "vitest";
import { CARD, collapse, DETAIL, DIALOG, gapSides, pop, staggerNew } from "./presence";
import { EASE_IN, EASE_OUT } from "./tokens";

describe("tempos", () => {
  it("a saída é sempre mais curta que a entrada", () => {
    for (const t of [DETAIL, CARD, DIALOG]) expect(t.exit).toBeLessThan(t.enter);
  });

  it("ficam nas faixas do padrão", () => {
    expect(DETAIL.enter).toBeGreaterThanOrEqual(0.12);
    expect(DETAIL.enter).toBeLessThanOrEqual(0.15);
    expect(DETAIL.exit).toBeGreaterThanOrEqual(0.08);
    expect(DETAIL.exit).toBeLessThanOrEqual(0.1);
    expect(CARD.enter).toBeGreaterThanOrEqual(0.18);
    expect(CARD.enter).toBeLessThanOrEqual(0.2);
    expect(CARD.exit).toBeGreaterThanOrEqual(0.12);
    expect(CARD.exit).toBeLessThanOrEqual(0.14);
    expect(DIALOG.enter).toBe(0.22);
    expect(DIALOG.exit).toBeGreaterThanOrEqual(0.14);
    expect(DIALOG.exit).toBeLessThanOrEqual(0.16);
  });
});

describe("pop", () => {
  it("entra com ease-out e sai com ease-in, mais rápido", () => {
    const m = pop(DETAIL, 0.6);
    expect(m.initial).toEqual({ opacity: 0, scale: 0.6 });
    expect(m.animate.transition).toEqual({ duration: DETAIL.enter, ease: EASE_OUT });
    expect(m.exit).toMatchObject({ opacity: 0, scale: 0.6, transition: { duration: DETAIL.exit, ease: EASE_IN } });
  });
});

describe("collapse", () => {
  it("anima a altura com overflow hidden só durante a animação", () => {
    const m = collapse(CARD, false);
    expect(m.initial).toEqual({ opacity: 0, height: 0, overflow: "hidden" });
    expect(m.animate).toMatchObject({ height: "auto", transitionEnd: { overflow: "visible" } });
    expect(m.animate.transition).toEqual({ duration: CARD.enter, ease: EASE_OUT });
    expect(m.exit).toMatchObject({ height: 0, overflow: "hidden", transition: { duration: CARD.exit, ease: EASE_IN } });
  });

  it("com movimento reduzido vira só fade, sem altura", () => {
    const m = collapse(CARD, true);
    for (const state of [m.initial, m.animate, m.exit]) expect(state).not.toHaveProperty("height");
    expect(m.initial).toEqual({ opacity: 0 });
    expect(m.exit).toMatchObject({ opacity: 0, transition: { duration: CARD.exit, ease: EASE_IN } });
  });

  it("sem DOM (matchMedia ausente) conta como movimento normal", () => {
    expect(collapse().initial).toHaveProperty("height", 0);
  });
});

describe("gapSides", () => {
  it("compensa em cima quando há um item antes", () => {
    expect(gapSides(12, true, true)).toEqual({ top: 12, bottom: 0 });
    expect(gapSides(12, true, false)).toEqual({ top: 12, bottom: 0 });
  });

  it("compensa embaixo quando é o primeiro e há um item depois", () => {
    expect(gapSides(16, false, true)).toEqual({ top: 0, bottom: 16 });
  });

  it("sozinho, ou sem gap, não compensa nada", () => {
    expect(gapSides(8, false, false)).toEqual({ top: 0, bottom: 0 });
    expect(gapSides(0, true, true)).toEqual({ top: 0, bottom: 0 });
    // "normal" do CSS vira NaN no parseFloat
    expect(gapSides(Number.NaN, true, false)).toEqual({ top: 0, bottom: 0 });
  });
});

describe("staggerNew", () => {
  it("primeira visita: escalona todos a partir de zero", () => {
    expect(staggerNew(["a", "b", "c"], new Set())).toEqual([0, 0.05, 0.1]);
  });

  it("os que já apareceram não animam, e os novos começam sem esperar por eles", () => {
    expect(staggerNew(["a", "b", "c"], new Set(["a", "b"]))).toEqual([null, null, 0]);
    expect(staggerNew(["x", "a", "y"], new Set(["a"]))).toEqual([0, null, 0.05]);
  });

  it("limita a espera da lista longa", () => {
    const ids = Array.from({ length: 20 }, (_, i) => String(i));
    const delays = staggerNew(ids, new Set(), 0.05, 6);
    expect(Math.max(...delays.map((d) => d ?? 0))).toBeCloseTo(0.3);
    expect(delays[19]).toBeCloseTo(0.3);
  });
});
