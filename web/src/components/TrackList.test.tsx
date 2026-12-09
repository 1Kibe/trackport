import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TrackState, TrackStatus } from "../types";
import { TrackRow } from "./TrackList";

const track = (status: TrackStatus, over: Partial<TrackState> = {}): TrackState => ({
  index: 0,
  title: "TEKU-ISING",
  artist: "TV-FM",
  album: "",
  duration: 173,
  cover_url: "",
  status,
  progress: 0,
  speed: null,
  error: "",
  file: "",
  review_id: "",
  ...over,
});

const noop = () => undefined;
const row = (t: TrackState, onChoose?: (i: number, el: HTMLElement) => void) =>
  renderToStaticMarkup(<TrackRow track={t} onPlay={noop} onChoose={onChoose} />);

describe("Downloads: Escolher o áudio", () => {
  it("aparece na faixa não encontrada", () => {
    const html = row(track("not_found"), noop);
    expect(html).toContain("Não encontrada");
    expect(html).toContain("Escolher o áudio");
    expect(html).toContain('aria-label="Escolher o áudio de TEKU-ISING"');
  });

  it("não aparece nas outras faixas", () => {
    for (const status of ["done", "skipped", "review", "failed", "cancelled", "queued"] as const) {
      expect(row(track(status), noop), status).not.toContain("Escolher o áudio");
    }
  });

  it("sem quem trate o clique, não aparece", () => {
    expect(row(track("not_found"))).not.toContain("Escolher o áudio");
  });

  it("a linha do áudio diz quando veio do SoundCloud", () => {
    const audio = {
      service: "soundcloud" as const,
      video_id: "tv-fm/teku-ising-shirako-takamoto-tributo",
      url: "https://soundcloud.com/tv-fm/teku-ising-shirako-takamoto-tributo",
      title: "TEKU-ISING",
      channel: "TV-FM",
      artist_channel: true,
      chosen: false,
    };
    expect(row(track("done", { audio }))).toContain("Áudio: SoundCloud · TV-FM");
  });
});

describe("linha de Downloads: capa no lugar do número", () => {
  it("a capa fica em track-cover e não há coluna de número", () => {
    const html = row(track("queued"));
    expect(html).toContain('class="track-cover"');
    expect(html).not.toContain("track-n");
  });

  it("faixa pronta: o botão de tocar cobre a capa, com o mesmo nome", () => {
    const html = renderToStaticMarkup(<TrackRow track={track("done")} playAt={0} onPlay={noop} />);
    expect(html).toMatch(/class="track-cover"[^]*<button[^>]*class="track-play cover-play"[^>]*aria-label="Tocar TEKU-ISING"/);
  });

  it("a faixa que toca: barras sobre a capa; pausada, paradas", () => {
    const tocando = renderToStaticMarkup(<TrackRow track={track("done")} playAt={0} onPlay={noop} current />);
    expect(tocando).toMatch(/class="track-cover is-current"[^]*class="eq"[^]*<i><\/i><i><\/i><i><\/i>/);
    const pausada = renderToStaticMarkup(<TrackRow track={track("done")} playAt={0} onPlay={noop} current paused />);
    expect(pausada).toContain('class="track-cover is-current is-paused"');
  });

  it("os estados continuam: baixando com barra, não encontrada com Escolher o áudio, na fila", () => {
    const baixando = row(track("downloading", { progress: 0.4 }));
    expect(baixando).toContain('class="bar"');
    expect(baixando).toContain("Baixando 40%");
    expect(row(track("not_found"), noop)).toContain("Escolher o áudio");
    expect(row(track("queued"))).toContain("Na fila");
  });
});

describe("capa pelo id", () => {
  it("coverBackground: a capa do arquivo ou o degradê do id, igual ao que as telas montavam", async () => {
    const { COVERS, coverBackground } = await import("./covers");
    expect(coverBackground("abcd1234", true)).toBe("center / cover url(/api/library/cover/abcd1234)");
    const [a, b] = COVERS[0xabcd % COVERS.length];
    expect(coverBackground("abcd1234", false)).toBe(`linear-gradient(135deg, ${a}, ${b})`);
    const [c, d] = COVERS[0];
    expect(coverBackground("0000", false)).toBe(`linear-gradient(135deg, ${c}, ${d})`);
  });
});
