import { describe, expect, it } from "vitest";
import {
  type DownloadResponse,
  type LinkPlaylist,
  type RefreshState,
  afterDownload,
  buttonLabel,
  defaultDeselected,
  groupPlaylists,
  isSelectable,
  newerState,
  recallRefresh,
  rememberRefresh,
  resetRefreshMemory,
  progressLabel,
  resultNote,
  selectedNames,
  totalsOf,
  wantedCount,
} from "./logic";

const song = (n: number) => ({ title: `Música ${n}`, artist: "Artista" });

function link(name: string, extra: Partial<LinkPlaylist> = {}): LinkPlaylist {
  return {
    name,
    kind: "link",
    state: "ok",
    added: [],
    retry: [],
    removed: [],
    review: [],
    suspects: [],
    truncated: false,
    limit: 0,
    busy: false,
    started: false,
    code: "",
    message: "",
    ...extra,
  };
}

describe("wantedCount e isSelectable", () => {
  it("soma novas e falhas", () => {
    expect(wantedCount(link("A", { added: [song(1), song(2)], retry: [song(3)] }))).toBe(3);
  });

  it("só dá para marcar a lida, sem download rodando e com algo para baixar", () => {
    expect(isSelectable(link("A", { added: [song(1)] }))).toBe(true);
    expect(isSelectable(link("A", { retry: [song(1)] }))).toBe(true);
    expect(isSelectable(link("A"))).toBe(false);
    expect(isSelectable(link("A", { added: [song(1)], busy: true }))).toBe(false);
    expect(isSelectable(link("A", { added: [song(1)], state: "error" }))).toBe(false);
    expect(isSelectable(link("A", { added: [song(1)], state: "reading" }))).toBe(false);
    expect(isSelectable({ name: "B", kind: "no_link" })).toBe(false);
    expect(isSelectable({ name: "C", kind: "pasted_list" })).toBe(false);
  });
});

describe("seleção padrão", () => {
  const list = [link("A", { added: [song(1)] }), link("B", { retry: [song(2)] }), link("C"), link("D", { added: [song(3)], busy: true })];

  it("vem tudo marcado que tem novas ou falhas", () => {
    expect(selectedNames(list, defaultDeselected())).toEqual(["A", "B"]);
  });

  it("a pessoa desmarca e a marca vale só para aquela", () => {
    expect(selectedNames(list, new Set(["A"]))).toEqual(["B"]);
  });

  it("uma playlist que passa a ter novas depois já vem marcada", () => {
    const later = [...list, link("E", { added: [song(9)] })];
    expect(selectedNames(later, new Set(["A"]))).toEqual(["B", "E"]);
  });
});

describe("totais e rótulo do botão", () => {
  it("N são as novas mais as falhas das marcadas", () => {
    const list = [link("A", { added: [song(1), song(2)], retry: [song(3)] }), link("B", { added: [song(4)] }), link("C", { added: [song(5)] })];
    const t = totalsOf(list, ["A", "B"]);
    expect(t).toEqual({ playlists: 2, added: 3, retry: 1, total: 4 });
    expect(buttonLabel(t)).toBe("Baixar 4 músicas novas");
  });

  it("no singular", () => {
    expect(buttonLabel({ playlists: 1, added: 1, retry: 0, total: 1 })).toBe("Baixar 1 música nova");
  });

  it("só com falhas diz Tentar N de novo", () => {
    expect(buttonLabel({ playlists: 1, added: 0, retry: 2, total: 2 })).toBe("Tentar 2 de novo");
    expect(buttonLabel({ playlists: 1, added: 0, retry: 1, total: 1 })).toBe("Tentar 1 de novo");
  });

  it("sem nada marcado o rótulo não promete números", () => {
    expect(buttonLabel({ playlists: 0, added: 0, retry: 0, total: 0 })).toBe("Baixar músicas novas");
  });

  it("ignora nomes que não são marcáveis ou não existem", () => {
    const list = [link("A", { added: [song(1)], busy: true }), link("B")];
    expect(totalsOf(list, ["A", "B", "Z"])).toEqual({ playlists: 0, added: 0, retry: 0, total: 0 });
  });
});

describe("progressLabel", () => {
  it("mostra a que está sendo lida", () => {
    expect(progressLabel("reading", 2, 8)).toBe("Conferindo 3 de 8");
    expect(progressLabel("reading", 0, 8)).toBe("Conferindo 1 de 8");
  });

  it("não passa do total", () => {
    expect(progressLabel("reading", 8, 8)).toBe("Conferindo 8 de 8");
  });

  it("terminada e cancelada", () => {
    expect(progressLabel("done", 8, 8)).toBe("8 de 8 conferidas");
    expect(progressLabel("done", 1, 1)).toBe("1 de 1 conferida");
    expect(progressLabel("cancelled", 3, 8)).toBe("Cancelado: 3 de 8 conferidas");
  });
});

