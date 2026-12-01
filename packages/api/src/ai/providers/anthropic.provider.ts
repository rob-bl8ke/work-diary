import Anthropic from '@anthropic-ai/sdk';
import type { AiProvider, AiRequest } from '../ai-provider';

export class AnthropicProvider implements AiProvider {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly maxTokens: number,
  ) {
    // Without the null, the SDK would also send any ANTHROPIC_AUTH_TOKEN in the environment.
    // The SDK's own logging is off because it can quote the reply, even at error level.
    this.client = new Anthropic({ apiKey, authToken: null, logLevel: 'off' });
  }

  async *stream({ system, prompt }: AiRequest, signal: AbortSignal): AsyncGenerator<string> {
    const events = await this.client.messages.create(
      {
        model: this.model,
        max_tokens: this.maxTokens,
        system,
        messages: [{ role: 'user', content: prompt }],
        stream: true,
        // Thinking comes before the text. Unless it is summarized nothing is sent meanwhile,
        // and the request looks stalled.
        thinking: { type: 'adaptive', display: 'summarized' },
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
