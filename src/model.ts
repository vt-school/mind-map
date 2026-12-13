// Модель карти: дерево вузлів.

export type Side = 1 | -1;
export type TextSize = -1 | 1;

/** Форматування тексту всього вузла. Порожні поля — типовий вигляд рівня. */
export interface TextFormat {
  /** true / false — явно; немає — як у рівня (центр і перший рівень жирні). */
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** -1 менший, 1 більший; немає — звичайний. */
  size?: TextSize;
}

export interface MapNode {
  id: string;
  text: string;
  /** Номер кольору з палітри (0–7) або null (білий). */
  color: number | null;
  children: MapNode[];
  /** Лише в гілок першого рівня: 1 праворуч від центру, -1 ліворуч. */
  side?: Side;
  format?: TextFormat;
}

export interface PaletteColor {
  name: string;
  fill: string;
}

export const PALETTE: readonly PaletteColor[] = [
  { name: 'Жовтий', fill: '#fde68a' },
  { name: 'Помаранчевий', fill: '#fdba74' },
  { name: 'Червоний', fill: '#fca5a5' },
  { name: 'Рожевий', fill: '#f9a8d4' },
  { name: 'Фіолетовий', fill: '#c4b5fd' },
  { name: 'Синій', fill: '#93c5fd' },
  { name: 'Бірюзовий', fill: '#5eead4' },
  { name: 'Зелений', fill: '#86efac' },
];

export const MAX_TEXT = 200;

let counter = 0;
export function newId(): string {
  counter += 1;
  return 'n' + Date.now().toString(36) + counter.toString(36);
}

export function makeNode(text = '', color: number | null = null, children: MapNode[] = []): MapNode {
  return { id: newId(), text, color, children };
}

export function createMap(): MapNode {
  return makeNode('Тема', null, []);
}

export function isSide(value: unknown): value is Side {
  return value === 1 || value === -1;
}

export function isTextSize(value: unknown): value is TextSize {
  return value === 1 || value === -1;
}

/** Центр і гілки першого рівня типово жирні. */
export const defaultBold = (depth: number): boolean => depth <= 1;

/** Прибирає порожні поля; повертає undefined, якщо форматування немає. */
export function cleanFormat(raw: unknown): TextFormat | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const f: TextFormat = {};
  if (typeof r.bold === 'boolean') f.bold = r.bold;
  if (r.italic === true) f.italic = true;
  if (r.underline === true) f.underline = true;
  if (isTextSize(r.size)) f.size = r.size;
  return Object.keys(f).length ? f : undefined;
}

export function isColor(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < PALETTE.length;
}

type Visitor = (node: MapNode, parent: MapNode | null, depth: number) => void;

export function walk(node: MapNode, fn: Visitor, parent: MapNode | null = null, depth = 0): void {
  fn(node, parent, depth);
  for (const child of node.children) walk(child, fn, node, depth + 1);
}

export function findNode(root: MapNode, id: string): MapNode | null {
  let found: MapNode | null = null;
  walk(root, (n) => { if (n.id === id) found = n; });
  return found;
}

export function findParent(root: MapNode, id: string): MapNode | null {
  let found: MapNode | null = null;
  walk(root, (n, p) => { if (n.id === id) found = p; });
  return found;
}

export function countNodes(root: MapNode): number {
  let n = 0;
  walk(root, () => { n += 1; });
  return n;
}

// Колір нового дочірнього вузла: від кореня — наступний колір палітри,
// глибше — колір батька.
function colorForChild(root: MapNode, parent: MapNode): number | null {
  if (parent === root) return parent.children.length % PALETTE.length;
  return parent.color;
}

export function sideOf(root: MapNode, index: number): Side {
  const side = root.children[index]?.side;
  if (isSide(side)) return side;
  return index % 2 === 0 ? 1 : -1; // старі карти без side — по черзі
}

export function addChild(root: MapNode, parentId: string): MapNode | null {
  const parent = findNode(root, parentId);
  if (!parent) return null;
  const node = makeNode('', colorForChild(root, parent));
  if (parent === root) {
    // нова гілка центру — на той бік, де гілок менше
    const sides = root.children.map((_, i) => sideOf(root, i));
    const right = sides.filter((x) => x === 1).length;
    node.side = right <= sides.length - right ? 1 : -1;
  }
  parent.children.push(node);
  return node;
}

export function addSibling(root: MapNode, id: string): MapNode | null {
  const parent = findParent(root, id);
  if (!parent) return null; // у кореня сусідів немає
  const index = parent.children.findIndex((c) => c.id === id);
  const node = makeNode('', parent.children[index].color);
  if (parent === root) node.side = sideOf(root, index); // той самий бік, одразу під
  parent.children.splice(index + 1, 0, node);
  return node;
}

/** Видаляє вузол; повертає id вузла, який варто виділити після цього. */
export function removeNode(root: MapNode, id: string): string | null {
  const parent = findParent(root, id);
  if (!parent) return null; // корінь не видаляємо
  const index = parent.children.findIndex((c) => c.id === id);
  parent.children.splice(index, 1);
  const next = parent.children[index] ?? parent.children[index - 1] ?? parent;
  return next.id;
}

export function setText(root: MapNode, id: string, text: string): void {
  const node = findNode(root, id);
  if (node) node.text = String(text).slice(0, MAX_TEXT);
}

/** Колір змінюємо вузлу й усім його нащадкам: гілка лишається одного кольору. */
export function setColor(root: MapNode, id: string, color: number | null): void {
  const node = findNode(root, id);
  if (!node) return;
  walk(node, (n) => { n.color = color; });
}

/** Змінює форматування вузла (лише цього вузла, не гілки). */
export function setFormat(root: MapNode, id: string, patch: Partial<Record<keyof TextFormat, unknown>>): void {
  const node = findNode(root, id);
  if (!node) return;
  const next = cleanFormat({ ...node.format, ...patch });
  if (next) node.format = next;
  else delete node.format;
}

/** Перевірка й очищення даних, що прийшли ззовні (localStorage). */
export function sanitize(raw: unknown, depth = 0): MapNode {
  if (!raw || typeof raw !== 'object' || depth > 50) throw new Error('Некоректна карта');
  const r = raw as Record<string, unknown>;
  const children = Array.isArray(r.children) ? r.children.map((c) => sanitize(c, depth + 1)) : [];
  const node: MapNode = {
    id: typeof r.id === 'string' && r.id ? r.id : newId(),
    text: String(r.text ?? '').slice(0, MAX_TEXT),
    color: isColor(r.color) ? r.color : null,
    children,
  };
  if (depth === 1 && isSide(r.side)) node.side = r.side;
  const format = cleanFormat(r.format);
  if (format) node.format = format;
  return node;
}
