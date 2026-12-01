package app.trackport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class FileChooserRulesTest {

    private val calls = mutableListOf<String>()

    private fun reply(name: String): (String?) -> Unit = { calls += "$name:${it ?: "nada"}" }

    @Test
    fun answersOnlyOnce() {
        val chooser = SingleAnswer<String>()
        chooser.open(reply("a"))
        chooser.answer("arquivo")
        chooser.answer("outro")
        chooser.answer(null)
        assertEquals(listOf("a:arquivo"), calls)
    }

    @Test
    fun cancelAnswersWithNothing() {
        val chooser = SingleAnswer<String>()
        chooser.open(reply("a"))
        chooser.answer(null)
        assertEquals(listOf("a:nada"), calls)
        assertFalse(chooser.waiting)
    }

    @Test
    fun aNewRequestCancelsTheOneStillOpen() {
        val chooser = SingleAnswer<String>()
        chooser.open(reply("a"))
        chooser.open(reply("b"))
        assertEquals(listOf("a:nada"), calls)
        chooser.answer("arquivo")
        assertEquals(listOf("a:nada", "b:arquivo"), calls)
    }

    @Test
    fun anAnswerWithNobodyWaitingIsIgnored() {
        val chooser = SingleAnswer<String>()
        chooser.answer("sem pedido")
        chooser.open(reply("a"))
        assertTrue(chooser.waiting)
        assertEquals(emptyList<String>(), calls)
    }

    @Test
    fun aFailingCallbackDoesNotAnswerAgain() {
        val chooser = SingleAnswer<String>()
        chooser.open { error("falhou") }
        assertThrows(IllegalStateException::class.java) { chooser.answer("x") }
        // o pedido já estava encerrado: nada mais chega nele
        chooser.answer("y")
        assertFalse(chooser.waiting)
    }

    @Test
    fun theCallbackMayAskForAnotherFile() {
        val chooser = SingleAnswer<String>()
        chooser.open {
            calls += "primeiro:${it ?: "nada"}"
            chooser.open(reply("segundo"))
        }
        chooser.answer("a")
        chooser.answer("b")
        assertEquals(listOf("primeiro:a", "segundo:b"), calls)
    }

    @Test
    fun acceptsFilesFromOtherAppsThroughTheirProviders() {
        assertTrue(DocumentRules.isAcceptable("content", "com.android.providers.downloads.documents", "app.trackport"))
        assertTrue(DocumentRules.isAcceptable("content", "com.android.externalstorage.documents", "app.trackport"))
        assertTrue(DocumentRules.isAcceptable("content", "com.google.android.apps.docs.storage", "app.trackport"))
        assertTrue(DocumentRules.isAcceptable("content", "app.trackportx.docs", "app.trackport"))
    }

    @Test
    fun refusesWhatIsNotAContentUri() {
        for (scheme in listOf(null, "", "file", "http", "https", "intent", "data", "CONTENT ")) {
            assertFalse("aceitou $scheme", DocumentRules.isAcceptable(scheme, "com.android.providers", "app.trackport"))
        }
        assertFalse(DocumentRules.isAcceptable("content", null, "app.trackport"))
        assertFalse(DocumentRules.isAcceptable("content", "", "app.trackport"))
    }

    @Test
    fun refusesOurOwnProviders() {
        // um seletor malicioso poderia devolver um arquivo do próprio app para o WebView ler
        for (authority in listOf(
            "app.trackport",
            "app.trackport.updates",
            "APP.TRACKPORT.UPDATES",
            "10@app.trackport.updates",
            "0@10@app.trackport",
        )) {
            assertFalse("aceitou $authority", DocumentRules.isAcceptable("content", authority, "app.trackport"))
        }
    }
}
