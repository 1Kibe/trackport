package app.trackport

import android.content.pm.ActivityInfo

/**
 * Orientação da tela: no celular o app fica sempre em pé; tablet e telas grandes seguem o sistema
 * (o Android 16 já ignora a trava em telas de 600 dp ou mais).
 */
object Orientation {
    const val TABLET_SW_DP = 600

    /** [smallestWidthDp] 0 é "indefinido": não trava. */
    fun forScreen(smallestWidthDp: Int): Int =
        if (smallestWidthDp in 1 until TABLET_SW_DP) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
}
