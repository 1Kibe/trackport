import { describe, expect, it } from "vitest";
import { slideValues } from "./useSlideSwap";

describe("slideValues", () => {
  it("próxima sai para a esquerda e volta pela direita", () => {
    expect(slideValues("next", { out: 280, inFrom: 120, unit: "px" })).toEqual({ exit: "translateX(-280px)", enter: "translateX(120px)" });
  });
  it("anterior sai para a direita e volta pela esquerda", () => {
    expect(slideValues("prev", { out: 280, inFrom: 120, unit: "px" })).toEqual({ exit: "translateX(280px)", enter: "translateX(-120px)" });
  });
  it("em porcentagem, para o CD", () => {
    expect(slideValues("next", { out: 120, inFrom: 120, unit: "%" })).toEqual({ exit: "translateX(-120%)", enter: "translateX(120%)" });
  });
});
