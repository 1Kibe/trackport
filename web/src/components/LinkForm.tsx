import { AnimatePresence, motion } from "motion/react";
import { type Ref, type UIEvent, useEffect, useId } from "react";
import { bridge, extractLink } from "../android";
import { Collapse } from "../motion/Collapse";
import { DETAIL, pop } from "../motion/presence";
import type { Job } from "../types";
import { Icon } from "./Icon";
import { glass, usePhone } from "./phone";
import { usePlaylistUpdate } from "./PlaylistUpdate";
import { SPOTIFY, usePasteField } from "./pasteField";

/**
 * O selo do serviço reconhecido no campo. `mode="wait"`: ao trocar de serviço, o selo antigo sai antes
 * de o novo entrar (os dois juntos empurravam o campo).
 */
export function SourceChip({ source }: { source: { name: string; color: string } | null }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {source && (
        <motion.span key={source.name} className="source-chip" {...pop(DETAIL)}>
          <span className="dot" style={{ background: source.color }} />
          {source.name}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/**
 * O campo de uma linha mostra uma linha inteira da lista. O navegador rola só até o cursor aparecer e
 * pararia no meio de duas linhas; aqui a rolagem vai para a linha mais próxima.
 */
function snapLine(e: UIEvent<HTMLTextAreaElement>) {
  const el = e.currentTarget;
  const line = parseFloat(getComputedStyle(el).lineHeight);
  if (!line) return;
  const top = Math.round(el.scrollTop / line) * line;
  if (Math.abs(top - el.scrollTop) > 0.5) el.scrollTop = top;
}

interface Props {
  size?: "large" | "normal" | "inline";
  onCreated: (job: Job) => void;
  inputRef?: Ref<HTMLTextAreaElement>;
  /** recebe links do menu Compartilhar do Android (só a tela inicial liga) */
  acceptShared?: boolean;
}

/**
 * O campo de link em uma linha (o de Downloads). Entende o mesmo que o do Início: um link, ou a lista
 * de músicas colada (de uma mensagem, por exemplo), que abre a confirmação da lista. Um textarea sem
 * quebra de linha, e não um input: o input juntaria as linhas da lista ao colar.
 */
export function LinkForm({ size = "normal", onCreated, inputRef, acceptShared = false }: Props) {
  const phone = usePhone();
  const id = useId();
  // confere a playlist antes: nova já baixa; uma que você já tem mostra o que mudou na origem
  const update = usePlaylistUpdate((job) => {
    field.setText("");
    onCreated(job);
  });
  const field = usePasteField(update);
  const { text, setText, change, paste, source, busy, error, submit } = field;
  // no desktop o campo é o de Downloads do mockup, e o botão diz o que a pessoa quer fazer
  const action = update.busy === "check" ? "Conferindo" : busy ? "Importando" : phone ? "Importar" : "Baixar";
  // link compartilhado: vai para o campo, mas a importação só começa quando você tocar em Importar
  useEffect(() => {
    if (!acceptShared) return;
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
  }, [acceptShared, setText]);

  // O formulário é uma coluna flex: em cima, a grade do campo e do botão; embaixo, o erro e os avisos
  // do Spotify, que abrem e fecham pela altura. Na grade, o gap de uma linha nova pularia.
  return (
    <form
      className={`link-form-stack ${size}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div className={`link-form ${size}`}>
        <label htmlFor={id} className="sr-only">
          Link da playlist, álbum ou faixa, ou uma lista de músicas
        </label>
        <div className={`link-field ${size === "inline" ? "" : glass(phone, "soft")} ${error ? "has-error" : ""}`}>
          <Icon name="link" className="faint" />
          <textarea
            ref={inputRef}
            id={id}
            rows={1}
            wrap="off"
            inputMode="url"
            enterKeyHint="go"
            autoComplete="off"
            spellCheck={false}
            placeholder={size === "large" ? "https://open.spotify.com/playlist/…" : "Link de playlist, álbum ou faixa"}
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            onScroll={size === "inline" ? snapLine : undefined}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          {/* sem a linha de dica do Início: o selo mostra quantas músicas a lista colada trouxe */}
          <SourceChip source={paste.kind === "tracks" ? { ...SPOTIFY, name: `${paste.parsed.ids.length} músicas` } : source} />
        </div>
        <motion.button
          type="submit"
          className={size === "inline" ? "btn-primary import-btn" : "btn-primary"}
          aria-label={size === "inline" ? action : undefined}
          disabled={busy || paste.kind === "empty"}
          whileTap={{ scale: 0.96 }}
          transition={{ type: "spring", stiffness: 400, damping: 30 }}
        >
          {busy ? <Icon name="loader" className="spin" size={18} /> : null}
          <span className={size === "inline" ? "import-label" : undefined}>{action}</span>
          {!busy && <Icon name="arrowRight" size={16} />}
        </motion.button>
      </div>
      <AnimatePresence initial={false}>
        {error && (
          <Collapse key="error" className="form-error">
            <p role="alert" id={`${id}-error`}>
              <Icon name="alert" size={16} /> {error}
            </p>
          </Collapse>
        )}
      </AnimatePresence>
      {update.dialog}
    </form>
  );
}
