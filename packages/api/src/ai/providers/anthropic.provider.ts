import Anthropic from '@anthropic-ai/sdk';
import type { AiProvider, AiRequest } from '../ai-provider';

const DEFAULT_MODEL = 'claude-opus-5-5';

/** Models known to accept the options in `CURRENT_MODEL_OPTIONS`. Others may reject them. */
const CURRENT_MODELS: ReadonlySet<string> = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
]);

const CURRENT_MODEL_OPTIONS = {
  max_tokens: 64_000,
  // Thinking comes before the text. Unless it is summarized nothing is sent meanwhile, and
  // the request looks stalled.
  thinking: { type: 'adaptive', display: 'summarized' },
  // If safety checks decline the request, the API retries it on another model.
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
} satisfies Partial<Anthropic.Beta.MessageCreateParams>;

export class AnthropicProvider implements AiProvider {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model = DEFAULT_MODEL,
  ) {
    // Without the null, the SDK would also send any ANTHROPIC_AUTH_TOKEN in the environment.
    // The SDK's own logging is off because it can quote the reply, even at error level.
    this.client = new Anthropic({ apiKey, authToken: null, logLevel: 'off' });
  }

  async *stream({ system, prompt }: AiRequest, signal: AbortSignal): AsyncGenerator<string> {
    const events = await this.client.beta.messages.create(
      {
        model: this.model,
        // The lowest output limit of any model likely to be configured.
        max_tokens: 8_192,
        system,
        messages: [{ role: 'user', content: prompt }],
        stream: true,
        ...(CURRENT_MODELS.has(this.model) ? CURRENT_MODEL_OPTIONS : {}),
      },
      { signal },
    );

    let stopReason: string | null = null;
    for await (const event of events) {
      if (event.type === 'message_delta') stopReason = event.delta.stop_reason;
      yield event.type === 'content_block_delta' && event.delta.type === 'text_delta'
        ? event.delta.text
        : '';
    }
    // A cut-off or declined reply must not pass for a whole one: it would replace the body.
    if (stopReason !== 'end_turn') {
      throw new Error(`Reply incomplete: stop reason ${stopReason}`);
    }
  }
}
