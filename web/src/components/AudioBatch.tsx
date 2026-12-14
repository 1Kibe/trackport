// Janela "Conferir": a pessoa escolhe o áudio certo de várias músicas com a duração diferente da
// origem e confirma tudo no fim. Escolher não baixa nada e nada vem marcado: só "Trocar N áudios"
// envia as trocas (cada uma pela rota de troca de uma música, com todas as proteções dela).
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { coverUrl } from "../player";
import { clock } from "../format";
import { usePreviewScope } from "../preview/context";
import {
  type BatchSong,
  type LoadState,
  type Picks,
  afterRemoval,
  counterLabel,
  edges,
  idsToLoad,
  moreMayExist,
  needsConfirmClose,
  needsRecheck,
  pickCount,
  pickFromOption,
  reviewList,
  setPick,
  stepTarget,
  withoutSongs,
} from "../review/batch";
import { type BatchOptions, useReview } from "../review/context";
import { durationOff, originFile } from "../review/durationLook";
import { composeOptions, durationLine, optionSource } from "../review/logic";
import { stateLabel } from "../review/swapCard";
import type { ReviewOption, SwapOptions } from "../types";
import { ActiveMark } from "./ActiveMark";
import { DialogScroll, DialogShell } from "./AudioChoice";
import { AudioCover, ManualFinder, OptionList, apiMessage } from "./AudioOptions";
import { Icon } from "./Icon";
import { usePhone } from "./phone";
import { ListenCurrent } from "./PreviewControl";
import { useRefocus } from "./useDialog";

const SWAP_WARNING = "O áudio atual será apagado quando o novo estiver pronto. Não será possível recuperá-lo.";
const RECHECK = "O TrackPort não sabe mais a duração desta música na origem (por exemplo, depois de reiniciar). Feche esta janela e confira a playlist de novo. Nenhuma outra duração é usada no lugar.";

interface Load {
  state: LoadState;
  data?: SwapOptions;
  error?: string;
  /** o servidor perdeu a duração da origem */
  recheck?: boolean;
}
interface Extra {
  searched: ReviewOption[];
  linked: ReviewOption[];
  expanded: boolean;
}
const NO_EXTRA: Extra = { searched: [], linked: [], expanded: false };

type Phase = "pick" | "summary" | "result";
interface Sent {
  state: "sent" | "error";
  error?: string;
}

const label = (s: BatchSong) => (s.artist ? `${s.artist} - ${s.title}` : s.title);
const durationOf = (seconds: number) => (seconds > 0 ? clock(seconds) : "desconhecida");

interface PanelProps {
  song: BatchSong;
  load: Load | undefined;
  extra: Extra;
  selected: string;
  onSelect: (o: ReviewOption | null, options: ReviewOption[]) => void;
  onExtra: (p: Partial<Extra> | ((e: Extra) => Partial<Extra>)) => void;
  onRetry: () => void;
  say: (t: string) => void;
}

/** A duração do arquivo no desktop: em âmbar quando foge da origem. */
const FileTime = ({ song }: { song: BatchSong }) => (
  <span className={durationOff(song.sourceDuration, song.fileDuration) ? "ac-dur is-off" : undefined}>{durationOf(song.fileDuration)}</span>
);

