package app.trackport

import app.trackport.ServerStart.Plan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerStartTest {

    @Test
    fun withoutALeftoverServerStartsANewOne() {
        assertEquals(Plan.Fresh, ServerStart.plan(leftover = false, port = null, token = null))
        // a sobra de uma tentativa que já morreu não impede de começar de novo
        assertEquals(Plan.Fresh, ServerStart.plan(leftover = false, port = 5000, token = "t"))
    }

    @Test
    fun aLeftoverServerWithKnownPortAndTokenIsReused() {
        assertEquals(Plan.Reuse(5000, "t"), ServerStart.plan(leftover = true, port = 5000, token = "t"))
    }

    @Test
    fun aLeftoverServerWeCannotReachNeverGetsASecondOne() {
        for ((port, token) in listOf(null to "t", 5000 to null, null to null, 0 to "t", 65536 to "t", -1 to "t", 5000 to "")) {
            val plan = ServerStart.plan(leftover = true, port = port, token = token)
            assertTrue("subiria outro servidor com porta=$port e token=$token", plan == Plan.Stuck)
        }
    }
}
