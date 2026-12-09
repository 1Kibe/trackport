import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/**
 * Grupo de Ajustes no celular: título pequeno em cima e um `soft-card` com as linhas (translúcido,
 * sem o vidro do shader, que no celular fica só na barra de baixo). Só a estrutura do celular o usa.
 */
export function SettingGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="setting-group">
      <h2 className="setting-cap">{title}</h2>
      <div className="setting-card soft-card">{children}</div>
    </section>
  );
}

/** Uma linha do grupo: ícone de 32 px, nome (e um apoio opcional) e, à direita, o valor ou controle. */
export function SettingRow({ icon, label, hint, children }: { icon: IconName; label: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="setting-row-ph">
      <span className="setting-ico" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <span className="setting-name">
        <span className="setting-label">{label}</span>
        {hint && <span className="setting-hint small muted">{hint}</span>}
      </span>
      {children !== undefined && <span className="setting-val">{children}</span>}
    </div>
  );
}
