"""Erros da prévia: um código estável para a interface e um texto curto para a pessoa.

O texto nunca leva caminho, endereço, id de vídeo nem a mensagem original do erro. Em qualquer erro, a
tela continua oferecendo abrir o áudio no serviço dele ("Abrir no YouTube Music" ou "Abrir no SoundCloud"),
e `message` diz o nome do serviço certo.
"""

from __future__ import annotations

import errno

NOT_ALLOWED = "not_allowed"  # a opção não está entre as que o servidor mostrou para essa música
TOO_LONG = "too_long"  # passa de 20 minutos
TOO_LARGE = "too_large"  # passa de 40 MB
TIMEOUT = "timeout"  # não ficou pronta em 60 segundos
UNSUPPORTED = "unsupported"  # formato que não é o áudio esperado, transmissão ao vivo...
CANCELLED = "cancelled"  # outra prévia foi pedida, a janela fechou ou a lista mudou
NETWORK = "network"  # sem resposta do YouTube
NO_SPACE = "no_space"  # disco cheio ou a pasta das prévias no limite
NOT_FOUND = "not_found"  # o código da prévia não vale mais
FAILED = "failed"  # qualquer outra coisa

MESSAGES = {
    NOT_ALLOWED: "Essa opção não está mais na lista. Abra as opções de novo.",
    TOO_LONG: "Esse áudio passa de 20 minutos. Ouça no YouTube Music.",
    TOO_LARGE: "Esse áudio passa de 40 MB. Ouça no YouTube Music.",
    TIMEOUT: "A prévia demorou demais. Tente de novo ou ouça no YouTube Music.",
    UNSUPPORTED: "Esse áudio não pode ser tocado aqui. Ouça no YouTube Music.",
    CANCELLED: "A prévia foi interrompida.",
    NETWORK: "Não consegui falar com o YouTube. Tente de novo ou ouça no YouTube Music.",
    NO_SPACE: "Não há espaço para preparar a prévia agora. Ouça no YouTube Music.",
    NOT_FOUND: "Essa prévia não está mais disponível.",
    FAILED: "Não consegui preparar a prévia. Ouça no YouTube Music.",
}
CODES = tuple(MESSAGES)
SOUNDCLOUD = "soundcloud"


def message(code: str, service: str | None = None) -> str:
    """O texto do código, com o nome do serviço do áudio (sem serviço, vale o YouTube Music)."""
    text = MESSAGES.get(code, MESSAGES[FAILED])
    if service == SOUNDCLOUD:
        text = text.replace("YouTube Music", "SoundCloud").replace("YouTube", "SoundCloud")
    return text


# o processo que baixa só devolve o código de saída: nada do texto do yt-dlp chega ao servidor
_EXIT = {FAILED: 70, TOO_LONG: 71, TOO_LARGE: 72, UNSUPPORTED: 73, NETWORK: 74, NO_SPACE: 75}
_FROM_EXIT = {v: k for k, v in _EXIT.items()}

# disco cheio: ENOSPC/EDQUOT nos sistemas POSIX; ERROR_HANDLE_DISK_FULL e ERROR_DISK_FULL no Windows
_FULL_ERRNO = {errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)}
_FULL_WINERROR = {39, 112}


class PreviewError(Exception):
    """A prévia não aconteceu. `code` é para a interface; `message`, para a pessoa."""

    def __init__(self, code: str) -> None:
        self.code = code if code in MESSAGES else FAILED
        self.message = MESSAGES[self.code]
        super().__init__(self.message)

    def as_dict(self) -> dict:
        return {"code": self.code, "message": self.message}


def exit_code(code: str) -> int:
    """O código de saída do processo que baixa para esse erro."""
    return _EXIT.get(code, _EXIT[FAILED])


def from_exit(status: int) -> str | None:
    """O erro de um código de saída: None se deu certo; qualquer código desconhecido é FAILED."""
    if status == 0:
        return None
    return _FROM_EXIT.get(status, FAILED)


def code_for(exc: BaseException) -> str:
    """NO_SPACE para disco cheio; FAILED para o resto."""
    if isinstance(exc, OSError) and (
        exc.errno in _FULL_ERRNO or getattr(exc, "winerror", None) in _FULL_WINERROR
    ):
        return NO_SPACE
    return FAILED