describe("groupPlaylists", () => {
  const state: RefreshState["playlists"] = [
    link("Atenção", { added: [song(1)] }),
    link("Em dia"),
    link("Saiu", { removed: ["Artista - X"] }),
    link("Duração", { suspects: [{ song_id: "s1", title: "T", artist: "A", source_duration: 200, file_duration: 190 }] }),
    link("Espera", { review: [{ id: "r1", title: "T", artist: "A" }] }),
    link("Erro", { state: "error", code: "network", message: "Sem rede." }),
    link("Baixando", { busy: true }),
    link("Fila", { state: "waiting" }),
    link("Lendo", { state: "reading" }),
    { name: "Sem link", kind: "no_link" },
    { name: "Colada", kind: "pasted_list" },
  ];
  const g = groupPlaylists(state);

  it("separa as que pedem atenção das que estão em dia", () => {
    expect(g.attention.map((p) => p.name)).toEqual(["Atenção", "Saiu", "Duração", "Espera", "Erro", "Baixando"]);
    expect(g.upToDate.map((p) => p.name)).toEqual(["Em dia"]);
  });

  it("as que ainda não foram lidas ficam à parte", () => {
    expect(g.unread.map((p) => p.name)).toEqual(["Fila", "Lendo"]);
  });

  it("sem link e lista colada nunca se misturam com as de link", () => {
    expect(g.noLink.map((p) => p.name)).toEqual(["Sem link"]);
    expect(g.pasted.map((p) => p.name)).toEqual(["Colada"]);
  });

  it("limite de 100 do Spotify também pede atenção", () => {
    const x = groupPlaylists([link("Cem", { truncated: true, limit: 100 })]);
    expect(x.attention.map((p) => p.name)).toEqual(["Cem"]);
  });
});

describe("afterDownload", () => {
  const before = [link("A", { added: [song(1)] }), link("B", { retry: [song(2)] }), link("C", { added: [song(3)] })];
  const res = (results: DownloadResponse["results"]): DownloadResponse => ({
    changed: results.some((r) => r.status === "changed"),
    results,
  });
  const r = (name: string, status: DownloadResponse["results"][number]["status"], extra = {}) => ({
    name,
    status,
    reason: "" as const,
    job_id: status === "started" ? `job-${name}` : "",
    changed: status === "changed",
    playlist: null,
    code: "",
    message: "",
    ...extra,
  });

  it("começou tudo: nada mudou e as iniciadas saem da seleção", () => {
    const out = afterDownload(before, new Set(), res([r("A", "started"), r("B", "started")]));
    expect(out.changed).toEqual([]);
    expect(out.started).toBe(2);
    expect(out.deselect).toEqual(["A", "B"]);
    expect(out.jobIds).toEqual(["job-A", "job-B"]);
  });

  it("changed: troca o resumo pelo novo e mantém a playlist marcada para nova confirmação", () => {
    const novo = link("C", { added: [song(3), song(4)] });
    const out = afterDownload(before, new Set(), res([r("A", "started"), r("C", "changed", { playlist: novo })]));
    expect(out.changed).toEqual(["C"]);
    expect(out.playlists.find((p) => p.name === "C")).toEqual(novo);
    expect(out.deselect).toEqual(["A"]);
    expect(out.needsConfirm).toBe(true);
  });

  it("changed sem nada novo deixa de ser marcável, sem inventar marca", () => {
    const novo = link("C");
    const out = afterDownload(before, new Set(), res([r("C", "changed", { playlist: novo })]));
    expect(out.playlists.find((p) => p.name === "C")).toEqual(novo);
    expect(isSelectable(out.playlists.find((p) => p.name === "C")!)).toBe(false);
  });

  it("busy marca a playlist como já atualizando, sem baixar de novo", () => {
    const out = afterDownload(before, new Set(), res([r("A", "busy")]));
    expect(out.busy).toEqual(["A"]);
    expect(out.playlists.find((p) => p.name === "A")).toMatchObject({ busy: true });
    expect(out.started).toBe(0);
  });

  it("erros e pulos ficam com o motivo, e os outros seguem", () => {
    const out = afterDownload(
      before,
      new Set(),
      res([r("A", "error", { message: "Sem espaço." }), r("B", "skipped", { reason: "not_found" }), r("C", "started")]),
    );
    expect(out.started).toBe(1);
    expect(out.problems).toEqual([
      { name: "A", text: "Sem espaço." },
      { name: "B", text: "A playlist não está mais na biblioteca." },
    ]);
  });

  it("playlist de arquivo ilegível tem texto próprio, e não o de sem link", () => {
    const out = afterDownload(before, new Set(), res([r("A", "skipped", { reason: "unreadable" })]));
    expect(out.problems).toEqual([
      { name: "A", text: "Não consegui ler o arquivo desta playlist. Confira se ele está em uso ou sem permissão." },
    ]);
  });

  it("nome de pasta que não serve para baixar tem texto próprio", () => {
    const out = afterDownload(before, new Set(), res([r("A", "skipped", { reason: "folder_name" })]));
    expect(out.problems).toEqual([
      { name: "A", text: "O nome desta pasta não pode ser usado para baixar. Atualize pela própria playlist." },
    ]);
  });

  it("a marca de desmarcada se mantém para as que não foram iniciadas", () => {
    const out = afterDownload(before, new Set(["B"]), res([r("A", "started")]));
    expect([...out.deselected]).toEqual(["B", "A"]);
  });
});

