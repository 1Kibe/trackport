import { useEffect, useSyncExternalStore } from "react";
import { ANDROID } from "./android";
import { DESKTOP } from "./desktop";
import { updater } from "./update";
import { createUpdateFlow, loadNotice, saveNotice } from "./updateFlow";

/** Uma só instância no app: a linha de Configurações e o aviso flutuante veem o mesmo andamento. */
export const updateFlow = createUpdateFlow(() => updater(ANDROID, DESKTOP));

/** O app instalado (APK ou janela do Windows) tem o que atualizar; o navegador não. */
export const canUpdate = () => (ANDROID || DESKTOP) && updater(ANDROID, DESKTOP) !== null;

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

/** Busca automática: só no app instalado e com a preferência ligada. */
export function useAutoCheck() {
  const [on] = useNoticeSetting();
  useEffect(() => {
    if (!on || !(ANDROID || DESKTOP)) return;
    return updateFlow.startAuto();
  }, [on]);
}
