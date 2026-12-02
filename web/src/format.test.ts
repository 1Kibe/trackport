import { describe, expect, it } from "vitest";
import { plural } from "./format";

describe("plural", () => {
  it("usa singular só para 1", () => {
    expect(plural(1, "música", "músicas")).toBe("1 música");
    expect(plural(0, "música", "músicas")).toBe("0 músicas");
    expect(plural(2, "música", "músicas")).toBe("2 músicas");
  });

  it("separa o milhar no formato brasileiro", () => {
    expect(plural(1284, "música", "músicas")).toBe("1.284 músicas");
    expect(plural(1000000, "música", "músicas")).toBe("1.000.000 músicas");
    expect(plural(999, "música", "músicas")).toBe("999 músicas");
  });
});
