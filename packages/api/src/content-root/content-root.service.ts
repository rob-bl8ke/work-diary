import { Injectable } from '@nestjs/common';
import * as path from 'path';

@Injectable()
export class ContentRootService {
  private readonly root: string;

  constructor() {
    const envRoot = process.env.WORK_DIARY_ROOT;
    const cliRoot = this.getCliFlag('--root');
    // npm runs workspace scripts from the package folder, so process.cwd() alone would
    // put the vault in packages/api. INIT_CWD is where npm was started.
    const launchDir = process.env.INIT_CWD ?? process.cwd();
    this.root = path.resolve(envRoot ?? cliRoot ?? launchDir);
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
