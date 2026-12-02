import { describe, expect, it } from "vitest";
import { queueWindow, spliceWindow } from "./queueWindow";

const base = { row: 56, gap: 4, overscan: 2 };

describe("fila: janela de linhas desenhadas", () => {
  it("no topo desenha as linhas à vista mais a folga de baixo, sem espaço em cima", () => {
    const w = queueWindow({ ...base, count: 2000, scrollTop: 0, viewport: 600 });
    expect(w.start).toBe(0);
    expect(w.end).toBe(10 + 2); // 600 / 60 = 10 linhas à vista
    expect(w.before).toBe(0);
    expect(w.after).toBe((2000 - 12) * 60 - 4);
  });

  it("no meio, a folga vale dos dois lados e os espaços mantêm a altura total", () => {
    const w = queueWindow({ ...base, count: 2000, scrollTop: 6000, viewport: 600 });
    expect(w.start).toBe(100 - 2);
    expect(w.end).toBe(110 + 2);
    const rows = w.end - w.start;
    // espaço + linhas + espaço (cada vão de 4px entre filhos) = altura de 2000 linhas
    const total = w.before + 4 + rows * 56 + (rows - 1) * 4 + 4 + w.after;
    expect(total).toBe(2000 * 56 + 1999 * 4);
  });

  it("no fim não passa da última linha e não deixa espaço embaixo", () => {
    const w = queueWindow({ ...base, count: 2000, scrollTop: 2000 * 60 - 600, viewport: 600 });
    expect(w.end).toBe(2000);
    expect(w.after).toBe(0);
  });

  it("rolagem além do fim (depois de tirar músicas) ainda desenha as últimas linhas", () => {
    const w = queueWindow({ ...base, count: 50, scrollTop: 99999, viewport: 600 });
    expect(w.end).toBe(50);
    expect(w.start).toBeLessThan(50);
  });

  it("fila vazia ou viewport zerado não quebra", () => {
    expect(queueWindow({ ...base, count: 0, scrollTop: 0, viewport: 0 })).toEqual({ start: 0, end: 0, before: 0, after: 0 });
    const w = queueWindow({ ...base, count: 10, scrollTop: 0, viewport: 0 });
    expect(w.end).toBeGreaterThan(w.start);
  });
});

describe("fila: ordem completa a partir das linhas desenhadas", () => {
  it("troca só o trecho desenhado", () => {
    expect(spliceWindow(["a", "b", "c", "d", "e"], 1, 4, ["d", "b", "c"])).toEqual(["a", "d", "b", "c", "e"]);
  });
});
