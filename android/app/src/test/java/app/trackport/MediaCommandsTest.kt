package app.trackport

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaCommandsTest {
    private fun js(detail: String) = "window.dispatchEvent(new CustomEvent('trackport-media',{detail:'$detail'}))"

    @Test
    fun fixedCommands() {
        assertEquals(js("play"), MediaCommands.script(MediaCommands.Command.PLAY))
        assertEquals(js("pause"), MediaCommands.script(MediaCommands.Command.PAUSE))
        assertEquals(js("next"), MediaCommands.script(MediaCommands.Command.NEXT))
        assertEquals(js("previous"), MediaCommands.script(MediaCommands.Command.PREVIOUS))
    }

    @Test
    fun seekIsClampedAtZero() {
        assertEquals(js("seek:42"), MediaCommands.seek(42))
        assertEquals(js("seek:0"), MediaCommands.seek(0))
        assertEquals(js("seek:0"), MediaCommands.seek(-5))
    }
}
