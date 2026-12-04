"""Erros com código estável.

A interface escolhe o guia pelo `code`, nunca lendo o texto. O mecanismo é um só: `CodedError` leva o
código, o texto para a pessoa e o status HTTP; a API tem um tratador único que devolve
`{"detail": "...", "code": "..."}` (o `detail` continua sendo texto, para clientes antigos).

É um ValueError de propósito: quem já tratava ValueError (a linha de comando, o job) continua
funcionando e mostra o mesmo texto."""

from __future__ import annotations

PRIVATE_PLAYLIST = "private_playlist"
LIKED_NEEDS_LIST = "liked_needs_list"
PASTE_LIST_AGAIN = "paste_list_again"
LIST_EMPTY = "list_empty"
LIST_PAGE_TEXT = "list_page_text"  # sem músicas, e o texto é o da página do Spotify (Ctrl+A no navegador)
LIST_TOO_LONG = "list_too_long"
PLAYLIST_EXISTS = "playlist_exists"
LIST_CHANGED = "list_changed"
LIST_UNREADABLE = "list_unreadable"
PLAYLIST_BUSY = "playlist_busy"
PLAYLIST_DELETING = "playlist_deleting"
PLAYLIST_NOT_SAVED = "playlist_not_saved"  # aviso, e não erro: o job termina bem (`warning_code`)

MESSAGES = {
    PRIVATE_PLAYLIST: (
        "Sua playlist parece estar privada. Deixe a playlist pública até o download terminar; "
        "depois, pode voltar para privada."
    ),
    LIKED_NEEDS_LIST: "As Músicas Curtidas são privadas. Cole a lista das suas músicas para baixar.",
    PASTE_LIST_AGAIN: "Cole a lista inteira de novo para atualizar esta playlist",
    LIST_EMPTY: (
        "Não encontramos músicas do Spotify. Copie de novo no app do Spotify instalado no computador, "
        "seguindo os passos do guia."
    ),
    LIST_PAGE_TEXT: (
        "Isso parece o texto da página do Spotify, não os links das músicas. Abra a playlist no app do "
        "Spotify instalado no computador, aperte Ctrl+A e Ctrl+C (no Mac, ⌘A e ⌘C) e cole aqui."
    ),
    LIST_TOO_LONG: "A lista é grande demais: o limite é de 10.000 músicas e 1 MB de texto.",
    PLAYLIST_EXISTS: "Já existe uma playlist com esse nome. Escolha outro nome ou atualize a que já existe.",
    LIST_CHANGED: "A playlist mudou depois desta atualização. Atualize de novo antes de tirar músicas.",
    LIST_UNREADABLE: (
        "Não consegui ler nenhuma das músicas. O Spotify pode estar recusando os pedidos: "
        "espere um pouco e tente de novo."
    ),
    PLAYLIST_BUSY: "Esta playlist já está atualizando. Acompanhe em Downloads.",
    PLAYLIST_DELETING: "Esta playlist está sendo excluída. Nada foi baixado nela.",
    PLAYLIST_NOT_SAVED: (
        "As músicas baixadas continuam na pasta, mas não deu para salvar a ordem ou os dados da playlist. "
        "Um arquivo pode estar em uso, sem permissão ou ser um link, que o TrackPort não altera. Confira "
        "isso e atualize a playlist de novo."
    ),
}


class CodedError(ValueError):
    """Erro com orientação: `code` estável, texto para a pessoa e status HTTP (400 por padrão)."""

    def __init__(self, code: str, message: str | None = None, status: int = 400) -> None:
        super().__init__(message or MESSAGES[code])
        self.code = code
        self.status = status


def code_of(error: BaseException) -> str:
    """O código do erro, ou vazio se ele não tiver um."""
    return error.code if isinstance(error, CodedError) else ""
