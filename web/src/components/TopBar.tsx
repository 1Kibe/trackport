import { Icon } from "./Icon";

/** A barra fina do celular: o nome da tela no centro, o voltar (se a tela tem) à esquerda e, se tem busca, a lupa à direita. */
export function TopBar({ title, onSearch, back }: { title: string; onSearch?: () => void; back?: { label: string; onClick: () => void } }) {
  return (
    <div className="top-bar">
      <span className="top-bar-side top-bar-left">
        {back && (
          <button type="button" className="top-bar-btn" aria-label={`Voltar para ${back.label}`} onClick={back.onClick}>
            <Icon name="back" size={20} />
          </button>
        )}
      </span>
      <span className="top-bar-title">{title}</span>
      <span className="top-bar-side">
        {onSearch && (
          <button type="button" className="top-bar-btn" aria-label="Buscar" onClick={onSearch}>
            <Icon name="search" size={19} />
          </button>
        )}
      </span>
    </div>
  );
}