/** A música aberta: duração na origem e no arquivo, áudio atual (com Ouvir) e as opções. */
export function SongPanel({ song, load, extra, selected, onSelect, onExtra, onRetry, say }: PanelProps) {
  const rev = useReview();
  const groupLabel = useId();
  const data = load?.data;
  const { options, manual } = useMemo(
    () => composeOptions(data?.options ?? [], extra.searched, extra.linked, data?.current?.video_id),
    [data, extra],
  );
  const noOptions = options.length === 0;
  const nothingNew = !options.some((o) => !o.current);
  const phone = usePhone();
  const loading = !load || load.state === "loading";
  const { origin, file } = originFile(song.sourceDuration, song.fileDuration);
  return (
    <div className="ab-song">
      {phone ? (
        <section className="ac-song ac-song-phone" aria-label="Na sua playlist" tabIndex={-1} data-autofocus="">
          <AudioCover src={coverUrl(song.id)} />
          <div className="ac-song-text">
            <strong className="ac-song-title">{song.title}</strong>
            <span className="small muted ac-song-artist">{song.artist || "Artista desconhecido"}</span>
            <span className="small muted ac-song-meta">
              {origin}
              {file && (
                <>
                  {" · "}
                  <span className={`ac-dur${durationOff(song.sourceDuration, song.fileDuration) ? " is-off" : ""}`}>{file}</span>
                </>
              )}
            </span>
          </div>
          {/* o arquivo já existe: dá para ouvir antes mesmo das opções chegarem (ou se elas falharem) */}
          {rev.local && <ListenCurrent songId={song.id} label={song.title} />}
        </section>
      ) : (
        <section className="ac-song ac-song-desk" aria-label="Na sua playlist" tabIndex={-1} data-autofocus="">
          <AudioCover src={coverUrl(song.id)} />
          <div className="ac-song-text">
            <span className="eyebrow">Na sua playlist</span>
            <strong className="ac-song-title">{song.title}</strong>
            <span className="small muted">{song.artist || "Artista desconhecido"}</span>
            <span className="small muted">
              Na origem: {durationOf(song.sourceDuration)} · No arquivo: <FileTime song={song} />
            </span>
          </div>
          {/* o arquivo já existe: dá para ouvir antes mesmo das opções chegarem (ou se elas falharem) */}
          {rev.local && <ListenCurrent songId={song.id} label={song.title} />}
        </section>
      )}
      <DialogScroll>
        {loading && (
          <p className="ac-done" role="status">
            <Icon name="loader" size={18} className="spin" /> Procurando opções de áudio…
          </p>
        )}
        {loading && phone && (
          <div className="ac-skels" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="ac-skel">
                <i />
                <div>
                  <b />
                  <b />
                </div>
              </div>
            ))}
          </div>
        )}
        {load?.state === "error" && (
          <div className="ab-error">
            <p className="tone-danger" role="alert">
              <Icon name="alert" size={16} /> {load.error}
            </p>
            <button type="button" className="btn-ghost small-btn" onClick={onRetry}>
              Tentar de novo
            </button>
          </div>
        )}
        {load?.state === "ok" && load.recheck && (
          <p className="tone-warn" role="alert">
            <Icon name="alert" size={16} /> {RECHECK}
          </p>
        )}
        {load?.state === "ok" && !load.recheck && data && (
          <>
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
                selected={selected}
                onSelect={(v) => onSelect(options.find((o) => o.video_id === v) ?? null, options)}
                expanded={extra.expanded}
                onExpand={() => onExtra({ expanded: true })}
                name={`ab-${song.id}`}
                labelledBy={groupLabel}
                listen={{ kind: "swap", id: song.id }}
              />
            )}
            {selected && (
              <div>
                <button type="button" className="link-btn small" onClick={() => onSelect(null, options)}>
                  Tirar a escolha
                </button>
              </div>
            )}
            <ManualFinder
              key={song.id}
              initialQuery={`${data.song.artist || song.artist} ${data.song.title || song.title}`.trim()}
              defaultOpen={nothingNew}
              onSearch={async (q) => (await api.swapSearch(song.id, q)).candidates}
              onLink={async (l) => (await api.swapLink(song.id, l)).candidate}
              onAdd={(found, pin) =>
                onExtra((cur) => (pin ? { linked: [...found, ...cur.linked], expanded: true } : { searched: [...found, ...cur.searched], expanded: true }))
              }
              announce={say}
            />
          </>
        )}
      </DialogScroll>
    </div>
  );
}

interface NavProps {
  phone: boolean;
  first: boolean;
  last: boolean;
  position: number;
  total: number;
  listOpen: boolean;
  onPrev: () => void;
  onNext: () => void;
  onList: () => void;
}

/** "‹ 2 de 5 ›". No celular, botões redondos de 44 px e o chip Lista à direita; no desktop a lista fica sempre à vista. */
export function BatchNav({ phone, first, last, position, total, listOpen, onPrev, onNext, onList }: NavProps) {
  const step = (name: "Anterior" | "Próxima", disabled: boolean, onClick: () => void) => (
    <button type="button" className="ab-step" aria-label={name} disabled={disabled} onClick={onClick}>
      <Icon name={name === "Anterior" ? "chevronLeft" : "chevronRight"} size={18} />
    </button>
  );
  const stepper = (
    <>
      {step("Anterior", first, onPrev)}
      <span className={phone ? "small ab-pos" : "small muted ab-pos"}>
        {position} de {total}
      </span>
      {step("Próxima", last, onNext)}
    </>
  );
  if (!phone) return <div className="ab-nav ab-nav-desk">{stepper}</div>;
  return (
    <div className="ab-nav ab-nav-phone">
      <div className="ab-stepper">{stepper}</div>
      <button type="button" className="chip-btn ab-list-toggle" aria-expanded={listOpen} aria-controls="ab-list" onClick={onList}>
        <Icon name="list" size={14} /> Lista
      </button>
    </div>
  );
}

