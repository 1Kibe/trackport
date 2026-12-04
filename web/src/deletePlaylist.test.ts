import { describe, expect, it } from "vitest";
import { canConfirm, planLines, runDelete, stayLabel, trashNoticeText } from "./deletePlaylist";
import { withoutSongs } from "./player";
import type { DeletePlan } from "./types";

function plan(over: Partial<DeletePlan> = {}, songs: Partial<DeletePlan["with_songs"]> = {}): DeletePlan {
  return {
    name: "Minha",
    songs: 3,
    others: 2,
    different: 0,
    to_library: 0,
    stamp: "abc",
    trash: { ok: true, code: "", message: "" },
    with_songs: {
      available: true,
      reason: "",
      go: [{ name: "Art - Um" }, { name: "Art - Dois" }],
      with_folder: [],
      stay: [{ name: "Art - Três", reason: "favorite" }],
      trash: 2,
      lyrics: 1,
      to_library: 0,
      ...songs,
    },
    ...over,
  };
}

describe("excluir playlist: o que a janela diz", () => {
  it("só a playlist: a pasta vai e as músicas continuam", () => {
    expect(planLines(plan(), "playlist")).toEqual([
      "A pasta da playlist vai para a Lixeira, com 3 músicas e 2 outros arquivos.",
      "As músicas continuam em Todas as músicas.",
      "Quase nenhum espaço é liberado: as músicas continuam guardadas.",
    ]);
  });

  it("conta as que entram em Todas as músicas e as de outro áudio", () => {
    const lines = planLines(plan({ songs: 1, others: 0, to_library: 1, different: 1 }), "playlist");
    expect(lines).toContain("A pasta da playlist vai para a Lixeira, com 1 música.");
    expect(lines).toContain("1 música que só estava nesta playlist entra em Todas as músicas antes.");
    expect(lines).toContain(
      "1 música tem outro áudio com o mesmo nome em Todas as músicas: a versão desta playlist vai com a pasta.",
    );
  });

  it("com as músicas: quantas saem, com as letras, e o espaço só volta ao esvaziar a Lixeira", () => {
    expect(planLines(plan(), "songs")).toEqual([
      "A pasta da playlist vai para a Lixeira, com 3 músicas e 2 outros arquivos.",
      "2 músicas que só estão nesta playlist saem também de Todas as músicas, com 1 letra.",
      "1 música fica.",
      "O espaço só é liberado quando você esvaziar a Lixeira.",
    ]);
    const none = planLines(plan({}, { go: [], stay: [], trash: 0, lyrics: 0 }), "songs");
    expect(none).toContain("Nenhuma música sai de Todas as músicas.");
    const one = planLines(plan({}, { go: [{ name: "Art - Um" }], trash: 1, lyrics: 0 }), "songs");
    expect(one).toContain("1 música que só está nesta playlist sai também de Todas as músicas.");
  });

  it("explica por que cada música fica", () => {
    expect(stayLabel("favorite")).toBe("favorita");
    expect(stayLabel("other_playlist")).toBe("está em outra playlist");
    expect(stayLabel("different_audio")).toBe("outro áudio em Todas as músicas");
    expect(stayLabel("doubt")).toBe("não deu para conferir");
    expect(stayLabel("qualquer")).toBe("não deu para conferir");
  });

  it("não deixa confirmar sem Lixeira, ou na opção que não dá para garantir", () => {
    expect(canConfirm(plan(), "playlist")).toBe(true);
    expect(canConfirm(plan(), "songs")).toBe(true);
    expect(canConfirm(plan({ trash: { ok: false, code: "trash_unsupported", message: "x" } }), "playlist")).toBe(false);
    expect(canConfirm(plan({}, { available: false, reason: "x" }), "songs")).toBe(false);
    expect(canConfirm(plan({}, { available: false, reason: "x" }), "playlist")).toBe(true);
  });

  it("aviso das sobras de uma exclusão interrompida", () => {
    expect(trashNoticeText({ restored: 2, kept: 0 })).toBe(
      "Uma exclusão foi interrompida. 2 arquivos voltaram para o lugar de antes.",
    );
    expect(trashNoticeText({ restored: 0, kept: 1 })).toBe(
      "Uma exclusão foi interrompida. 1 arquivo não pôde voltar sozinho e está guardado na pasta de segurança.",
    );
    expect(trashNoticeText({ restored: 1, kept: 3 })).toBe(
      "Uma exclusão foi interrompida. 1 arquivo voltou para o lugar de antes. 3 arquivos não puderam voltar sozinhos e estão guardados na pasta de segurança.",
    );
  });
});

describe("fila do player sem as músicas que foram para a Lixeira", () => {
  const s = (id: string) => ({ id }) as { id: string };
  it("tira as músicas e mantém a atual no lugar certo", () => {
    const queue = ["a", "b", "c", "d"].map(s);
    expect(withoutSongs(queue, 2, new Set(["a", "d"]))).toEqual({ queue: [s("b"), s("c")], index: 1 });
  });

  it("a atual saiu: a seguinte fica no lugar, ou nenhuma se não sobrou", () => {
    const queue = ["a", "b", "c"].map(s);
    expect(withoutSongs(queue, 1, new Set(["b"]))).toEqual({ queue: [s("a"), s("c")], index: 1 });
    expect(withoutSongs(queue, 2, new Set(["c"]))).toEqual({ queue: [s("a"), s("b")], index: -1 });
    expect(withoutSongs(queue, 0, new Set(["a", "b", "c"]))).toEqual({ queue: [], index: -1 });
  });

  it("sem nada para tirar, devolve a mesma fila", () => {
    const queue = ["a", "b"].map(s);
    const out = withoutSongs(queue, 0, new Set(["x"]));
    expect(out.queue).toBe(queue);
    expect(out.index).toBe(0);
  });
});

describe("excluir playlist: o pedido", () => {
  const steps = (seen: string[], fail?: "before" | "request") => ({
    before: async () => {
      seen.push("antes");
      if (fail === "before") throw new Error("não parou");
    },
    request: async () => {
      seen.push("pedido");
      if (fail === "request") throw new Error("recusou");
      return 1;
    },
    done: () => void seen.push("feito"),
    after: () => void seen.push("depois"),
  });

  it("na ordem: antes, pedido, feito e depois", async () => {
    const seen: string[] = [];
    await runDelete(steps(seen));
    expect(seen).toEqual(["antes", "pedido", "feito", "depois"]);
  });

  it("o depois roda mesmo se o antes falhar, e o erro chega a quem pediu", async () => {
    const seen: string[] = [];
    await expect(runDelete(steps(seen, "before"))).rejects.toThrow("não parou");
    expect(seen).toEqual(["antes", "depois"]);
  });

  it("o depois roda se o pedido falhar", async () => {
    const seen: string[] = [];
    await expect(runDelete(steps(seen, "request"))).rejects.toThrow("recusou");
    expect(seen).toEqual(["antes", "pedido", "depois"]);
  });
});
