package app.trackport

/**
 * O que fazer ao pedir o servidor depois de uma tentativa que passou do tempo limite. O Python não
 * tem como cancelar a thread do servidor: se ela ainda vive, ela pode terminar de subir mais tarde, e
 * uma segunda subida abriria outro servidor, com outro token, ao lado do primeiro.
 */
object ServerStart {
    sealed interface Plan {
        /** Nenhum servidor sobrou: pode subir um novo. */
        data object Fresh : Plan

        /** O servidor da tentativa anterior está subindo: esperar por ele, com o token que ele tem. */
        data class Reuse(val port: Int, val token: String) : Plan

        /** Há um servidor vivo que não dá para alcançar: não subir outro. */
        data object Stuck : Plan
    }

    /**
     * `leftover`: a thread do servidor de uma tentativa anterior ainda vive. `port` e `token` são os
     * dessa tentativa, quando se sabe quais são.
     */
    fun plan(leftover: Boolean, port: Int?, token: String?): Plan {
        if (!leftover) return Plan.Fresh
        if (port == null || port !in 1..65535 || token.isNullOrEmpty()) return Plan.Stuck
        return Plan.Reuse(port, token)
    }
}
