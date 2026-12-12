import { deflateRawSync } from 'zlib';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** PlantUML's own order of the same 64 places, all of them safe in an address. */
const PLANTUML = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

/** A diagram's source as PlantUML's addresses hold it: deflated, then written in its alphabet. */
export function encodedSource(source: string): string {
  const base64 = deflateRawSync(source, { level: 9 }).toString('base64').replace(/=+$/, '');
  return Array.from(base64, (c) => PLANTUML[BASE64.indexOf(c)]).join('');
}
