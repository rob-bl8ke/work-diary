import { Injectable, type OnModuleInit } from '@nestjs/common';
import * as fs from 'fs/promises';
import { ContentRootService } from '../content-root/content-root.service';
import { markdownFiles } from '../content-root/markdown-files';
import { EntriesService } from '../entries/entries.service';
import { protectGitignore } from './protect-gitignore';
import { SEED_ADR, SEED_EVENT } from './seed-entries';

async function containsMarkdown(dir: string): Promise<boolean> {
  return !(await markdownFiles(dir).next()).done;
}

/** First-run setup: seeds an empty content root before the API starts listening. */
@Injectable()
export class BootstrapService implements OnModuleInit {
  constructor(
    private readonly contentRoot: ContentRootService,
    private readonly entries: EntriesService,
  ) {}

  async onModuleInit(): Promise<void> {
    const root = this.contentRoot.getRoot();
    await fs.mkdir(root, { recursive: true });
    if (await containsMarkdown(root)) return;

    // Before seeding: if this fails the vault is still empty, so the next start retries.
    await protectGitignore(root);
    await this.seed();
  }

  private async seed(): Promise<void> {
    // One timestamp for both, so the pair is dated identically.
    const now = new Date();

    const event = await this.entries.create({ type: 'event', ...SEED_EVENT }, { now });

    const { slugTitle, ...adr } = SEED_ADR;
    await this.entries.create(
      {
        type: 'adr',
        ...adr,
        status: 'accepted',
        'decision-date': event.frontmatter.date.slice(0, 10),
        'superseded-by': '',
        'source-events': [event.slug],
      },
      { now, slugTitle },
    );
  }
}
