import { describe, expect, it } from "vitest";
import { CSS_EASE_IN, CSS_EASE_OUT } from "../motion/tokens";
import { MINI_IN_MS, MINI_OUT_MS, miniFrames, progressScale } from "./miniLogic";

describe("miniFrames", () => {
  it("entra com fade e escala, curva de entrada e tempo de janela", () => {
    const f = miniFrames("in", false);
    expect(f.keyframes).toEqual([
      { opacity: 0, transform: "scale(0.96)" },
      { opacity: 1, transform: "none" },
    ]);
    expect(f.options).toEqual({ duration: MINI_IN_MS, easing: CSS_EASE_OUT });
  });

  it("sai mais rápido, com a curva de saída, e fica no fim até sair da tela", () => {
    const f = miniFrames("out", false);
    expect(f.keyframes).toEqual([{ opacity: 0, transform: "scale(0.97)" }]);
    expect(f.options).toEqual({ duration: MINI_OUT_MS, easing: CSS_EASE_IN, fill: "forwards" });
    expect(MINI_OUT_MS).toBeLessThan(MINI_IN_MS);
  });

  it("tempos dentro da faixa de janela: 0,18 a 0,22 s na entrada e 0,12 a 0,16 s na saída", () => {
    expect(MINI_IN_MS).toBeGreaterThanOrEqual(180);
    expect(MINI_IN_MS).toBeLessThanOrEqual(220);
    expect(MINI_OUT_MS).toBeGreaterThanOrEqual(120);
    expect(MINI_OUT_MS).toBeLessThanOrEqual(160);
  });

  it("com movimento reduzido, nada de escala: só o fade, nos mesmos tempos", () => {
    const enter = miniFrames("in", true);
    const leave = miniFrames("out", true);
    expect(enter.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(leave.keyframes).toEqual([{ opacity: 0 }]);
    for (const k of [...enter.keyframes, ...leave.keyframes]) expect(k).not.toHaveProperty("transform");
    expect(enter.options.duration).toBe(MINI_IN_MS);
    expect(leave.options.duration).toBe(MINI_OUT_MS);
  });

  it("a saída parte de onde estiver: sem quadro inicial", () => {
    expect(miniFrames("out", false).keyframes).toHaveLength(1);
  });
});

describe("progressScale", () => {
  it("é a fração tocada", () => {
    expect(progressScale(30, 120)).toBe(0.25);
    expect(progressScale(0, 120)).toBe(0);
    expect(progressScale(120, 120)).toBe(1);
  });

  it("fica entre 0 e 1", () => {
    expect(progressScale(130, 120)).toBe(1);
    expect(progressScale(-2, 120)).toBe(0);
  });

  it("sem duração (ainda carregando) ou com tempo inválido, fica vazia", () => {
    expect(progressScale(10, 0)).toBe(0);
    expect(progressScale(10, NaN)).toBe(0);
    expect(progressScale(NaN, 120)).toBe(0);
    expect(progressScale(10, Infinity)).toBe(0);
  });
});
