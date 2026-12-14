// Карта в посиланні: модель → компактний JSON → deflate-raw → base64url.
// Формат: #m=1.<дані>. Вузол — масив
//   [текст, колір, діти, бік, прапорці, стрілки, місце, підпис]:
//   колір -1 = білий; бік (1 / -1) є лише в гілок першого рівня, інакше 0;
//   прапорці — бітова маска: форматування, згортання, рамка, окремий вузол;
//   стрілки — номери вузлів-цілей у порядку обходу (вузол, потім його діти),
//     з підписом — [номер, "підпис"];
//   місце — [x, y] окремого вузла; підпис — лише в кореня; підпис рамки — у вузла з рамкою.
// Хвостові поля необовʼязкові, тож старі посилання не змінилися.
// Ручні зсуви вузлів у посилання не йдуть: там карта розкладається автоматично.
// Формат уже в обігу: змінюючи його, лишай читання старих посилань.

import {
  MAX_SPAN, LINK_DIRS,
  makeNode, isColor, isSide, cleanFormat, cleanBend, walk, pruneLinks, MAX_TEXT, MAX_LABEL, MAX_SIGNATURE, MAX_BOX_LABEL,
  type MapNode, type MapLink, type TextFormat,
} from './model';

export const HASH_PREFIX = '#m=';
const VERSION = '1';
/** Довше — попереджаємо, що месенджер може обрізати посилання. */
export const LONG_LINK = 4000;

type PackedLink = number | [number, string] | [number, string, number] | [number, string, number, number, number];
type Packed = [
  text: string, color: number, children?: Packed[] | 0, side?: number, flags?: number,
  links?: PackedLink[] | 0, pos?: [number, number] | 0, signature?: string | 0, boxLabel?: string | 0, boxSpan?: number | 0,
];

// Біти: 1 — жирний, 2 — явно не жирний, 4 — курсив, 8 — підкреслений,
// 16 — менший розмір, 32 — більший, 64 — гілку згорнуто, 128 — рамка, 256 — окремий вузол.
const COLLAPSED = 64;
const BOXED = 128;
const FREE = 256;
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

function packTree(root: MapNode): Packed {
  const index = new Map<string, number>();
  walk(root, (n) => { index.set(n.id, index.size); });
  const isEmpty = (v: unknown) => v === 0 || v === '' || (Array.isArray(v) && v.length === 0);

  function pack(node: MapNode, depth: number): Packed {
    const flags = packFormat(node.format) | (node.collapsed ? COLLAPSED : 0)
      | (node.boxed ? BOXED : 0) | (node.free ? FREE : 0);
    const links: PackedLink[] = (node.links ?? []).flatMap((l): PackedLink[] => {
      const i = index.get(l.to);
      if (i === undefined) return [];
      // напрямок — номер у LINK_DIRS + 1; без напрямку й підпису — просто номер вузла (як у старих посиланнях)
      const dir = l.dir ? LINK_DIRS.indexOf(l.dir) + 1 : 0;
      // вигин — ще два числа: [номер, підпис, напрямок, t, n]
      if (l.bend) return [[i, l.label ?? '', dir, l.bend.t, l.bend.n]];
      if (l.dir) return [[i, l.label ?? '', dir] as [number, string, number]];
      return [l.label ? [i, l.label] as [number, string] : i];
    });
    const arr: Packed = [
      node.text, node.color ?? -1, node.children.map((c) => pack(c, depth + 1)), node.side ?? 0, flags,
      links, node.free && node.pos ? [node.pos.x, node.pos.y] : 0, depth === 0 ? node.signature ?? 0 : 0,
      node.boxed ? node.boxLabel ?? 0 : 0, node.boxed ? (node.boxSpan ?? 0) : 0,
    ];
    // хвостові порожні поля не пишемо: так коротше, і старі посилання мають той самий вигляд
    while (arr.length > 2 && isEmpty(arr[arr.length - 1])) arr.pop();
    return arr;
  }
  return pack(root, 0);
}

function unpackTree(data: unknown): MapNode {
  const nodes: MapNode[] = [];
  const pending: [MapNode, unknown[]][] = [];

  function unpack(arr: unknown, depth: number): MapNode {
    if (!Array.isArray(arr) || depth > 50) throw new Error('Некоректні дані');
    const [text, color, children = [], side, flags, links, pos, signature, boxLabel, boxSpan] = arr as unknown[];
    const kids = children === 0 ? [] : children;
    if (!Array.isArray(kids)) throw new Error('Некоректні дані');
    const node = makeNode(String(text ?? '').slice(0, MAX_TEXT), isColor(color) ? color : null);
    nodes.push(node); // номер вузла — порядок обходу, як у packTree
    node.children = kids.map((ch) => unpack(ch, depth + 1));
    const bits = Number.isInteger(flags) ? flags as number : 0;
    if (depth === 1 && isSide(side)) node.side = side;
    const f = unpackFormat(bits);
    if (f) node.format = f;
    if (bits & COLLAPSED && node.children.length) node.collapsed = true;
    if (bits & BOXED && depth > 0) {
      node.boxed = true;
      if (typeof boxLabel === 'string' && boxLabel.trim()) node.boxLabel = boxLabel.trim().slice(0, MAX_BOX_LABEL);
      if (Number.isInteger(boxSpan) && (boxSpan as number) > 1) node.boxSpan = Math.min(boxSpan as number, MAX_SPAN);
    }
    if (bits & FREE && depth === 1) {
      node.free = true;
      delete node.side;
      if (Array.isArray(pos) && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
        node.pos = { x: Math.round(pos[0]), y: Math.round(pos[1]) };
      }
    }
    if (depth === 0 && typeof signature === 'string' && signature.trim()) {
      node.signature = signature.trim().slice(0, MAX_SIGNATURE);
    }
    if (Array.isArray(links) && links.length) pending.push([node, links]);
    return node;
  }

  const root = unpack(data, 0);
  for (const [node, links] of pending) {
    const list: MapLink[] = [];
    for (const l of links) {
      const [i, label, dir, bt, bn] = Array.isArray(l) ? l : [l, '', 0];
      const target = Number.isInteger(i) ? nodes[i as number] : undefined;
      if (!target) continue;
      const link: MapLink = { to: target.id };
      const text = typeof label === 'string' ? label.trim().slice(0, MAX_LABEL) : '';
      if (text) link.label = text;
      const d = Number.isInteger(dir) ? LINK_DIRS[(dir as number) - 1] : undefined;
      if (d) link.dir = d;
      const bend = cleanBend({ t: bt, n: bn });
      if (bend) link.bend = bend;
      list.push(link);
    }
    if (list.length) node.links = list;
  }
  pruneLinks(root);
  return root;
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
  const json = new TextEncoder().encode(JSON.stringify(packTree(root)));
  const packed = await streamBytes(json, new CompressionStream('deflate-raw'));
  return VERSION + '.' + toBase64Url(packed);
}

export async function decodeMap(data: string): Promise<MapNode> {
  const dot = data.indexOf('.');
  if (dot < 0 || data.slice(0, dot) !== VERSION) throw new Error('Невідома версія посилання');
  const bytes = await streamBytes(fromBase64Url(data.slice(dot + 1)), new DecompressionStream('deflate-raw'));
  return unpackTree(JSON.parse(new TextDecoder().decode(bytes)));
}

export async function makeShareUrl(root: MapNode, base: string = location.href): Promise<string> {
  const url = new URL(base);
  url.hash = '';
  return url.href.replace(/#$/, '') + HASH_PREFIX + (await encodeMap(root));
}

export function readHash(hash: string = location.hash): string | null {
  return hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : null;
}
