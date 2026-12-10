import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TrackState, TrackStatus } from "../types";
import { renderPhone } from "./phoneTest";
import { failedTracks, TrackList, TrackRow } from "./TrackList";

// a lista inteira lê o tamanho das prontas na biblioteca; "sem-tamanho.mp3" ainda não está nela
vi.mock("../library", () => ({ useLibrary: () => ({ byFile: (f: string) => (f === "sem-tamanho.mp3" ? undefined : { id: f, size: 568_320 }) }) }));
vi.mock("../player", () => ({ usePlayer: () => ({ current: null, playing: false, playList: () => {} }) }));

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
    expect(html).toContain(">Escolher áudio<");
    expect(html).toContain('aria-label="Escolher áudio de TEKU-ISING"');
  });

  it("não aparece nas outras faixas", () => {
    for (const status of ["done", "skipped", "review", "failed", "cancelled", "queued"] as const) {
      expect(row(track(status), noop), status).not.toContain("Escolher");
    }
  });

  it("sem quem trate o clique, não aparece", () => {
    expect(row(track("not_found"))).not.toContain("Escolher");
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

  it("no celular os estados continuam: baixando com barra, não encontrada com Escolher o áudio, na fila", () => {
    const phone = (t: TrackState) => renderPhone(<TrackRow track={t} onPlay={noop} onChoose={noop} />);
    const baixando = phone(track("downloading", { progress: 0.4 }));
    expect(baixando).toContain('class="bar"');
    expect(baixando).toContain("Baixando 40%");
    expect(phone(track("done"))).toContain(">Pronto<");
    expect(phone(track("not_found"))).toContain("Escolher o áudio");
    expect(phone(track("queued"))).toContain("Na fila");
  });
});

describe("tabela de Downloads no desktop", () => {
  const list = (t: TrackState) => renderToStaticMarkup(<TrackList tracks={[t]} onChoose={noop} />);

  it("cabeçalho com Título e Situação, sem as colunas antigas", () => {
    const html = list(track("queued"));
    expect(html).toContain(">Título<");
    expect(html).toContain(">Situação<");
    for (const old of ["Álbum", "Tempo", "Estado"]) expect(html).not.toContain(`>${old}<`);
  });

  it("a que não veio: Não encontrada e Escolher áudio", () => {
    const html = list(track("not_found"));
    expect(html).toContain("Não encontrada");
    expect(html).toContain(">Escolher áudio<");
  });

  it("baixando: a porcentagem na situação, sem barra na linha", () => {
    const html = list(track("downloading", { progress: 0.62 }));
    expect(html).toContain("Baixando · 62%");
    expect(html).not.toContain('class="bar"');
  });

  it("pronta: o tamanho do arquivo, quando a biblioteca já o conhece", () => {
    expect(list(track("done", { file: "teku.mp3" }))).toContain("Pronta · 555 KB");
    expect(list(track("skipped", { file: "teku.mp3" }))).toContain("Já existia · 555 KB");
    const semTamanho = list(track("done", { file: "sem-tamanho.mp3" }));
    expect(semTamanho).toContain(">Pronta<");
    expect(semTamanho).not.toContain("Pronta ·");
  });

  it("na fila", () => {
    expect(list(track("queued"))).toContain(">Na fila<");
  });

  it("a falha por outro motivo diz o erro na dica e não oferece a escolha", () => {
    const html = list(track("failed", { error: "Sem espaço no disco" }));
    expect(html).toContain("Falhou");
    expect(html).toContain('title="Sem espaço no disco"');
    expect(html).not.toContain("Escolher");
  });
});

describe("Só falhas", () => {
  it("ficam as que falharam e as não encontradas, na mesma ordem", () => {
    const all: TrackStatus[] = ["done", "not_found", "queued", "failed", "review", "cancelled", "downloading", "skipped"];
    const tracks = all.map((status, index) => track(status, { index }));
    expect(failedTracks(tracks).map((t) => t.index)).toEqual([1, 3]);
    expect(failedTracks([track("done")])).toEqual([]);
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
