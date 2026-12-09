import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderPhone } from "./phoneTest";
import { ToastCard } from "./ToastCard";

const found = { mode: "found", version: "1.2.3", url: null } as const;
const card = <ToastCard view={found} onUpdate={() => {}} onLater={() => {}} onRetry={() => {}} closable onClose={() => {}} />;

describe("aviso de versão nova", () => {
  it("celular: o aviso usa o vidro de CSS, sem painel do shader", () => {
    const html = renderPhone(card);
    expect(html).toContain("update-toast");
    expect(html).not.toMatch(/\bpane\b/);
  });
  it("desktop: sem painel (vidro do CSS, como hoje)", () => {
    const html = renderToStaticMarkup(card);
    expect(html).toContain("update-toast");
    expect(html).not.toMatch(/\bpane\b/);
  });
});
