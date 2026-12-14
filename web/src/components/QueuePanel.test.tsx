import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// No celular, o dedo no meio da linha pegava a música em vez de rolar a fila: com o arraste na linha toda, o
// motion escreve `touch-action: pan-x` no estilo dela, e o estilo da linha vence o `pan-y` do CSS.

const player = vi.hoisted(() => ({ queue: [] as unknown[], index: 0, move() {}, removeAt() {}, jumpTo() {} }));
vi.mock("../player", () => ({ usePlayer: () => player, coverUrl: (id: string) => `/api/library/cover/${id}` }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));

const { QueueList, ROW_MOTION_LIMIT } = await import("./QueuePanel");

const songs = (n: number, has_cover = false) =>
  Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(16, "0"), title: `Faixa ${i + 1}`, artist: "Banda Exemplo", duration: 180, has_cover }));
const html = () => renderToStaticMarkup(<QueueList root={{ current: null }} />);
const rows = (markup: string) => markup.match(/<li [^>]*data-key[^>]*>/g) ?? [];

beforeEach(() => {
  player.queue = songs(6);
  player.index = 1;
});

describe("fila: o dedo rola a lista", () => {
  it.each([
    ["curta", 6],
    ["longa", ROW_MOTION_LIMIT + 50],
  ])("fila %s: nenhuma linha trava a rolagem no próprio estilo", (_, n) => {
    player.queue = songs(n);
    const found = rows(html());
    expect(found.length).toBeGreaterThan(0);
    for (const row of found) expect(row).not.toContain("touch-action");
  });

  it("toda linha tem a alça, que é por onde o dedo arrasta", () => {
    const markup = html();
    expect(markup.match(/class="queue-grip/g)).toHaveLength(rows(markup).length);
  });

  it("a capa não vira arraste de imagem do navegador", () => {
    player.queue = songs(3, true);
    const covers = html().match(/<img [^>]*queue-cover[^>]*>/g) ?? [];
    expect(covers).toHaveLength(3);
    for (const img of covers) expect(img).toContain('draggable="false"');
  });
});
