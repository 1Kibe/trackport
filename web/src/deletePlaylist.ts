// Excluir playlist: os textos da janela e do aviso, a partir do plano que o servidor mandou.
import { plural } from "./format";
import type { DeleteMode, DeletePlan, DeleteResult, TrashNotice } from "./types";

const STAY: Record<string, string> = {
  favorite: "favorita",
  other_playlist: "está em outra playlist",
  different_audio: "outro áudio em Todas as músicas",
  doubt: "não deu para conferir",
};

/** Por que uma música fica na opção "com as músicas". */
export function stayLabel(reason: string): string {
  return STAY[reason] ?? STAY.doubt;
}

function folderLine(plan: DeletePlan): string {
  const songs = plural(plan.songs, "música", "músicas");
  const others = plan.others ? ` e ${plural(plan.others, "outro arquivo", "outros arquivos")}` : "";
  return `A pasta da playlist vai para a Lixeira, com ${songs}${others}.`;
}

/** O que vai acontecer, frase por frase, na opção escolhida. */
export function planLines(plan: DeletePlan, mode: DeleteMode): string[] {
  const lines = [folderLine(plan)];
  if (mode === "playlist") {
    lines.push("As músicas continuam em Todas as músicas.");
    if (plan.to_library) {
      lines.push(
        `${plural(plan.to_library, "música que só estava nesta playlist entra", "músicas que só estavam nesta playlist entram")} em Todas as músicas antes.`,
      );
    }
    if (plan.different) {
      lines.push(
        `${plural(plan.different, "música tem", "músicas têm")} outro áudio com o mesmo nome em Todas as músicas: a versão desta playlist vai com a pasta.`,
      );
    }
    lines.push("Quase nenhum espaço é liberado: as músicas continuam guardadas.");
    return lines;
  }
  const w = plan.with_songs;
  if (w.trash) {
    const lyrics = w.lyrics ? `, com ${plural(w.lyrics, "letra", "letras")}` : "";
    lines.push(
      `${plural(w.trash, "música que só está nesta playlist sai", "músicas que só estão nesta playlist saem")} também de Todas as músicas${lyrics}.`,
    );
  } else {
    lines.push("Nenhuma música sai de Todas as músicas.");
  }
  if (w.stay.length) lines.push(`${plural(w.stay.length, "música fica", "músicas ficam")}.`);
  if (w.to_library) {
    lines.push(`${plural(w.to_library, "música que fica entra", "músicas que ficam entram")} em Todas as músicas antes.`);
  }
  lines.push("O espaço só é liberado quando você esvaziar a Lixeira.");
  return lines;
}

/** Dá para confirmar: a Lixeira pode ser usada e a opção escolhida está disponível. */
export function canConfirm(plan: DeletePlan, mode: DeleteMode): boolean {
  if (!plan.trash.ok) return false;
  return mode === "playlist" || plan.with_songs.available;
}

/** O aviso da abertura, quando uma exclusão tinha sido interrompida. */
export function trashNoticeText(n: TrashNotice): string {
  const parts = ["Uma exclusão foi interrompida."];
  if (n.restored) parts.push(`${plural(n.restored, "arquivo voltou", "arquivos voltaram")} para o lugar de antes.`);
  if (n.kept) {
    parts.push(
      n.kept === 1
        ? "1 arquivo não pôde voltar sozinho e está guardado na pasta de segurança."
        : `${n.kept} arquivos não puderam voltar sozinhos e estão guardados na pasta de segurança.`,
    );
  }
  return parts.join(" ");
}

/**
 * Manda excluir: `before` (para a música atual, se é desta playlist), o pedido, `done` com o resultado e
 * `after` sempre, mesmo se `before` ou o pedido falharem (o erro segue para quem chamou).
 */
export async function runDelete<T>(steps: {
  before: () => Promise<void>;
  request: () => Promise<T>;
  done: (result: T) => void;
  after: () => void;
}): Promise<void> {
  try {
    await steps.before();
    steps.done(await steps.request());
  } finally {
    steps.after();
  }
}

/** A mensagem depois de excluir. */
export function doneText(r: DeleteResult): string {
  const parts = [`A playlist ${r.name} foi para a Lixeira.`];
  if (r.trashed.length) parts.push(`${plural(r.trashed.length, "música também foi", "músicas também foram")}.`);
  if (r.left.length) {
    parts.push(`${plural(r.left.length, "música não pôde ir e continua", "músicas não puderam ir e continuam")} em Todas as músicas.`);
  }
  if (r.safety_kept) parts.push("Alguns arquivos ficaram guardados na pasta de segurança da biblioteca.");
  return parts.join(" ");
}
