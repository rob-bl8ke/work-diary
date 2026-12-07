import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { delimitersOf, guidanceOf, type AiEnhanceDto, type AiNotConfiguredDto } from '@work-diary/shared';
import { parseMarkdown } from '../content-root/frontmatter';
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

function parseArtifact(slug: string, raw: string) {
  try {
    const { data } = parseMarkdown(raw);
    return { ...parseEntry(`${slug}.md`, raw), delimiters: delimitersOf(data), guidance: guidanceOf(data) };
  } catch {
    // Left unhandled, the parser's message, which quotes the file, would be logged as an error.
    throw new UnprocessableEntityException(`The frontmatter of "${slug}" cannot be read`);
  }
}

/** What the request body asks of this run, with blank text left out. */
function parseEnhanceBody(body: unknown): AiEnhanceDto {
  const { request, draft } = (body ?? {}) as Record<keyof AiEnhanceDto, unknown>;
  const text = (name: string, value: unknown): string | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new BadRequestException(`"${name}" must be a string`);
    return value.trim() === '' ? undefined : value;
  };
  return { request: text('request', request), draft: text('draft', draft) };
}

@Injectable()
export class AiService {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider | null,
    private readonly entries: EntriesService,
  ) {}

  isConfigured(): boolean {
    return this.provider !== null;
  }

  /**
   * Resolves once the request is known to be valid, so that those failures can still be
   * HTTP errors. The result is the reply's text.
   */
  async enhance(slug: string, body: unknown, signal: AbortSignal): Promise<AsyncIterable<string>> {
    if (!this.provider) {
      const reason: AiNotConfiguredDto = { reason: 'not_configured' };
      throw new ServiceUnavailableException(reason);
    }
    const run = parseEnhanceBody(body);
    const raw = await this.entries.readRaw(slug);
    const { type, sourceEvents, delimiters, guidance } = parseArtifact(slug, raw);
    if (!isEnhanceable(type)) {
      throw new BadRequestException('Only adr, plan, note, template and starter entries can be enhanced');
    }
    const events = await Promise.all(sourceEvents.map((event) => this.readSourceEvent(event)));
    const provider = this.provider;
    const providerRequest = {
      system: systemPrompt(type, delimiters, guidance, run),
      prompt: userPrompt(raw, events, run),
    };
    return withIdleTimeout(
      (cancelled) => provider.stream(providerRequest, cancelled),
      timeoutMs(),
      signal,
    );
  }

  /** A link to a deleted event is no reason to refuse the whole request. */
  private async readSourceEvent(slug: string): Promise<SourceEvent> {
    try {
      return { slug, text: await this.entries.readRaw(slug) };
    } catch (err) {
      if (err instanceof NotFoundException) return { slug, text: undefined };
      throw err;
    }
  }
}
