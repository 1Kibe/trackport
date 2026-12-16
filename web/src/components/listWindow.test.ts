import { describe, expect, it } from "vitest";
import { listWindow, rowAt } from "./listWindow";

const base = { count: 1000, pitch: 60, offset: 200, viewHeight: 600, overscan: 24, step: 12 };

describe("listWindow", () => {
  it("no topo desenha as linhas à vista mais a reserva, em degraus", () => {
    const w = listWindow({ ...base, viewTop: 0 });
    expect(w.start).toBe(0);
    // à vista até a linha 7 (600 - 200 = 400 px = 6,7 linhas) + 24 de reserva, arredondado para 12
    expect(w.end).toBe(36);
  });

  it("no meio cobre a área à vista com reserva dos dois lados", () => {
    const viewTop = 200 + 500 * 60; // linha 500 no topo
    const w = listWindow({ ...base, viewTop });
    expect(w.start).toBeLessThanOrEqual(500 - 24);
    expect(w.end).toBeGreaterThanOrEqual(510 + 24);
    expect(w.start % 12).toBe(0);
    expect(w.end % 12).toBe(0);
  });

  it("rolar um pouco não muda a janela (degraus)", () => {
    const a = listWindow({ ...base, viewTop: 200 + 500 * 60 });
    const b = listWindow({ ...base, viewTop: 200 + 500 * 60 + 90 });
    expect(b).toEqual(a);
  });

  it("no fim não passa do total e mantém ao menos um degrau", () => {
    const w = listWindow({ ...base, viewTop: 200 + 990 * 60 });
    expect(w.end).toBe(1000);
    expect(w.end - w.start).toBeGreaterThanOrEqual(12);
    const past = listWindow({ ...base, viewTop: 10_000_000 });
    expect(past.end).toBe(1000);
    expect(past.start).toBe(1000 - 12);
  });

  it("lista vazia ou sem medida desenha o primeiro degrau", () => {
    expect(listWindow({ ...base, count: 0, viewTop: 0 })).toEqual({ start: 0, end: 0 });
    expect(listWindow({ ...base, pitch: 0, viewTop: 0 })).toEqual({ start: 0, end: 12 });
  });
});

describe("rowAt", () => {
  it("acha a linha na altura e prende nas pontas", () => {
    const o = { count: 100, pitch: 60, offset: 200 };
    expect(rowAt(200, o)).toBe(0);
    expect(rowAt(200 + 60 * 42 + 59, o)).toBe(42);
    expect(rowAt(0, o)).toBe(0);
    expect(rowAt(1e9, o)).toBe(99);
    expect(rowAt(0, { ...o, count: 0 })).toBe(-1);
  });
});
