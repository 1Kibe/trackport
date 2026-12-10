import { describe, expect, it } from "vitest";
import { currentOpacity } from "./chromeFade";
import src from "./chromeFade.ts?raw";

const el = (opacity: string) => ({ style: { opacity } as CSSStyleDeclaration });
const anim = (progress: number | null, from: number, to: number, playState: AnimationPlayState = "running") =>
  ({
    playState,
    effect: { getComputedTiming: () => ({ progress }), getKeyframes: () => [{ opacity: String(from) }, { opacity: String(to) }] },
  }) as unknown as Animation;

describe("currentOpacity", () => {
  it("sem fade: o estilo inline ou 1", () => {
    expect(currentOpacity(el(""))).toBe(1);
    expect(currentOpacity(el("0"))).toBe(0);
    expect(currentOpacity(el("0.4"))).toBe(0.4);
  });
  it("no meio de um fade: o ponto dele (o inline já é o fim)", () => {
    expect(currentOpacity(el("0"), anim(0.25, 1, 0))).toBe(0.75);
    expect(currentOpacity(el("1"), anim(0.5, 0.2, 1))).toBeCloseTo(0.6);
  });
  it("fade acabado ou sem progresso: o inline", () => {
    expect(currentOpacity(el("0"), anim(1, 1, 0, "finished"))).toBe(0);
    expect(currentOpacity(el(""), anim(null, 1, 0))).toBe(1);
  });
  it("não pede o estilo calculado (forçava recalcular a página ao abrir e fechar o Tocando agora)", () => {
    expect(src).not.toMatch(/getComputedStyle\(/);
  });
});
