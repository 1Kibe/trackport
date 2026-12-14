import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID } from "../android";
import { ApiError, api } from "../api";
import { clock, plural } from "../format";
import { Collapse } from "../motion/Collapse";
import { DIALOG, enterWith, exitWith } from "../motion/presence";
import { useReview } from "../review/context";
import { type ListChoice, listChoice } from "../youtubeList";
import { guideFor, reminders, spotifyPlaylistId } from "../lists/logic";
import { moreMayExist, songsFromSuspects } from "../review/batch";
import { noticeHeadline, stillWaiting } from "../review/logic";
import type { Job, PlaylistCheck, SaveDest } from "../types";
import { apiMessage } from "./AudioOptions";
import { Icon } from "./Icon";
import { ListImport, type ListImportOptions } from "./ListImport";
import { DialogShell } from "./AudioChoice";
import { useDialog } from "./useDialog";
import { WhereToSave } from "./WhereToSave";

const SHOW = 6; // faixas listadas em cada grupo antes do "e mais N"

function List({ items }: { items: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOW);
  return (
    <ul className="update-list small muted">
      {shown.map((t) => (
        <li key={t}>{t}</li>
      ))}
      {items.length > SHOW && !all && (
        <li>
          <button type="button" className="link-btn" onClick={() => setAll(true)}>
            e mais {items.length - SHOW}
          </button>
        </li>
      )}
    </ul>
  );
}

const label = (t: { title: string; artist: string }) => (t.artist ? `${t.artist} - ${t.title}` : t.title);

interface DialogProps {
  check: PlaylistCheck | null;
  /** quem pediu a conferência: o foco volta para ele quando a janela fecha */
  opener: HTMLElement | null;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (removeMissing: boolean) => void;
  /** a página pública mostra só 100: colar a lista completa para comparar tudo */
  onPasteList: () => void;
}

/**
 * Confirmação ao atualizar uma playlist que mudou na origem: novas, que falharam antes e removidas.
 * Entra em 0,22 s e sai mais rápido. Fica no body, fora dos painéis: um ancestral com transform ou
 * backdrop-filter prenderia o "fixed".
 */
