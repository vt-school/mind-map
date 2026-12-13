// Карта в посиланні: модель → компактний JSON → deflate-raw → base64url.
// Формат: #m=1.<дані>. Вузол — масив [текст, колір, діти, бік, формат]:
//   колір -1 = білий; бік (1 / -1) є лише в гілок першого рівня, інакше 0;
//   прапорці — бітова маска (див. packFlags): форматування й згортання, є лише якщо не 0.
// Хвостові поля необовʼязкові, тож посилання без форматування не змінилися.
// Формат уже в обігу: змінюючи його, лишай читання старих посилань.

import { makeNode, isColor, isSide, cleanFormat, MAX_TEXT, type MapNode, type TextFormat } from './model';

export const HASH_PREFIX = '#m=';
const VERSION = '1';
/** Довше — попереджаємо, що месенджер може обрізати посилання. */
export const LONG_LINK = 4000;

type Packed = [text: string, color: number, children?: Packed[], side?: number, format?: number];

// Біти: 1 — жирний, 2 — явно не жирний, 4 — курсив, 8 — підкреслений,
// 16 — менший розмір, 32 — більший, 64 — гілку згорнуто.
const COLLAPSED = 64;
export function packFormat(f: TextFormat | undefined): number {
  if (!f) return 0;
  return (f.bold === true ? 1 : 0) | (f.bold === false ? 2 : 0) | (f.italic ? 4 : 0)
    | (f.underline ? 8 : 0) | (f.size === -1 ? 16 : 0) | (f.size === 1 ? 32 : 0);
}

export function unpackFormat(bits: unknown): TextFormat | undefined {
  if (!Number.isInteger(bits) || !bits) return undefined;
  const b = bits as number;
  return cleanFormat({
    bold: b & 1 ? true : b & 2 ? false : undefined,
    italic: Boolean(b & 4),
    underline: Boolean(b & 8),
    size: b & 16 ? -1 : b & 32 ? 1 : undefined,
  });
}

function pack(node: MapNode): Packed {
  const flags = packFormat(node.format) | (node.collapsed ? COLLAPSED : 0);
  const arr: Packed = [node.text, node.color ?? -1, node.children.map(pack), node.side ?? 0, flags];
  // хвостові порожні поля не пишемо: так коротше, і старі посилання мають той самий вигляд
  const isEmpty = (v: unknown) => v === 0 || (Array.isArray(v) && v.length === 0);
  while (arr.length > 2 && isEmpty(arr[arr.length - 1])) arr.pop();
  return arr;
}

function unpack(arr: unknown, depth = 0): MapNode {
  if (!Array.isArray(arr) || depth > 50) throw new Error('Некоректні дані');
  const [text, color, children = [], side, format] = arr as unknown[];
  if (!Array.isArray(children)) throw new Error('Некоректні дані');
  const node = makeNode(
    String(text ?? '').slice(0, MAX_TEXT),
    isColor(color) ? color : null,
    children.map((ch) => unpack(ch, depth + 1)),
  );
  if (depth === 1 && isSide(side)) node.side = side;
  const f = unpackFormat(format);
  if (f) node.format = f;
  if (Number.isInteger(format) && (format as number) & COLLAPSED && node.children.length) node.collapsed = true;
  return node;
}

async function streamBytes(bytes: Uint8Array<ArrayBuffer>, transform: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function encodeMap(root: MapNode): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(pack(root)));
  const packed = await streamBytes(json, new CompressionStream('deflate-raw'));
  return VERSION + '.' + toBase64Url(packed);
}

export async function decodeMap(data: string): Promise<MapNode> {
  const dot = data.indexOf('.');
  if (dot < 0 || data.slice(0, dot) !== VERSION) throw new Error('Невідома версія посилання');
  const bytes = await streamBytes(fromBase64Url(data.slice(dot + 1)), new DecompressionStream('deflate-raw'));
  return unpack(JSON.parse(new TextDecoder().decode(bytes)));
}

export async function makeShareUrl(root: MapNode, base: string = location.href): Promise<string> {
  const url = new URL(base);
  url.hash = '';
  return url.href.replace(/#$/, '') + HASH_PREFIX + (await encodeMap(root));
}

export function readHash(hash: string = location.hash): string | null {
  return hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : null;
}
