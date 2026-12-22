/** Strudel's clock schedules notes this far past the time it is given, in seconds. */
const base = 0.2
/** How often the clock wakes, in seconds. Strudel's own 0.1 would spend half of its lookahead between two wakes. */
export const wake = 0.025
/** The least time SuperDough gets to build a note before it sounds. */
const margin = 0.01
/** The most seconds added to that lookahead. An edit during playback is heard that much later. */
const most = 0.3
/** The first notes of a page are the slowest to build, so it starts with some, from its second wake on. */
const first = 0.2
/** How much of it goes away in each second without a stall. */
const easing = 0.01

/**
 * The time to give Strudel's clock, so that a page that stalls for a moment loses no notes. The clock drops every note
 * before that time and schedules the ones up to 0.2 seconds after it.
 *
 * Browsers stop a page now and then to collect garbage or to paint, Firefox for a few hundred milliseconds on a busy
 * machine. A stall moves the time ahead by twice its length, since stalls come in groups, and calm playback moves it
 * back, so edits are heard sooner. After a stall the clock goes on from the note it stopped at, and drops only what is
 * too late to sound on time.
 */
export function createLookahead(latency: number) {
  let ahead = first
  let woke = 0
  return {
    /** Next is where the clock schedules from, or 0 when it starts. Both are seconds on the audio clock. */
    time(now: number, next: number) {
      if (!next) {
        woke = now
        return now
      }
      const passed = now - woke
      woke = now
      ahead = Math.min(most, Math.max(0, ahead - passed * easing, (passed - wake) * 2))
      // The clock rounds its times, so the note it stopped at has to stay clearly after this one.
      return Math.max(now + margin - latency, Math.min(now + ahead, next - 0.001))
    },
    /** Whether the clock has to run again in this wake. One run after a stall leaves too little for the next stall. */
    behind(now: number, next: number) {
      return next > 0 && next < now + base + ahead - wake
    },
  }
}
