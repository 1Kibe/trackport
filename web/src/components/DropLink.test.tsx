import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DropLink, DropVeil } from "./DropLink";
import { usePasteField } from "./pasteField";

// o ambiente é `node`, sem DOM: os efeitos ficam guardados, para o teste ligar os ouvintes numa janela falsa
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => unknown) => void effects.push(effect),
}));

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

describe("o arraste sobre a janela", () => {
  afterEach(() => vi.unstubAllGlobals());

  const page = { tagName: "DIV", getAttribute: () => null };

  /** liga o DropLink numa janela falsa e devolve como disparar os eventos de arraste nela */
  function mount({ modal = false } = {}) {
    effects.length = 0;
    renderToStaticMarkup(<DropLink onLink={() => {}} />);
    const handlers: Record<string, (e: unknown) => void> = {};
    const setTimeout = vi.fn(() => 1);
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
      removeEventListener: () => {},
      setTimeout,
      clearTimeout: () => {},
    });
    vi.stubGlobal("document", { querySelector: () => (modal ? {} : null) });
    effects.forEach((effect) => effect());
    const drag = (type: string, target: object = page, defaultPrevented = false) => {
      const e = {
        target: { addEventListener: () => {}, ...target },
        defaultPrevented,
        preventDefault: vi.fn(),
        dataTransfer: { types: ["text/uri-list"], dropEffect: "link" },
      };
      handlers[type](e);
      return e;
    };
    return { drag, setTimeout };
  }

  it("aceita sem fixar o dropEffect (a origem de um link nem sempre permite copiar)", () => {
    const e = mount().drag("dragover");
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.dataTransfer.dropEffect).toBe("link");
  });

  it("com uma janela aberta, recusa e não mostra o véu", () => {
    const { drag, setTimeout } = mount({ modal: true });
    const e = drag("dragover");
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.dataTransfer.dropEffect).toBe("none");
    expect(setTimeout).not.toHaveBeenCalled();
  });

  it("o véu espera 400 ms por um novo dragover", () => {
    const { drag, setTimeout } = mount();
    drag("dragover");
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 400);
  });

  it("campo de texto fica com o navegador; só de leitura ou desligado, não", () => {
    const { drag } = mount();
    const field = { tagName: "INPUT", type: "text", readOnly: false, disabled: false };
    expect(drag("dragover", field).preventDefault).not.toHaveBeenCalled();
    expect(drag("dragover", { ...field, readOnly: true }).preventDefault).toHaveBeenCalled();
    expect(drag("dragover", { ...field, disabled: true }).preventDefault).toHaveBeenCalled();
  });

  it("o arraste de dentro da página é ignorado; um dragstart cancelado não conta", () => {
    const { drag } = mount();
    drag("dragstart", page, true);
    expect(drag("dragover").preventDefault).toHaveBeenCalled();
    drag("dragstart");
    expect(drag("dragover").preventDefault).not.toHaveBeenCalled();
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
