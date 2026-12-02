import { describe, expect, it } from "vitest";
import type { ReviewOption, Suspect } from "../types";
import {
  BATCH_MAX,
  afterRemoval,
  counterLabel,
  edges,
  idsToLoad,
  moreMayExist,
  needsConfirmClose,
  needsRecheck,
  pickCount,
  pickFromOption,
  reviewList,
  setPick,
  songsFromSuspects,
  stepTarget,
  withoutSongs,
} from "./batch";

const suspect = (n: number): Suspect => ({ song_id: `s${n}`, title: `Música ${n}`, artist: "Artista", source_duration: 200, file_duration: 230 });
const option = (video: string, over: Partial<ReviewOption> = {}): ReviewOption => ({
  video_id: video,
  title: `Opção ${video}`,
  channel: "Canal",
  duration: 201,
  diff: 1,
  official: false,
  verdict: "review",
  reasons: [],
  ...over,
});
const songs = (n: number) => songsFromSuspects(Array.from({ length: n }, (_, i) => suspect(i + 1)));

describe("músicas do lote", () => {
  it("guarda a duração da origem que veio na conferência", () => {
    const [first] = songs(1);
    expect(first).toEqual({ id: "s1", title: "Música 1", artist: "Artista", sourceDuration: 200, fileDuration: 230 });
  });

  it("entram no máximo 50 e, com 50, avisa que pode haver mais", () => {
    expect(songs(60)).toHaveLength(BATCH_MAX);
    expect(moreMayExist(49)).toBe(false);
    expect(moreMayExist(50)).toBe(true);
  });

  it("não repete a mesma música", () => {
    expect(songsFromSuspects([suspect(1), suspect(1), suspect(2)])).toHaveLength(2);
  });
});

describe("escolhas do lote", () => {
  it("o contador mostra quantas foram escolhidas entre as que sobram", () => {
    const list = songs(13);
    let picks = setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa")));
    picks = setPick(picks, "s2", pickFromOption(option("bbbbbbbbbbb")));
    picks = setPick(picks, "s3", pickFromOption(option("ccccccccccc")));
    expect(counterLabel(pickCount(picks, list), list.length)).toBe("3 escolhidas de 13");
    expect(counterLabel(1, 13)).toBe("1 escolhida de 13");
    expect(counterLabel(0, 13)).toBe("0 escolhidas de 13");
  });

  it("nada vem marcado", () => {
    expect(pickCount({}, songs(5))).toBe(0);
    expect(reviewList(songs(5), {})).toEqual([]);
  });

  it("as escolhas continuam ao navegar e trocar a escolha de uma música não mexe nas outras", () => {
    const picks = setPick(setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa"))), "s2", pickFromOption(option("bbbbbbbbbbb")));
    const changed = setPick(picks, "s1", pickFromOption(option("ccccccccccc")));
    expect(changed.s1.videoId).toBe("ccccccccccc");
    expect(changed.s2.videoId).toBe("bbbbbbbbbbb");
    expect(picks.s1.videoId).toBe("aaaaaaaaaaa"); // não muda o objeto antigo
  });

  it("tirar a escolha de uma música a remove", () => {
    const picks = setPick(setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa"))), "s1", null);
    expect(picks).toEqual({});
  });

  it("a escolha guarda o que o resumo mostra: título, canal, duração e diferença", () => {
    expect(pickFromOption(option("aaaaaaaaaaa", { title: "Faixa", channel: "Gravadora", duration: 199, diff: -1 }))).toEqual({
      videoId: "aaaaaaaaaaa",
      title: "Faixa",
      channel: "Gravadora",
      duration: 199,
      diff: -1,
    });
  });

  it("Está certa tira a música da lista e da contagem, junto com a escolha dela", () => {
    const list = songs(3);
    const picks = setPick(setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa"))), "s2", pickFromOption(option("bbbbbbbbbbb")));
    const gone = new Set(["s1"]);
    const left = withoutSongs(list, gone);
    expect(left.map((s) => s.id)).toEqual(["s2", "s3"]);
    expect(pickCount(picks, left)).toBe(1);
  });

  it("a revisão lista só as escolhidas, na ordem da lista", () => {
    const list = songs(4);
    const picks = setPick(setPick({}, "s4", pickFromOption(option("dddddddddd4"))), "s2", pickFromOption(option("bbbbbbbbbbb")));
    const rows = reviewList(list, picks);
    expect(rows.map((r) => r.song.id)).toEqual(["s2", "s4"]);
    expect(rows[0].pick.videoId).toBe("bbbbbbbbbbb");
  });

  it("fechar só pede confirmação quando há escolhas", () => {
    const list = songs(2);
    expect(needsConfirmClose({}, list)).toBe(false);
    expect(needsConfirmClose(setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa"))), list)).toBe(true);
    // a escolha de uma música que já saiu da lista não conta
    expect(needsConfirmClose(setPick({}, "s1", pickFromOption(option("aaaaaaaaaaa"))), withoutSongs(list, new Set(["s1"])))).toBe(false);
  });
});

describe("navegação (uma por vez no celular)", () => {
  const order = ["a", "b", "c"];

  it("Próxima e Anterior andam uma e param nas pontas", () => {
    expect(stepTarget(order, "a", 1)).toBe("b");
    expect(stepTarget(order, "b", -1)).toBe("a");
    expect(stepTarget(order, "a", -1)).toBeNull();
    expect(stepTarget(order, "c", 1)).toBeNull();
  });

  it("diz quando está na primeira ou na última", () => {
    expect(edges(order, "a")).toEqual({ first: true, last: false });
    expect(edges(order, "b")).toEqual({ first: false, last: false });
    expect(edges(order, "c")).toEqual({ first: false, last: true });
    expect(edges(["x"], "x")).toEqual({ first: true, last: true });
  });

  it("depois de sair da lista, vai para a que ocupa o lugar; na última, volta uma; sem nenhuma, nada", () => {
    expect(afterRemoval(order, "a")).toBe("b");
    expect(afterRemoval(order, "b")).toBe("c");
    expect(afterRemoval(order, "c")).toBe("b");
    expect(afterRemoval(["a"], "a")).toBeNull();
  });
});

describe("opções carregadas aos poucos", () => {
  it("carrega a atual e adianta só a próxima", () => {
    expect(idsToLoad(["a", "b", "c", "d"], "a", {})).toEqual(["a", "b"]);
    expect(idsToLoad(["a", "b", "c", "d"], "c", {})).toEqual(["c", "d"]);
    expect(idsToLoad(["a", "b", "c"], "c", {})).toEqual(["c"]);
  });

  it("não pede de novo o que já está carregando, carregado ou com erro", () => {
    expect(idsToLoad(["a", "b", "c"], "a", { a: "loading" })).toEqual(["b"]);
    expect(idsToLoad(["a", "b", "c"], "a", { a: "ok", b: "ok" })).toEqual([]);
    expect(idsToLoad(["a", "b", "c"], "a", { a: "error" })).toEqual(["b"]);
  });

  it("sem música ativa, não carrega nada", () => {
    expect(idsToLoad(["a", "b"], null, {})).toEqual([]);
  });
});

describe("duração da origem perdida", () => {
  it("pede para conferir de novo se o servidor não sabe mais a duração da origem", () => {
    expect(needsRecheck(200, 200)).toBe(false);
    expect(needsRecheck(200, 200.8)).toBe(false);
    expect(needsRecheck(200, 0)).toBe(true);
    expect(needsRecheck(200, 230)).toBe(true); // caiu para a duração do arquivo
  });
});
