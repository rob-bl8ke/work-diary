import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import * as path from 'path';
import type { AiNotConfiguredDto } from '@work-diary/shared';
import { EntriesService } from '../entries/entries.service';
import { parseEntry } from '../search/parse-entry';
import { AI_PROVIDER, type AiProvider } from './ai-provider';
import { withIdleTimeout } from './idle-timeout';
import { isEnhanceable, systemPrompt, userPrompt, type SourceEvent } from './prompts';

const DEFAULT_TIMEOUT_MS = 60_000;

/** How long the provider may stay silent before the request is abandoned. */
function timeoutMs(): number {
  const configured = Number(process.env.WORK_DIARY_AI_TIMEOUT_MS);
  return configured > 0 ? configured : DEFAULT_TIMEOUT_MS;
}

/**
 * A slug is a filename stem. A separator or a leading dot could name a file outside the
 * vault, and no filename holds a NUL.
 */
function isPlainSlug(slug: string): boolean {
  return !slug.startsWith('.') && !['/', path.win32.sep, '\0'].some((c) => slug.includes(c));
}

function parseArtifact(slug: string, raw: string) {
  try {
    return parseEntry(`${slug}.md`, raw);
  } catch {
    // Left unhandled, the parser's message, which quotes the file, would be logged as an error.
    throw new UnprocessableEntityException(`The frontmatter of "${slug}" cannot be read`);
  }
}

@Injectable()
export class AiService {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider | null,
    private readonly entries: EntriesService,
  ) {}

  /**
   * Resolves once the request is known to be valid, so that those failures can still be
   * HTTP errors. The result is the reply's text.
   */
  async enhance(slug: string, signal: AbortSignal): Promise<AsyncIterable<string>> {
    if (!this.provider) {
      const body: AiNotConfiguredDto = { reason: 'not_configured' };
      throw new ServiceUnavailableException(body);
    }
    const raw = await this.readEntry(slug);
    const { type, sourceEvents } = parseArtifact(slug, raw);
    if (!isEnhanceable(type)) {
      throw new BadRequestException('Only adr, plan and note entries can be enhanced');
    }
    const events = await Promise.all(sourceEvents.map((event) => this.readSourceEvent(event)));
    const provider = this.provider;
    const request = { system: systemPrompt(type), prompt: userPrompt(raw, events) };
    return withIdleTimeout(
      (cancelled) => provider.stream(request, cancelled),
      timeoutMs(),
      signal,
    );
  }

  private async readEntry(slug: string): Promise<string> {
    if (!isPlainSlug(slug)) {
      throw new NotFoundException(`Entry "${slug}" not found`);
    }
    return this.entries.readRaw(slug);
  }

  /** A link to a deleted event is no reason to refuse the whole request. */
  private async readSourceEvent(slug: string): Promise<SourceEvent> {
    try {
      return { slug, text: await this.readEntry(slug) };
    } catch (err) {
      if (err instanceof NotFoundException) return { slug, text: undefined };
      throw err;
    }
  }
}
