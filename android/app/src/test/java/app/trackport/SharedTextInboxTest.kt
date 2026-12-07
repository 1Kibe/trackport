package app.trackport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.Callable
import java.util.concurrent.Executors

class SharedTextInboxTest {

    private val inbox = SharedTextInbox()

    @Test
    fun startsEmpty() {
        assertFalse(inbox.hasPending())
        assertEquals("", inbox.take())
    }

    @Test
    fun deliversTheTextOnlyOnce() {
        assertTrue(inbox.offer("Ouça: https://open.spotify.com/playlist/abc?si=1"))
        assertTrue(inbox.hasPending())
        assertEquals("Ouça: https://open.spotify.com/playlist/abc?si=1", inbox.take())
        assertFalse(inbox.hasPending())
        assertEquals("", inbox.take())
    }

    @Test
    fun newShareReplacesTheOneStillWaiting() {
        inbox.offer("primeiro")
        inbox.offer("segundo")
        assertEquals("segundo", inbox.take())
        assertEquals("", inbox.take())
    }

    @Test
    fun trimsTheText() {
        inbox.offer("  \n https://youtu.be/x \n")
        assertEquals("https://youtu.be/x", inbox.take())
    }

    @Test
    fun rejectsMissingOrBlankText() {
        assertFalse(inbox.offer(null))
        assertFalse(inbox.offer(""))
        assertFalse(inbox.offer(" \n\t "))
        assertFalse(inbox.hasPending())
    }

    @Test
    fun rejectsTextOverTheLimitInsteadOfCuttingALink() {
        inbox.offer("anterior")
        assertFalse(inbox.offer("a".repeat(SharedTextInbox.MAX_LENGTH + 1)))
        // recusar um não apaga o que já esperava
        assertEquals("anterior", inbox.take())
        assertTrue(inbox.offer("a".repeat(SharedTextInbox.MAX_LENGTH)))
        assertEquals(SharedTextInbox.MAX_LENGTH, inbox.take().length)
    }

    @Test
    fun acceptsAnyCharSequence() {
        assertTrue(inbox.offer(StringBuilder("texto com estilo")))
        assertEquals("texto com estilo", inbox.take())
    }

    @Test
    fun onlyOneOfManyThreadsGetsTheText() {
        val pool = Executors.newFixedThreadPool(8)
        try {
            repeat(200) {
                inbox.offer("x")
                val answers = pool.invokeAll(List(8) { Callable { inbox.take() } }).map { it.get() }
                assertEquals(1, answers.count { it == "x" })
            }
        } finally {
            pool.shutdown()
        }
    }

    @Test
    fun deliveryScriptNeverCarriesTheSharedText() {
        // o script é fixo: o texto só passa pela ponte, como valor, nunca como código
        val hostile = "'); alert(1); ('"
        inbox.offer(hostile)
        assertFalse(SharedTextInbox.DELIVERY_SCRIPT.contains(hostile))
        assertTrue(SharedTextInbox.DELIVERY_SCRIPT.contains("takeSharedText()"))
        assertTrue(SharedTextInbox.DELIVERY_SCRIPT.contains("'trackport-share'"))
        assertTrue("montar o script não consome o texto", inbox.hasPending())
    }
}
