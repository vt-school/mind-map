// Карта в посиланні: модель → компактний JSON → deflate-raw → base64url.
// Формат: #m=1.<дані>. Вузол — масив [текст, колір, діти, бік]; колір -1 = білий,
// бік (1 / -1) є лише в гілок першого рівня.

import { makeNode, PALETTE } from './model.js';

export const HASH_PREFIX = '#m=';
const VERSION = '1';
export const LONG_LINK = 4000; // довше — попереджаємо, що месенджер може обрізати

function pack(node) {
  const arr = [node.text, node.color ?? -1];
  if (node.children.length || node.side) arr.push(node.children.map(pack));
  if (node.side) arr.push(node.side);
  return arr;
}

function unpack(arr, depth = 0) {
  if (!Array.isArray(arr) || depth > 50) throw new Error('Некоректні дані');
  const [text, color, children = [], side] = arr;
  const c = Number.isInteger(color) && color >= 0 && color < PALETTE.length ? color : null;
  const node = makeNode(String(text ?? '').slice(0, 200), c, children.map((ch) => unpack(ch, depth + 1)));
  if (depth === 1 && (side === 1 || side === -1)) node.side = side;
  return node;
}

async function streamBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function encodeMap(root) {
  const json = new TextEncoder().encode(JSON.stringify(pack(root)));
  const packed = await streamBytes(json, new CompressionStream('deflate-raw'));
  return VERSION + '.' + toBase64Url(packed);
}

export async function decodeMap(data) {
  const dot = data.indexOf('.');
  if (dot < 0 || data.slice(0, dot) !== VERSION) throw new Error('Невідома версія посилання');
  const bytes = await streamBytes(fromBase64Url(data.slice(dot + 1)), new DecompressionStream('deflate-raw'));
  return unpack(JSON.parse(new TextDecoder().decode(bytes)));
}

export async function makeShareUrl(root, base = location.href) {
  const url = new URL(base);
  url.hash = '';
  return url.href.replace(/#$/, '') + HASH_PREFIX + (await encodeMap(root));
}

export function readHash(hash = location.hash) {
  return hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : null;
}
