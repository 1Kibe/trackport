import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import librarySource from "../views/Library.tsx?raw";
import { PageHead } from "./PageHead";
import { renderPhone } from "./phoneTest";
import { TopBar } from "./TopBar";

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

it("andamento em texto fica fora do nome: as reticências de um nome longo não o cortam", () => {
  const fixed = { id: "a", label: "Noites de Galeria para ouvir de madrugada", count: "12/40" };
  const extra = { id: "b", label: "Outra playlist de nome bem comprido", count: "3/9" };
  const html = renderToStaticMarkup(
    <PageHead title="Downloads" row={{ selected: "b", fixed: [fixed], menu: [fixed, extra], label: "Mais", ariaLabel: "Escolher o download", onPick: noop }} />,
  );
  // no atalho e no seletor "Mais", a contagem é irmã do nome, não parte dele
  expect(html).toContain('<span class="chip-text">Noites de Galeria para ouvir de madrugada</span><span class="chip-count num">12/40</span>');
  expect(html).toContain('<span class="chip-text">Outra playlist de nome bem comprido</span><span class="chip-count num">3/9</span>');
});

it("a Biblioteca passa a contagem à parte, não no texto do chip", () => {
  expect(librarySource).not.toMatch(/label: `[^`]*· \$\{/);
});

const search = (value: string) => ({ value, onChange: noop, placeholder: "Buscar" });

it("celular: lupa no lugar do campo; campo só com a busca aberta", () => {
  const html = renderPhone(<PageHead title="Biblioteca" search={search("")} />);
  expect(html).toContain('aria-label="Buscar"');
  expect(html).not.toContain("<input");
});

it("busca com texto continua aberta (não esconde um filtro ativo)", () => {
  expect(renderPhone(<PageHead title="Biblioteca" search={search("noite")} />)).toContain("<input");
});

it("desktop: o campo de busca fica sempre à vista, sem lupa", () => {
  const html = renderToStaticMarkup(<PageHead title="Biblioteca" search={search("")} />);
  expect(html).toContain("<input");
  expect(html).not.toContain('aria-label="Buscar"');
});

it("barra fina: título numa linha e a lupa só quando há busca", () => {
  const withSearch = renderPhone(<TopBar title="Biblioteca" onSearch={noop} />);
  expect(withSearch).toContain('class="top-bar-title"');
  expect(withSearch).toContain("Biblioteca");
  expect(withSearch).toContain('aria-label="Buscar"');
  expect(renderPhone(<TopBar title="Downloads" />)).not.toContain("<button");
});

it("celular: a linha de baixo (below) aparece depois do título; no desktop não", () => {
  const below = <div className="head-sub">8 músicas</div>;
  expect(renderPhone(<PageHead title="Biblioteca" below={below} />)).toContain("head-sub");
  expect(renderToStaticMarkup(<PageHead title="Biblioteca" below={below} />)).not.toContain("head-sub");
});

it("celular: a lupa vem antes do menu ⋯", () => {
  const html = renderPhone(<PageHead title="Biblioteca" search={search("")} extraActions={<i className="mais" />} />);
  expect(html.indexOf('aria-label="Buscar"')).toBeLessThan(html.indexOf('class="mais"'));
});

it("barra fina à mostra: o voltar grande sai da árvore de acessibilidade e do foco", async () => {
  const { ScrollContext } = await import("./collapseTitle");
  const back = { label: "Biblioteca", onClick: noop };
  const at = (collapsed: boolean) =>
    renderPhone(
      <ScrollContext.Provider value={{ collapsed, toTop: noop, present: true }}>
        <PageHead title="Playlist" back={back} />
      </ScrollContext.Provider>,
    );
  const button = (html: string) => html.match(/<button[^>]*class="head-back"[^>]*>/)![0];
  expect(button(at(true))).toContain('aria-hidden="true"');
  expect(button(at(true))).toContain('tabindex="-1"');
  expect(button(at(false))).not.toContain("aria-hidden");
  expect(button(at(false))).not.toContain("tabindex");
});