describe("resultNote", () => {
  it("fala de quantas playlists começaram", () => {
    expect(resultNote(1, 0)).toBe("1 playlist começou a baixar.");
    expect(resultNote(3, 0)).toBe("3 playlists começaram a baixar.");
  });

  it("avisa das que mudaram", () => {
    expect(resultNote(0, 1)).toBe("1 playlist mudou desde a leitura. Confira o resumo novo e confirme de novo.");
    expect(resultNote(2, 2)).toBe("2 playlists começaram a baixar. 2 playlists mudaram desde a leitura. Confira o resumo novo e confirme de novo.");
  });

  it("sem nada, texto vazio", () => {
    expect(resultNote(0, 0)).toBe("");
  });
});

describe("playlist com o download começado", () => {
  it("fica à vista no resumo, sem nada para marcar", () => {
    const p = link("A", { started: true });
    expect(isSelectable(p)).toBe(false);
    const g = groupPlaylists([p, link("B")]);
    expect(g.attention.map((x) => x.name)).toEqual(["A"]);
    expect(g.upToDate.map((x) => x.name)).toEqual(["B"]);
  });
});

describe("playlist com arquivo ilegível", () => {
  it("fica num grupo próprio: nunca é marcável, nem vai para sem link", () => {
    const g = groupPlaylists([{ name: "X", kind: "unreadable" }, { name: "Y", kind: "no_link" }, link("A")]);
    expect(g.unreadable.map((p) => p.name)).toEqual(["X"]);
    expect(g.noLink.map((p) => p.name)).toEqual(["Y"]);
    expect(isSelectable({ name: "X", kind: "unreadable" })).toBe(false);
  });
});

describe("memória do que a pessoa fez (fica fora da Biblioteca)", () => {
  const outcome = { note: "1 playlist começou a baixar.", problems: [], started: 1, needsConfirm: false };

  it("quem monta de novo recebe o que foi guardado, sem dividir o mesmo objeto", () => {
    resetRefreshMemory();
    expect(recallRefresh()).toEqual({ deselected: new Set(), outcome: null, hidden: false });
    const mine = new Set(["A"]);
    rememberRefresh({ deselected: mine, outcome, hidden: true });
    mine.add("B");
    const back = recallRefresh();
    expect([...back.deselected]).toEqual(["A"]);
    expect(back.outcome).toEqual(outcome);
    expect(back.hidden).toBe(true);
    back.deselected.add("C");
    expect([...recallRefresh().deselected]).toEqual(["A"]);
    resetRefreshMemory();
    expect(recallRefresh().outcome).toBeNull();
  });
});

describe("newerState: o estado atrasado nunca troca o mais novo", () => {
  const at = (seq: number, done = 0): RefreshState => ({ state: "reading", done, total: 3, playlists: [], seq });

  it("troca quando o que chegou é mais novo ou o mesmo", () => {
    expect(newerState(at(5), at(6, 1))).toEqual(at(6, 1));
    expect(newerState(at(5), at(5, 2))).toEqual(at(5, 2));
  });

  it("ignora o que chegou atrasado e devolve o mesmo objeto", () => {
    const current = at(9, 2);
    expect(newerState(current, at(8, 1))).toBe(current);
  });
});
