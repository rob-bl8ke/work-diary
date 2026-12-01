export class AiTimeoutError extends Error {
  override readonly name = 'AiTimeoutError';
}

/**
 * Relays the stream from `start`, throwing AiTimeoutError when it is silent for `ms`. Its
 * request is cancelled on a timeout, when `signal` aborts, and when the caller stops reading.
 */
export async function* withIdleTimeout(
  start: (signal: AbortSignal) => AsyncIterable<string>,
  ms: number,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener('abort', cancel);
  if (signal.aborted) cancel();

  const iterator = start(request.signal)[Symbol.asyncIterator]();
  try {
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const silence = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new AiTimeoutError()), ms);
      });
      const next = await Promise.race([iterator.next(), silence]).finally(() =>
        clearTimeout(timer),
      );
      if (next.done) return;
      yield next.value;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    // Not awaited: a provider that ignores the cancellation would never finish returning.
    // A failure while closing is dropped, so that it cannot replace the error being thrown.
    iterator.return?.().catch(() => {});
  }
}
