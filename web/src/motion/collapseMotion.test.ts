import { describe, expect, it } from "vitest";
import { collapseMotion, resizeTiming } from "./collapseMotion";

describe("altura da janela na troca de tela", () => {
  it("crescer leva mais que encolher", () => {
    expect(resizeTiming(300, 420, false)).toEqual({ duration: 0.22 });
    expect(resizeTiming(420, 300, false)).toEqual({ duration: 0.18 });
  });

  it("diferença de arredondamento ou movimento reduzido: troca de uma vez", () => {
    expect(resizeTiming(300, 301, false)).toBeNull();
    expect(resizeTiming(300, 300, false)).toBeNull();
    expect(resizeTiming(300, 420, true)).toBeNull();
  });

  it("sem medida (janela ainda sem tamanho): troca de uma vez", () => {
    expect(resizeTiming(0, 420, false)).toBeNull();
    expect(resizeTiming(Number.NaN, 420, false)).toBeNull();
  });
});

describe("entrada e saída de um bloco com altura", () => {
  it("fechado: altura, padding e o gap do pai somem juntos", () => {
    const m = collapseMotion({ gap: 14, padY: 16 });
    expect(m.initial).toMatchObject({ opacity: 0, height: 0, marginTop: -14, paddingTop: 0, paddingBottom: 0, overflow: "hidden" });
    expect(m.exit).toMatchObject({ opacity: 0, height: 0, marginTop: -14, paddingTop: 0, paddingBottom: 0, overflow: "hidden" });
    expect(m.animate).toMatchObject({ opacity: 1, height: "auto", marginTop: 0, paddingTop: 16, paddingBottom: 16 });
  });

  it("aberto: o corte só vale durante a animação", () => {
    const m = collapseMotion({ gap: 8 });
    expect(m.animate).not.toHaveProperty("overflow");
    expect(m.animate).toMatchObject({ transitionEnd: { overflow: "visible" } });
    expect(m.animate).not.toHaveProperty("paddingTop");
  });

  it("gap embaixo usa a margem de baixo", () => {
    const m = collapseMotion({ gap: 8, edge: "bottom" });
    expect(m.initial).toMatchObject({ marginBottom: -8 });
    expect(m.initial).not.toHaveProperty("marginTop");
  });

  it("margem própria (flex que quebra linha): vai de zero à margem", () => {
    const m = collapseMotion({ margin: 8 });
    expect(m.initial).toMatchObject({ marginTop: 0, height: 0 });
    expect(m.animate).toMatchObject({ marginTop: 8 });
    expect(m.exit).toMatchObject({ marginTop: 0 });
  });

  it("saída mais rápida que a entrada", () => {
    const m = collapseMotion();
    const enter = (m.animate as { transition: { duration: number } }).transition.duration;
    const exit = (m.exit as { transition: { duration: number } }).transition.duration;
    expect(exit).toBeLessThan(enter);
  });
});
