import { describe, expect, it } from "vitest";
import { effectiveTheme } from "./theme";

describe("effectiveTheme", () => {
  it("com o fundo conforme a música desligado vale a escolha da pessoa", () => {
    expect(effectiveTheme("light", "off")).toBe("light");
    expect(effectiveTheme("dark", "off")).toBe("dark");
  });
  it("ligado, a interface fica no visual escuro", () => {
    expect(effectiveTheme("light", "cover")).toBe("dark");
    expect(effectiveTheme("light", "palette")).toBe("dark");
    expect(effectiveTheme("dark", "cover")).toBe("dark");
  });
});
