import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, useId, useState } from "react";
import { ApiError } from "../api";
import { collapseMotion } from "../motion/collapseMotion";
import { listenMode } from "../preview/controller";
import { usePreview } from "../preview/context";
import { usePlayer } from "../player";
import { audioServiceName, durationLine, errorText, optionSource, reasonLabels, videoUrl, visibleOptions } from "../review/logic";
import type { ReviewOption } from "../types";
import { TOLERANCE_S } from "../review/durationLook";
import { Icon } from "./Icon";
import { usePhone } from "./phone";
import { ListenInline } from "./PreviewControl";

/** A capa pequena das janelas e do cartão de trocas; sem endereço (ou se ela falhar), um quadrado liso. */
export function AudioCover({ src, className = "ac-cover" }: { src: string; className?: string }) {
  const [broken, setBroken] = useState("");
  if (!src || broken === src) return <span className={className} aria-hidden="true" />;
  // a capa que vem de fora (a da faixa na origem) não recebe o endereço desta página
  return <img className={className} src={src} alt="" loading="lazy" referrerPolicy={src.startsWith("http") ? "no-referrer" : undefined} onError={() => setBroken(src)} />;
}

/** De quem é a prévia: a pendência ("review") ou a música em troca ("swap"). */
export interface ListenScope {
  kind: "swap" | "review";
  id: string;
}

/** Texto curto em português para um erro de rede ou da API (nunca o erro cru). */
export function apiMessage(e: unknown): string {
  if (e instanceof ApiError) return errorText({ status: e.status, code: e.code, message: e.message });
  return "Não consegui falar com o TrackPort.";
}

/**
 * "Ouvir": neste computador toca a prévia na própria janela; nos outros aparelhos abre o áudio no
 * serviço dele (YouTube Music ou SoundCloud) em outra aba. Nos dois casos pausa o player e não escolhe a
 * opção.
 */
