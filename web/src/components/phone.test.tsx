import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PasteForm } from "./PasteForm";
import { PageHead } from "./PageHead";
import { glass } from "./phone";
import { renderPhone } from "./phoneTest";

describe("glass", () => {
  it("desktop: sem cartão (o vidro é o do próprio painel)", () => expect(glass(false)).toBe(""));
  it("desktop: cartão simples em tinta", () => expect(glass(false, "soft")).toBe("soft-card"));
  it("celular: sem cartão", () => expect(glass(true)).toBe(""));
  it("celular: cartão simples sem desfoque", () => expect(glass(true, "soft")).toBe("soft-card"));
});

it("PageHead não é vidro, nem no celular nem no desktop", () => {
  expect(renderPhone(<PageHead title="Biblioteca" />)).not.toMatch(/\bpane\b/);
  expect(renderToStaticMarkup(<PageHead title="Biblioteca" />)).not.toMatch(/\b(pane|glass)\b/);
});

it("superfície soft: soft-card, sem vidro nem pane", () => {
  const node = <PasteForm update={{} as never} fieldRef={{ current: null }} />;
  const html = renderPhone(node);
  expect(html).toMatch(/link-field soft-card multi/);
  expect(html).not.toMatch(/link-field[^"]*(pane|glass)/);
  expect(renderToStaticMarkup(node)).toMatch(/link-field soft-card multi/);
});
