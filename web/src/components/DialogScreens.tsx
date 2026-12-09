import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { resizeTiming } from "../motion/collapseMotion";
import { CSS_EASE_OUT, EASE_IN, EASE_OUT, reducedMotion } from "../motion/tokens";

/** A janela (DialogShell) em volta das telas. A folha também leva `data-audio-dialog` (para o foco voltar), mas não anima a altura. */
const modalOf = (el: HTMLElement | null) => el?.closest<HTMLElement>("[data-audio-dialog]:not(.sheet)") ?? null;

/**
 * Telas de dentro de uma janela (carregando, opções, andamento, resultado): a que sai fica por cima,
 * fora do fluxo, e some rápido; a nova entra com fade logo depois. A altura da janela muda numa
 * animação só, da altura de antes para a nova, uma vez por troca de tela (com o conteúdo cortado
 * enquanto isso, e a barra de botões presa embaixo acompanhando a borda). Campos que abrem dentro da
 * mesma tela animam a própria altura (collapseMotion), e a janela acompanha sozinha.
 *
 * Não dá para fazer a janela mudar de tamanho só com transform: a escala deformaria o texto, e um
 * recorte (clip-path) cortaria a sombra do vidro e esconderia a barra de botões até o fim.
 */
export function DialogScreens({ screen, children }: { screen: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(0); // altura da janela no último quadro (também durante a animação)
  const running = useRef<Animation | null>(null);
  const started = useRef(false);

  useLayoutEffect(() => {
    const modal = modalOf(box.current);
    if (!modal) return;
    last.current = modal.offsetHeight;
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => {
      last.current = modal.offsetHeight;
    });
    ro.observe(modal);
    return () => ro.disconnect();
  }, []);
  useEffect(() => () => running.current?.cancel(), []);

  // roda quando uma tela nova entra (antes de desenhar): a janela ainda está com a altura de antes em `last`
  const resize = () => {
    if (!started.current) return void (started.current = true); // a primeira tela entra com a janela
    const modal = modalOf(box.current);
    if (!modal || typeof modal.animate !== "function") return;
    let from = last.current;
    if (running.current) {
      from = parseFloat(getComputedStyle(modal).height) || from; // no meio de outra troca: parte de onde está
      running.current.cancel();
    }
    const to = modal.offsetHeight;
    const timing = resizeTiming(from, to, reducedMotion());
    if (!timing) return;
    const a = modal.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: timing.duration * 1000, easing: CSS_EASE_OUT });
    // sem barra de rolagem piscando enquanto o conteúdo novo é mais alto que a janela
    modal.style.overflowY = "hidden";
    running.current = a;
    const done = () => {
      if (running.current !== a) return;
      running.current = null;
      modal.style.overflowY = "";
    };
    a.finished.then(done, done);
  };

  return (
    <div ref={box} className="ac-screens">
      <AnimatePresence mode="popLayout" initial={false}>
        <Screen key={screen} onEnter={resize}>
          {children}
        </Screen>
      </AnimatePresence>
    </div>
  );
}

function Screen({ onEnter, children }: { onEnter: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  const enter = useRef(onEnter);
  enter.current = onEnter;
  useLayoutEffect(() => enter.current(), []);

  // a tela que sai não recebe foco nem clique, e o foco inicial (useRefocus) acha só o da tela nova
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.inert = !present;
    const [from, to] = present ? ["data-autofocus-out", "data-autofocus"] : ["data-autofocus", "data-autofocus-out"];
    el.querySelectorAll(`[${from}]`).forEach((n) => {
      n.removeAttribute(from);
      n.setAttribute(to, "");
    });
  }, [present]);

  return (
    <motion.div
      ref={ref}
      className="ac-screen"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.18, delay: 0.04, ease: EASE_OUT } }}
      exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE_IN } }}
    >
      {children}
    </motion.div>
  );
}
