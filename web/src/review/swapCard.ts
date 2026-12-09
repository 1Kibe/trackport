// Lógica pura do cartão "Escolhas e trocas de áudio" da aba Downloads. Testada em swapCard.test.ts.
import { plural } from "../format";
import type { ReviewItem, ReviewTotals } from "../types";

/** As músicas do cartão: trocas em qualquer situação e escolhas já enviadas (não as que esperam). */
export const cardRows = (items: ReviewItem[]): ReviewItem[] => items.filter((i) => i.type === "swap" || i.state !== "pending");

/** "Na fila", "Baixando 46%", "Concluída", "Cancelada", "Erro: motivo". */
export function stateLabel(item: ReviewItem): string {
  switch (item.state) {
    case "pending":
    case "queued":
      return "Na fila";
    case "downloading":
      return item.progress > 0 ? `Baixando ${Math.round(item.progress * 100)}%` : "Baixando";
    case "done":
      return "Concluída";
    case "cancelled":
      return "Cancelada";
    case "error":
      return item.error ? `Erro: ${item.error}` : "Erro";
  }
}

/** Os totais do servidor (certos mesmo quando concluídas saíram da lista); sem eles, conta a lista. */
export function cardTotals(items: ReviewItem[], server: ReviewTotals | null | undefined): ReviewTotals {
  if (server) return server;
  const out: ReviewTotals = { queued: 0, downloading: 0, done: 0, cancelled: 0, error: 0 };
  for (const i of cardRows(items)) {
    if (i.state === "pending") out.queued += 1;
    else out[i.state] += 1;
  }
  return out;
}

/** "3 na fila · 1 baixando · 5 concluídas · 2 com erro" (o que é zero fica de fora). */
export function totalsText(t: ReviewTotals): string {
  return [
    t.queued > 0 && `${t.queued} na fila`,
    t.downloading > 0 && `${t.downloading} baixando`,
    t.done > 0 && plural(t.done, "concluída", "concluídas"),
    t.cancelled > 0 && plural(t.cancelled, "cancelada", "canceladas"),
    t.error > 0 && `${t.error} com erro`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Os totais do celular numa linha: o mesmo de `totalsText`, sem as canceladas (que não aparecem no cartão). */
export const totalsLine = (t: ReviewTotals): string => totalsText({ ...t, cancelled: 0 });

/** O aviso de que a lista passou do limite e as concluídas mais antigas saíram dela. */
export function trimmedNotice(trimmed: number): string {
  if (trimmed <= 0) return "";
  return `${plural(trimmed, "concluída mais antiga saiu", "concluídas mais antigas saíram")} da lista para ela não crescer sem limite. Os totais continuam certos.`;
}

/** Várias trocas fora de uma janela aberta: um aviso só, com o resumo (os detalhes ficam em Downloads). */
export function noticeSummary(states: string[]): string {
  const running = states.filter((s) => s === "queued" || s === "downloading").length;
  const done = states.filter((s) => s === "done").length;
  const failed = states.filter((s) => s === "error").length;
  const parts = [
    ...(running ? [`${running} em andamento`] : []),
    ...(done ? [plural(done, "concluída", "concluídas")] : []),
    ...(failed ? [`${failed} com erro`] : []),
  ];
  return `${states.length} trocas de áudio: ${parts.join(", ")}`;
}