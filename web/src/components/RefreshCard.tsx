import { useState } from "react";
import { ANDROID } from "../android";
import { plural } from "../format";
import { moreMayExist, songsFromSuspects } from "../review/batch";
import { useReview } from "../review/context";
import {
  type LinkPlaylist,
  type OtherPlaylist,
  buttonLabel,
  groupPlaylists,
  isSelectable,
  progressLabel,
  totalsOf,
  wantedCount,
} from "../refresh/logic";
import { useRefresh } from "../refresh/useRefresh";
import { Icon } from "./Icon";

const LIMIT_TEXT = "O Spotify mostra só as primeiras 100 músicas por este link: as que passam disso não aparecem aqui.";

interface RowProps {
  p: LinkPlaylist;
  checked: boolean;
  selectable: boolean;
  disabled: boolean;
  retrying: boolean;
  onToggle: () => void;
  onRetry: () => void;
  onOpen: () => void;
  onCheckAudio: (opener: HTMLElement) => void;
  local: boolean;
}

function Row({ p, checked, selectable, disabled, retrying, onToggle, onRetry, onOpen, onCheckAudio, local }: RowProps) {
  const wanted = wantedCount(p);
  const id = `refresh-${p.name}`;
  const facts: { key: string; tone: string; text: string }[] = [];
  if (p.added.length) facts.push({ key: "added", tone: "tone-ok", text: plural(p.added.length, "nova", "novas") });
  if (p.retry.length) facts.push({ key: "retry", tone: "tone-warn", text: `${plural(p.retry.length, "falhou", "falharam")} antes` });
  if (p.review.length) facts.push({ key: "review", tone: "tone-warn", text: `${plural(p.review.length, "espera", "esperam")} sua escolha` });
  if (p.suspects.length) facts.push({ key: "suspects", tone: "tone-warn", text: `${p.suspects.length} com duração diferente` });
  if (p.removed.length) facts.push({ key: "removed", tone: "tone-danger", text: `${plural(p.removed.length, "saiu", "saíram")} da origem` });
  return (
    <li className="refresh-row">
      <div className="refresh-row-main">
        {selectable ? (
          <input id={id} type="checkbox" className="refresh-check" checked={checked} disabled={disabled} onChange={onToggle} />
        ) : (
          <span className="refresh-check-gap" aria-hidden="true" />
        )}
        <div className="refresh-row-text">
          {selectable ? (
            <label htmlFor={id} className="refresh-name">
              {p.name}
            </label>
          ) : (
            <strong className="refresh-name">{p.name}</strong>
          )}
          {p.state === "error" ? (
            <span className="small tone-danger" role="alert">
              <Icon name="alert" size={13} /> {p.message || "Não consegui conferir esta playlist."}
            </span>
          ) : p.busy ? (
            <span className="small tone-accent">
              <Icon name="loader" size={13} className="spin" /> Já está atualizando. Acompanhe em Downloads.
            </span>
          ) : p.started && !facts.length ? (
            <span className="small tone-ok">
              <Icon name="check" size={13} /> O download começou. Acompanhe em Downloads.
            </span>
          ) : facts.length ? (
            <span className="small refresh-facts">
              {facts.map((f) => (
                <span key={f.key} className={f.tone}>
                  {f.text}
                </span>
              ))}
            </span>
          ) : null}
          {p.removed.length > 0 && (
            <span className="small faint">
              As que saíram da origem ficam na pasta. Para decidir,{" "}
              <button type="button" className="link-btn" onClick={onOpen}>
                abra a playlist
              </button>
              .
            </span>
          )}
          {wanted > 0 && p.retry.length > 0 && p.added.length === 0 && <span className="small faint">Nada novo: só as que falharam da outra vez.</span>}
          {(p.truncated || p.limit === 100) && <span className="small faint">{LIMIT_TEXT}</span>}
        </div>
        <span className="refresh-row-actions">
          {p.state === "error" && (
            <button type="button" className="btn-ghost small-btn" disabled={disabled || retrying} onClick={onRetry}>
              {retrying ? <Icon name="loader" size={14} className="spin" /> : null} Tentar de novo
            </button>
          )}
          {local && !ANDROID && p.suspects.length > 0 && (
            <button type="button" className="btn-ghost small-btn" onClick={(e) => onCheckAudio(e.currentTarget)}>
              <Icon name="headphones" size={14} /> Conferir áudios
            </button>
          )}
        </span>
      </div>
    </li>
  );
}

