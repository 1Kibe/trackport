import { describe, expect, it } from "vitest";
import { scrollForThumb, thumbGeometry } from "./ViewScrollbar";

describe("a cápsula da barra da área", () => {
  it("tem o tamanho da parte à vista, com um mínimo", () => {
    const g = thumbGeometry({ track: 600, client: 600, scroll: 1200, top: 0, min: 40 });
    expect(g.size).toBe(300);
    expect(g.max).toBe(600);
    expect(g.at).toBe(0);
    // lista enorme: a cápsula não some
    expect(thumbGeometry({ track: 600, client: 600, scroll: 600_000, top: 0, min: 40 }).size).toBe(40);
  });

  it("anda junto com a rolagem e chega ao fim da pista", () => {
    const meio = thumbGeometry({ track: 600, client: 600, scroll: 1200, top: 300, min: 40 });
    expect(meio.at).toBe(150);
    const fim = thumbGeometry({ track: 600, client: 600, scroll: 1200, top: 600, min: 40 });
    expect(fim.at + fim.size).toBe(600);
  });

  it("arrastar até um ponto rola a área até a parte certa, presa nas pontas", () => {
    const { room, max } = thumbGeometry({ track: 600, client: 600, scroll: 6000, top: 0, min: 40 });
    expect(scrollForThumb(0, room, max)).toBe(0);
    expect(scrollForThumb(room, room, max)).toBe(max);
    expect(scrollForThumb(room / 2, room, max)).toBeCloseTo(max / 2);
    expect(scrollForThumb(-50, room, max)).toBe(0);
    expect(scrollForThumb(room + 50, room, max)).toBe(max);
    expect(scrollForThumb(10, 0, max)).toBe(0);
  });
});
