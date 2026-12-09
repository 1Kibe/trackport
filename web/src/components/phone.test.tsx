import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageHead } from "./PageHead";
import { glass } from "./phone";
import { renderPhone } from "./phoneTest";

describe("glass", () => {
  it("desktop: vidro do shader", () => expect(glass(false)).toBe("glass pane"));
  it("celular: sem cartão", () => expect(glass(true)).toBe(""));
  it("celular: cartão simples sem desfoque", () => expect(glass(true, "soft")).toBe("soft-card"));
});

it("PageHead no celular não é vidro", () => {
  expect(renderPhone(<PageHead title="Biblioteca" />)).not.toMatch(/\bpane\b/);
  expect(renderToStaticMarkup(<PageHead title="Biblioteca" />)).toMatch(/glass pane/);
});
