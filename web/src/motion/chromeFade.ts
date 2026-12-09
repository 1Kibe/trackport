import { CSS_EASE_IN, CSS_EASE_OUT, reducedMotion } from "./tokens";

/** A interface atrás de uma tela cheia: a coluna e o menu, as barras de baixo e o cartão lateral. */
const CHROME = ".shell, .player-bar, .mobile-dock, .control-bar, .now-side";
const running = new WeakMap<HTMLElement, Animation>();

function chrome(): HTMLElement[] {
  const all = [...document.querySelectorAll<HTMLElement>(CHROME)];
  // quem está dentro de outro da lista esmaece junto com ele (sem multiplicar a opacidade)
  return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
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
    const from = parseFloat(getComputedStyle(el).opacity) || 0;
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
