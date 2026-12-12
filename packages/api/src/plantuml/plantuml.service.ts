import { Injectable } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import type { PlantUmlRenderDto } from '@work-diary/shared';

const DEFAULT_TIMEOUT_MS = 10_000;

const UNUSABLE_ADDRESS =
  'WORK_DIARY_PLANTUML_URL must be an http or https address with no username or password.';
const NOT_THIS_MACHINE =
  'WORK_DIARY_PLANTUML_URL must name a server on this machine, such as http://127.0.0.1:9090.';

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

/** The configuration is read at each request, from the environment alone. */
function timeoutMs(): number {
  const configured = Number(process.env.WORK_DIARY_PLANTUML_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_TIMEOUT_MS;
}

/**
 * The server's SVG address, or why the configured one may not be sent to. Only this machine may,
 * so that no diagram leaves it.
 */
function svgAddress(base: string): URL | string {
  const url = URL.canParse(base) ? new URL(base) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return UNUSABLE_ADDRESS;
  // The parser has already reduced other spellings of an IP address to these.
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(\.\d+){3}$/.test(url.hostname);
  if (!loopback) return NOT_THIS_MACHINE;
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/svg`;
  return url;
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Posts the source as plain text. Not with fetch, which can be set to go through a proxy, and the
 * diagram must reach no other machine. No redirect is followed.
 */
function post(address: URL, source: string, signal: AbortSignal): Promise<Answer> {
  const transport = address.protocol === 'https:' ? https : http;
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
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
  async render(source: string): Promise<PlantUmlRenderDto> {
    const base = process.env.WORK_DIARY_PLANTUML_URL;
    if (!base) return { outcome: 'unconfigured' };
    const address = svgAddress(base);
    if (typeof address === 'string') return { outcome: 'misconfigured', message: address };

    const signal = AbortSignal.timeout(timeoutMs());
    let answer: Answer;
    try {
      answer = await post(address, source, signal);
    } catch (err) {
      return failure(err, signal);
    }

    const { status, headers, body } = answer;
    if (status === 400) return rejection(headers, source);
    if (status !== 200) return { outcome: 'misconfigured', message: `The server answered HTTP ${status}.` };
    if (!headers['content-type']?.startsWith('image/svg+xml')) {
      return { outcome: 'misconfigured', message: 'The server did not answer with a picture.' };
    }
    return { outcome: 'rendered', svg: body };
  }
}

/** What a request that got no answer means. */
function failure(err: unknown, signal: AbortSignal): PlantUmlRenderDto {
  const code = String((err as NodeJS.ErrnoException).code);
  if (signal.aborted || NO_CONNECTION.has(code)) return { outcome: 'unavailable' };
  // The code alone: a message could quote what was sent.
  return { outcome: 'misconfigured', message: `The request to the server failed (${code}).` };
}

function rejection(headers: http.IncomingHttpHeaders, source: string): PlantUmlRenderDto {
  const message = String(headers['x-plantuml-diagram-error'] ?? 'The server gave no reason.');
  // The server counts lines from zero, but in a source with no @start line it first adds one.
  const counted = Number(headers['x-plantuml-diagram-error-line'] ?? NaN);
  const line = counted + (/^\s*@start/m.test(source) ? 1 : 0);
  return { outcome: 'rejected', message, ...(Number.isInteger(line) ? { line } : {}) };
}
