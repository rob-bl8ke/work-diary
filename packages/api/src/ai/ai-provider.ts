export interface AiRequest {
  readonly system: string;
  readonly prompt: string;
}

/** One AI vendor. Adding a vendor means adding one of these; callers do not change. */
export interface AiProvider {
  /**
   * Yields the reply's text as it arrives. An empty string means the vendor is still working
   * but has no text yet. Throws if the reply fails or ends incomplete. Aborting `signal`
   * cancels the request.
   */
  stream(request: AiRequest, signal: AbortSignal): AsyncIterable<string>;
}

/** Injects the configured AiProvider, or null when none is configured. */
export const AI_PROVIDER = Symbol('AI_PROVIDER');
