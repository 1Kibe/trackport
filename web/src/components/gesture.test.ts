import { describe, expect, it } from "vitest";
import { axisOf, createVelocity, fromEdge, releaseDecision, rubberBand } from "./gesture";

describe("gesture", () => {
  it("axisOf: só decide depois de 8 px, pelo maior deslocamento", () => {
    expect(axisOf(5, 5)).toBeNull();
    expect(axisOf(9, 3)).toBe("x");
    expect(axisOf(-2, -12)).toBe("y");
  });
  it("releaseDecision: distância ou velocidade no sentido do sinal da regra", () => {
    const sheet = { axis: "y", distance: 90, velocity: 0.5 } as const;
    expect(releaseDecision({ axis: "y", dx: 0, dy: 91, vx: 0, vy: 0 }, sheet)).toBe("commit");
    expect(releaseDecision({ axis: "y", dx: 0, dy: 20, vx: 0, vy: 0.6 }, sheet)).toBe("commit");
    expect(releaseDecision({ axis: "y", dx: 0, dy: 89, vx: 0, vy: 0.4 }, sheet)).toBe("cancel");
    expect(releaseDecision({ axis: "y", dx: 0, dy: -200, vx: 0, vy: -2 }, sheet)).toBe("cancel"); // para cima não fecha
    expect(releaseDecision({ axis: "x", dx: 0, dy: 200, vx: 0, vy: 2 }, sheet)).toBe("cancel"); // outro eixo
    const up = { axis: "y", distance: -36, velocity: -0.4 } as const;
    expect(releaseDecision({ axis: "y", dx: 0, dy: -37, vx: 0, vy: 0 }, up)).toBe("commit");
    const side = { axis: "x", distance: 70, velocity: 0.5, both: true } as const;
    expect(releaseDecision({ axis: "x", dx: -71, dy: 0, vx: 0, vy: 0 }, side)).toBe("commit");
    expect(releaseDecision({ axis: "x", dx: 10, dy: 0, vx: -0.6, vy: 0 }, side)).toBe("commit");
  });
  it("rubberBand: igual até o limite, depois 0,25 do que passa", () => {
    expect(rubberBand(100, 156)).toBe(100);
    expect(rubberBand(256, 156)).toBe(181);
  });
  it("fromEdge: os primeiros 24 px da esquerda", () => {
    expect(fromEdge(23)).toBe(true);
    expect(fromEdge(24)).toBe(false);
  });
  it("createVelocity: px/ms dos últimos ~100 ms, ignora amostras velhas", () => {
    const v = createVelocity();
    v.add(0, 0, 0); v.add(0, 50, 400); v.add(0, 100, 450); v.add(0, 150, 500);
    expect(v.get().vy).toBeCloseTo(1, 1);
    expect(v.get().vx).toBe(0);
  });
});
