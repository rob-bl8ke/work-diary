import { Body, Controller, Get, Logger, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AiStatusDto, AiStreamDeltaDto, AiStreamErrorDto } from '@work-diary/shared';
import { AiService } from './ai.service';
import { AiTimeoutError } from './idle-timeout';

const TIMED_OUT: AiStreamErrorDto = {
  reason: 'timeout',
  message: 'The AI provider stopped responding',
};
const FAILED: AiStreamErrorDto = {
  reason: 'provider_error',
  message: 'The AI provider request failed',
};

function send(res: Response, data: object, event?: 'done' | 'error'): void {
  res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
}

@Controller('ai')
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(private readonly ai: AiService) {}

  @Get('status')
  status(): AiStatusDto {
    return { configured: this.ai.isConfigured() };
  }

  // Written by hand because Nest's @Sse only handles GET.
  @Post('enhance/:slug')
  async enhance(
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    // Also fires after a completed response, when there is nothing left to cancel.
    const disconnected = new AbortController();
    res.on('close', () => disconnected.abort());

    const reply = await this.ai.enhance(slug, body, disconnected.signal);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.flushHeaders();
    try {
      for await (const text of reply) {
        if (text) send(res, { text } satisfies AiStreamDeltaDto);
      }
      send(res, {}, 'done');
    } catch (err) {
      if (disconnected.signal.aborted) return;
      this.logFailure(err);
      send(res, err instanceof AiTimeoutError ? TIMED_OUT : FAILED, 'error');
    }
    res.end();
  }

  /** An error's message may quote the prompt, so only debug level gets it. */
  private logFailure(err: unknown): void {
    const kind = err instanceof Error ? err.constructor.name : typeof err;
    const status = err instanceof Object && 'status' in err ? ` (HTTP ${err.status})` : '';
    this.logger.warn(`AI request failed: ${kind}${status}`);
    this.logger.debug(err instanceof Error ? err.stack : String(err));
  }
}
