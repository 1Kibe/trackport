package app.trackport

import org.json.JSONException
import org.json.JSONObject

/**
 * O que a interface relata do player, já validado. Vem de uma página, então nada daqui é confiável
 * até passar por [parse]: textos limpos e curtos, capa só do próprio servidor, tempos em limites.
 */
data class MediaInfo(
    val title: String,
    val artist: String,
    /** Caminho da capa no servidor local (`/api/library/cover/<id>`); null se não há ou não vale. */
    val coverPath: String?,
    val playing: Boolean,
    val positionMs: Long,
    val durationMs: Long,
) {
    companion object {
        const val MAX_TEXT = 200
        const val MAX_SECONDS = 24 * 60 * 60.0
        private val COVER = Regex("^/api/library/cover/[A-Za-z0-9_-]{1,64}$")

        /** null se o JSON não é um objeto ou se `playing` não é booleano: a mensagem inteira vale nada. */
        fun parse(json: String): MediaInfo? {
            val obj = try {
                JSONObject(json)
            } catch (e: JSONException) {
                return null
            }
            val playing = obj.opt("playing") as? Boolean ?: return null
            return MediaInfo(
                title = cleanText(obj.opt("title")),
                artist = cleanText(obj.opt("artist")),
                coverPath = coverPath(obj.opt("coverUrl")),
                playing = playing,
                positionMs = seconds(obj.opt("position")),
                durationMs = seconds(obj.opt("duration")),
            )
        }

        /** Sem caracteres de controle (inclui quebras de linha), aparado e com no máximo [MAX_TEXT]. */
        fun cleanText(value: Any?): String {
            val text = value as? String ?: return ""
            val clean = text.filterNot { Character.isISOControl(it) }.trim()
            if (clean.length <= MAX_TEXT) return clean
            var cut = clean.substring(0, MAX_TEXT)
            // não deixa meio par substituto (emoji) na ponta
            if (Character.isHighSurrogate(cut.last())) cut = cut.dropLast(1)
            return cut.trim()
        }

        /** Só o caminho exato das capas da biblioteca; URL absoluta, query, `..` ou outra rota viram null. */
        fun coverPath(value: Any?): String? {
            val path = value as? String ?: return null
            return if (COVER.matches(path)) path else null
        }

        /** Segundos para milissegundos; número inválido, negativo ou infinito vira 0, e passa de 24 h vira 24 h. */
        fun seconds(value: Any?): Long {
            val number = (value as? Number)?.toDouble() ?: return 0L
            if (!number.isFinite() || number < 0) return 0L
            return (minOf(number, MAX_SECONDS) * 1000).toLong()
        }
    }
}
