package app.trackport

import java.util.Locale
import kotlin.math.max

/** Quatro bordas, em pixels físicos. */
data class Edges(val top: Int, val right: Int, val bottom: Int, val left: Int)

/** O que a página recebe de recuo (`page`) e o padding que fica no WebView (`padBottom`, só com teclado). */
data class InsetsLayout(val page: Edges, val padBottom: Int)

/** Decide como as barras do sistema e o teclado chegam à página, sem depender do Android. */
object SystemInsets {

    /**
     * Sem teclado, a página recebe as barras e não há padding. Com teclado aberto, o teclado vira
     * padding do WebView e a base da página só guarda o que sobra da barra de navegação (nunca negativo).
     */
    fun layout(bars: Edges, imeBottom: Int): InsetsLayout {
        val padBottom = max(0, imeBottom)
        val bottom = if (padBottom > 0) max(0, bars.bottom - padBottom) else bars.bottom
        return InsetsLayout(bars.copy(bottom = bottom), padBottom)
    }

    /** JavaScript que grava `--safe-t/-r/-b/-l` na raiz da página, em px de CSS (pixels físicos / densidade). */
    fun script(page: Edges, density: Float): String {
        val d = if (density > 0f) density else 1f
        fun css(px: Int): String = "\"" + cssPixels(px, d) + "px\""
        return "(function(s){" +
            "s.setProperty(\"--safe-t\",${css(page.top)});" +
            "s.setProperty(\"--safe-r\",${css(page.right)});" +
            "s.setProperty(\"--safe-b\",${css(page.bottom)});" +
            "s.setProperty(\"--safe-l\",${css(page.left)})" +
            "})(document.documentElement.style)"
    }

    // até 2 casas, ponto decimal (Locale.ROOT) e sem zeros à direita: 24, 17.45, 0
    private fun cssPixels(px: Int, density: Float): String {
        val text = String.format(Locale.ROOT, "%.2f", px / density)
        return text.trimEnd('0').trimEnd('.')
    }
}
