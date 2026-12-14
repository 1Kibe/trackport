// Janela "Qual é o áudio certo?": a pessoa escolhe, uma música por vez, o áudio das que o
// TrackPort não teve certeza ("queue"), ou troca o áudio de uma música já baixada ("swap").
// Nada é escolhido sozinho e nada baixa antes de a pessoa confirmar.
import { AnimatePresence, motion, useIsPresent, usePresence } from "motion/react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID } from "../android";
import { api } from "../api";
import { collapseMotion } from "../motion/collapseMotion";
import { EASE_IN, EASE_OUT } from "../motion/tokens";
import { clock } from "../format";
import { coverUrl, usePlayer } from "../player";
import { type SwapTarget, useReview } from "../review/context";
import { composeOptions, nextToReview, optionSource, sessionOrder, stillOffered, waitingItems } from "../review/logic";
import type { ReviewOption, SwapOptions } from "../types";
import { usePreviewScope } from "../preview/context";
import { ListenCurrent } from "./PreviewControl";
import { AudioCover, ManualFinder, OptionList, apiMessage } from "./AudioOptions";
import { DialogScreens } from "./DialogScreens";
import { usePhone } from "./phone";
import { Sheet } from "./Sheet";
import { closeMs } from "./sheetLife";
import { Icon } from "./Icon";
import { useDialog, useRefocus } from "./useDialog";

const NEED_CHOICE = "Escolha um áudio antes.";
const SWAP_WARNING = "O áudio atual será apagado quando o novo estiver pronto. Não será possível recuperá-lo.";
const LATER_HINT = "Para trocar depois, abra o menu da música e escolha Trocar áudio.";

/**
 * Aviso de erro na linha de cima dos botões: abre espaço e aparece, e some do mesmo jeito. A barra de
 * botões quebra linha; o espaço entre as linhas é a margem de cima de cada item (styles.css), que vai
 * a zero junto com a altura.
 */
