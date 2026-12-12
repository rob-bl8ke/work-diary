import { Injectable, Logger } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import type { PlantUmlRenderDto } from '@work-diary/shared';
import { encodedSource } from './encoded-source';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PUBLIC_URL = 'https://www.plantuml.com/plantuml';

/** Failures to connect, or to stay connected; any other means that what answered is amiss. */
const NO_CONNECTION = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
  'ETIMEDOUT',
]);

/** Whether a server elsewhere may be sent to: once the reader agrees, always, or never. */
type RemoteSetting = 'ask' | 'auto' | 'off';

interface Server {
  /** The environment variable its address comes from. */
  variable: 'WORK_DIARY_PLANTUML_URL' | 'WORK_DIARY_PLANTUML_PUBLIC_URL';
  base: string;
}

/** The configuration is read at each request, from the environment alone. */
function timeoutMs(): number {
  const configured = Number(process.env.WORK_DIARY_PLANTUML_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_TIMEOUT_MS;
}

/** The address as given, less any closing slash, or null if it may not be used. */
function usableAddress(base: string): URL | null {
  const url = URL.canParse(base) ? new URL(base) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}

/** What a destination is called: to the reader, and in the consent that names it. */
function nameOf(url: URL): string {
  return url.href.replace(/\/+$/, '');
}

function isThisMachine({ hostname }: URL): boolean {
  // The parser has already reduced other spellings of an IP address to these.
  return hostname === 'localhost' || hostname === '[::1]' || /^127(\.\d+){3}$/.test(hostname);
}

/** plantuml.com takes no POST, and counts the lines of a source from one. */
function isPlantUmlCom({ hostname }: URL): boolean {
  return /(^|\.)plantuml\.com$/.test(hostname);
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Sends one request: a POST of the source as plain text, or a GET where the address holds it. Not
 * with fetch, which can be set to go through a proxy, and the diagram must reach no machine but the
 * one named. No redirect is followed.
 */
function send(address: URL, source: string | undefined, signal: AbortSignal): Promise<Answer> {
  const transport = address.protocol === 'https:' ? https : http;
  const options = {
    method: source === undefined ? 'GET' : 'POST',
    headers: source === undefined ? {} : { 'Content-Type': 'text/plain; charset=utf-8' },
    // A connection of its own, as the shared agent may be set to use a proxy.
    agent: false,
    signal,
  };
  return new Promise((resolve, reject) => {
    const request = transport.request(address, options, (response) => {
      let body = '';
      response.setEncoding('utf-8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(source);
  });
}

@Injectable()
export class PlantUmlService {
  private readonly logger = new Logger(PlantUmlService.name);

  /**
   * Draws with the configured server, or else with the public one. A server that is not on this
   * machine is sent nothing unless the setting allows it, or `consent` names that very server.
   */
  async render(source: string, consent?: string): Promise<PlantUmlRenderDto> {
    const setting = this.remoteSetting();
    const configured = process.env.WORK_DIARY_PLANTUML_URL;
    const publicBase = process.env.WORK_DIARY_PLANTUML_PUBLIC_URL || DEFAULT_PUBLIC_URL;
    const servers: Server[] = [];
    if (configured) servers.push({ variable: 'WORK_DIARY_PLANTUML_URL', base: configured });
    // Left out when off, so that nothing about it is even looked at.
    if (setting !== 'off') servers.push({ variable: 'WORK_DIARY_PLANTUML_PUBLIC_URL', base: publicBase });
    if (servers.length === 0) return { outcome: 'unconfigured' };

    let configuredUnavailable = false;
    for (const { variable, base } of servers) {
      const url = usableAddress(base);
      if (!url) {
        const message = `${variable} must be an http or https address with no username or password.`;
        return { outcome: 'misconfigured', message };
      }
      const isPublic = variable === 'WORK_DIARY_PLANTUML_PUBLIC_URL';
      const remote = isPublic || !isThisMachine(url);
      const destination = nameOf(url);

      if (remote && setting === 'off') {
        const message =
          'WORK_DIARY_PLANTUML_URL is not on this machine, and WORK_DIARY_PLANTUML_REMOTE does not allow ' +
          'sending diagrams elsewhere, so nothing was sent.';
        return { outcome: 'misconfigured', message };
      }
      if (remote && setting === 'ask' && consent !== destination) {
        const publicUrl = usableAddress(publicBase);
        // Consent to the public server is only asked for once the configured one is out of the running.
        if (!isPublic && publicUrl && consent === nameOf(publicUrl)) continue;
        return { outcome: 'consent-needed', destination, ...(configuredUnavailable ? { configuredUnavailable } : {}) };
      }

      const result = await requestDrawing(url, source);
      if (result.outcome === 'unavailable') {
        configuredUnavailable = true;
        continue;
      }
      const reached = result.outcome === 'rendered' || result.outcome === 'rejected';
      return remote && reached ? { ...result, sentTo: destination } : result;
    }
    return { outcome: 'unavailable' };
  }

  private remoteSetting(): RemoteSetting {
    const value = process.env.WORK_DIARY_PLANTUML_REMOTE || 'ask';
    if (value === 'ask' || value === 'auto' || value === 'off') return value;
    this.logger.warn(`WORK_DIARY_PLANTUML_REMOTE must be ask, auto or off, not ${value}; treating it as off`);
    return 'off';
  }
}

/**
 * One server's answer for a diagram. The source is the body of a POST, which keeps it out of the
 * address, except for plantuml.com, which takes it only there.
 */
async function requestDrawing(base: URL, source: string): Promise<PlantUmlRenderDto> {
  const encoded = isPlantUmlCom(base);
  const address = new URL(base);
  address.pathname = `${base.pathname.replace(/\/+$/, '')}/svg${encoded ? `/${encodedSource(source)}` : ''}`;

  const signal = AbortSignal.timeout(timeoutMs());
  let answer: Answer;
  try {
    answer = await send(address, encoded ? undefined : source, signal);
  } catch (err) {
    return failure(err, signal);
  }

  const { status, headers, body } = answer;
  if (status === 400) return rejection(headers, source, isPlantUmlCom(base));
  if (status !== 200) return { outcome: 'misconfigured', message: `The server answered HTTP ${status}.` };
  if (!headers['content-type']?.startsWith('image/svg+xml')) {
    return { outcome: 'misconfigured', message: 'The server did not answer with a picture.' };
  }
  return { outcome: 'rendered', svg: body };
}

/** What a request that got no answer means. */
function failure(err: unknown, signal: AbortSignal): PlantUmlRenderDto {
  const code = String((err as NodeJS.ErrnoException).code);
  if (signal.aborted || NO_CONNECTION.has(code)) return { outcome: 'unavailable' };
  // The code alone: a message could quote what was sent.
  return { outcome: 'misconfigured', message: `The request to the server failed (${code}).` };
}

function rejection(headers: http.IncomingHttpHeaders, source: string, countsFromOne: boolean): PlantUmlRenderDto {
  const message = String(headers['x-plantuml-diagram-error'] ?? 'The server gave no reason.');
  // In a source with no @start line, the server first adds one and counts it. Otherwise the releases
  // count lines from zero, and plantuml.com from one.
  const counted = Number(headers['x-plantuml-diagram-error-line'] ?? NaN);
  const line = counted + (/^\s*@start/m.test(source) ? 1 : 0) - (countsFromOne ? 1 : 0);
  return { outcome: 'rejected', message, ...(Number.isInteger(line) ? { line } : {}) };
}
