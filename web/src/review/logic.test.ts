import { describe, expect, it } from "vitest";
import type { Job, ReviewItem, ReviewOption } from "../types";
import {
  applyProgress,
  audioLine,
  countWaiting,
  countsByPlaylist,
  detailsAudioLabel,
  diffLabel,
  errorText,
  isVideoId,
  matchPending,
  mergeOptions,
  mergeReviewList,
  nextToReview,
  noticeDetail,
  noticeHeadline,
  orphanPending,
  reasonLabels,
  safeExternalUrl,
  sessionOrder,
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

  it("motivos em texto curto, sem repetir a duração e sem códigos desconhecidos", () => {
    expect(reasonLabels(["channel", "duration", "title"])).toEqual(["Outro canal", "Palavras diferentes no título"]);
    expect(reasonLabels(["version", "xyz"])).toEqual(["Versão diferente"]);
    expect(reasonLabels([])).toEqual([]);
  });
});

describe("opções", () => {
  it("junta sem repetir o vídeo e deixa as recusadas por último", () => {
    const base = [opt("a"), opt("b", { verdict: "sure" })];
    const extra = [opt("a", { verdict: "rejected" }), opt("c", { verdict: "rejected" }), opt("d")];
    const out = mergeOptions(base, extra);
    expect(out.map((o) => o.title)).toEqual(["b", "a", "d", "c"]);
    expect(out.find((o) => o.title === "a")?.verdict).toBe("review");
  });

  it("o link colado vai para o topo", () => {
    const out = mergeOptions([opt("a"), opt("b")], [opt("z", { verdict: "rejected" })], { pin: true });
    expect(out[0].title).toBe("z");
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
});

describe("textos do áudio", () => {
  const audio = { service: "youtube_music" as const, video_id: "x", url: "", title: "", channel: "Canal", artist_channel: true, chosen: false };
  it("linha do Downloads", () => {
    expect(audioLine(audio)).toBe("Áudio: YouTube Music · Canal");
    expect(audioLine({ ...audio, channel: "" })).toBe("Áudio: YouTube Music");
    expect(audioLine(null)).toBeNull();
    expect(audioLine(undefined)).toBeNull();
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
  it("acha as pendências de uma conferência pelo título e artista", () => {
    const items = [item("a", { title: "Olá!", artist: "Ana" }), item("b", { title: "Outra" })];
    expect(matchPending(items, [{ title: "olá", artist: "ANA" }]).map((i) => i.id)).toEqual(["a"]);
    expect(matchPending(items, [])).toEqual([]);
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
    expect(errorText({ status: 422, code: "", message: "Erro 422" })).toMatch(/Confira/);
    expect(errorText({ status: 0, code: "", message: "Failed to fetch" })).toBe("Não consegui falar com o TrackPort.");
    expect(errorText({ status: 500, code: "", message: "Erro 500" })).toBe("Algo deu errado. Tente de novo.");
  });
});
