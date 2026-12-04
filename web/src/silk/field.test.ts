import { describe, expect, it } from "vitest";
import { createFieldGate, edgeOf, FIELD_SCALE, fieldSize, glassScale } from "./field";

// A seda é um campo suave em baixa resolução; o vidro compõe a cor por cima, numa resolução maior.
describe("escalas do campo e do vidro", () => {
  it("vidro a 0,6 px de CSS no toque e 1 no desktop; campo a 0,5", () => {
    expect(glassScale(true)).toBe(0.6);
    expect(glassScale(false)).toBe(1);
    expect(FIELD_SCALE).toBe(0.5);
  });

  it("borda com a mesma largura em px de CSS; a 0,5 dá os valores de hoje", () => {
    expect(edgeOf(0.5)).toEqual([1, 0.5]);
    expect(edgeOf(1)).toEqual([0.5, 0.25]);
    const [e, i] = edgeOf(0.6);
    expect(e).toBeCloseTo(0.8333, 4);
    expect(i).toBeCloseTo(0.4167, 4);
  });

  it("campo: metade da tela em px de CSS, no mínimo 1", () => {
    expect(fieldSize(393, 736)).toEqual([197, 368]);
    expect(fieldSize(0, 0)).toEqual([1, 1]);
  });
});

describe("portão do campo", () => {
  it("o campo só é refeito quando o tempo da seda ou o tamanho mudam", () => {
    const gate = createFieldGate();
    expect(gate.due(10, 393, 736)).toBe(true);
    expect(gate.due(10, 393, 736)).toBe(false);
    expect(gate.due(10.05, 393, 736)).toBe(true);
    expect(gate.due(10.05, 400, 736)).toBe(true);
    gate.reset();
    expect(gate.due(10.05, 400, 736)).toBe(true);
  });
});