function UpdateDialog({ check, onCancel, ...rest }: DialogProps) {
  return createPortal(
    <AnimatePresence>
      {check && (
        <motion.div
          key="update"
          className="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: enterWith(DIALOG) }}
          exit={{ opacity: 0, transition: exitWith(DIALOG) }}
          onClick={(e) => e.target === e.currentTarget && onCancel()}
        >
          <UpdateBox check={check} onCancel={onCancel} {...rest} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * A janela em si. `useDialog`: o foco entra (no botão principal), fica preso nela, Esc fecha, o resto
 * da página fica inerte e, ao fechar, o foco volta para quem abriu.
 */
function UpdateBox({ check, opener, busy, error, onCancel, onConfirm, onPasteList }: DialogProps & { check: PlaylistCheck }) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onCancel, opener);
  const rev = useReview();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  // trocas que terminaram, mesmo que o resultado já tenha sido dispensado
  const [swapped, setSwapped] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState("");
  const [confirmError, setConfirmError] = useState("");
  // outra conferência na mesma janela aberta: começa do zero
  useEffect(() => {
    setDismissed(new Set());
    setSwapped(new Set());
    setConfirmError("");
  }, [check]);
  const { swapOf } = rev;
  useEffect(() => {
    const done = (check.suspects ?? []).map((s) => s.song_id).filter((id) => swapOf(id)?.state === "done");
    if (done.length) setSwapped((cur) => (done.every((id) => cur.has(id)) ? cur : new Set([...cur, ...done])));
  }, [check, swapOf]);

  const download = check.added.length + check.retry.length;
  const removed = check.removed.length;
  // a conferência é uma foto: some da lista a música que já foi escolhida
  const pending = rev.loaded ? stillWaiting(rev.items, check.review ?? []) : (check.review ?? []);
  const suspects = (check.suspects ?? []).filter((s) => !dismissed.has(s.song_id));
  // as que dá para conferir na janela: sem troca em andamento nem já trocadas
  const openable = suspects.filter((s) => !swapped.has(s.song_id) && !["queued", "downloading", "done"].includes(swapOf(s.song_id)?.state ?? ""));
  const openBatch = (startId: string | undefined, opener: HTMLElement) =>
    rev.openBatch(songsFromSuspects(openable), {
      startId,
      more: moreMayExist(check.suspects?.length ?? 0),
      opener,
      onConfirmed: (id) => setDismissed((d) => new Set(d).add(id)),
    });
  const attention = pending.length > 0 || suspects.length > 0;
  const unchanged = download === 0 && removed === 0 && !attention;
  const onlyAttention = download === 0 && removed === 0 && attention;

  const confirmRight = async (id: string) => {
    setConfirming(id);
    setConfirmError("");
    try {
      await api.confirmAudio(id);
      setDismissed((d) => new Set(d).add(id));
      requestAnimationFrame(() => box.current?.focus()); // o botão clicado saiu da tela
    } catch (e) {
      setConfirmError(apiMessage(e));
    } finally {
      setConfirming("");
    }
  };

  return (
    <motion.div
      ref={box}
      tabIndex={-1}
      className="modal glass"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-title"
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: enterWith(DIALOG) }}
      exit={{ opacity: 0, y: 8, scale: 0.98, transition: exitWith(DIALOG) }}
    >
      <span className="eyebrow">Playlist</span>
      <h2 id="update-title">
        {unchanged ? `${check.name} já está atualizada` : onlyAttention ? `${check.name}: nada novo para baixar` : `${check.name} mudou`}
      </h2>
      <p className="muted small">
        {unchanged
          ? `As ${plural(check.kept, "faixa", "faixas")} da origem já estão na pasta.`
          : onlyAttention
            ? "Nenhuma música nova na origem, mas há o que conferir."
            : `${plural(check.kept, "faixa continua igual", "faixas continuam iguais")}.`}
      </p>

      {check.added.length > 0 && (
        <section className="update-group">
          <strong className="tone-ok small">
            <Icon name="download" size={14} /> {plural(check.added.length, "nova", "novas")} para baixar
          </strong>
          <List items={check.added.map(label)} />
        </section>
      )}
      {check.retry.length > 0 && (
        <section className="update-group">
          <strong className="tone-warn small">
            <Icon name="alert" size={14} /> {plural(check.retry.length, "falhou", "falharam")} da outra vez: vou
            tentar de novo
          </strong>
          <List items={check.retry.map(label)} />
        </section>
      )}
      {removed > 0 && (
        <section className="update-group">
          <strong className="tone-danger small">
            <Icon name="trash" size={14} /> {plural(removed, "saiu", "saíram")} da playlist na origem
          </strong>
          <List items={check.removed} />
          <p className="faint small">
            Remover tira só da pasta da playlist: as músicas continuam em Todas as músicas.
          </p>
        </section>
      )}
      {pending.length > 0 && (
        <section className="update-group">
          <strong className="tone-warn small">
            <Icon name="headphones" size={14} /> {noticeHeadline(pending.length)}
          </strong>
          <List items={pending.map(label)} />
          <div>
            <button type="button" className="btn-ghost small-btn" onClick={(e) => rev.openReview(pending.map((p) => p.id), e.currentTarget)}>
              Conferir
            </button>
          </div>
        </section>
      )}
      <AnimatePresence initial={false}>
        {suspects.length > 0 && (
          <Collapse key="suspects">
            <section className="update-group">
              <strong className="tone-warn small">
                <Icon name="alert" size={14} /> {plural(suspects.length, "música com duração diferente da origem", "músicas com duração diferente da origem")}
              </strong>
              <p className="faint small">
                Uma duração diferente pode indicar que o áudio é outro, mas não prova isso. Nada é trocado sozinho:{" "}
                {rev.canSwap ? "confira, e troque o áudio só se quiser." : ANDROID ? "a troca de áudio ainda não está disponível no celular." : "para trocar o áudio, use o computador onde o TrackPort está aberto."}
              </p>
              {rev.canSwap && openable.length > 0 && (
                <div>
                  <button type="button" className="btn-ghost small-btn" onClick={(e) => openBatch(undefined, e.currentTarget)}>
                    Conferir todas
                  </button>
                </div>
              )}
              <ul className="suspect-list">
                <AnimatePresence initial={false}>
                  {suspects.map((s) => {
                    const swap = swapOf(s.song_id);
                    const done = swapped.has(s.song_id);
                    // "Está certa" tira a linha: ela fecha pela altura e as de baixo sobem
                    return (
                      <Collapse as="li" key={s.song_id}>
                        <div className="suspect">
                          <span className="suspect-text">
                            <strong className="small">{label(s)}</strong>
                            <span className="small muted">
                              Na origem: {clock(s.source_duration)} · No arquivo: {clock(s.file_duration)}
                            </span>
                            {(done || swap) && (
                              <span className="small tone-accent">
                                {done ? "Áudio trocado" : swap?.state === "error" ? "A troca não deu certo" : "Trocando o áudio…"}
                              </span>
                            )}
                          </span>
                          {!done && (
                            <span className="suspect-actions">
                              {rev.canSwap && (
                                <button
                                  type="button"
                                  className="btn-ghost small-btn"
                                  onClick={(e) =>
                                    openable.some((o) => o.song_id === s.song_id)
                                      ? openBatch(s.song_id, e.currentTarget)
                                      : rev.openSwap({ id: s.song_id, title: s.title, artist: s.artist }, e.currentTarget)
                                  }
                                >
                                  Conferir
                                </button>
                              )}
                              <button type="button" className="btn-ghost small-btn" disabled={confirming === s.song_id} onClick={() => confirmRight(s.song_id)}>
                                Está certa
                              </button>
                            </span>
                          )}
                        </div>
                      </Collapse>
                    );
                  })}
                </AnimatePresence>
              </ul>
              {confirmError && (
                <p className="tone-danger small" role="alert">
                  <Icon name="alert" size={14} /> {confirmError}
                </p>
              )}
            </section>
          </Collapse>
        )}
      </AnimatePresence>
      {(check.truncated || check.limit === 100) && (
        <p className="faint small">
          A página pública do Spotify mostra só as primeiras 100 faixas: as que passam disso não são dadas como
          removidas. Para comparar a lista inteira,{" "}
          <button type="button" className="link-btn" disabled={busy} onClick={onPasteList}>
            cole a lista completa
          </button>
          .
        </p>
      )}
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}

      <div className="modal-actions">
        {unchanged || onlyAttention ? (
          <button data-autofocus="" type="button" className="btn-primary compact" onClick={onCancel}>
            Fechar
          </button>
        ) : (
          <>
            <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
              Cancelar
            </button>
            {removed > 0 ? (
              <>
                <button data-autofocus="" type="button" className="btn-ghost" disabled={busy} onClick={() => onConfirm(false)}>
                  Não, manter
                </button>
                <button type="button" className="btn-primary compact" disabled={busy} onClick={() => onConfirm(true)}>
                  {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="check" size={15} />} Sim,
                  remover
                </button>
              </>
            ) : (
              <button data-autofocus="" type="button" className="btn-primary compact" disabled={busy} onClick={() => onConfirm(false)}>
                {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="download" size={15} />} Baixar{" "}
                {download}
              </button>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
}

type Target = { link: string } | { playlist: string };

const CHOICE_TEXT = {
  mix: {
    title: "Mix do YouTube",
    text: "Este link é de um Mix: uma rádio que o YouTube monta a partir da música, com centenas de faixas.",
    all: "Mix completo",
  },
  playlist: {
    title: "Música dentro de uma playlist",
    text: "Este link é de uma música que está dentro de uma playlist. Importar só a música ou a playlist toda?",
    all: "Playlist inteira",
  },
} as const;

/**
 * Link do YouTube de um vídeo dentro de uma lista: a pergunta vem ANTES de falar com o servidor.
 * Fechar ou Esc cancela (nada é importado).
 */
function ListChoiceDialog({
  choice,
  opener,
  onSingle,
  onAll,
  onClose,
}: {
  choice: ListChoice;
  opener: HTMLElement | null;
  onSingle: () => void;
  onAll: () => void;
  onClose: () => void;
}) {
  const t = CHOICE_TEXT[choice.kind];
  return (
    <DialogShell title={t.title} opener={opener} onClose={onClose} announce={t.text} className="choice-modal">
      <div className="ac-body">
        <p>{t.text}</p>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn-ghost" onClick={onAll}>
          {t.all}
        </button>
        <button type="button" className="btn-primary compact" onClick={onSingle} data-autofocus="">
          Só esta música
        </button>
      </div>
    </DialogShell>
  );
}

/**
 * Playlist que parece privada (tela 1) ou que voltou a ser privada numa atualização (tela 4). Uma ação
 * principal e uma ou duas frases à vista; o resto fica em "Precisa de ajuda?".
 */
function PrivateNotice({ saved, busy, onRetry, onPaste, onClose }: { saved: boolean; busy: boolean; onRetry: () => void; onPaste: () => void; onClose: () => void }) {
  return (
    <div className="list-notice" role="alert">
      <div className="list-notice-head">
        <Icon name="alert" size={16} className="tone-warn" />
        <strong>{saved ? "Esta playlist está privada agora." : "Sua playlist parece estar privada. Sem problema!"}</strong>
        <button type="button" className="btn-ghost icon-only push" aria-label="Fechar aviso" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {saved ? (
        <p className="small muted">
          Suas músicas baixadas continuam aqui. Para buscar novas, deixe-a pública até terminar ou cole a lista de novo.
        </p>
      ) : (
        <>
          <p className="small muted">
            No Spotify, deixe a playlist pública e toque em <strong>Tentar de novo</strong>. Mantenha pública até o download
            de tudo terminar; depois, pode voltar para privada.
          </p>
          <details className="lg-help">
            <summary>Precisa de ajuda?</summary>
            <div className="lg-help-body small">
              <ol>
                <li>No Spotify, deixe a playlist pública.</li>
                <li>Volte aqui e toque em Tentar de novo. Se ainda não funcionar, espere um pouco.</li>
                <li>Mantenha pública até o download de tudo terminar. Depois, pode voltar para privada.</li>
              </ol>
              <p className="muted">Enquanto estiver pública, outras pessoas podem ver a playlist. A página pública mostra até 100 músicas.</p>
              <p className="muted">Se o link estiver errado, copie de novo. Não achou a opção de deixar pública? Cole a lista.</p>
            </div>
          </details>
        </>
      )}
      <div className="list-notice-actions">
        <button type="button" className="btn-primary compact" disabled={busy} onClick={onRetry}>
          {busy ? <Icon name="loader" size={15} className="spin" /> : null} Tentar de novo
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onPaste}>
          {saved ? "Colar a lista" : "Prefiro colar a lista"}
        </button>
      </div>
    </div>
  );
}

/** A página pública chegou a 100 músicas e a playlist ainda não existe: escolher antes de baixar (tela 3). */
function LimitNotice({ busy, onDownload, onPaste, onClose }: { busy: boolean; onDownload: () => void; onPaste: () => void; onClose: () => void }) {
  return (
    <div className="list-notice" role="alert">
      <div className="list-notice-head">
        <Icon name="info" size={16} className="tone-accent" />
        <strong>O Spotify só mostra até 100 músicas por este link.</strong>
        <button type="button" className="btn-ghost icon-only push" aria-label="Fechar aviso" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <p className="small muted">Sua playlist pode ter mais.</p>
      <div className="list-notice-actions">
        <button type="button" className="btn-ghost" disabled={busy} onClick={onDownload}>
          {busy ? <Icon name="loader" size={15} className="spin" /> : null} Baixar estas 100
        </button>
        <button type="button" className="btn-primary compact" disabled={busy} onClick={onPaste}>
          Colar a lista completa
        </button>
      </div>
    </div>
  );
}

interface UpdateOptions {
  /** "Só o celular" no guia: volta ao campo de link */
  onFocusLink?: () => void;
}

/**
 * Fluxo de atualização: confere a lista na origem; playlist nova já começa a baixar, playlist que
 * você já tem mostra o que mudou e pede confirmação (novas, que falharam antes e removidas).
 * Link de uma música só: a pessoa diz onde guardar antes de baixar.
 * Os avisos do Spotify saem do `code` do erro, nunca do texto: playlist privada, Curtidas e lista
 * colada (que só se atualiza colando a lista de novo).
 */
export function usePlaylistUpdate(onCreated: (job: Job) => void, options: UpdateOptions = {}) {
  const [check, setCheck] = useState<PlaylistCheck | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "start">("");
  const [error, setError] = useState("");
  // aviso de playlist privada: o que estava sendo conferido, para tentar de novo
  const [privateTarget, setPrivateTarget] = useState<Target | null>(null);
  // playlist nova que chegou ao limite de 100: a escolha vem antes de baixar
  const [limited, setLimited] = useState<PlaylistCheck | null>(null);
  const [list, setList] = useState<(ListImportOptions & { opener: HTMLElement | null }) | null>(null);
  // quem pediu a conferência: o foco volta para ele quando a janela do que mudou fecha
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  // link de uma música só: onde guardar, antes de baixar
  const [single, setSingle] = useState<{ check: PlaylistCheck; opener: HTMLElement | null } | null>(null);
  // vídeo dentro de uma lista do YouTube: a pessoa escolhe antes de a conferência começar
  const [ask, setAsk] = useState<{ choice: ListChoice; link: string; opener: HTMLElement | null } | null>(null);
  const focusLink = useRef(options.onFocusLink);
  focusLink.current = options.onFocusLink;

  const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não consegui falar com o TrackPort.");

  const openList = (opts: ListImportOptions = {}) => {
    setPrivateTarget(null);
    setLimited(null);
    setCheck(null);
    setError("");
    setList({ ...opts, opener: focused() });
  };

  const start = async (link: string, removeMissing: boolean, dest?: SaveDest) => {
    setBusy("start");
    setError("");
    try {
      const job = await api.createJob(link, removeMissing, dest);
      setCheck(null);
      setSingle(null);
      setLimited(null);
      onCreated(job);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy("");
    }
  };

  /** `from`: quem recebe o foco de volta quando a janela fechar (por padrão, o que está em foco agora) */
  const run = async (target: Target, from: HTMLElement | null = focused(), asked = false): Promise<boolean> => {
    const choice = !asked && "link" in target ? listChoice(target.link) : null;
    if (choice && "link" in target) {
      setError("");
      setAsk({ choice, link: target.link, opener: from });
      return true;
    }
    setBusy("check");
    setError("");
    setPrivateTarget(null);
    setLimited(null);
    try {
      const c = await api.checkPlaylist(target);
      setBusy("");
      if (c.single && "link" in target) {
        setSingle({ check: c, opener: from });
        return true;
      }
      if (!c.exists && c.limit === 100) {
        setLimited(c);
        return true;
      }
      if (!c.exists) return await start(c.link, false);
      setCheck(c);
      setOpener(from);
      return true;
    } catch (e) {
      setBusy("");
      const saved = "playlist" in target ? target.playlist : "";
      const guide = e instanceof ApiError ? guideFor(e.code) : null;
      if (guide === "private") setPrivateTarget(target);
      else if (guide === "liked") openList(saved ? { name: saved, update: true } : { name: "Músicas Curtidas" });
      else if (guide === "paste_again") openList({ name: saved, update: !!saved });
      else setError(message(e));
      return false;
    }
  };

  const retryPrivate = () => {
    if (!privateTarget) return;
    // passou pelo aviso de playlist privada: no fim do download, o lembrete de voltar para privada
    const id = "link" in privateTarget ? spotifyPlaylistId(privateTarget.link) : null;
    if (id) reminders(safeStorage()).add(id);
    void run(privateTarget);
  };

  // os avisos do Spotify abrem e fecham pela altura, logo abaixo do campo
  const dialog = (
    <>
      <AnimatePresence initial={false}>
        {privateTarget && (
          <Collapse key="private">
            <PrivateNotice
              saved={"playlist" in privateTarget}
              busy={!!busy}
              onRetry={retryPrivate}
              onPaste={() => openList("playlist" in privateTarget ? { name: privateTarget.playlist, update: true } : {})}
              onClose={() => setPrivateTarget(null)}
            />
          </Collapse>
        )}
        {limited && (
          <Collapse key="limit">
            <LimitNotice
              busy={!!busy}
              onDownload={() => void start(limited.link, false)}
              onPaste={() => openList({ name: limited.name })}
              onClose={() => setLimited(null)}
            />
          </Collapse>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {ask && (
          <ListChoiceDialog
            key="choice"
            choice={ask.choice}
            opener={ask.opener}
            onClose={() => setAsk(null)}
            onSingle={() => {
              setAsk(null);
              void run({ link: ask.choice.single }, ask.opener, true);
            }}
            onAll={() => {
              setAsk(null);
              void run({ link: ask.link }, ask.opener, true);
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {single && (
          <WhereToSave
            key="onde"
            check={single.check}
            opener={single.opener}
            busy={busy === "start"}
            error={error}
            onClose={() => {
              setSingle(null);
              setError("");
            }}
            onConfirm={(dest) => void start(single.check.link, false, dest)}
          />
        )}
      </AnimatePresence>
      <UpdateDialog
        check={check}
        opener={opener}
        busy={busy === "start"}
        error={check ? error : ""}
        onCancel={() => {
          setCheck(null);
          setError("");
        }}
        onConfirm={(remove) => check && start(check.link, remove)}
        onPasteList={() => check && openList({ name: check.name, update: true })}
      />
      {list && (
        <ListImport
          name={list.name}
          update={list.update}
          text={list.text}
          opener={list.opener}
          onClose={() => setList(null)}
          onCreated={(job) => {
            setList(null);
            onCreated(job);
          }}
          onUseLink={(link) => {
            setList(null);
            // o botão clicado sai com a janela da lista: o foco volta para quem abriu a lista
            if (link) void run({ link }, list.opener);
            else requestAnimationFrame(() => focusLink.current?.());
          }}
        />
      )}
    </>
  );

  return { run, openList, busy, error: check || single ? "" : error, clearError: () => setError(""), dialog };
}

/** O elemento em foco agora, se houver. */
function focused(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : null;
}

/** O localStorage, se o navegador deixar usar (pode estar bloqueado). */
function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
