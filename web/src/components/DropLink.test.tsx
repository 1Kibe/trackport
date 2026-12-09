import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DropLink, DropVeil } from "./DropLink";
import { usePasteField } from "./pasteField";

const track = (n: number) => `https://open.spotify.com/track/${String(n).padStart(22, "0")}`;

describe("véu de soltar", () => {
  it("diz o que soltar", () => {
    const html = renderToStaticMarkup(<DropVeil />);
    expect(html).toContain("Solte para baixar");
    expect(html).toContain("Link do Spotify, Deezer ou YouTube Music, ou uma lista de músicas");
  });

  it("sem arraste, não há véu", () => {
    expect(renderToStaticMarkup(<DropLink onLink={() => {}} />)).toBe("");
  });
});

describe("submit(valor): o texto solto segue o caminho de quem colou", () => {
  /** o campo como acabou de montar, vazio: o que vale é o valor passado */
  function emptyField() {
    const update = { busy: "", error: "", clearError: vi.fn(), run: vi.fn(async () => true), openList: vi.fn() };
    let field!: ReturnType<typeof usePasteField>;
    function Probe() {
      field = usePasteField(update as unknown as Parameters<typeof usePasteField>[0]);
      return null;
    }
    renderToStaticMarkup(<Probe />);
    return { field, update };
  }

  it("um link confere a playlist", async () => {
    const { field, update } = emptyField();
    await field.submit(track(1));
    expect(update.run).toHaveBeenCalledWith({ link: track(1) });
    expect(update.openList).not.toHaveBeenCalled();
  });

  it("a lista abre a confirmação com o mesmo texto", async () => {
    const { field, update } = emptyField();
    const list = `${track(1)}\n${track(2)}`;
    await field.submit(list);
    expect(update.openList).toHaveBeenCalledWith({ text: list });
    expect(update.run).not.toHaveBeenCalled();
  });
});
