import { describe, expect, it } from "vitest";
import { TOLERANCE_S, durationOff, originFile } from "./durationLook";

describe("duração que foge da origem", () => {
  it("a tolerância é a do servidor (identity.py)", () => {
    expect(TOLERANCE_S).toBe(5);
  });
  it("foge da origem acima de 5 s", () => {
    expect(durationOff(243, 258)).toBe(true);
    expect(durationOff(258, 243)).toBe(true);
    expect(durationOff(243, 248)).toBe(false);
    expect(durationOff(243, 0)).toBe(false);
    expect(durationOff(0, 258)).toBe(false);
  });
  it("linha origem e arquivo", () => {
    expect(originFile(243, 258)).toEqual({ origin: "Origem 4:03", file: "Arquivo 4:18" });
    expect(originFile(243, 0)).toEqual({ origin: "Origem 4:03", file: null });
  });
  it("origem desconhecida não vira 0:00", () => {
    expect(originFile(0, 258)).toEqual({ origin: "Origem desconhecida", file: "Arquivo 4:18" });
    expect(originFile(0, 0)).toEqual({ origin: "Origem desconhecida", file: null });
  });
});