function Others({ list, title, text, action }: { list: OtherPlaylist[]; title: string; text: string; action?: (name: string, opener: HTMLElement) => void }) {
  if (!list.length) return null;
  return (
    <section className="refresh-others">
      <strong className="small">{title}</strong>
      <p className="small muted">{text}</p>
      <ul className="refresh-other-list">
        {list.map((p) => (
          <li key={p.name} className="refresh-other">
            <span className="refresh-name">{p.name}</span>
            {action && (
              <button type="button" className="btn-ghost small-btn" onClick={(e) => action(p.name, e.currentTarget)}>
                Colar a lista
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Props {
  state: ReturnType<typeof useRefresh>;
  local: boolean;
  onOpenPlaylist: (name: string) => void;
  onPasteList: (name: string) => void;
  onDownloads: () => void;
}

/** Cartão do Atualizar tudo dentro da Biblioteca: leitura com progresso, resumo por playlist e confirmação. */
export function RefreshCard({ state: r, local, onOpenPlaylist, onPasteList, onDownloads }: Props) {
  const rev = useReview();
  const [upToDateOpen, setUpToDateOpen] = useState(false);
  const { state } = r;
  if (!local || r.hidden || state.state === "idle") return null;

  const reading = state.state === "reading";
  const groups = groupPlaylists(state.playlists);
  const totals = totalsOf(state.playlists, r.selected);
  const chosen = new Set(r.selected);
  const pct = state.total ? state.done / state.total : 0;
  const downloading = r.busy === "download";
  const nothingToShow = !reading && groups.attention.length + groups.upToDate.length + groups.noLink.length + groups.pasted.length + groups.unreadable.length === 0;
  const anySelectable = state.playlists.some(isSelectable);
  const nothingNew = state.state === "done" && !anySelectable && groups.attention.every((p) => p.state !== "error" && !p.busy) && groups.upToDate.length + groups.attention.length > 0;

  const checkAudio = (p: LinkPlaylist, opener: HTMLElement) =>
    rev.openBatch(songsFromSuspects(p.suspects), { more: moreMayExist(p.suspects.length), opener });

  return (
    <section className="refresh-card glass" aria-label="Atualizar tudo" aria-busy={reading}>
      <div className="refresh-head">
        <Icon name={reading ? "loader" : "download"} size={18} className={reading ? "spin" : "tone-accent"} />
        <div className="refresh-head-text">
          <strong role="status">{progressLabel(state.state, state.done, state.total)}</strong>
          {reading && <span className="small muted">Só lendo as playlists: nada é baixado até você confirmar.</span>}
        </div>
        {reading ? (
          <button type="button" className="btn-ghost small-btn" disabled={r.busy === "cancel"} onClick={r.cancel}>
            Cancelar
          </button>
        ) : (
          <button type="button" className="btn-ghost icon-only" aria-label="Fechar resumo" onClick={r.dismiss}>
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {reading && (
        <div className="bar thick refresh-bar" role="progressbar" aria-label="Playlists conferidas" aria-valuemin={0} aria-valuemax={state.total} aria-valuenow={state.done}>
          <span className="bar-fill" style={{ transform: `scaleX(${Math.max(0.03, pct)})` }} />
        </div>
      )}

      {groups.attention.length > 0 && (
        <ul className="refresh-list" aria-label="Playlists com novidades">
          {groups.attention.map((p) => (
            <Row
              key={p.name}
              p={p}
              checked={chosen.has(p.name)}
              selectable={isSelectable(p)}
              disabled={reading || downloading}
              retrying={r.retrying === p.name}
              onToggle={() => r.toggle(p.name)}
              onRetry={() => void r.retry(p.name)}
              onOpen={() => onOpenPlaylist(p.name)}
              onCheckAudio={(el) => checkAudio(p, el)}
              local={local}
            />
          ))}
        </ul>
      )}

      {groups.upToDate.length > 0 && (
        <div className="refresh-uptodate small muted">
          <button type="button" className="link-btn small" aria-expanded={upToDateOpen} onClick={() => setUpToDateOpen((v) => !v)}>
            {plural(groups.upToDate.length, "playlist já está em dia", "playlists já estão em dia")}
          </button>
          {upToDateOpen && (
            <ul className="refresh-names">
              {groups.upToDate.map((p) => (
                <li key={p.name}>{p.name}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {state.state === "cancelled" && groups.unread.length > 0 && (
        <p className="small faint">{plural(groups.unread.length, "playlist ficou sem conferir", "playlists ficaram sem conferir")}. Toque em Atualizar tudo para ler de novo.</p>
      )}

      <Others
        list={groups.pasted}
        title="Feitas com uma lista colada"
        text="O TrackPort não guarda a lista. Para ver o que mudou, cole a lista de novo."
        action={(name) => onPasteList(name)}
      />
      <Others
        list={groups.unreadable}
        title="Arquivo da playlist ilegível"
        text="Não consegui ler o arquivo que guarda o link desta playlist. Ele pode estar em uso ou sem permissão. Confira e use Atualizar tudo de novo."
      />
      <Others
        list={groups.noLink}
        title="Sem link guardado"
        text="Para atualizar, abra a playlist e cole o link dela em Início."
      />

      {nothingToShow && state.state === "done" && <p className="small muted">Não há playlists com link para conferir.</p>}
      {nothingNew && (
        <p className="small tone-ok">
          <Icon name="check" size={14} /> Nada novo para baixar.
        </p>
      )}

      {r.outcome && (r.outcome.note || r.outcome.problems.length > 0) && (
        <div className="refresh-outcome" role="status">
          {r.outcome.note && (
            <p className="small">
              <Icon name={r.outcome.needsConfirm ? "alert" : "check"} size={14} className={r.outcome.needsConfirm ? "tone-warn" : "tone-ok"} /> {r.outcome.note}
            </p>
          )}
          {r.outcome.problems.map((p) => (
            <p key={p.name} className="small tone-danger">
              <Icon name="alert" size={14} /> {p.name}: {p.text}
            </p>
          ))}
          {r.outcome.started > 0 && (
            <div>
              <button type="button" className="btn-ghost small-btn" onClick={onDownloads}>
                Ver em Downloads
              </button>
            </div>
          )}
        </div>
      )}

      {r.error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {r.error}
        </p>
      )}

      {anySelectable ? (
        <div className="refresh-actions">
          <button type="button" className="btn-primary compact" disabled={reading || downloading || totals.total === 0} onClick={() => void r.download()}>
            {downloading ? <Icon name="loader" size={15} className="spin" /> : <Icon name="download" size={15} />} {buttonLabel(totals)}
          </button>
          <span className="small faint">
            {totals.playlists > 0 ? plural(totals.playlists, "playlist marcada", "playlists marcadas") : "Marque as playlists que quer atualizar."}
          </span>
        </div>
      ) : null}
    </section>
  );
}
