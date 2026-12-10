import { CSS_EASE_IN, CSS_EASE_OUT, reducedMotion } from "./tokens";

/** A interface atrás de uma tela cheia: a coluna e o menu, as barras de baixo e o painel da direita. */
const CHROME = ".shell, .mobile-dock, .control-bar, .now-side";
const running = new WeakMap<HTMLElement, Animation>();

function chrome(): HTMLElement[] {
  const all = [...document.querySelectorAll<HTMLElement>(CHROME)];
  // quem está dentro de outro da lista esmaece junto com ele (sem multiplicar a opacidade)
  return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
}

/**
 * A opacidade em que o elemento está agora, sem pedir o estilo calculado: o fade começa logo depois de o
 * React mexer no DOM (abrir ou fechar o Tocando agora), e `getComputedStyle` ali fazia o navegador
 * recalcular o estilo e o layout da página inteira na hora (as consultas de contêiner pedem layout),
 * para depois recalcular de novo no quadro. No meio de um fade, o ponto dele; fora, o estilo inline
 * (o fim do último fade) ou 1.
 */
export function currentOpacity(el: Pick<HTMLElement, "style">, anim?: Pick<Animation, "playState" | "effect">): number {
  if (anim && anim.playState === "running" && anim.effect) {
    const progress = anim.effect.getComputedTiming().progress;
    const frames = "getKeyframes" in anim.effect ? (anim.effect as KeyframeEffect).getKeyframes() : [];
    if (typeof progress === "number" && frames.length === 2) {
      const a = Number(frames[0].opacity);
      const b = Number(frames[1].opacity);
      if (Number.isFinite(a) && Number.isFinite(b)) return a + (b - a) * progress;
    }
  }
  const inline = el.style.opacity;
  return inline === "" ? 1 : parseFloat(inline) || 0;
}

/**
 * Esmaece (0) ou traz de volta (1) a interface atrás de uma tela cheia (Tocando agora, mini player
 * do app). A opacidade fica no estilo inline: é o que o vidro do fundo lê (silk/scene.ts), então os
 * painéis somem do vidro junto com o DOM. Na volta, o estilo inline sai no fim. A promessa termina
 * quando o fade acaba (ou quando outro fade toma o lugar dele).
 */
export function fadeChrome(to: 0 | 1): Promise<void> {
  const reduced = reducedMotion();
  const duration = reduced ? 120 : to === 0 ? 200 : 220;
  const done: Promise<unknown>[] = [];
  for (const el of chrome()) {
    const from = currentOpacity(el, running.get(el));
    running.get(el)?.cancel();
    el.style.opacity = String(to);
    if (typeof el.animate !== "function") {
      if (to === 1) el.style.opacity = "";
      continue;
    }
    const a = el.animate([{ opacity: from }, { opacity: to }], { duration, easing: to === 0 ? CSS_EASE_IN : CSS_EASE_OUT });
    running.set(el, a);
    done.push(a.finished.catch(() => {}));
    if (to === 1) {
      a.finished.then(
        () => {
          if (running.get(el) !== a) return;
          running.delete(el);
          el.style.opacity = "";
        },
        () => {},
      );
    }
  }
  return Promise.all(done).then(() => {});
}
