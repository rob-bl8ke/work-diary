import { Injectable, type OnModuleInit } from '@nestjs/common';
import * as fs from 'fs/promises';
import { ContentRootService } from '../content-root/content-root.service';
import { markdownFiles } from '../content-root/markdown-files';
import { EntriesService } from '../entries/entries.service';
import { protectGitignore } from './protect-gitignore';
import { SEED_DECISION, SEED_EVENT, SEED_STARTERS } from './seed-entries';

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
    // One timestamp for all, so they are dated identically.
    const now = new Date();

    const event = await this.entries.create({ type: 'event', ...SEED_EVENT }, { now });

    const { slugTitle, ...decision } = SEED_DECISION;
    await this.entries.create(
      { type: 'note', ...decision, 'source-events': [event.slug] },
      { now, slugTitle },
    );

    for (const { guidance, ...starter } of SEED_STARTERS) {
      await this.entries.create({ type: 'starter', ...starter }, { now, guidance });
    }
  }
}
