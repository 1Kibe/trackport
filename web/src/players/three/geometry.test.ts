import { type BufferGeometry, Shape } from "three";
import { beforeEach, describe, expect, it } from "vitest";
import { ARC_TOL, arcSegments, circle, extrude, forgetShapes, lathe, rect } from "./geometry";

const tris = (g: BufferGeometry) => g.attributes.position.count / 3;

// Curvas com o mesmo número de pontos em qualquer tamanho viravam triângulos de fração de pixel (caros na GPU do celular).
describe("curvas pelo tamanho", () => {
  it("a corda fica a ARC_TOL do arco, e nunca passa do limite pedido", () => {
    for (const r of [0.25, 1, 2.4, 7.6, 22]) {
      const n = arcSegments(r, Math.PI * 2, 10_000);
      const sag = r * (1 - Math.cos(Math.PI / n));
      expect(sag).toBeLessThanOrEqual(ARC_TOL + 1e-12);
    }
    expect(arcSegments(22, Math.PI * 2, 96)).toBe(96);
  });

  it("um canto pequeno sai com bem menos triângulos que antes, um grande quase igual", () => {
    const small = extrude(rect(10, 10, 2.4), 0, 1, 0.1, { seg: 1, curve: 64 });
    // antes: 64 pontos por canto (128 por arco de elipse)
    expect(tris(small)).toBeLessThan(600);
    const big = extrude(circle(0, 0, 22, Shape), 0, 1, 0.1, { seg: 1, curve: 96 });
    expect(tris(big)).toBeGreaterThan(1000);
  });
});

// Refazer as contas das peças a cada abertura custava 0,4 a 0,7 s de CPU no celular.
describe("peças guardadas", () => {
  beforeEach(() => forgetShapes());

  it("a mesma medida devolve uma cópia igual, que pode mudar sem estragar a guardada", () => {
    const a = extrude(rect(6, 4, 1), -1, 1, 0.2, { seg: 2, curve: 12 });
    const b = extrude(rect(6, 4, 1), -1, 1, 0.2, { seg: 2, curve: 12 });
    expect(b).not.toBe(a);
    expect(Array.from(b.attributes.position.array)).toEqual(Array.from(a.attributes.position.array));
    expect(Array.from(b.attributes.normal.array)).toEqual(Array.from(a.attributes.normal.array));
    a.rotateZ(1);
    b.translate(5, 0, 0);
    const c = extrude(rect(6, 4, 1), -1, 1, 0.2, { seg: 2, curve: 12 });
    const fresh = (forgetShapes(), extrude(rect(6, 4, 1), -1, 1, 0.2, { seg: 2, curve: 12 }));
    expect(Array.from(c.attributes.position.array)).toEqual(Array.from(fresh.attributes.position.array));
  });

  it("medida diferente é outra peça", () => {
    const a = lathe([
      [1, 0],
      [1, 2],
      [3, 2],
      [3, 0],
    ]);
    const b = lathe([
      [1, 0],
      [1, 2.5],
      [3, 2.5],
      [3, 0],
    ]);
    expect(Array.from(b.attributes.position.array)).not.toEqual(Array.from(a.attributes.position.array));
  });
});
