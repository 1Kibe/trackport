import { beforeEach, describe, expect, it, vi } from "vitest";
import { fake2d } from "./fakeGl";
import { preparePlayer } from "./load";
import { forgetShapes, shapesKept } from "./three/geometry";

vi.stubGlobal("OffscreenCanvas", fake2d().OffscreenCanvas);

// O worker adianta as peças com o app parado, num renderer que não desenha: tem de montar sem placa e
// guardar as mesmas peças que a abertura vai pedir.
describe("preparo das peças, sem placa", () => {
  beforeEach(() => forgetShapes());
  const pause = async () => {};

  for (const stage of [{ kind: "cd-player" }, { kind: "tape", style: "auto", standing: false }] as const) {
    it(`${stage.kind}: monta e guarda; de novo, acha tudo guardado`, async () => {
      await preparePlayer(stage, pause);
      const kept = shapesKept();
      expect(kept).toBeGreaterThan(3);
      await preparePlayer(stage, pause);
      expect(shapesKept()).toBe(kept);
    });
  }

  it("o CD solto e o vinil não têm o que adiantar", async () => {
    await preparePlayer({ kind: "cd" }, pause);
    await preparePlayer({ kind: "vinyl" }, pause);
    expect(shapesKept()).toBe(0);
  });
});
