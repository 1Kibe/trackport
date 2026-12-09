import { expect, it } from "vitest";
import { titleCollapsed } from "./collapseTitle";

it("encolhe depois de 56 px", () => {
  expect(titleCollapsed(55)).toBe(false);
  expect(titleCollapsed(56)).toBe(true);
  expect(titleCollapsed(-20)).toBe(false); // rolagem elástica do iOS
});
