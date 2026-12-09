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
  it("modo installing: gira o ícone e avisa que o app reabre sozinho", () => {
    const html = renderToStaticMarkup(<ToastCard view={{ mode: "installing", version: "1.2.3" }} onUpdate={() => {}} onLater={() => {}} onRetry={() => {}} closable={false} onClose={() => {}} />);
    expect(html).toContain("Instalando 1.2.3");
    expect(html).toContain("spin");
  });
  it("closable: só com ele há o botão Fechar", () => {
    const on = renderToStaticMarkup(card);
    const off = renderToStaticMarkup(<ToastCard view={found} onUpdate={() => {}} onLater={() => {}} onRetry={() => {}} closable={false} onClose={() => {}} />);
    expect(on).toContain('aria-label="Fechar"');
    expect(off).not.toContain('aria-label="Fechar"');
  });
  it("desktop: sem painel (vidro do CSS, como hoje)", () => {
    const html = renderToStaticMarkup(card);
    expect(html).toContain("update-toast");
    expect(html).not.toMatch(/\bpane\b/);
  });
});
