package app.trackport

import app.trackport.PlaybackPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Test

class PlaybackPolicyTest {

    private val policy = PlaybackPolicy()

    @Test
    fun withoutNewsNothingIsPlaying() {
        // sem relato da interface o app não sabe se toca: não declara reprodução
        assertEquals(Action.NONE, policy.report(false))
        assertEquals(Action.NONE, policy.graceElapsed())
        assertEquals(Action.NONE, policy.interfaceGone())
    }

    @Test
    fun startsOnlyWhenTheInterfaceSaysItIsPlaying() {
        assertEquals(Action.START, policy.report(true))
        assertEquals(Action.NONE, policy.report(true))
        assertEquals(Action.NONE, policy.report(true))
    }

    @Test
    fun pauseWaitsABitBeforeStopping() {
        policy.report(true)
        assertEquals(Action.SCHEDULE_STOP, policy.report(false))
        // outro "parado" enquanto espera não marca outra espera
        assertEquals(Action.NONE, policy.report(false))
        assertEquals(Action.STOP, policy.graceElapsed())
        assertEquals(Action.NONE, policy.graceElapsed())
    }

    @Test
    fun nextTrackWithinTheWaitKeepsTheService() {
        // entre uma música e outra o player relata "parado" por instantes
        policy.report(true)
        policy.report(false)
        assertEquals(Action.NONE, policy.report(true))
        assertEquals(Action.NONE, policy.graceElapsed())
        // e uma pausa de verdade, depois, volta a parar
        assertEquals(Action.SCHEDULE_STOP, policy.report(false))
        assertEquals(Action.STOP, policy.graceElapsed())
    }

    @Test
    fun playingAgainAfterTheStopStartsAgain() {
        policy.report(true)
        policy.report(false)
        policy.graceElapsed()
        assertEquals(Action.START, policy.report(true))
    }

    @Test
    fun interfaceGoneStopsAtOnceAndCancelsTheWait() {
        policy.report(true)
        policy.report(false)
        assertEquals(Action.STOP, policy.interfaceGone())
        assertEquals(Action.NONE, policy.graceElapsed())
        assertEquals(Action.NONE, policy.interfaceGone())
    }

    @Test
    fun interfaceGoneWhilePlayingStops() {
        policy.report(true)
        assertEquals(Action.STOP, policy.interfaceGone())
        assertEquals(Action.START, policy.report(true))
    }

    @Test
    fun refusedStartCanBeTriedAgain() {
        assertEquals(Action.START, policy.report(true))
        policy.startRefused()
        assertEquals(Action.START, policy.report(true))
    }

    @Test
    fun serviceThatEndedByItselfIsNotAssumedAlive() {
        policy.report(true)
        policy.report(false)
        policy.serviceEnded()
        assertEquals(Action.NONE, policy.graceElapsed())
        assertEquals(Action.START, policy.report(true))
    }
}
