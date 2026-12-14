import { AnimatePresence, motion } from "motion/react";
import { type CSSProperties, useState } from "react";
import { EASE_IN, EASE_OUT } from "../motion/tokens";

/**
 * Conta os saltos da letra: de uma linha para a vizinha ela rola; outra música, outra letra ou um ponto
 * distante (a pessoa arrastou a barra) é um salto, e o conjunto inteiro troca com um fade.
 */
export function nextJump(seen: { of: unknown; at: number; jumps: number }, of: unknown, at: number) {
  if (seen.of === of && seen.at === at) return seen;
  const near = seen.of === of && Math.abs(at - seen.at) <= 1;
  return { of, at, jumps: near ? seen.jumps : seen.jumps + 1 };
}

interface Props {
  /** de que letra são as linhas (o objeto que o useLyrics devolve): mudou, é outra letra */
  of: unknown;
  lines: string[];
  /** a linha que está tocando; -1: nenhuma ainda, ou letra sem sincronia */
  at: number;
  /** quantas linhas aparecem, e quantas delas vêm antes da atual */
  rows: number;
  before?: number;
  /** no lugar das linhas (buscando, sem letra, instrumental): fica no meio da mesma caixa */
  note?: string;
  className: string;
}

/**
 * As linhas da vez nos cartões da letra. Cada linha é um elemento só, que sobe de lugar e muda de tamanho
 * e de cor quando a música avança (LyricRoll.css), em vez de o texto trocar de uma vez. A caixa tem sempre a
 * mesma altura. Uma linha antes e uma depois das visíveis ficam prontas e transparentes: é de lá que elas
 * entram e para lá que saem.
 */
export function LyricRoll({ of, lines, at, rows, before = 0, note, className }: Props) {
  const [seen, setSeen] = useState({ of, at, jumps: 0 });
  const now = nextJump(seen, of, at);
  if (now !== seen) setSeen(now);
  const top = at >= 0 ? at - before : 0;
  const shown = [];
  for (let i = Math.max(0, top - 1); i <= Math.min(lines.length - 1, top + rows); i++) shown.push(i);
  return (
    <span className={`lyric-roll ${className}`}>
      <AnimatePresence initial={false}>
        <motion.span
          key={now.jumps}
          className="lyric-set"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.24, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.16, ease: EASE_IN } }}
        >
          {note ? (
            <span className="lyric-note">{note}</span>
          ) : (
            shown.map((i) => {
              const slot = i - top;
              const off = slot < 0 || slot >= rows;
              return (
                <span
                  key={i}
                  className={`lyric-row${i === at ? " is-now" : ""}${off ? " is-off" : ""}`}
                  aria-hidden={off || undefined}
                  style={{ "--slot": slot } as CSSProperties}
                >
                  {lines[i]}
                </span>
              );
            })
          )}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