function FootError({ text }: { text: string }) {
  return (
    <AnimatePresence initial={false}>
      {text && (
        <motion.p key="erro" className="ac-foot tone-danger small" role="alert" {...collapseMotion({ margin: 8 })}>
          <Icon name="alert" size={14} /> {text}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

interface ShellProps {
  title: string;
  sub?: string;
  opener: HTMLElement | null;
  onClose: () => void;
  announce: string;
  children: ReactNode;
  /** classe a mais na janela (por exemplo, uma largura diferente) */
  className?: string;
  /** id da folha na loja: no celular, a janela abre como folha alta em vez de modal */
  sheet?: string;
}

/** Só a folha se registra na saída do AnimatePresence (o modal sai pelas animações dele; registrar sem chamar `safeToRemove` o prenderia na tela). */
export const presenceSubscribe = (mode: "sheet" | "modal"): boolean => mode === "sheet";

/** Folha só no celular e só quando a janela pede (`sheet`); o resto continua modal. */
export const shellMode = (phone: boolean, sheet?: string): "sheet" | "modal" => (phone && sheet ? "sheet" : "modal");

/**
 * No desktop, o miolo da janela rola entre o topo e o rodapé, que ficam parados (desk.css). No celular
 * quem rola é a folha, e nada muda.
 */
export function DialogScroll({ children }: { children: ReactNode }) {
  return usePhone() ? <>{children}</> : <div className="ac-scroll">{children}</div>;
}

/** A moldura: janela de verdade (foco preso, Esc, foco volta ao botão), tela cheia no celular. */
export function DialogShell({ title, sub, opener, onClose, announce, children, className, sheet }: ShellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const phone = usePhone();
  const asSheet = shellMode(phone, sheet) === "sheet";
  // na folha, quem prende o foco e fecha no Esc é a própria folha (o `ref` fica sem uso, e o efeito sai cedo)
  useDialog(ref, onClose, opener);
  // saindo (AnimatePresence no ReviewProvider): não recebe mais cliques
  const present = useIsPresent();
  const [here, safeToRemove] = usePresence(presenceSubscribe(asSheet ? "sheet" : "modal"));
  // na folha: ao sair, ela desce (`open={false}`) e só depois a moldura sai da árvore
  useEffect(() => {
    if (!asSheet || here) return;
    const t = window.setTimeout(() => safeToRemove?.(), closeMs());
    return () => window.clearTimeout(t);
  }, [asSheet, here, safeToRemove]);
  if (asSheet && sheet) {
    return (
      <Sheet id={sheet} open={here} tall title={title} sub={sub} opener={opener} onClose={onClose} panelProps={{ "data-audio-dialog": "" }}>
        <p className="sr-only" role="status" aria-live="polite">
          {announce}
        </p>
        {children}
      </Sheet>
    );
  }
  return createPortal(
    <motion.div
      className="modal-backdrop ac-backdrop"
      style={present ? undefined : { pointerEvents: "none" }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.18, ease: EASE_OUT } }}
      exit={{ opacity: 0, transition: { duration: 0.16, ease: EASE_IN } }}
    >
      <motion.div
        ref={ref}
        className={`modal glass ac-modal${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-audio-dialog=""
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE_OUT } }}
        exit={{ opacity: 0, y: 6, transition: { duration: 0.14, ease: EASE_IN } }}
      >
        <header className="ac-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {sub && <span className="small muted">{sub}</span>}
          </div>
          {/* só a dica: o Esc já fecha a janela (useDialog) */}
          {!phone && !ANDROID && (
            <kbd className="ac-esc" aria-hidden="true">
              Esc
            </kbd>
          )}
          <button type="button" className="btn-ghost icon-only" aria-label="Fechar" title={ANDROID ? "Fechar" : "Fechar (Esc)"} onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <p className="sr-only" role="status" aria-live="polite">
          {announce}
        </p>
        {children}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function SongBox({
  title,
  artist,
  duration,
  cover,
  headingRef,
  children,
}: {
  title: string;
  artist: string;
  duration: number;
  /** endereço da capa (só o desktop mostra) */
  cover: string;
  headingRef?: React.Ref<HTMLDivElement>;
  /** o "Ouvir o áudio atual", quando a música já tem arquivo */
  children?: React.ReactNode;
}) {
  const phone = usePhone();
  const text = (
    <>
      <span className="eyebrow">Na sua playlist</span>
      <strong className="ac-song-title">{title}</strong>
      <span className="small muted">
        {artist || "Artista desconhecido"}
        {duration > 0 ? ` · ${clock(duration)}` : ""}
      </span>
    </>
  );
  return (
    <section className={phone ? "ac-song" : "ac-song ac-song-desk"} aria-label="Na sua playlist" ref={headingRef} tabIndex={-1} data-autofocus="">
      {phone ? (
        text
      ) : (
        <>
          <AudioCover src={cover} />
          <div className="ac-song-text">{text}</div>
        </>
      )}
      {children}
    </section>
  );
}

// ───────────── fila de escolhas ─────────────

interface Draft {
  selected: string;
  searched: ReviewOption[];
  linked: ReviewOption[];
  expanded: boolean;
  error: string;
}
const EMPTY: Draft = { selected: "", searched: [], linked: [], expanded: false, error: "" };

// "pending": a escolha acabou de ser enviada e a lista nova do servidor ainda não chegou
const STATE_TEXT: Record<string, string> = { pending: "Na fila", queued: "Na fila", downloading: "Baixando" };

function QueueBody({ scope, onClose, say }: { scope?: string[]; onClose: () => void; say: (t: string) => void }) {
  const { items, reload, local } = useReview();
  const phone = usePhone();
  const byId = useMemo(() => new Map(items.filter((i) => i.type !== "swap").map((i) => [i.id, i])), [items]);
  const [order, setOrder] = useState(() => sessionOrder([], items, scope));
  const [activeId, setActiveId] = useState<string | null>(order[0] ?? null);
  const [chosen, setChosen] = useState<Record<string, { title: string; video: string }>>({});
  const [deferred, setDeferred] = useState<Set<string>>(() => new Set());
  const [ignored, setIgnored] = useState<Record<string, string>>({}); // id -> título das ignoradas nesta janela
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState("");
  const heading = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const groupLabel = useId();

  // músicas novas entram no fim; as que já estavam não mudam de lugar
  useEffect(() => {
    setOrder((o) => {
      const next = sessionOrder(o, items, scope);
      return next.length === o.length ? o : next;
    });
  }, [items, scope]);

  const skip = useMemo(() => new Set([...Object.keys(chosen), ...Object.keys(ignored), ...deferred]), [chosen, ignored, deferred]);
  // a atual saiu da lista (resolvida em outro lugar) ou foi tratada: vai para a próxima
  useEffect(() => {
    const cur = activeId ? byId.get(activeId) : undefined;
    const ok = !!cur && (cur.state === "pending" || cur.state === "error") && !skip.has(cur.id);
    if (!ok) {
      const next = nextToReview(order, activeId, items, skip);
      if (next !== activeId) {
        setActiveId(next);
        moved.current = true;
      }
    }
  }, [items, order, activeId, byId, skip]);

  // depois de avançar, o foco vai para a música nova (não muda com eventos de fundo)
  useEffect(() => {
    if (moved.current && activeId) {
      moved.current = false;
      heading.current?.focus({ preventScroll: true });
    }
  }, [activeId]);

  const item = activeId ? byId.get(activeId) : undefined;
  const draft = (id: string) => drafts[id] ?? EMPTY;
  const patch = (id: string, p: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? EMPTY), ...p } }));
  const position = activeId ? order.indexOf(activeId) + 1 : 0;

  useEffect(() => {
    if (item) say(`Música ${position} de ${order.length}: ${item.title}`);
    // só quando a música muda
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  const { options, manual } = useMemo(() => {
    const d = (item && drafts[item.id]) ?? EMPTY;
    return composeOptions(item?.options ?? [], d.searched, d.linked);
  }, [item, drafts]);
  useRefocus(activeId ?? "fim");
  usePreviewScope(activeId); // mudar de música ou fechar a janela para a prévia

  const send = useCallback(
    async (id: string, video: string, title: string) => {
      setBusy(id);
      setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? EMPTY), error: "" } }));
      try {
        await api.reviewChoose(id, video);
        setChosen((c) => ({ ...c, [id]: { title, video } }));
        say(`Áudio escolhido para ${title}. Vai baixar enquanto você confere as outras.`);
        void reload();
        return true;
      } catch (e) {
        const msg = apiMessage(e);
        setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? EMPTY), error: msg } }));
        return false;
      } finally {
        setBusy("");
      }
    },
    [reload, say],
  );

  const confirm = async () => {
    if (!item) return;
    const d = draft(item.id);
    if (!stillOffered(options, d.selected)) return patch(item.id, { error: NEED_CHOICE });
    await send(item.id, d.selected, item.title);
  };

  const later = () => {
    if (!item) return;
    setDeferred((s) => new Set(s).add(item.id)); // nunca apaga: a pendência continua esperando
    say(`${item.title} fica para depois.`);
  };

  const ignore = async () => {
    if (!item) return;
    const { id, title } = item;
    setBusy(id);
    patch(id, { error: "" });
    try {
      await api.reviewIgnore(id);
      setIgnored((cur) => ({ ...cur, [id]: title }));
      say(`${title} foi ignorada. Os próximos downloads não perguntam mais por ela.`);
      void reload();
    } catch (e) {
      patch(id, { error: apiMessage(e) });
    } finally {
      setBusy("");
    }
  };
  const unignore = async (id: string) => {
    setBusy(id);
    try {
      await api.reviewRestore(id);
      await reload(); // ela precisa estar na lista de novo antes de voltar a ser a da vez
      setIgnored((cur) => {
        const next = { ...cur };
        delete next[id];
        return next;
      });
      moved.current = true;
      setActiveId(id);
    } catch (e) {
      say(apiMessage(e));
    } finally {
      setBusy("");
    }
  };

  // estado de cada escolha feita nesta sessão
  const progress = Object.entries(chosen).map(([id, c]) => ({ id, ...c, it: byId.get(id) }));
  const failed = progress.filter((p) => p.it?.state === "error").length;
  const postponed = waitingItems(items).filter((i) => deferred.has(i.id) && (!scope || scope.includes(i.id)));

  const gone = Object.entries(ignored);
  const strip = (progress.length > 0 || gone.length > 0) && (
    <section className="ac-progress" aria-label="O que você já resolveu">
      <ul>
        {gone.map(([id, title]) => (
          <li key={id} className="ac-gone">
            <Icon name="close" size={14} className="tone-faint" />
            <span className="small muted">{title}: ignorada</span>
            <button type="button" className="link-btn small" aria-label={`Desfazer: ignorar ${title}`} onClick={() => void unignore(id)} disabled={busy === id}>
              Desfazer
            </button>
          </li>
        ))}
        {progress.map(({ id, title, video, it }) => (
          <li key={id}>
            {!it ? (
              <span className="tone-ok small">
                <Icon name="check" size={14} /> {title}: pronta
              </span>
            ) : it.state === "error" ? (
              <span className="small">
                <span className="tone-danger">
                  <Icon name="alert" size={14} /> {title}: {drafts[id]?.error || it.error || "não deu certo"}
                </span>{" "}
                <button type="button" className="link-btn" onClick={() => send(id, video, title)} disabled={busy === id}>
                  Tentar de novo
                </button>{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setChosen((c) => {
                      const n = { ...c };
                      delete n[id];
                      return n;
                    });
                    setActiveId(id);
                  }}
                >
                  Escolher outro
                </button>
              </span>
            ) : (
              <span className="small muted">
                <Icon name={it.state === "downloading" ? "download" : "clock"} size={14} /> {title}: {STATE_TEXT[it.state] ?? it.state}
                {it.state === "downloading" && it.progress > 0 ? ` ${Math.round(it.progress * 100)}%` : ""}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  if (!item) {
    return (
      <DialogScreens screen="fim">
        <div className="ac-body">
          <DialogScroll>
            {postponed.length > 0 ? (
              <>
                <p className="ac-done">
                  <Icon name="alert" size={18} className="tone-warn" />{" "}
                  {postponed.length === 1 ? "Ficou 1 música para depois." : `Ficaram ${postponed.length} músicas para depois.`}
                </p>
                <p className="muted small">
                  {postponed.length === 1 ? "Ela continua esperando" : "Elas continuam esperando"} a sua escolha em Downloads.
                </p>
              </>
            ) : failed > 0 ? (
              <p className="ac-done">
                <Icon name="alert" size={18} className="tone-danger" />{" "}
                {failed === 1 ? "1 escolha não deu certo" : `${failed} escolhas não deram certo`}
              </p>
            ) : (
              <>
                <p className="ac-done">
                  <Icon name="check" size={18} className="tone-ok" /> Tudo conferido
                </p>
                {progress.length === 0 && gone.length > 0 ? (
                  <p className="muted small">Os próximos downloads não perguntam mais por {gone.length === 1 ? "ela" : "elas"}.</p>
                ) : (
                  local && <p className="muted small">{LATER_HINT}</p>
                )}
              </>
            )}
            {strip}
          </DialogScroll>
          <div className="modal-actions">
            {postponed.length > 0 && (
              <button type="button" className="btn-ghost" onClick={() => setDeferred(new Set())}>
                Conferir agora
              </button>
            )}
            <button type="button" className="btn-primary compact" onClick={onClose} data-autofocus="">
              Fechar
            </button>
          </div>
        </div>
      </DialogScreens>
    );
  }

  const d = draft(item.id);
  const noOptions = options.length === 0;
  return (
    <DialogScreens screen={item.id}>
      <div className="ac-body">
        <p className="ac-pos small muted">
          {position} de {order.length}
        </p>
        <SongBox title={item.title} artist={item.artist} duration={item.duration} cover={item.cover_url} headingRef={heading} />
        <DialogScroll>
          <AnimatePresence initial={false}>
            {item.state === "error" && (
              // no desktop o aviso abre o miolo que rola: o espaço a compensar é o de baixo
              <motion.p key="erro" className="tone-danger small" role="alert" {...collapseMotion({ gap: 12, edge: phone ? "top" : "bottom" })}>
                <Icon name="alert" size={14} /> {item.error || "Não consegui baixar essa música. Tente de novo."}
              </motion.p>
            )}
          </AnimatePresence>
          <h3 className="ac-sub" id={groupLabel}>
            {noOptions ? "Não achei opções para escolher" : "Escolha o áudio certo"}
          </h3>
          {noOptions && <p className="small muted">Tente buscar com outras palavras ou cole o link de um vídeo do YouTube ou de uma faixa do SoundCloud.</p>}
          {!noOptions && (
            <OptionList
              options={options}
              manual={manual}
              selected={d.selected}
              onSelect={(v) => patch(item.id, { selected: v, error: "" })}
              expanded={d.expanded}
              onExpand={() => patch(item.id, { expanded: true })}
              name={`ac-${item.id}`}
              labelledBy={groupLabel}
              listen={{ kind: "review", id: item.id }}
            />
          )}
          <ManualFinder
            key={item.id}
            initialQuery={`${item.artist} ${item.title}`.trim()}
            defaultOpen={noOptions}
            onSearch={async (q) => (await api.reviewSearch(item.id, q)).candidates}
            onLink={async (l) => (await api.reviewLink(item.id, l)).candidate}
            onAdd={(found, pin) =>
              setDrafts((all) => {
                const cur = all[item.id] ?? EMPTY;
                return { ...all, [item.id]: pin ? { ...cur, linked: [...found, ...cur.linked], expanded: true } : { ...cur, searched: [...found, ...cur.searched], expanded: true } };
              })
            }
            announce={say}
          />
          {strip}
        </DialogScroll>
        <div className="modal-actions">
          <FootError text={d.error} />
          <button
            type="button"
            className="btn-ghost ac-ignore"
            title="O aviso some, e os próximos downloads não perguntam mais por ela"
            onClick={() => void ignore()}
            disabled={busy === item.id}
          >
            Ignorar música
          </button>
          <button type="button" className="btn-ghost" onClick={later} disabled={busy === item.id}>
            Decidir depois
          </button>
          <button type="button" className="btn-primary compact" onClick={confirm} disabled={busy === item.id}>
            {busy === item.id ? <Icon name="loader" size={15} className="spin" /> : <Icon name="check" size={15} />} Usar este áudio
          </button>
        </div>
      </div>
    </DialogScreens>
  );
}

// ───────────── trocar áudio ─────────────

const KEPT_REASON: Record<string, string> = {
  different: "tem outro arquivo com o mesmo nome",
  symlink: "o arquivo é um atalho",
  not_file: "não é um arquivo comum",
};

function SwapBody({ song, onClose, say, onSeen }: { song: SwapTarget; onClose: () => void; say: (t: string) => void; onSeen: () => void }) {
  const rev = useReview();
  const player = usePlayer();
  const item = rev.swapOf(song.id);
  const [load, setLoad] = useState<{ state: "loading" | "ok" | "error"; data?: SwapOptions; error?: string }>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openError, setOpenError] = useState("");
  const lastVideo = useRef("");
  const groupLabel = useId();
  const warnId = useId();

  useEffect(() => {
    let alive = true;
    setLoad({ state: "loading" });
    api
      .swapOptions(song.id)
      .then((data) => alive && setLoad({ state: "ok", data }))
      .catch((e) => alive && setLoad({ state: "error", error: apiMessage(e) }));
    return () => {
      alive = false;
    };
  }, [song.id, attempt]);

  const showingResult = !!item && !picking;
  const finished = showingResult && (item.state === "done" || item.state === "error");
  useEffect(() => {
    if (finished) {
      onSeen(); // a pessoa está vendo o resultado: pode sair do servidor quando fechar
      say(item?.state === "done" ? "Áudio trocado." : "A troca não deu certo.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, item?.state]);

  useRefocus(showingResult ? `troca-${finished}` : load.state);
  usePreviewScope(song.id);

  const { options, manual } = useMemo(
    () => composeOptions(load.data?.options ?? [], draft.searched, draft.linked, load.data?.current?.video_id),
    [load.data, draft],
  );

  const start = async (video: string) => {
    setBusy(true);
    setDraft((d) => ({ ...d, error: "" }));
    try {
      await rev.startSwap(song.id, video);
      lastVideo.current = video;
      setPicking(false);
      say("Trocando o áudio. Você pode fechar esta janela: a troca continua.");
    } catch (e) {
      setDraft((d) => ({ ...d, error: apiMessage(e) }));
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!stillOffered(options, draft.selected)) return setDraft((d) => ({ ...d, error: NEED_CHOICE }));
    void start(draft.selected);
  };

  const openOld = async () => {
    setOpenError("");
    try {
      await api.openOldAudios();
    } catch (e) {
      setOpenError(apiMessage(e));
    }
  };

  // ── andamento e resultado (o estado fica no servidor: reabrir a janela mostra o mesmo) ──
  if (showingResult && item) {
    if (item.state === "queued" || item.state === "downloading") {
      return (
        <DialogScreens screen="andamento">
          <div className="ac-body">
            <SongBox title={song.title} artist={song.artist} duration={item.duration} cover={coverUrl(song.id)} />
            <DialogScroll>
              <p className="ac-done" role="status">
                <Icon name="loader" size={18} className="spin" /> {item.state === "queued" ? "Esperando a vez…" : "Trocando o áudio…"}
              </p>
              <div className="bar" role="progressbar" aria-label="Andamento da troca" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)}>
                <span className="bar-fill" style={{ transform: `scaleX(${Math.max(0.02, item.progress)})` }} />
              </div>
              <p className="small muted">Você pode fechar esta janela: a troca continua. A música não toca até terminar.</p>
            </DialogScroll>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={onClose} data-autofocus="">
                Fechar
              </button>
            </div>
          </div>
        </DialogScreens>
      );
    }
    const ok = item.state === "done";
    const inUse = item.code === "in_use";
    return (
      <DialogScreens screen={ok ? "pronto" : "nao-trocou"}>
        <div className="ac-body">
          <SongBox title={song.title} artist={song.artist} duration={item.duration} cover={coverUrl(song.id)} />
          <DialogScroll>
            {ok ? (
              <>
                <p className="ac-done tone-ok" role="status">
                  <Icon name="check" size={18} /> Áudio trocado
                </p>
                <p className="small muted">O novo áudio já está na biblioteca. Toque a música para ouvi-lo.</p>
                {item.playlists.length > 0 && <p className="small muted">Trocado em: {item.playlists.join(", ")}.</p>}
              </>
            ) : (
              <>
                <p className="ac-done tone-danger" role="alert">
                  <Icon name="alert" size={18} /> Não consegui trocar o áudio
                </p>
                <p className="small">{item.error || "A música continua como estava."}</p>
                {inUse && <p className="small muted">Pare a música em todos os lugares onde ela toca e tente de novo.</p>}
              </>
            )}
            {(item.kept?.length ?? 0) > 0 && (
              <div className="ac-note" role="note">
                <strong className="small tone-warn">
                  <Icon name="alert" size={14} /> Estas playlists ficaram com um arquivo diferente e não foram trocadas:
                </strong>
                <ul className="small muted">
                  {item.kept!.map((k) => (
                    <li key={`${k.playlist}-${k.reason}`}>
                      {k.playlist} ({KEPT_REASON[k.reason] ?? "arquivo diferente"})
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {item.backup_kept && (
              <div className="ac-note" role="note">
                <p className="small">
                  <Icon name="alert" size={14} className="tone-warn" /> {item.message || "O áudio antigo ficou guardado na pasta de áudios antigos da biblioteca."}
                </p>
                {rev.local && !ANDROID && (
                  <button type="button" className="btn-ghost small-btn" onClick={openOld}>
                    <Icon name="folder" size={14} /> Abrir pasta dos áudios antigos
                  </button>
                )}
                <AnimatePresence initial={false}>
                  {openError && (
                    <motion.p key="erro" className="tone-danger small" role="alert" {...collapseMotion({ gap: 6 })}>
                      {openError}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
            )}
          </DialogScroll>
          <div className="modal-actions">
            <FootError text={draft.error} />
            {!ok && (
              <>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    setPicking(true);
                    setDraft(EMPTY);
                  }}
                >
                  Escolher outro áudio
                </button>
                {lastVideo.current && (
                  <button type="button" className="btn-primary compact" disabled={busy} onClick={() => start(lastVideo.current)}>
                    {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="repeat" size={15} />} Tentar de novo
                  </button>
                )}
              </>
            )}
            <button type="button" className={ok ? "btn-primary compact" : "btn-ghost"} onClick={onClose} data-autofocus="">
              Fechar
            </button>
          </div>
        </div>
      </DialogScreens>
    );
  }

  // ── escolher o novo áudio ──
  if (load.state === "loading") {
    return (
      <DialogScreens screen="carregando">
        <div className="ac-body">
          <DialogScroll>
            <p className="ac-done" role="status">
              <Icon name="loader" size={18} className="spin" /> Procurando opções de áudio…
            </p>
          </DialogScroll>
        </div>
      </DialogScreens>
    );
  }
  if (load.state === "error") {
    return (
      <DialogScreens screen="erro">
        <div className="ac-body">
          <DialogScroll>
            <p className="tone-danger" role="alert">
              <Icon name="alert" size={16} /> {load.error}
            </p>
          </DialogScroll>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Fechar
            </button>
            <button type="button" className="btn-primary compact" onClick={() => setAttempt((n) => n + 1)} data-autofocus="">
              Tentar de novo
            </button>
          </div>
        </div>
      </DialogScreens>
    );
  }

  const data = load.data!;
  const playingThis = player.current?.id === song.id;
  const noOptions = options.length === 0;
  const nothingNew = !options.some((o) => !o.current); // só o áudio atual, que não pode ser escolhido
  const canSwap = stillOffered(options, draft.selected); // um áudio diferente do atual está escolhido
  return (
    <DialogScreens screen="escolher">
      <div className="ac-body">
        <SongBox title={data.song.title || song.title} artist={data.song.artist || song.artist} duration={data.song.source_duration || data.song.duration} cover={coverUrl(song.id)}>
          {rev.local && <ListenCurrent songId={song.id} label={data.song.title || song.title} />}
        </SongBox>
        <DialogScroll>
          {data.current && (
            <p className="small muted ac-current">
              <strong>Áudio atual:</strong> {data.current.title || "sem título"} · {optionSource(data.current)}
              {data.current.duration > 0 ? ` · ${clock(data.current.duration)}` : ""}
            </p>
          )}
          <h3 className="ac-sub" id={groupLabel}>
            {noOptions ? "Não achei opções para escolher" : nothingNew ? "Só achei o áudio atual" : "Escolha o novo áudio"}
          </h3>
          {nothingNew && <p className="small muted">Tente buscar com outras palavras ou cole o link de um vídeo do YouTube ou de uma faixa do SoundCloud.</p>}
          {!noOptions && (
            <OptionList
              options={options}
              manual={manual}
              selected={draft.selected}
              onSelect={(v) => setDraft((d) => ({ ...d, selected: v, error: "" }))}
              expanded={draft.expanded}
              onExpand={() => setDraft((d) => ({ ...d, expanded: true }))}
              name={`ac-swap-${song.id}`}
              labelledBy={groupLabel}
              listen={{ kind: "swap", id: song.id }}
            />
          )}
          <ManualFinder
            initialQuery={`${data.song.artist || song.artist} ${data.song.title || song.title}`.trim()}
            defaultOpen={nothingNew}
            onSearch={async (q) => (await api.swapSearch(song.id, q)).candidates}
            onLink={async (l) => (await api.swapLink(song.id, l)).candidate}
            onAdd={(found, pin) =>
              setDraft((cur) => (pin ? { ...cur, linked: [...found, ...cur.linked], expanded: true } : { ...cur, searched: [...found, ...cur.searched], expanded: true }))
            }
            announce={say}
          />
          {playingThis && <p className="small muted">Esta música está tocando: o player vai parar para a troca.</p>}
        </DialogScroll>
        <div className="modal-actions">
          {canSwap && (
            <p className="ac-foot ac-warning" id={warnId} role="note">
              <Icon name="alert" size={15} /> {SWAP_WARNING}
            </p>
          )}
          <FootError text={draft.error} />
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn-primary compact" onClick={confirm} disabled={busy || !canSwap} aria-describedby={canSwap ? warnId : undefined}>
            {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="repeat" size={15} />} Trocar áudio
          </button>
        </div>
      </div>
    </DialogScreens>
  );
}

// ───────────── a janela ─────────────

type Props =
  | { mode: "queue"; scope?: string[]; opener: HTMLElement | null; onClose: () => void }
  | { mode: "swap"; song: SwapTarget; opener: HTMLElement | null; onClose: () => void };

export function AudioChoice(props: Props) {
  const rev = useReview();
  const [announce, setAnnounce] = useState("");
  const seen = useRef(false);
  const say = useCallback((t: string) => setAnnounce(t), []);
  const swapId = props.mode === "swap" ? props.song.id : "";
  const { onClose } = props;
  const { clearSwap } = rev;

  const close = useCallback(() => {
    if (swapId && seen.current) void clearSwap(swapId); // o resultado já foi visto: sai do servidor
    onClose();
  }, [swapId, clearSwap, onClose]);

  if (props.mode === "queue") {
    return (
      <DialogShell title="Qual é o áudio certo?" opener={props.opener} onClose={close} announce={announce} className="au-modal" sheet="audio">
        <QueueBody scope={props.scope} onClose={close} say={say} />
      </DialogShell>
    );
  }
  return (
    <DialogShell title="Trocar áudio" sub={props.song.title} opener={props.opener} onClose={close} announce={announce} className="au-modal" sheet="audio">
      <SwapBody
        song={props.song}
        onClose={close}
        say={say}
        onSeen={() => {
          seen.current = true;
        }}
      />
    </DialogShell>
  );
}
