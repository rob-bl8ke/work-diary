import OpenAI from 'openai';
import type { AiProvider, AiRequest } from '../ai-provider';

const DEFAULT_MODEL = 'gpt-4o';

export class OpenAiProvider implements AiProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly model = DEFAULT_MODEL,
  ) {
    // The SDK's own logging is off because it can quote the reply, even at error level.
    this.client = new OpenAI({ apiKey, logLevel: 'off' });
  }

  async *stream({ system, prompt }: AiRequest, signal: AbortSignal): AsyncGenerator<string> {
    const chunks = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        stream: true,
      },
      { signal },
    );

    let finishReason: string | null = null;
    for await (const chunk of chunks) {
      const choice = chunk.choices[0];
      if (choice?.delta.refusal) throw new Error('The model declined the request');
      finishReason = choice?.finish_reason ?? finishReason;
      yield choice?.delta.content ?? '';
    }
    // A cut-off or filtered reply must not pass for a whole one: it would replace the body.
    if (finishReason !== 'stop') {
      throw new Error(`Reply incomplete: finish reason ${finishReason}`);
    }
  }
}
