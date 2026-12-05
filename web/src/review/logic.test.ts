import { describe, expect, it } from "vitest";
import type { Job, ReviewItem, ReviewOption } from "../types";
import {
  applyProgress,
  audioLine,
  audioService,
  audioServiceName,
  canChooseAudio,
  canChooseFailed,
  choiceEnded,
  composeOptions,
  countWaiting,
  countsByPlaylist,
  detailsAudioLabel,
  diffLabel,
  durationLine,
  errorText,
  isAudioId,
  isSoundCloudPath,
  isVideoId,
  mergeReviewList,
  nextToReview,
  noticeDetail,
  noticeHeadline,
  optionSource,
  orphanPending,
  reasonLabels,
  safeExternalUrl,
  sessionOrder,
  stillOffered,
  stillWaiting,
  videoUrl,
  visibleOptions,
  waitingItems,
} from "./logic";

const item = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
  type: "review",
  id,
  title: `T${id}`,
  artist: "A",
  album: "",
  duration: 100,
  cover_url: "",
  origin: null,
  playlists: ["L1"],
  options: [],
  state: "pending",
  progress: 0,
  error: "",
  ...over,
});

const opt = (id: string, over: Partial<ReviewOption> = {}): ReviewOption => ({
  video_id: id.padEnd(11, "x"),
  title: id,
  channel: "c",
  duration: 100,
  diff: 0,
  official: false,
  verdict: "review",
  reasons: [],
  ...over,
});

describe("contagens", () => {
  it("só espera escolha quem está pendente ou com erro, e troca não conta", () => {
    const items = [
      item("a"),
      item("b", { state: "error" }),
      item("c", { state: "queued" }),
      item("d", { state: "downloading" }),
      item("e", { type: "swap", state: "queued" }),
    ];
    expect(waitingItems(items).map((i) => i.id)).toEqual(["a", "b"]);
    expect(countWaiting(items)).toBe(2);
  });

  it("uma música em várias playlists conta uma vez em cada e uma vez no total", () => {
    const items = [item("a", { playlists: ["L1", "L2"] }), item("b", { playlists: ["L1", "L1"] })];
    const m = countsByPlaylist(items);
    expect(m.get("L1")).toBe(2);
    expect(m.get("L2")).toBe(1);
    expect(countWaiting(items)).toBe(2);
  });

  it("item sem o campo type é pendência", () => {
    const old = { ...item("a") } as Partial<ReviewItem>;
    delete old.type;
    expect(countWaiting([old as ReviewItem])).toBe(1);
  });
});

describe("rótulos", () => {
  it("diferença de duração", () => {
    expect(diffLabel(-1)).toBe("1 s a menos");
    expect(diffLabel(4)).toBe("4 s a mais");
    expect(diffLabel(0)).toBe("Mesma duração");
    expect(diffLabel(null)).toBe("Duração desconhecida");
    expect(diffLabel(undefined as unknown as null)).toBe("Duração desconhecida");
    expect(diffLabel(65)).toBe("1:05 a mais");
  });

  it("linha de duração: sem rótulo de diferença desconhecida quando a duração é conhecida", () => {
    expect(durationLine(173, null)).toBe("2:53");
    expect(durationLine(173, 4)).toBe("2:53 · 4 s a mais");
    expect(durationLine(173, 4, true)).toBe("2:53"); // áudio atual: nada a comparar
    expect(durationLine(0, null)).toBe("Sem duração");
    expect(durationLine(0, null, true)).toBe("Sem duração");
  });

  it("motivos em texto curto, sem repetir a duração e sem códigos desconhecidos", () => {
    expect(reasonLabels(["channel", "duration", "title"])).toEqual(["Outro canal", "Palavras diferentes no título"]);
    expect(reasonLabels(["version", "xyz"])).toEqual(["Versão diferente"]);
    expect(reasonLabels([])).toEqual([]);
    expect(reasonLabels(["preview"])).toEqual(["Só a prévia de 30 s"]);
  });
});

