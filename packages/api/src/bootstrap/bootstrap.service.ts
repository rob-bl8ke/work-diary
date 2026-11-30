import { Injectable, type OnModuleInit } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ContentRootService } from '../content-root/content-root.service';
import { EntriesService } from '../entries/entries.service';
import { protectGitignore } from './protect-gitignore';
import { SEED_ADR, SEED_EVENT } from './seed-entries';

/** True if any .md file exists below `dir`, ignoring dot-directories and node_modules. */
async function containsMarkdown(dir: string): Promise<boolean> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (await containsMarkdown(path.join(dir, entry.name))) return true;
    } else if (entry.name.endsWith('.md')) {
      return true;
    }
  }
  return false;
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
