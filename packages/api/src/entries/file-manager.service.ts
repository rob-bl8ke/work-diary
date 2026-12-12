import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { SpawnOptions } from 'child_process';
import * as path from 'path';

/** A program that has been started, as much of one as is watched here. */
export interface StartedProcess {
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  unref(): void;
}

/** The machine the API runs on. Provided, so that the tests start nothing on theirs. */
export interface ProcessHost {
  platform: NodeJS.Platform;
  spawn(command: string, args: readonly string[], options: SpawnOptions): StartedProcess;
}

export const PROCESS_HOST = Symbol('ProcessHost');

/** How long a program may run before it counts as opened: `xdg-open` can last as long as its window. */
const SETTLE_MS = 2000;

interface Command {
  command: string;
  args: string[];
  options?: SpawnOptions;
  /** Set where the exit code does not tell success from failure. */
  anyExit?: boolean;
}

/** What shows the file in the platform's file manager. None of these goes through a shell. */
function revealCommand(platform: NodeJS.Platform, file: string): Command {
  if (platform === 'win32') {
    return {
      // By its full path: Windows would otherwise look in the current folder first.
      command: path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'),
      // Explorer wants the quotes around the path alone, which Node's own quoting does not give.
      // No Windows file name can hold a quote.
      args: [`/select,"${file}"`],
      options: { windowsVerbatimArguments: true },
      // It exits with 1 even when it opens.
      anyExit: true,
    };
  }
  if (platform === 'darwin') return { command: 'open', args: ['-R', file], options: { detached: true } };
  // No common way to select a file: the folder is opened.
  return { command: 'xdg-open', args: [path.dirname(file)], options: { detached: true } };
}

@Injectable()
export class FileManagerService {
  constructor(@Inject(PROCESS_HOST) private readonly host: ProcessHost) {}

  /** Shows the file in the file manager, or throws where that cannot be opened. */
  async reveal(file: string): Promise<void> {
    const { command, args, options, anyExit } = revealCommand(this.host.platform, file);
    const failed = (cause: unknown) =>
      new ServiceUnavailableException('The file manager could not be opened', { cause });

    await new Promise<void>((resolve, reject) => {
      // Where `detached` is set, stopping the app does not close a file manager it opened.
      const child = this.host.spawn(command, args, { stdio: 'ignore', ...options });
      const settleTimer = setTimeout(() => {
        child.unref();
        resolve();
      }, SETTLE_MS);
      child.on('error', (error) => {
        clearTimeout(settleTimer);
        reject(failed(error));
      });
      child.on('exit', (code) => {
        clearTimeout(settleTimer);
        if (anyExit || code === 0) resolve();
        else reject(failed(`${command} exited with ${code}`));
      });
    });
  }
}
