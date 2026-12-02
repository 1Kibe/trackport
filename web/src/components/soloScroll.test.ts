import { describe, expect, it } from "vitest";
import { listRoom, MIN_LIST } from "./soloScroll";

describe("card do download: uma barra só", () => {
  it("com altura para o resumo e 3 linhas, o card não rola (só a lista)", () => {
    // resumo de 143 px + bloco da lista que enche o card
    expect(listRoom(439, 439, 296).solo).toBe(false);
    expect(listRoom(143 + MIN_LIST, 143 + MIN_LIST, MIN_LIST).solo).toBe(false);
  });
  it("sem altura para 3 linhas, o card vira a única área que rola", () => {
    expect(listRoom(352, 1000, 858).solo).toBe(true); // lista inteira, 143 px de resumo
    expect(listRoom(143 + MIN_LIST - 1, 143 + MIN_LIST - 1, MIN_LIST - 1).solo).toBe(true);
  });
  it("a conta é a mesma com o bloco na altura natural ou comprimido", () => {
    expect(listRoom(352, 1000, 858).room).toBe(352 - 142);
  });
});
