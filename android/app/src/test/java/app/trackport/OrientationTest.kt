package app.trackport

import android.content.pm.ActivityInfo
import org.junit.Assert.assertEquals
import org.junit.Test

class OrientationTest {

    @Test
    fun phoneStaysUpright() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, Orientation.forScreen(393))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, Orientation.forScreen(599))
    }

    @Test
    fun tabletFollowsTheSystem() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, Orientation.forScreen(600))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, Orientation.forScreen(800))
    }

    @Test
    fun undefinedWidthDoesNotLock() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, Orientation.forScreen(0))
    }
}
