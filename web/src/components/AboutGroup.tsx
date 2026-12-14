import { releaseUrl } from "../update";
import { Icon } from "./Icon";
import { SettingGroup, SettingRow } from "./SettingGroup";

/** Página de apoio do site: o caminho e o texto mudam lá, sem precisar de versão nova do app. */
const SUPPORT_URL = "https://1kibe.github.io/trackport/apoiar/";

/**
 * Grupo "Sobre": a versão e o botão Novidades, que abre a página da versão pelo mesmo caminho
 * de link externo da Ajuda (`<a target="_blank">`; a casca do app manda para o navegador), e o Apoiar,
 * que abre a página de apoio. O que mais entra no grupo (procurar atualização, aviso) vem como filho.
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
      <SettingRow icon="heart" label="Apoiar" hint="GitHub Sponsors">
        <a className="btn-ghost setting-link" href={SUPPORT_URL} target="_blank" rel="noreferrer">
          Ver como
          <Icon name="external" size={14} className="muted" />
        </a>
      </SettingRow>
      {children}
    </SettingGroup>
  );
}
