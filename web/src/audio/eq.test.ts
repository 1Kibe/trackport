import { describe, expect, it } from "vitest";
import { EQ_BANDS, bezierY, curveSegments, eqKeyAction, formatDb, normalizeEq } from "./eq";
import { EQ_PRESETS } from "../player";

describe("equalizador: migração das configurações", () => {
  it("converte { bass, mid, treble } em 6 faixas", () => {
    expect(normalizeEq({ bass: 4, mid: -2, treble: 3 })).toEqual([4, 4, -2, -2, 3, 3]);
  });

  it("limita a ±12 dB", () => {
    expect(normalizeEq({ bass: 30, mid: -40, treble: 12 })).toEqual([12, 12, -12, -12, 12, 12]);
    expect(normalizeEq([20, -20, 0, 1, 2, 3])).toEqual([12, -12, 0, 1, 2, 3]);
  });

  it("formatos inválidos viram plano", () => {
    const flat = [0, 0, 0, 0, 0, 0];
    expect(normalizeEq(undefined)).toEqual(flat);
    expect(normalizeEq(null)).toEqual(flat);
    expect(normalizeEq("x")).toEqual(flat);
    expect(normalizeEq({ bass: 1, mid: 2 })).toEqual(flat);
    expect(normalizeEq({ bass: "1", mid: 2, treble: 3 })).toEqual(flat);
    expect(normalizeEq([1, 2, 3])).toEqual(flat);
    expect(normalizeEq([1, 2, 3, 4, 5, Number.NaN])).toEqual(flat);
  });

  it("os modos têm 6 faixas dentro de ±12", () => {
    for (const preset of Object.values(EQ_PRESETS)) {
      expect(preset.eq).toHaveLength(EQ_BANDS.length);
      for (const g of preset.eq) expect(Math.abs(g)).toBeLessThanOrEqual(12);
    }
  });
});

describe("equalizador: curva", () => {
  it("nunca passa dos pontos vizinhos", () => {
    const ys = [3, 10, -6, -6, 12, -12];
    const pts = ys.map((y, i) => ({ x: i * 100, y }));
    const segs = curveSegments(pts);
    expect(segs).toHaveLength(5);
    segs.forEach((s, i) => {
      const lo = Math.min(ys[i], ys[i + 1]) - 1e-9;
      const hi = Math.max(ys[i], ys[i + 1]) + 1e-9;
      for (let t = 0; t <= 1; t += 0.05) {
        const y = bezierY(s, t);
        expect(y).toBeGreaterThanOrEqual(lo);
        expect(y).toBeLessThanOrEqual(hi);
      }
    });
  });
});

describe("equalizador: teclado e texto", () => {
  it("setas, página, Home e End", () => {
    expect(eqKeyAction("ArrowUp", 0)).toBe(1);
    expect(eqKeyAction("ArrowRight", 0)).toBe(1);
    expect(eqKeyAction("ArrowDown", 0)).toBe(-1);
    expect(eqKeyAction("ArrowLeft", 0)).toBe(-1);
    expect(eqKeyAction("PageUp", 0)).toBe(3);
    expect(eqKeyAction("PageDown", 0)).toBe(-3);
    expect(eqKeyAction("Home", 5)).toBe(-12);
    expect(eqKeyAction("End", 5)).toBe(12);
  });

  it("não passa dos limites e ignora outras teclas", () => {
    expect(eqKeyAction("ArrowUp", 12)).toBe(12);
    expect(eqKeyAction("PageDown", -11)).toBe(-12);
    expect(eqKeyAction("a", 0)).toBeNull();
  });

  it("formata o dB com o sinal de menos de verdade", () => {
    expect(formatDb(4)).toBe("+4 dB");
    expect(formatDb(0)).toBe("0 dB");
    expect(formatDb(-3)).toBe("−3 dB");
    expect(formatDb(2.5)).toBe("+2,5 dB");
  });
});
