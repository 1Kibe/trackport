package app.trackport

/**
 * Os comandos que a notificação e a tela de bloqueio mandam ao player da interface. O script sai só
 * de valores fixos (ou de um número): nenhum texto de fora entra nele.
 */
object MediaCommands {
    enum class Command(val detail: String) {
        PLAY("play"),
        PAUSE("pause"),
        NEXT("next"),
        PREVIOUS("previous"),
    }

    fun script(command: Command): String = build(command.detail)

    /** Pular para `seconds` (negativo vira 0). */
    fun seek(seconds: Long): String = build("seek:${maxOf(0L, seconds)}")

    private fun build(detail: String) =
        "window.dispatchEvent(new CustomEvent('trackport-media',{detail:'$detail'}))"
}
