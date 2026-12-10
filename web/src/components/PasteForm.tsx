import { AnimatePresence, motion } from "motion/react";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef } from "react";
import { ANDROID, bridge, extractLink } from "../android";
import { LINK_EVENT, takeLink } from "../dropLink";
import { Collapse } from "../motion/Collapse";
import { Icon } from "./Icon";
import { glass, usePhone } from "./phone";
import { SourceChip } from "./LinkForm";
import type { usePlaylistUpdate } from "./PlaylistUpdate";
import { usePasteField } from "./pasteField";
import { pasteFromClipboard } from "./pasteLogic";

const MAX_HEIGHT = 132; // o campo cresce até umas 5 linhas e depois rola

interface Props {
  update: ReturnType<typeof usePlaylistUpdate>;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * O campo do Início: um só, que entende o que foi colado. Um link segue como sempre; duas ou mais
 * músicas do Spotify abrem a confirmação da lista; playlist com músicas (ou várias playlists) só explica.
 * Um textarea, e não um input: o input juntaria as linhas da lista ao colar.
 */
export function PasteForm({ update, fieldRef }: Props) {
  const phone = usePhone();
  const { text, setText, change, paste, source, busy, error, submit } = usePasteField(update);
  const id = useId();

  // o botão Colar lê a área de transferência; sem permissão ou vazia, só põe o foco no campo
  async function pasteClick() {
    const read = typeof navigator !== "undefined" && navigator.clipboard ? () => navigator.clipboard.readText() : () => Promise.reject(new Error("sem área de transferência"));
    const got = await pasteFromClipboard(read);
    if (got !== null) change(got);
    fieldRef.current?.focus();
  }

  // link compartilhado pelo menu Compartilhar do Android: vai para o campo, mas a importação só começa
  // quando você tocar em Continuar
  useEffect(() => {
    const receive = (shared: string) => {
      const found = extractLink(shared);
      if (found) setText(found);
    };
    try {
      receive(bridge()?.takeSharedText() ?? "");
    } catch {
      /* ponte indisponível */
    }
    const onShare = (e: Event) => receive(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("trackport-share", onShare);
    return () => window.removeEventListener("trackport-share", onShare);
  }, []);

  // link solto na janela (ou trazido pela busca): vai para o campo e começa, como quem colou e apertou
  // Continuar. Pega ao montar (veio de outra tela) e a cada aviso; "" só pede o foco.
  const latest = useRef({ change, submit });
  latest.current = { change, submit };
  useEffect(() => {
    const receive = () => {
      const link = takeLink();
      if (link === null) return;
      if (link) latest.current.change(link);
      fieldRef.current?.focus();
      if (link) void latest.current.submit(link);
    };
    receive();
    window.addEventListener(LINK_EVENT, receive);
    return () => window.removeEventListener(LINK_EVENT, receive);
  }, [fieldRef]);

  // o campo cresce com o texto; vazio, com o texto de exemplo (que quebra em duas linhas no celular).
  // Mede de novo quando a largura muda (a abertura anima o painel, e a primeira medida pode sair menor).
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      width = el.clientWidth;
      el.style.height = "auto";
      const empty = !el.value;
      if (empty) el.value = el.placeholder; // só para medir: volta vazio antes de desenhar
      const height = el.scrollHeight;
      if (empty) el.value = "";
      el.style.height = `${Math.min(height, MAX_HEIGHT)}px`;
    };
    fit();
    const observer = new ResizeObserver(() => el.clientWidth !== width && fit());
    observer.observe(el);
    // a fonte da interface pode chegar depois da primeira medida e mudar a quebra das linhas
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", fit);
    let alive = true;
    void fonts?.ready.then(() => alive && fit());
    return () => {
      alive = false;
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, [text, fieldRef]);

  return (
    <form
      className="link-form large paste-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Cole um link ou uma lista de músicas
      </label>
      <div className={`link-field ${glass(phone, "soft")} multi ${error ? "has-error" : ""}`}>
        <Icon name="link" className="faint" />
        <textarea
          ref={fieldRef}
          id={id}
          rows={1}
          autoComplete="off"
          spellCheck={false}
          placeholder="Cole um link ou uma lista de músicas"
          value={text}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          aria-invalid={!!error}
          aria-describedby={`${id}-hint ${error ? `${id}-error` : ""}`}
        />
        <SourceChip source={source} />
        {phone ? (
          <button type="button" className="paste-btn" onClick={() => void pasteClick()}>
            <Icon name="copy" size={16} />
            Colar
          </button>
        ) : (
          // o nome fica no botão: em área estreita o desktop deixa só o ícone
          <button type="button" className="paste-btn" aria-label="Colar" title="Colar" onClick={() => void pasteClick()}>
            <Icon name="copy" size={16} />
            <span>Colar</span>
            {/* o app do Android deitado usa este layout, sem teclado */}
            {!ANDROID && <kbd className="kbd">Ctrl V</kbd>}
          </button>
        )}
      </div>
      <motion.button
        type="submit"
        className="btn-primary"
        disabled={busy || paste.kind === "empty"}
        whileTap={{ scale: 0.96 }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
      >
        {busy ? <Icon name="loader" className="spin" size={18} /> : null}
        {update.busy === "check" ? "Conferindo" : busy ? "Importando" : "Continuar"}
        {!busy && <Icon name="arrowRight" size={16} />}
      </motion.button>
      <p className="paste-hint small muted" id={`${id}-hint`} aria-live="polite">
        {paste.kind === "tracks"
          ? `${paste.parsed.ids.length} músicas encontradas`
          : phone
            ? "Spotify, Deezer ou YouTube Music. Links de playlist do Spotify trazem até 100 músicas."
            : `Playlists do Spotify por link trazem até 100 músicas.${ANDROID ? "" : " Também dá para arrastar o link para a janela."}`}
      </p>
      {/* O erro e os avisos do Spotify ficam numa coluna flex, na linha de sempre do erro (vazia, sem
          altura): abrem e fecham pela altura sem o gap pular, o que na grade não dá. */}
      <div className="form-notes">
        <div className="form-error" role="alert" id={`${id}-error`}>
          <AnimatePresence initial={false}>
            {error && (
              <Collapse key="error">
                <p>
                  <Icon name="alert" size={16} /> {error}
                </p>
              </Collapse>
            )}
          </AnimatePresence>
        </div>
        {update.dialog}
      </div>
    </form>
  );
}