describe("opções", () => {
  const titles = (list: { title: string }[]) => list.map((o) => o.title);

  it("junta sem repetir o vídeo: em cada veredito, a busca da pessoa vem antes; as recusadas ficam por último", () => {
    const base = [opt("a"), opt("b", { verdict: "sure" }), opt("e")];
    const searched = [opt("a", { verdict: "rejected" }), opt("c", { verdict: "rejected" }), opt("d")];
    const { options, manual } = composeOptions(base, searched, []);
    expect(titles(options)).toEqual(["b", "a", "d", "e", "c"]);
    expect(options.find((o) => o.title === "a")?.verdict).toBe("review"); // vale o que o servidor já tinha dito
    expect([...manual].sort()).toEqual([opt("a"), opt("c"), opt("d")].map((o) => o.video_id).sort());
  });

  it("o link colado vai para o topo, mesmo se já estava na lista", () => {
    expect(titles(composeOptions([opt("a"), opt("b")], [], [opt("z", { verdict: "rejected" })]).options)).toEqual(["z", "a", "b"]);
    expect(titles(composeOptions([opt("a"), opt("b")], [opt("c")], [opt("b")]).options)).toEqual(["b", "c", "a"]);
  });

  it("o que a pessoa buscou ou colou aparece mesmo com 10 opções, e não esconde as outras", () => {
    const base = Array.from({ length: 10 }, (_, i) => opt(`o${i}`));
    const found = [opt("s1"), opt("s2", { verdict: "rejected" })];
    const { options, manual } = composeOptions(base, found, [opt("l1"), opt("l2"), opt("l3")]);
    const shown = titles(visibleOptions(options, true, manual).shown);
    expect(shown).toEqual(["l1", "l2", "l3", "s1", ...titles(base), "s2"]);
    expect(titles(visibleOptions(options, false, manual).shown)).toEqual(["l1", "l2", "l3", "s1", "o0", "o1", "o2", "o3", "o4", "s2"]);
  });

  it("marca o áudio atual também no que veio da busca ou do link", () => {
    const atual = opt("x");
    const { options } = composeOptions([opt("a")], [atual], [], atual.video_id);
    expect(options.find((o) => o.title === "x")?.current).toBe(true);
    expect(options.find((o) => o.title === "a")?.current).toBeFalsy();
  });

  it("só vale a escolha que ainda está na tela e não é o áudio atual", () => {
    const list = [opt("a"), opt("b", { current: true })];
    expect(stillOffered(list, opt("a").video_id)).toBe(true);
    expect(stillOffered(list, opt("b").video_id)).toBe(false);
    expect(stillOffered(list, opt("c").video_id)).toBe(false);
    expect(stillOffered(list, "")).toBe(false);
  });

  it("mostra 5 e libera até 10", () => {
    const many = Array.from({ length: 12 }, (_, i) => opt(`o${i}`));
    expect(visibleOptions(many, false)).toMatchObject({ shown: many.slice(0, 5), canExpand: true });
    const all = visibleOptions(many, true);
    expect(all.shown).toHaveLength(10);
    expect(all.canExpand).toBe(false);
    expect(visibleOptions(many.slice(0, 5), false).canExpand).toBe(false);
    expect(visibleOptions([], false).shown).toEqual([]);
  });
});

describe("navegação entre músicas", () => {
  const items = [item("a"), item("b"), item("c", { state: "queued" }), item("d")];
  it("vai para a próxima que ainda espera e não foi adiada nem escolhida", () => {
    expect(nextToReview(["a", "b", "c", "d"], "a", items, new Set())).toBe("b");
    expect(nextToReview(["a", "b", "c", "d"], "b", items, new Set())).toBe("d");
    expect(nextToReview(["a", "b", "c", "d"], "b", items, new Set(["d"]))).toBe("a");
    expect(nextToReview(["a", "b"], "b", items, new Set(["a", "b"]))).toBeNull();
  });

  it("a sessão acrescenta as novas no fim e não reordena as que já estavam", () => {
    expect(sessionOrder(["b", "a"], items)).toEqual(["b", "a", "d"]);
    expect(sessionOrder([], items, ["d", "a"])).toEqual(["a", "d"]);
  });
});

