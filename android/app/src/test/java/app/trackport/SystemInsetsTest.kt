package app.trackport

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SystemInsetsTest {

    @Test
    fun withoutKeyboardThePageGetsTheBarsAndThereIsNoPadding() {
        assertEquals(
            InsetsLayout(Edges(66, 0, 48, 0), 0),
            SystemInsets.layout(Edges(66, 0, 48, 0), 0),
        )
    }

    @Test
    fun openKeyboardBecomesPaddingAndThePageBottomZeroes() {
        assertEquals(
            InsetsLayout(Edges(66, 0, 0, 0), 900),
            SystemInsets.layout(Edges(66, 0, 48, 0), 900),
        )
    }

    @Test
    fun sidesPassThroughUnchanged() {
        assertEquals(Edges(0, 126, 0, 80), SystemInsets.layout(Edges(0, 126, 0, 80), 0).page)
    }

    @Test
    fun scriptUsesCssPixels() {
        assertEquals(EXPECTED, SystemInsets.script(Edges(66, 0, 48, 0), 2.75f))
    }

    @Test
    fun scriptHasNoCommaOnPortugueseDevice() {
        val previous = Locale.getDefault()
        Locale.setDefault(Locale.forLanguageTag("pt-BR"))
        try {
            assertEquals(EXPECTED, SystemInsets.script(Edges(66, 0, 48, 0), 2.75f))
        } finally {
            Locale.setDefault(previous)
        }
    }

    @Test
    fun invalidDensityCountsAsOne() {
        assertTrue(SystemInsets.script(Edges(10, 0, 0, 0), 0f).contains("\"--safe-t\",\"10px\""))
    }

    private companion object {
        const val EXPECTED = "(function(s){s.setProperty(\"--safe-t\",\"24px\");s.setProperty(\"--safe-r\",\"0px\");" +
            "s.setProperty(\"--safe-b\",\"17.45px\");s.setProperty(\"--safe-l\",\"0px\")})(document.documentElement.style)"
    }
}
