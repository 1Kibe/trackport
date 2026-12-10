import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/**
 * Grupo de Ajustes: título pequeno em cima e um `soft-card` com as linhas, sem o vidro do shader. As
 * medidas do celular estão em layout.css; as do desktop, em desk.css.
 */
export function SettingGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="setting-group">
      <h2 className="setting-cap">{title}</h2>
      <div className="setting-card soft-card">{children}</div>
    </section>
  );
}

/**
 * Uma linha do grupo: ícone de 32 px, nome (e um apoio opcional) e, à direita, o valor ou controle. Com
 * `labelFor`, o nome é o rótulo do controle: tocar nele liga e desliga um interruptor.
 */
export function SettingRow({ icon, label, hint, labelFor, children }: { icon: IconName; label: string; hint?: ReactNode; labelFor?: string; children?: ReactNode }) {
  const name = (
    <>
      <span className="setting-label">{label}</span>
      {hint && <span className="setting-hint small muted">{hint}</span>}
    </>
  );
  return (
    <div className="setting-row-ph">
      <span className="setting-ico" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      {labelFor ? (
        <label htmlFor={labelFor} className="setting-name">
          {name}
        </label>
      ) : (
        <span className="setting-name">{name}</span>
      )}
      {children !== undefined && <span className="setting-val">{children}</span>}
    </div>
  );
}
