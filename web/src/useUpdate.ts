import { useEffect, useSyncExternalStore } from "react";
import { ANDROID } from "./android";
import { DESKTOP } from "./desktop";
import { updater } from "./update";
import { createUpdateFlow, loadNotice, saveNotice } from "./updateFlow";

/** Uma só instância no app: a linha de Configurações e o aviso flutuante veem o mesmo andamento. */
export const updateFlow = createUpdateFlow(() => updater(ANDROID, DESKTOP));

/** O app instalado (APK ou janela do Windows) se atualiza; o navegador não. */
export const canUpdate = () => (ANDROID || DESKTOP) && updater(ANDROID, DESKTOP) !== null;

/** Há versão nova a procurar: no app instalado, ou pelo terminal com a interface aberta neste
 * computador. Aberto de outro aparelho, não: quem atualiza é quem roda o servidor. */
export const checksUpdates = (local: boolean) => ANDROID || DESKTOP || local;

const noticeListeners = new Set<() => void>();
let notice = loadNotice();

function setNotice(on: boolean) {
  notice = on;
  saveNotice(on);
  noticeListeners.forEach((l) => l());
}

/** Preferência "Avisar quando houver versão nova". */
export function useNoticeSetting(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (l) => {
      noticeListeners.add(l);
      return () => noticeListeners.delete(l);
    },
    () => notice,
  );
  return [on, setNotice];
}

export function useUpdate() {
  const snap = useSyncExternalStore(updateFlow.subscribe, updateFlow.get);
  return { snap, check: updateFlow.check, install: updateFlow.install, dismiss: updateFlow.dismiss };
}

/** Busca automática: com a preferência ligada, no app instalado ou pelo terminal neste computador. */
export function useAutoCheck(local: boolean) {
  const [on] = useNoticeSetting();
  // não pergunta pela ponte aqui: a do Windows chega depois da primeira tela (vale na hora da busca)
  const can = checksUpdates(local);
  useEffect(() => {
    if (!on || !can) return;
    return updateFlow.startAuto();
  }, [on, can]);
}
