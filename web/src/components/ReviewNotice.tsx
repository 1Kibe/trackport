import { noticeHeadline } from "../review/logic";
import { Icon } from "./Icon";

interface Props {
  count: number;
  /** segunda linha (veja noticeDetail) */
  detail: string;
  onOpen: (opener: HTMLElement) => void;
}

/** Aviso destacado das músicas que esperam a escolha do áudio, com o botão Conferir. */
export function ReviewNotice({ count, detail, onOpen }: Props) {
  if (count <= 0) return null;
  return (
    <section className="review-notice" aria-label="Músicas esperando sua escolha">
      <span className="review-notice-icon" aria-hidden="true">
        <Icon name="headphones" size={20} />
      </span>
      <div className="review-notice-text">
        <strong>{noticeHeadline(count)}</strong>
        <span className="small muted">{detail}</span>
      </div>
      <button type="button" className="btn-primary compact" onClick={(e) => onOpen(e.currentTarget)}>
        Conferir
      </button>
    </section>
  );
}