/** As linhas de "Revisar trocas". No desktop, com a capa de cada música ao lado. */
export function SummaryRows({ rows, phone }: { rows: ReturnType<typeof reviewList>; phone: boolean }) {
  return (
    <ul className="ab-summary">
      {rows.map(({ song, pick }) => {
        const text = (
          <>
            <strong className="small ac-wrap">{label(song)}</strong>
            <span className="small muted ac-wrap">
              Novo áudio: {pick.title || "sem título"} · {optionSource({ video_id: pick.videoId, channel: pick.channel })}
            </span>
            <span className="small muted">{durationLine(pick.duration, pick.diff)}</span>
          </>
        );
        return (
          <li key={song.id}>
            {phone ? (
              text
            ) : (
              <>
                <AudioCover src={coverUrl(song.id)} />
                <span className="ab-sum-text">{text}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface Props {
  songs: BatchSong[];
  options: BatchOptions;
  opener: HTMLElement | null;
  onClose: () => void;
}

export function AudioBatch({ songs, options: opts, opener, onClose }: Props) {
  const rev = useReview();
  const phone = usePhone();
  const [announce, setAnnounce] = useState("");
  const say = useCallback((t: string) => setAnnounce(t), []);
  const [gone, setGone] = useState<Set<string>>(() => new Set()); // "Está certa": saíram da lista
  const [sent, setSent] = useState<Record<string, Sent>>({}); // trocas enviadas (ou que falharam ao entrar na fila)
  const [picks, setPicks] = useState<Picks>({});
  const [later, setLater] = useState<Set<string>>(() => new Set());
  const [extras, setExtras] = useState<Record<string, Extra>>({});
  const [loads, setLoads] = useState<Record<string, Load>>({});
  const [phase, setPhase] = useState<Phase>("pick");
  const [activeId, setActiveId] = useState<string | null>(opts.startId && songs.some((s) => s.id === opts.startId) ? opts.startId : (songs[0]?.id ?? null));
  const [busy, setBusy] = useState("");
  const [rightError, setRightError] = useState("");
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const alive = useRef(true);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const handled = useMemo(() => new Set([...gone, ...Object.entries(sent).flatMap(([id, s]) => (s.state === "sent" ? [id] : []))]), [gone, sent]);
  const remaining = useMemo(() => withoutSongs(songs, handled), [songs, handled]);
  const order = useMemo(() => remaining.map((s) => s.id), [remaining]);
  const active = remaining.find((s) => s.id === activeId) ?? null;
  usePreviewScope(active?.id ?? null); // mudar de música ou fechar a janela para a prévia

  // a música aberta saiu da lista: vai para a que ocupa o lugar dela
  useEffect(() => {
    if (phase === "pick" && activeId && !order.includes(activeId)) setActiveId(order[0] ?? null);
  }, [phase, activeId, order]);

  // opções: carrega a música aberta e adianta só a próxima
  const loadSong = useCallback((id: string) => {
    setLoads((l) => ({ ...l, [id]: { state: "loading" } }));
    const song = songs.find((s) => s.id === id);
    api
      .swapOptions(id)
      .then((data) => {
        if (!alive.current) return;
        const recheck = !!song && needsRecheck(song.sourceDuration, data.song.source_duration);
        setLoads((l) => ({ ...l, [id]: { state: "ok", data, recheck } }));
      })
      .catch((e) => alive.current && setLoads((l) => ({ ...l, [id]: { state: "error", error: apiMessage(e) } })));
  }, [songs]);
  useEffect(() => {
    if (phase !== "pick") return;
    const states: Record<string, LoadState | undefined> = {};
    for (const id of order) states[id] = asked.current.has(id) ? (loads[id]?.state ?? "loading") : undefined;
    for (const id of idsToLoad(order, activeId, states)) {
      asked.current.add(id);
      loadSong(id);
    }
    // `loads` só muda o que já foi pedido
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, order, activeId, loadSong]);

  const retryLoad = (id: string) => {
    asked.current.add(id);
    loadSong(id);
  };

  const go = (id: string | null) => {
    if (!id) return;
    setActiveId(id);
    setRightError("");
    setListOpen(false);
  };
  const { first, last } = edges(order, activeId);
  const picked = pickCount(picks, remaining);
  const position = activeId ? order.indexOf(activeId) + 1 : 0;

  useEffect(() => {
    if (active && phase === "pick") say(`Música ${position} de ${order.length}: ${active.title}`);
    // só quando a música muda
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, phase]);
  useRefocus(`${phase}-${active?.id ?? "fim"}`);

  const confirmRight = async () => {
    if (!active) return;
    const id = active.id;
    setBusy(id);
    setRightError("");
    try {
      await api.confirmAudio(id);
      const next = afterRemoval(order, id);
      setGone((g) => new Set(g).add(id));
      setPicks((p) => setPick(p, id, null));
      opts.onConfirmed?.(id);
      setActiveId(next);
      say(`${active.title}: o áudio atual foi confirmado e a música saiu da lista.`);
    } catch (e) {
      setRightError(apiMessage(e));
    } finally {
      setBusy("");
    }
  };

  const postpone = () => {
    if (!active) return;
    setLater((s) => new Set(s).add(active.id));
    say(`${active.title} fica para depois.`);
    go(stepTarget(order, active.id, 1) ?? order.find((id) => id !== active.id) ?? null);
  };

  // ── enviar as trocas: cada música pela rota de troca atual; uma falha não para as outras ──
  const sendOne = async (song: BatchSong, videoId: string): Promise<boolean> => {
    rev.hideNotices([song.id]);
    try {
      await rev.startSwap(song.id, videoId);
      if (!alive.current) return true;
      setSent((s) => ({ ...s, [song.id]: { state: "sent" } }));
      setPicks((p) => setPick(p, song.id, null));
      return true;
    } catch (e) {
      if (alive.current) setSent((s) => ({ ...s, [song.id]: { state: "error", error: apiMessage(e) } }));
      return false;
    }
  };

  const confirmAll = async () => {
    const rows = reviewList(remaining, picks);
    if (!rows.length || sending) return;
    setSending({ done: 0, total: rows.length });
    setPhase("result");
    let ok = 0;
    for (const [i, { song, pick }] of rows.entries()) {
      if (await sendOne(song, pick.videoId)) ok += 1;
      if (alive.current) setSending({ done: i + 1, total: rows.length });
    }
    if (!alive.current) return;
    setSending(null);
    const failed = rows.length - ok;
    say(failed ? `${ok} na fila, ${failed} não entraram. Veja o motivo de cada uma.` : `${ok === 1 ? "1 troca entrou" : `${ok} trocas entraram`} na fila. Você pode fechar esta janela: elas continuam.`);
  };

  const retryOne = async (song: BatchSong) => {
    const pick = picks[song.id];
    if (!pick) return;
    setBusy(song.id);
    await sendOne(song, pick.videoId);
    if (alive.current) setBusy("");
  };

  const requestClose = () => {
    if (asking) return setAsking(false);
    if (needsConfirmClose(picks, remaining) && !sending) return setAsking(true);
    onClose();
  };

  const title = "Conferir áudios";
  const sub = "Músicas com a duração diferente da origem";
  const counter = counterLabel(picked, remaining.length);

  // ── fechar com escolhas: pergunta antes de descartar ──
  // No celular a pergunta é um diálogo por cima da folha (que continua aberta por baixo); no desktop, ela
  // ocupa o lugar da janela, como sempre.
  const confirm = asking ? (
      <DialogShell title={title} sub={sub} opener={opener} onClose={requestClose} announce={announce} className="au-modal">
        <div className="ac-body">
          <DialogScroll>
            <p className="ac-done" role="alert">
              <Icon name="alert" size={18} className="tone-warn" /> Descartar {picked === 1 ? "1 escolha" : `${picked} escolhas`}?
            </p>
            <p className="small muted">Nada foi trocado nem salvo ainda. Se fechar agora, as escolhas se perdem.</p>
          </DialogScroll>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Descartar e fechar
            </button>
            <button type="button" className="btn-primary compact" onClick={() => setAsking(false)} data-autofocus="">
              Voltar às escolhas
            </button>
          </div>
        </div>
      </DialogShell>
  ) : null;
  if (confirm && !phone) return confirm;
  // a janela de verdade: folha no celular, modal no desktop
  const shell = (heading: string, shellSub: string, kids: React.ReactNode, className?: string) => (
    <>
      <DialogShell title={heading} sub={shellSub} opener={opener} onClose={requestClose} announce={announce} className={className ? `au-modal ${className}` : "au-modal"} sheet="audio">
        {kids}
      </DialogShell>
      {confirm}
    </>
  );

  // ── resumo antes de confirmar ──
  if (phase === "summary") {
    const rows = reviewList(remaining, picks);
    return shell(
      "Revisar trocas",
      sub,
        <div className="ac-body">
          <DialogScroll>
            <p className="ac-sub" data-autofocus="" tabIndex={-1}>
              {rows.length === 1 ? "1 áudio será trocado" : `${rows.length} áudios serão trocados`}
            </p>
            <SummaryRows rows={rows} phone={phone} />
          </DialogScroll>
          <div className="modal-actions">
            <p className="ac-foot ac-warning" role="note">
              <Icon name="alert" size={15} /> {SWAP_WARNING}
            </p>
            <button type="button" className="btn-ghost" onClick={() => setPhase("pick")}>
              Voltar
            </button>
            <button type="button" className="btn-primary compact" onClick={() => void confirmAll()} disabled={rows.length === 0}>
              <Icon name="repeat" size={15} /> {rows.length === 1 ? "Trocar 1 áudio" : `Trocar ${rows.length} áudios`}
            </button>
          </div>
        </div>,
    );
  }

  // ── depois de confirmar: quem entrou na fila (com a situação ao vivo) e quem não entrou ──
  if (phase === "result") {
    const rows = songs.filter((s) => sent[s.id]);
    const failed = rows.filter((s) => sent[s.id].state === "error");
    const queued = rows.length - failed.length;
    return shell(
      "Trocando os áudios",
      sub,
        <div className="ac-body">
          <DialogScroll>
            <p className="ac-done" data-autofocus="" tabIndex={-1} role="status">
              {sending ? (
                <>
                  <Icon name="loader" size={18} className="spin" /> Enviando {sending.done} de {sending.total}…
                </>
              ) : failed.length ? (
                <>
                  <Icon name="alert" size={18} className="tone-warn" /> {queued === 1 ? "1 troca entrou na fila" : `${queued} trocas entraram na fila`}; {failed.length === 1 ? "1 não entrou" : `${failed.length} não entraram`}
                </>
              ) : (
                <>
                  <Icon name="check" size={18} className="tone-ok" /> {queued === 1 ? "1 troca entrou na fila" : `${queued} trocas entraram na fila`}
                </>
              )}
            </p>
            <p className="small muted">Você pode fechar esta janela: as trocas continuam e aparecem em Downloads. A música não toca até a troca terminar.</p>
            <ul className="ab-results">
              {rows.map((s) => {
                const r = sent[s.id];
                const it = rev.swapOf(s.id);
                return (
                  <li key={s.id}>
                    <span className="small ac-wrap">{label(s)}</span>
                    {r.state === "error" ? (
                      <span className="small">
                        <span className="tone-danger">
                          <Icon name="alert" size={14} /> {r.error}
                        </span>{" "}
                        <button type="button" className="link-btn" disabled={busy === s.id || !!sending} onClick={() => void retryOne(s)}>
                          Tentar de novo
                        </button>
                      </span>
                    ) : (
                      <span className={`small ${it?.state === "error" ? "tone-danger" : it?.state === "done" ? "tone-ok" : "muted"}`}>
                        {it ? stateLabel(it) : "Na fila"}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </DialogScroll>
          <div className="modal-actions">
            {!sending && remaining.length > 0 && (
              <button type="button" className="btn-ghost" onClick={() => setPhase("pick")}>
                Voltar às músicas
              </button>
            )}
            <button type="button" className="btn-primary compact" onClick={requestClose}>
              Fechar
            </button>
          </div>
        </div>,
    );
  }

  // ── escolher ──
  const done = remaining.length === 0;
  const navBar = (
    <BatchNav phone={phone} first={first} last={last} position={position} total={order.length} listOpen={listOpen} onPrev={() => go(stepTarget(order, activeId, -1))} onNext={() => go(stepTarget(order, activeId, 1))} onList={() => setListOpen((v) => !v)} />
  );
  const list = (
    <nav className={`ab-list${listOpen ? " is-open" : ""}`} id="ab-list" aria-label="Músicas para conferir">
      {!phone && <p className="ab-rot">Músicas · origem e arquivo</p>}
      <ul>
        {remaining.map((s) => {
          const name = (
            <>
              <span className="ab-item-title">{s.title}</span>
              <span className="small muted ab-item-sub">{s.artist || "Artista desconhecido"}</span>
            </>
          );
          const chips = (
            <>
              {picks[s.id] && (
                <span className="ac-chip tone-ok">
                  <Icon name="check" size={11} /> Escolhida
                </span>
              )}
              {!picks[s.id] && later.has(s.id) && <span className="ac-chip">Para depois</span>}
            </>
          );
          return (
            <li key={s.id}>
              <button type="button" className={`ab-item${s.id === activeId ? " is-active" : ""}`} aria-current={s.id === activeId ? "true" : undefined} onClick={() => go(s.id)}>
                <ActiveMark on={s.id === activeId} layoutId="ab-item-active" className="ab-active" radius={phone ? 12 : 16} />
                {phone ? (
                  name
                ) : (
                  <>
                    <AudioCover src={coverUrl(s.id)} />
                    <span className="ab-item-text">
                      {name}
                      <span className="small muted ab-item-times num">
                        {durationOf(s.sourceDuration)} · <FileTime song={s} />
                      </span>
                    </span>
                  </>
                )}
                {chips}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
  const panel = active && (
    <SongPanel
      key={active.id}
      song={active}
      load={loads[active.id]}
      extra={extras[active.id] ?? NO_EXTRA}
      selected={picks[active.id]?.videoId ?? ""}
      onSelect={(o) => {
        setPicks((p) => setPick(p, active.id, o && !o.current ? pickFromOption(o) : null));
        setRightError("");
        if (o && !o.current) setLater((s) => (s.has(active.id) ? new Set([...s].filter((x) => x !== active.id)) : s));
      }}
      onExtra={(p) => setExtras((all) => ({ ...all, [active.id]: { ...(all[active.id] ?? NO_EXTRA), ...(typeof p === "function" ? p(all[active.id] ?? NO_EXTRA) : p) } }))}
      onRetry={() => retryLoad(active.id)}
      say={say}
    />
  );
  return shell(
    title,
    phone && active ? active.title : sub,
      <div className="ac-body">
        {moreMayExist(songs.length) && (
          <p className="small muted ab-more" role="note">
            Esta conferência mostra até {songs.length} músicas de cada vez. Pode haver mais: confira a playlist de novo depois.
          </p>
        )}
        {done ? (
          <>
            <DialogScroll>
              <p className="ac-done" data-autofocus="" tabIndex={-1}>
                <Icon name="check" size={18} className="tone-ok" /> Tudo conferido
              </p>
            </DialogScroll>
            <div className="modal-actions">
              <button type="button" className="btn-primary compact" onClick={onClose}>
                Fechar
              </button>
            </div>
          </>
        ) : (
          <>
            {phone ? (
              <>
                {navBar}
                <div className="ab-layout">
                  {list}
                  {panel}
                </div>
              </>
            ) : (
              // no desktop a lista vai até o topo e a navegação fica em cima da música aberta
              <div className="ab-layout">
                {list}
                <div className="ab-main">
                  {navBar}
                  {panel}
                </div>
              </div>
            )}
            <div className="modal-actions ab-actions">
              <p className="ac-foot small ab-counter" role="status">
                {counter}
              </p>
              {rightError && (
                <p className="ac-foot tone-danger small" role="alert">
                  <Icon name="alert" size={14} /> {rightError}
                </p>
              )}
              <button type="button" className="btn-ghost" onClick={postpone} disabled={!active || order.length < 2}>
                Decidir depois
              </button>
              <button type="button" className="btn-ghost" onClick={() => void confirmRight()} disabled={!active || busy === active.id}>
                {busy === active?.id ? <Icon name="loader" size={15} className="spin" /> : <Icon name="check" size={15} />} Está certa
              </button>
              <button type="button" className="btn-primary compact" onClick={() => setPhase("summary")} disabled={picked === 0}>
                Revisar trocas
              </button>
            </div>
          </>
        )}
      </div>,
    "ab-modal",
  );
}
