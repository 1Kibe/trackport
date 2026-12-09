import { releaseUrl } from "../update";
import { Icon } from "./Icon";
import { SettingGroup, SettingRow } from "./SettingGroup";

/**
 * Grupo "Sobre" (celular): a versão e o botão Novidades, que abre a página da versão pelo mesmo caminho
 * de link externo da Ajuda (`<a target="_blank">`; a casca do app manda para o navegador). O que mais
 * entra no grupo (procurar atualização, aviso) vem como filho.
 */
export function AboutGroup({ version, children }: { version: string; children?: React.ReactNode }) {
  return (
    <SettingGroup title="Sobre">
      <SettingRow icon="info" label={`TrackPort ${version}`}>
        {version && (
          <a className="btn-ghost setting-link" href={releaseUrl(version)} target="_blank" rel="noreferrer">
            Novidades
            <Icon name="external" size={14} className="muted" />
          </a>
        )}
      </SettingRow>
      {children}
    </SettingGroup>
  );
}
