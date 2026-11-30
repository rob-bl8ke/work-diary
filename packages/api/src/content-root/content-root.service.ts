import { Injectable } from '@nestjs/common';
import * as path from 'path';

@Injectable()
export class ContentRootService {
  private readonly root: string;

  constructor() {
    const envRoot = process.env.WORK_DIARY_ROOT;
    const cliRoot = this.getCliFlag('--root');
    this.root = path.resolve(envRoot ?? cliRoot ?? process.cwd());
  }

  private getCliFlag(flag: string): string | undefined {
    const args = process.argv;
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : undefined;
  }

  getRoot(): string {
    return this.root;
  }
}
