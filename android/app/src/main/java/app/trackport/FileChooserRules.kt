package app.trackport

import java.util.Locale

/**
 * Uma resposta que só pode ser dada uma vez, como o ValueCallback do seletor de arquivos do WebView
 * (que precisa ser chamado exatamente uma vez, haja o que houver). Só a thread da tela usa.
 */
class SingleAnswer<T : Any> {
    private var reply: ((T?) -> Unit)? = null

    /** Há um pedido esperando resposta. */
    val waiting: Boolean get() = reply != null

    /** Guarda quem espera a resposta; quem esperava antes recebe "nada" (cancelado). */
    fun open(next: (T?) -> Unit) {
        answer(null)
        reply = next
    }

    /** Responde ao pedido aberto, se houver, e o encerra antes de chamá-lo: nunca responde duas vezes. */
    fun answer(value: T?) {
        val current = reply ?: return
        reply = null
        current(value)
    }
}

/** O que o app aceita de volta do seletor de arquivos. */
object DocumentRules {

    /**
     * Só endereços content:// de outros apps. file:// deixaria um seletor malicioso apontar para os
     * arquivos privados do TrackPort, e os provedores do próprio app (o do APK da atualização) não
     * são lugar de onde a interface leia arquivos.
     */
    fun isAcceptable(scheme: String?, authority: String?, ownPackage: String): Boolean {
        if (scheme != "content" || authority.isNullOrEmpty()) return false
        // "10@provedor" é o provedor de outro usuário do aparelho: vale o que vem depois do @
        val provider = authority.substringAfterLast('@').lowercase(Locale.ROOT)
        val own = ownPackage.lowercase(Locale.ROOT)
        return provider.isNotEmpty() && provider != own && !provider.startsWith("$own.")
    }
}