function Listen({ option, scope }: { option: ReviewOption; scope?: ListenScope }) {
  const player = usePlayer();
  const preview = usePreview();
  const phone = usePhone();
  const url = videoUrl(option.video_id);
  const mode = scope ? listenMode(preview.local, option.video_id) : url ? "link" : "none";
  if (mode === "none" || !url) return null; // id fora do formato: nunca monta o endereço
  if (mode === "inline" && scope) {
    // no celular o botão é só "Ouvir": o nome da fonte vai no rótulo para quem usa leitor de tela
    const name = option.title || "a opção";
    const label = phone ? `${name} no ${audioServiceName(option.video_id, option.service)}` : name;
    return <ListenInline label={label} videoId={option.video_id} target={{ ...scope, videoId: option.video_id }} />;
  }
  return (
    <a
      className="btn-ghost small-btn ac-listen"
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Ouvir ${option.title} no ${audioServiceName(option.video_id, option.service)} (abre em outra aba)`}
      onClick={() => {
        if (player.playing) player.toggle();
      }}
    >
      <Icon name="play" size={13} /> Ouvir
    </a>
  );
}

interface OptionListProps {
  options: ReviewOption[];
  /** ids do que a pessoa buscou ou colou: aparecem sempre */
  manual: ReadonlySet<string>;
  selected: string;
  onSelect: (videoId: string) => void;
  expanded: boolean;
  onExpand: () => void;
  /** nome do grupo de botões de opção (único por música) */
  name: string;
  labelledBy: string;
  /** de quem são as opções (para ouvir na janela); sem isso, "Ouvir" abre o serviço do áudio */
  listen?: ListenScope;
}

/**
 * Opções como grupo de botões de opção: nada vem marcado; mostra 5 e libera até 10. Opções que chegam
 * depois (Mostrar mais, busca, link colado) abrem espaço e aparecem, em vez de empurrar tudo de uma vez.
 */
export function OptionList({ options, manual, selected, onSelect, expanded, onExpand, name, labelledBy, listen }: OptionListProps) {
  const phone = usePhone();
  const { shown, canExpand } = visibleOptions(options, expanded, manual);
  // invólucro sem padding nem borda: a altura vai a zero sem a opção mudar de desenho (no desktop as opções
  // ficam a 2 px uma da outra, desk.css)
  const reveal = collapseMotion({ gap: phone ? 8 : 2 });
  return (
    <div className="ac-options" role="radiogroup" aria-labelledby={labelledBy}>
      <AnimatePresence initial={false}>
        {shown.map((o) => {
          const reasons = o.current ? [] : reasonLabels(o.reasons); // no áudio atual, avisos de diferença não fazem sentido
          const rejected = o.verdict === "rejected";
          const id = `${name}-${o.video_id}`;
          const off = !o.current && o.diff !== null && Math.abs(o.diff) > TOLERANCE_S;
          const line = durationLine(o.duration, o.diff, !!o.current);
          const cut = line.indexOf(" · ") + 3; // onde começa a diferença para a origem
          return (
            <motion.div key={o.video_id} className="ac-opt-wrap" {...reveal}>
              <div className={`ac-opt ${selected === o.video_id ? "is-selected" : ""} ${rejected ? "is-rejected" : ""} ${o.current ? "is-current" : ""}`}>
                <label className="ac-opt-main" htmlFor={id}>
                  <input
                    id={id}
                    type="radio"
                    name={name}
                    value={o.video_id}
                    checked={selected === o.video_id}
                    disabled={!!o.current}
                    aria-describedby={`${id}-info`}
                    onChange={() => onSelect(o.video_id)}
                  />
                  <span className="ac-opt-text">
                    <span className="ac-opt-title">{o.title || "Sem título"}</span>
                    <span className="small muted ac-opt-channel">{optionSource(o)}</span>
                    <span className={phone ? `small muted ac-dur${off ? " is-off" : ""}` : "small muted"} id={`${id}-info`}>
                      {/* no celular a linha inteira fica âmbar; no desktop, só a diferença */}
                      {!phone && off && cut > 2 ? (
                        <>
                          {line.slice(0, cut)}
                          <span className="ac-diff">{line.slice(cut)}</span>
                        </>
                      ) : (
                        line
                      )}
                    </span>
                    <span className="ac-chips">
                      {o.current && <span className="ac-chip tone-accent">Áudio atual</span>}
                      {o.verdict === "sure" && <span className="ac-chip tone-ok">Parece ser o certo</span>}
                      {o.official && <span className="ac-chip">Faixa do catálogo</span>}
                      {reasons.map((r) => (
                        <span key={r} className={`ac-chip ${rejected ? "tone-danger" : "tone-warn"}`}>
                          {r}
                        </span>
                      ))}
                    </span>
                    {rejected && (
                      <span className="small tone-danger ac-reject-note">
                        <Icon name="alert" size={13} /> {reasons.length ? "Não combina com a sua música." : "Não parece ser a mesma música."}
                      </span>
                    )}
                  </span>
                </label>
                <Listen option={o} scope={listen} />
              </div>
            </motion.div>
          );
        })}
        {canExpand && (
          <motion.div key="mostrar-mais" className="ac-more-wrap" {...reveal}>
            <button type="button" className="btn-ghost small-btn ac-more" onClick={onExpand}>
              Mostrar mais
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface FinderProps {
  initialQuery: string;
  defaultOpen: boolean;
  onSearch: (query: string) => Promise<ReviewOption[]>;
  onLink: (link: string) => Promise<ReviewOption>;
  /** os resultados entram nas opções (nada é escolhido nem baixado) */
  onAdd: (options: ReviewOption[], pin: boolean) => void;
  announce: (text: string) => void;
}

/** "Buscar com outras palavras" e "Colar outro link". */
export function ManualFinder({ initialQuery, defaultOpen, onSearch, onLink, onAdd, announce }: FinderProps) {
  const uid = useId();
  const [searchOpen, setSearchOpen] = useState(defaultOpen);
  const [linkOpen, setLinkOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"" | "search" | "link">("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const run = async (kind: "search" | "link", e: FormEvent) => {
    e.preventDefault();
    const text = (kind === "search" ? query : link).trim();
    if (!text || busy) return;
    setBusy(kind);
    setError("");
    setNote("");
    try {
      if (kind === "search") {
        const found = await onSearch(text);
        onAdd(found, false);
        const msg = found.length ? `${found.length === 1 ? "1 resultado" : `${found.length} resultados`} adicionado${found.length === 1 ? "" : "s"} às opções.` : "Nada encontrado com essas palavras.";
        setNote(msg);
        announce(msg);
      } else {
        const found = await onLink(text);
        onAdd([found], true);
        setLink("");
        setNote("Áudio adicionado às opções.");
        announce("Áudio adicionado às opções.");
      }
    } catch (err) {
      const msg = apiMessage(err);
      setError(msg);
    } finally {
      setBusy("");
    }
  };

  // campos e mensagens abrem espaço e aparecem (e somem do mesmo jeito) dentro do `gap` de 8 px
  const reveal = collapseMotion({ gap: 8 });
  return (
    <div className="ac-finder">
      <div className="ac-finder-row">
        <button type="button" className="link-btn" aria-expanded={searchOpen} aria-controls={`${uid}-search`} onClick={() => setSearchOpen((v) => !v)}>
          Buscar com outras palavras
        </button>
        <button type="button" className="link-btn" aria-expanded={linkOpen} aria-controls={`${uid}-link`} onClick={() => setLinkOpen((v) => !v)}>
          Colar outro link
        </button>
      </div>
      <AnimatePresence initial={false}>
        {searchOpen && (
          <motion.form key="busca" id={`${uid}-search`} className="ac-form" onSubmit={(e) => run("search", e)} {...reveal}>
            <label className="sr-only" htmlFor={`${uid}-q`}>
              Palavras da busca
            </label>
            <input id={`${uid}-q`} className="field-input" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
            <button type="submit" className="btn-ghost" disabled={!!busy || !query.trim()}>
              {busy === "search" ? <Icon name="loader" size={15} className="spin" /> : <Icon name="search" size={15} />} Buscar
            </button>
          </motion.form>
        )}
        {linkOpen && (
          <motion.form key="link" id={`${uid}-link`} className="ac-form" onSubmit={(e) => run("link", e)} {...reveal}>
            <label className="sr-only" htmlFor={`${uid}-l`}>
              Link do vídeo no YouTube ou YouTube Music, ou da faixa no SoundCloud
            </label>
            <input
              id={`${uid}-l`}
              className="field-input"
              value={link}
              maxLength={500}
              placeholder="Link do YouTube Music ou do SoundCloud"
              onChange={(e) => setLink(e.target.value)}
              spellCheck={false}
              inputMode="url"
            />
            <button type="submit" className="btn-ghost" disabled={!!busy || !link.trim()}>
              {busy === "link" ? <Icon name="loader" size={15} className="spin" /> : <Icon name="link" size={15} />} Adicionar
            </button>
          </motion.form>
        )}
        {error && (
          <motion.p key="erro" className="tone-danger small" role="alert" {...reveal}>
            <Icon name="alert" size={14} /> {error}
          </motion.p>
        )}
        {note && !error && (
          <motion.p key="nota" className="small muted" {...reveal}>
            {note}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
