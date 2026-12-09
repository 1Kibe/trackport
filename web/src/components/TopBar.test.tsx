import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TopBar } from "./TopBar";

describe("TopBar", () => {
  it("barra fina com voltar: botão com o destino no nome", () => {
    const html = renderToStaticMarkup(<TopBar title="Noites de Galeria" back={{ label: "Biblioteca", onClick: () => {} }} />);
    expect(html).toContain('aria-label="Voltar para Biblioteca"');
    expect(html).toContain("top-bar-btn");
  });
  it("sem voltar: lado esquerdo vazio", () => expect(renderToStaticMarkup(<TopBar title="Biblioteca" />)).not.toContain("Voltar"));
});
