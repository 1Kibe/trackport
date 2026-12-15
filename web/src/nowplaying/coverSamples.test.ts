import { describe, expect, it } from "vitest";
import { coverSamples } from "../players/cd/discStage";
import { CENTER_SAMPLE as PALETTE_CENTER, GROUP_SAMPLE as PALETTE_GROUP } from "../players/palette";
import { CENTER_SAMPLE, GROUP_SAMPLE } from "./coverSamples";

describe("amostras da capa", () => {
  it("as cores dos players leem amostras do tamanho que a página lê (56 e 64, como nos mockups)", () => {
    expect([GROUP_SAMPLE, CENTER_SAMPLE]).toEqual([56, 64]);
    expect([PALETTE_GROUP, PALETTE_CENTER]).toEqual([GROUP_SAMPLE, CENTER_SAMPLE]);
  });
  it("com as amostras da página, o player usa elas e não relê a textura", () => {
    const given = { groups: { data: new Uint8ClampedArray(56 * 56 * 4), width: 56 }, center: { data: new Uint8ClampedArray(64 * 64 * 4), width: 64 } };
    // um bitmap que quebraria se fosse desenhado: prova que ele nem é lido
    const bitmap = new Proxy({}, { get: () => { throw new Error("a textura foi lida"); } }) as unknown as ImageBitmap;
    expect(coverSamples(bitmap, given)).toBe(given);
  });
});
