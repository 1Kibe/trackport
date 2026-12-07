package app.trackport

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

/** Regras sobre a página do WebView que decidem quando a ponte JavaScript existe e responde. */
object PageRules {

    /**
     * A interface do app é a raiz do servidor local nesta porta; a aba aberta fica no fragmento e a
     * marca do Android na query. Qualquer outro endereço (até do próprio servidor) não é a interface.
     */
    fun isHomePage(url: String?, port: Int): Boolean {
        if (url == null) return false
        val uri = try {
            URI(url)
        } catch (e: URISyntaxException) {
            return false
        }
        return uri.scheme == "http" && uri.rawAuthority == "127.0.0.1:$port" && uri.rawPath == "/"
    }

    /**
     * A ponte aparece em todos os quadros da página, então ela só pode existir se o navegador não
     * carregar quadro de outra origem. Recebe os valores do cabeçalho Content-Security-Policy e diz
     * se alguma das políticas garante isso (o navegador aplica todas juntas).
     */
    fun blocksForeignFrames(headerValues: List<String>): Boolean =
        headerValues.flatMap { it.split(',') }.any(::restrictsFrames)

    private fun restrictsFrames(policy: String): Boolean {
        val directives = mutableMapOf<String, List<String>>()
        for (directive in policy.split(';')) {
            val words = directive.trim().lowercase(Locale.ROOT).split(Regex("\\s+")).filter { it.isNotEmpty() }
            // como no navegador, vale a primeira vez que a diretiva aparece
            if (words.isNotEmpty()) directives.putIfAbsent(words.first(), words.drop(1))
        }
        // o que vale para quadros: frame-src; sem ele, child-src; sem os dois, default-src
        val sources = directives["frame-src"] ?: directives["child-src"] ?: directives["default-src"] ?: return false
        return sources.all { it == "'self'" || it == "'none'" }
    }
}
