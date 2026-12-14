import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useState } from "react";
import { EASE_IN, EASE_OUT } from "../motion/tokens";

/** A mola de todos os destaques do app: deslizam igual. */
const SLIDE = { type: "spring", stiffness: 500, damping: 40 } as const;
const FADE = { duration: 0.15, ease: EASE_OUT };

/** Onde está o destaque de um grupo que pode ficar sem escolha (ver `useMarkSpot`). */
export interface MarkSpot {
  /** o item com o destaque: o escolhido ou, sem escolha, o último que foi */
  key: string | null;
  /** há um escolhido? sem ele o destaque some ali mesmo, com fade */
  shown: boolean;
  /** estava escondido: aparece no lugar novo, em vez de vir deslizando de onde sumiu */
  fresh: boolean;
}

/** Para grupos que podem ficar sem escolha (as playlists do menu, os modos do equalizador). */
export function useMarkSpot(chosen: string | null): MarkSpot {
  const [spot, setSpot] = useState<MarkSpot>({ key: chosen, shown: chosen !== null, fresh: false });
  const next = nextSpot(spot, chosen);
  if (next !== spot) setSpot(next);
  return next;
}

export function nextSpot(spot: MarkSpot, chosen: string | null): MarkSpot {
  if (chosen === null) return spot.shown ? { ...spot, shown: false, fresh: false } : spot;
  return spot.shown && spot.key === chosen ? spot : { key: chosen, shown: true, fresh: !spot.shown };
}

interface Props {
  /** este é o item escolhido */
  on: boolean;
  /** o mesmo nos itens de um grupo, e só nele */
  layoutId: string;
  className: string;
  /** raio do destaque: com ele no estilo, o motion corrige o canto enquanto o destaque estica */
  radius?: number;
  /** grupo que pode ficar sem escolha: aí `on` é `spot.key === este item` */
  spot?: MarkSpot;
}

/**
 * O fundo do item escolhido num grupo de opções (abas, chips, menu, listas), no padrão de todo o app: um só
 * destaque, que desliza do item de antes ao novo (layoutId). O `layoutDependency` de cada item deixa o
 * deslize só para a troca: se a lista muda de tamanho ou de lugar, o destaque vai junto com o item. Com movimento reduzido, nada desliza: o destaque
 * some de um e aparece no outro com fade.
 */
export function ActiveMark({ on, layoutId, className, radius, spot }: Props) {
  const reduce = useReducedMotion();
  const item = useId();
  const style = radius === undefined ? undefined : { borderRadius: radius };
  if (reduce) {
    return (
      <AnimatePresence initial={false}>
        {on && spot?.shown !== false && (
          <motion.span
            key="mark"
            className={className}
            style={style}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: FADE }}
            exit={{ opacity: 0, transition: { duration: 0.1, ease: EASE_IN } }}
          />
        )}
      </AnimatePresence>
    );
  }
  if (!on) return null;
  const fade = spot && { initial: { opacity: spot.fresh ? 0 : 1 }, animate: { opacity: spot.shown ? 1 : 0 } };
  return (
    <motion.span
      layoutId={layoutId}
      layoutDependency={item}
      className={className}
      style={style}
      aria-hidden="true"
      {...fade}
      transition={{ layout: spot?.fresh ? { duration: 0 } : SLIDE, opacity: FADE }}
    />
  );
}
