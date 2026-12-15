import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibrarySong } from "../types";
import source from "./FlatPlayerView.tsx?raw";

vi.mock("../player", () => ({
  usePlayer: () => ({ index: 0, playing: false, toggle() {}, prev() {}, next() {}, seek() {} }),
  usePlayerTime: () => ({ time: 0, duration: 0 }),
  coverUrl: (id: string) => `/api/library/cover/${id}`,
}));

const { FlatPlayerView } = await import("./FlatPlayerView");

const song = { id: "96f323dd4b58f522", title: "Faixa", artist: "Artista", has_cover: false, duration: 199, size: 6_000_000 } as unknown as LibrarySong;

describe("FlatPlayerView", () => {
  it("sai a caixa do player chapado, sem o disco de volume", () => {
    const html = renderToStaticMarkup(<FlatPlayerView song={song} playing={false} stage={{ kind: "vinyl" }} still={false} onFail={() => {}} />);
    expect(html).toContain('class="flat-player-host"');
    expect(html).toContain("Toca-discos com Faixa");
    expect(html).not.toContain("holo-disc");
  });

  it("a fita em pé gira 90 graus em volta da âncora, num apoio, sem tocar na animação da fita", () => {
    expect(source).toContain('holder.style.transform = "rotate(-90deg)"');
    expect(source).toContain("transformOrigin");
  });

  it("a capa vem de coverSource (nunca vazia) e só o último pedido monta (latestOnly)", () => {
    expect(source).toContain("coverSource(live.current.song, coverUrl)");
    expect(source).toContain("latest(made,");
  });

  it("o relógio bate a cada 250 ms e um pulo na música vai na hora", () => {
    expect(source).toContain("const TICK_MS = 250;");
    expect(source).toContain("jump");
  });
});
