import { useEffect, useState } from "react";
import type { LibraryPlaylist } from "../types";
import { Icon } from "./Icon";
import { copyText, previousLink, shortLink } from "./previousSourceLogic";

/** Na playlist aberta que hoje vem de uma lista colada: uma linha discreta com o link de onde ela vinha
 *  antes e o botão Copiar link. Só copia: o link não é aberto nem lido. */
export function PreviousSource({ playlist }: { playlist: LibraryPlaylist | null | undefined }) {
  const link = previousLink(playlist);
  // o resultado vale só para o link copiado: abrir outra playlist volta ao "Copiar link"
  const [copied, setCopied] = useState<{ link: string; ok: boolean } | null>(null);
  const shown = copied?.link === link ? copied : null;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!link) return null;
  const copy = () => void copyText(link).then((ok) => setCopied({ link, ok }));
  return (
    <p className="small muted previous-source">
      <Icon name="link" size={14} className="faint" />
      <span className="previous-source-label">Antes vinha deste link</span>
      <span className="previous-source-link ellipsis" title={link}>
        {shortLink(link)}
      </span>
      <button type="button" className="btn-ghost small-btn" onClick={copy}>
        <Icon name={shown?.ok ? "check" : "copy"} size={14} />
        <span aria-live="polite">{shown ? (shown.ok ? "Copiado" : "Não deu para copiar") : "Copiar link"}</span>
      </button>
    </p>
  );
}
