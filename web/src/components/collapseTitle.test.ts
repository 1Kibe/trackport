import { expect, it } from "vitest";
import { TOP_BAR_QUERY, collapsedFor, titleCollapsed } from "./collapseTitle";

it("encolhe depois de 56 px", () => {
  expect(titleCollapsed(55)).toBe(false);
  expect(titleCollapsed(56)).toBe(true);
  expect(titleCollapsed(-20)).toBe(false); // rolagem elÃ¡stica do iOS
});

it("a barra fina só vale no celular em pé (altura acima de 500 px)", () => {
  expect(TOP_BAR_QUERY).toBe("(max-width: 860px) and (min-height: 501px)");
  expect(collapsedFor(200, true)).toBe(true);
  expect(collapsedFor(200, false)).toBe(false); // celular deitado: sem barra, o título grande fica
});

it("a tela nova (outra aba) começa sem encolher: rolagem 0", () => {
  // o ViewFrame é por aba e parte de collapsedFor(0, ...): a rolagem da aba anterior não vale
  expect(collapsedFor(0, true)).toBe(false);
  expect(collapsedFor(0, false)).toBe(false);
});
