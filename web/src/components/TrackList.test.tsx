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
