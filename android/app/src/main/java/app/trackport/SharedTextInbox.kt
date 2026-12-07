package app.trackport

import java.util.concurrent.atomic.AtomicReference

/**
 * O texto recebido pelo "Compartilhar" do Android enquanto a interface não o busca. Guarda só o
 * último e entrega uma única vez. Vem de outro app: é um valor qualquer, nunca parte de um script.
 */
class SharedTextInbox {
    private val pending = AtomicReference<String?>(null)

    /** Guarda o texto; false se veio vazio ou grande demais (cortar poderia mudar o link). */
    fun offer(text: CharSequence?): Boolean {
        if (text == null || text.length > MAX_LENGTH) return false
        val clean = text.toString().trim()
        if (clean.isEmpty()) return false
        pending.set(clean)
        return true
    }

    fun hasPending(): Boolean = pending.get() != null

    /** Devolve o texto que esperava (ou vazio) e o esquece. */
    fun take(): String = pending.getAndSet(null).orEmpty()

    companion object {
        const val MAX_LENGTH = 4096

        /** Vale para o processo: o texto não se perde se a tela for recriada antes da entrega. */
        val app = SharedTextInbox()

        /**
         * Avisa a interface de que chegou um texto: abre a tela inicial e dispara trackport-share. O
         * script é fixo. O texto só sai da ponte quando alguém lê `detail`; sem quem escute (a tela
         * inicial ainda não apareceu), ele continua esperando o takeSharedText() que ela faz ao abrir.
         */
        const val DELIVERY_SCRIPT =
            "(function(){" +
                "location.hash='/inicio';" +
                "var event=new CustomEvent('trackport-share');" +
                "Object.defineProperty(event,'detail',{get:function(){" +
                "return window.TrackPortAndroid?window.TrackPortAndroid.takeSharedText():''}});" +
                "window.dispatchEvent(event)" +
                "})()"
    }
}
