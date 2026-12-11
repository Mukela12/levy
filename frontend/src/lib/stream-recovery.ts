/**
 * Should a failed stream wait for the answer, or report the failure now?
 *
 * A run is detached on the server: it finishes and saves even after the
 * connection that started it has gone. So a broken stream is usually a lost
 * connection, not a lost answer, and the thread should stay locked while the
 * saved row is fetched. Unlocking the composer at that moment is what let one
 * question collect two answers.
 *
 * The opposite mistake is worse for the reader: a request refused BEFORE a run
 * started (not signed in, free questions used up, rate limited) has nothing to
 * wait for, and locking the composer for three minutes over it would strand
 * someone who just needs to sign in.
 */
export function shouldWaitForAnswer(opts: {
  /** The server accepted the run: past auth, the trial gate and the duplicate guard. */
  accepted: boolean
  /** The server refused because this exact question is already being answered. */
  alreadyAnswering: boolean
  /** Recovery reads the thread as the signed-in reader. */
  signedIn: boolean
  /**
   * The run's id, from the stream's first event. A guest has no thread, but
   * the server holds a guest's finished answer for 15 minutes under this id.
   */
  runId?: string | null
}): boolean {
  if (!opts.signedIn) return opts.accepted && Boolean(opts.runId)
  return opts.accepted || opts.alreadyAnswering
}

/**
 * How long to keep looking for an answer after its stream dropped. Runs since
 * 17 November took up to 324 seconds from question to saved answer (99th
 * percentile 269), and a drop can come in the first seconds of one.
 */
export const RECOVER_MS = 7 * 60_000