describe("avisos", () => {
  it("títulos", () => {
    expect(noticeHeadline(1)).toBe("1 música espera sua escolha");
    expect(noticeHeadline(3)).toBe("3 músicas esperam sua escolha");
  });
  const base = { review: 2, done: 5, failed: 0, not_found: 0, active: 0, queued: 0 };
  it("só diz que as outras foram baixadas quando é verdade", () => {
    expect(noticeDetail(base)).toBe("As outras já foram baixadas. Você pode escolher agora ou depois.");
    expect(noticeDetail({ ...base, active: 1 })).toBe("As outras continuam baixando. Você pode escolher agora ou depois.");
    expect(noticeDetail({ ...base, done: 0 })).toBe("Você pode escolher agora ou depois.");
    expect(noticeDetail({ ...base, failed: 1 })).toBe("Você pode escolher agora ou depois.");
    expect(noticeDetail({ ...base, not_found: 1 })).toBe("Você pode escolher agora ou depois.");
    expect(noticeDetail(null)).toBe("Você pode escolher agora ou depois.");
  });
});

describe("endereços", () => {
  it("só monta o endereço do Ouvir com id de 11 caracteres válidos", () => {
    expect(isVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(isVideoId("dQw4w9WgXc")).toBe(false);
    expect(isVideoId("dQw4w9WgXc?")).toBe(false);
    expect(isVideoId("dQw4w9WgXcQ\n")).toBe(false);
    expect(videoUrl("dQw4w9WgXcQ")).toBe("https://music.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(videoUrl("a b")).toBeNull();
  });

  it("só abre https dos servidores conhecidos", () => {
    expect(safeExternalUrl("https://open.spotify.com/track/abc")).toBe("https://open.spotify.com/track/abc");
    expect(safeExternalUrl("https://www.deezer.com/track/55")).toBe("https://www.deezer.com/track/55");
    expect(safeExternalUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toBeTruthy();
    expect(safeExternalUrl("http://open.spotify.com/track/abc")).toBeNull();
    expect(safeExternalUrl("https://evil.com/open.spotify.com")).toBeNull();
    expect(safeExternalUrl("https://open.spotify.com.evil.com/x")).toBeNull();
    expect(safeExternalUrl("https://user:pw@open.spotify.com/x")).toBeNull();
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeExternalUrl("https://deezer.com/track/1")).toBeNull();
  });

  it("SoundCloud: o id é `artista/faixa` e o endereço é montado só com ele", () => {
    expect(isSoundCloudPath("tv-fm/teku-ising-shirako-takamoto-tributo")).toBe(true);
    expect(audioService("tv-fm/teku-ising-shirako-takamoto-tributo")).toBe("soundcloud");
    expect(audioService("dQw4w9WgXcQ")).toBe("youtube_music");
    expect(videoUrl("tv-fm/teku-ising")).toBe("https://soundcloud.com/tv-fm/teku-ising");
    expect(safeExternalUrl("https://soundcloud.com/tv-fm/teku-ising")).toBe("https://soundcloud.com/tv-fm/teku-ising");
    expect(safeExternalUrl("https://soundcloud.com.evil.com/tv-fm/x")).toBeNull();
    expect(safeExternalUrl("https://on.soundcloud.com/abc")).toBeNull();
  });

  it("SoundCloud: sets, perfis, páginas do site e caminhos estranhos não são áudio", () => {
    for (const bad of [
      "tv-fm/sets",
      "tv-fm/likes",
      "discover/sets",
      "search/sounds",
      "tv-fm",
      "tv-fm/sets/x",
      "/tv-fm/x",
      "tv-fm/x/",
      "../x",
      "tv fm/x",
      "tv-fm/x?si=1",
      "https://soundcloud.com/tv-fm/x",
      "a/" + "b".repeat(256),
      "",
    ]) {
      expect(isSoundCloudPath(bad), bad).toBe(false);
      expect(isAudioId(bad), bad).toBe(false);
      expect(videoUrl(bad), bad).toBeNull();
    }
  });
});

describe("textos do áudio", () => {
  const audio = { service: "youtube_music" as const, video_id: "x", url: "", title: "", channel: "Canal", artist_channel: true, chosen: false };
  it("linha do Downloads", () => {
    expect(audioLine(audio)).toBe("Áudio: YouTube Music · Canal");
    expect(audioLine({ ...audio, channel: "" })).toBe("Áudio: YouTube Music");
    expect(audioLine(null)).toBeNull();
    expect(audioLine(undefined)).toBeNull();
  });

  it("linha do Downloads com áudio do SoundCloud", () => {
    const sc = { ...audio, service: "soundcloud" as const, video_id: "tv-fm/teku-ising", channel: "TV-FM" };
    expect(audioLine(sc)).toBe("Áudio: SoundCloud · TV-FM");
    expect(audioLine({ ...sc, channel: "" })).toBe("Áudio: SoundCloud");
  });

  it("nome do serviço: o gravado vale; sem ele, o formato do id; sem nada, YouTube Music", () => {
    expect(audioServiceName("dQw4w9WgXcQ", "soundcloud")).toBe("SoundCloud");
    expect(audioServiceName("tv-fm/teku-ising")).toBe("SoundCloud");
    expect(audioServiceName("dQw4w9WgXcQ")).toBe("YouTube Music");
    expect(audioServiceName(undefined)).toBe("YouTube Music");
    expect(audioServiceName("x", "outro")).toBe("YouTube Music");
  });

  it("cada opção diz de onde é", () => {
    expect(optionSource({ video_id: "dQw4w9WgXcQ", channel: "Canal" })).toBe("YouTube Music · Canal: Canal");
    expect(optionSource({ video_id: "tv-fm/teku-ising", service: "soundcloud", channel: "TV-FM" })).toBe("SoundCloud · Perfil: TV-FM");
    expect(optionSource({ video_id: "tv-fm/teku-ising", channel: "" })).toBe("SoundCloud · Perfil: desconhecido");
  });

  it("rótulo de quem publicou no SoundCloud", () => {
    const sc = { ...audio, service: "soundcloud" as const, video_id: "tv-fm/teku-ising", duration: 0 };
    expect(detailsAudioLabel(sc)).toBe("Publicado pelo artista");
    expect(detailsAudioLabel({ ...sc, artist_channel: false, chosen: true })).toBe("Publicado por outro perfil, escolhido por você");
  });

  it("rótulo do canal e escolha da pessoa", () => {
    const a = { ...audio, duration: 0 };
    expect(detailsAudioLabel(a)).toBe("Canal do artista");
    expect(detailsAudioLabel({ ...a, artist_channel: false })).toBe("Outro canal");
    expect(detailsAudioLabel({ ...a, artist_channel: false, chosen: true })).toBe("Outro canal, escolhido por você");
    expect(detailsAudioLabel({ ...a, chosen: true })).toBe("Canal do artista, escolhido por você");
  });
});

describe("pendências e jobs", () => {
  it("da conferência da playlist, ficam só as pendências que ainda esperam", () => {
    const items = [item("a"), item("b", { state: "downloading" })];
    const wanted = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(stillWaiting(items, wanted).map((w) => w.id)).toEqual(["a"]);
    expect(stillWaiting(items, [])).toEqual([]);
  });

  it("pendência fora de qualquer job é órfã (sobrou de antes de reiniciar)", () => {
    const job = { tracks: [{ status: "review", review_id: "a" }, { status: "done", review_id: "" }] } as unknown as Job;
    const items = [item("a"), item("b")];
    expect(orphanPending(items, [job]).map((i) => i.id)).toEqual(["b"]);
    expect(orphanPending(items, []).map((i) => i.id)).toEqual(["a", "b"]);
  });
});

describe("estado vindo do servidor", () => {
  it("mantém o mesmo objeto do que não mudou", () => {
    const prev = [item("a"), item("b")];
    const next = [{ ...item("a") }, item("b", { state: "queued" })];
    const out = mergeReviewList(prev, next);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).not.toBe(prev[1]);
    expect(mergeReviewList(prev, [{ ...item("a") }, { ...item("b") }])).toBe(prev);
  });

  it("o progresso leve só muda o item certo e do tipo certo", () => {
    const items = [item("a"), item("a", { type: "swap" })];
    const out = applyProgress(items, { type: "swap", id: "a", state: "downloading", progress: 0.4, error: "" });
    expect(out[0]).toBe(items[0]);
    expect(out[1]).toMatchObject({ state: "downloading", progress: 0.4 });
    expect(applyProgress(items, { type: "review", id: "zz", state: "queued", progress: 0, error: "" })).toBe(items);
  });
});

describe("erros", () => {
  it("usa o texto do servidor ou uma mensagem curta, nunca o erro cru", () => {
    expect(errorText({ status: 429, code: "busy", message: "x" })).toMatch(/Espere/);
    expect(errorText({ status: 400, code: "invalid_link", message: "Link inválido." })).toBe("Link inválido.");
    expect(errorText({ status: 502, code: "search_failed", message: "" })).toMatch(/busca/i);
    expect(errorText({ status: 502, code: "search_failed", message: "não consegui buscar no SoundCloud agora" })).toMatch(
      /busca no SoundCloud/,
    );
    expect(errorText({ status: 502, code: "search_failed", message: "não consegui buscar no YouTube Music agora" })).toMatch(
      /busca no YouTube Music/,
    );
    expect(errorText({ status: 422, code: "", message: "Erro 422" })).toMatch(/Confira/);
    expect(errorText({ status: 0, code: "", message: "Failed to fetch" })).toBe("Não consegui falar com o TrackPort.");
    expect(errorText({ status: 500, code: "", message: "Erro 500" })).toBe("Algo deu errado. Tente de novo.");
    expect(errorText({ status: 403, code: "", message: "Erro 403" })).toMatch(/computador onde o TrackPort está aberto/);
  });
});

describe("Escolher o áudio", () => {
  it("aparece só nas faixas não encontradas", () => {
    expect(canChooseAudio({ status: "not_found" })).toBe(true);
    for (const status of ["done", "skipped", "review", "failed", "cancelled", "queued", "searching"] as const) {
      expect(canChooseAudio({ status }), status).toBe(false);
    }
  });

  it("no aviso da playlist, só nas não encontradas com o nome planejado", () => {
    expect(canChooseFailed({ status: "not_found", file: "Artista - Música" })).toBe(true);
    expect(canChooseFailed({ status: "not_found" })).toBe(false); // aviso gravado antes disso
    expect(canChooseFailed({ status: "failed", file: "Artista - Música" })).toBe(false);
    expect(canChooseFailed({ file: "Artista - Música" })).toBe(false);
  });
});

describe("choiceEnded", () => {
  it("diz que a Biblioteca precisa reler quando uma escolha terminou ou saiu da lista", () => {
    const before = [item("a", { state: "queued" }), item("b")];
    expect(choiceEnded(before, [item("a", { state: "done" }), item("b")])).toBe(true);
    expect(choiceEnded(before, [item("b")])).toBe(true); // baixou e saiu da lista
    expect(choiceEnded([item("a"), item("b")], [item("b")])).toBe(true); // rápida: de pendente direto para fora
  });

  it("não relê por nada: lista igual, só progresso, primeira leitura, ou troca de áudio", () => {
    const before = [item("a", { state: "downloading" }), item("b")];
    expect(choiceEnded(before, before)).toBe(false);
    expect(choiceEnded(before, [item("a", { state: "downloading", progress: 0.5 }), item("b")])).toBe(false);
    expect(choiceEnded(before, [item("a", { state: "error", error: "x" }), item("b")])).toBe(false);
    expect(choiceEnded([], [item("a")])).toBe(false);
    expect(choiceEnded([item("a", { state: "done" })], [])).toBe(false); // já tinha terminado
    expect(choiceEnded([item("s", { type: "swap", state: "downloading" })], [])).toBe(false); // a troca tem o seu
  });
});
