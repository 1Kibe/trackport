import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import librarySource from "../views/Library.tsx?raw";
import { PageHead } from "./PageHead";

const noop = () => undefined;

it("contagem no chip: o número vem depois do nome, sem o '·'", () => {
  const html = renderToStaticMarkup(
    <PageHead
      title="Biblioteca"
      row={{
        selected: "todas",
        fixed: [{ id: "todas", label: "Todas", count: 8 }],
        menu: [{ id: "todas", label: "Todas", count: 8 }, { id: "playlists", label: "Playlists", count: 3 }],
        label: "Filtrar",
        ariaLabel: "Filtrar a biblioteca",
        onPick: noop,
      }}
    />,
  );
  expect(html).toMatch(/Todas(<!-- -->)? <span class="chip-count num">8<\/span>/);
  expect(html).not.toContain("·");
});

it("a Biblioteca passa a contagem à parte, não no texto do chip", () => {
  expect(librarySource).not.toMatch(/label: `[^`]*· \$\{/);
});
