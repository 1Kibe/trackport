import { Icon } from "./Icon";

/** A barra fina do celular: o nome da tela no centro e, se a tela tem busca, a lupa à direita. */
export function TopBar({ title, onSearch }: { title: string; onSearch?: () => void }) {
  return (
    <div className="top-bar">
      <span className="top-bar-side" />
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
