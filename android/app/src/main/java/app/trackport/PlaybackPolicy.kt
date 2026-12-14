package app.trackport

/**
 * Decide quando o serviço de reprodução (tipo mediaPlayback) deve existir. Ele só é declarado
 * enquanto a interface relata que está tocando: sem relato, o app não sabe e não declara nada.
 *
 * Entre uma música e outra o player relata "parado" por instantes. Perder o serviço aí não tem volta
 * com a tela apagada (o Android não deixa criar um serviço em primeiro plano em segundo plano), então
 * o fim só vale depois de uma espera sem nenhum relato de "tocando". Quem chama escolhe a espera: longa
 * no player (o play da tela de bloqueio depende do app de pé), curta nos downloads ([DownloadController]).
 *
 * Não mexe em thread nem em relógio: quem chama é que agenda a espera e executa a ação devolvida.
 */
class PlaybackPolicy {
    enum class Action { NONE, START, SCHEDULE_STOP, STOP }

    /** O serviço foi pedido e ainda não foi dispensado. */
    var requested = false
        private set
    private var stopPending = false

    /** A interface relatou o estado do player. */
    fun report(playing: Boolean): Action {
        if (playing) {
            stopPending = false
            if (requested) return Action.NONE
            requested = true
            return Action.START
        }
        if (!requested || stopPending) return Action.NONE
        stopPending = true
        return Action.SCHEDULE_STOP
    }

    /** A espera terminou sem que a música voltasse (ou a pessoa dispensou a notificação no meio dela). */
    fun graceElapsed(): Action {
        if (!requested || !stopPending) return Action.NONE
        return release()
    }

    /** A página sumiu (fechou, caiu ou foi trocada): nada toca mais. */
    fun interfaceGone(): Action = if (requested) release() else Action.NONE

    /** O Android recusou criar o serviço. */
    fun startRefused() {
        requested = false
        stopPending = false
    }

    /** O serviço acabou por conta própria (ou o sistema o encerrou). */
    fun serviceEnded() = startRefused()

    private fun release(): Action {
        requested = false
        stopPending = false
        return Action.STOP
    }
}
