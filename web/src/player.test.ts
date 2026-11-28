import { describe, expect, it } from "vitest";
import { normalizeGain } from "./audio/engine";
import { nextIndex, shuffled } from "./player";

describe("fila", () => {
  it("avança até o fim e para, ou volta ao começo com repetir tudo", () => {
    expect(nextIndex(0, 3, "off")).toBe(1);
    expect(nextIndex(2, 3, "off")).toBe(-1);
    expect(nextIndex(2, 3, "all")).toBe(0);
    expect(nextIndex(2, 3, "one")).toBe(-1); // repetir uma é tratado no fim da música
    expect(nextIndex(-1, 0, "all")).toBe(-1);
  });

  it("embaralha sem perder nem repetir itens", () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffled(items);
    expect(out).toHaveLength(50);
    expect([...out].sort((a, b) => a - b)).toEqual(items);
    expect(items[0]).toBe(0); // o original fica igual
  });
});

describe("volume igualado", () => {
  it("usa o ganho do ReplayGain sem passar do pico", () => {
    expect(normalizeGain(null, null)).toBe(1);
    expect(normalizeGain(-6, 1)).toBeCloseTo(0.501, 2);
    expect(normalizeGain(6, 0.9)).toBeCloseTo(1 / 0.9, 3); // subir 6 dB distorceria: para no pico
    expect(normalizeGain(20, null)).toBeCloseTo(10 ** (9 / 20), 3); // no máximo +9 dB
  });
});
