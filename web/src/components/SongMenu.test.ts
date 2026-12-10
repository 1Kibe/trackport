import { describe, expect, it } from "vitest";
import { menuSpot } from "./SongMenu";

describe("menu da música no desktop", () => {
  const view = { w: 1024, h: 700 };
  it("abre no ponto pedido quando cabe", () => {
    expect(menuSpot(100, 120, 5, view)).toEqual({ left: 100, top: 120 });
  });
  it("perto da borda direita ou de baixo, fica dentro da janela (260 px, itens de 38 px)", () => {
    const { left, top } = menuSpot(1020, 690, 5, view);
    expect(left + 260).toBeLessThanOrEqual(1024 - 8);
    expect(top + 44 + 5 * 38).toBeLessThanOrEqual(700 - 8);
  });
  it("numa janela menor que o menu, encosta no canto de cima e da esquerda", () => {
    expect(menuSpot(50, 50, 5, { w: 200, h: 150 })).toEqual({ left: 8, top: 8 });
  });
});
