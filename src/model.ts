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
  /** Гілку згорнуто: дочірні вузли сховані. */
  collapsed?: boolean;
  /**
   * Зсув від автоматичного місця, якщо вузол пересунули вручну (гілка рухається разом із ним).
   * Лише на цьому пристрої: у посилання не потрапляє — там карта розкладається автоматично.
   */
  offset?: { x: number; y: number };
}

export interface PaletteColor {
  name: string;
  /** Заливка вузла — світла, щоб чорний текст добре читався. */
  fill: string;
  /** Колір ліній гілки — темніший, щоб лінію було видно на білому. */
  line: string;
}

export const PALETTE: readonly PaletteColor[] = [
  { name: 'Жовтий', fill: '#fde68a', line: '#ca8a04' },
  { name: 'Помаранчевий', fill: '#fdba74', line: '#ea580c' },
  { name: 'Червоний', fill: '#fca5a5', line: '#dc2626' },
  { name: 'Рожевий', fill: '#f9a8d4', line: '#db2777' },
  { name: 'Фіолетовий', fill: '#c4b5fd', line: '#7c3aed' },
  { name: 'Синій', fill: '#93c5fd', line: '#2563eb' },
  { name: 'Бірюзовий', fill: '#5eead4', line: '#0d9488' },
  { name: 'Зелений', fill: '#86efac', line: '#16a34a' },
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
  delete parent.collapsed; // нова гілка має бути видна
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

/** Згортає або розгортає гілку. Корінь і листки не згортаються. */
export function toggleCollapsed(root: MapNode, id: string): void {
  const node = findNode(root, id);
  if (!node || node === root || !node.children.length) return;
  if (node.collapsed) delete node.collapsed;
  else node.collapsed = true;
}

/** Чи лежить вузол id усередині гілки ancestorId (або це вона сама). */
export function isInside(root: MapNode, id: string, ancestorId: string): boolean {
  const ancestor = findNode(root, ancestorId);
  return Boolean(ancestor && findNode(ancestor, id));
}

/** Найближчий видимий вузол: якщо id сховано в згорнутій гілці — та гілка. */
export function visibleAncestor(root: MapNode, id: string): string {
  let result = id;
  const path: MapNode[] = [];
  const find = (n: MapNode): boolean => {
    path.push(n);
    if (n.id === id) return true;
    if (n.children.some(find)) return true;
    path.pop();
    return false;
  };
  if (!find(root)) return root.id;
  for (const n of path.slice(0, -1)) {
    if (n.collapsed) { result = n.id; break; }
  }
  return result;
}

/** Пересунути вузол вручну на dx, dy (додається до попереднього зсуву). */
export function offsetNode(root: MapNode, id: string, dx: number, dy: number): boolean {
  const node = findNode(root, id);
  if (!node || node === root) return false;
  const x = Math.round((node.offset?.x ?? 0) + dx);
  const y = Math.round((node.offset?.y ?? 0) + dy);
  if (x || y) node.offset = { x, y };
  else delete node.offset;
  return true;
}

export function hasOffsets(root: MapNode): boolean {
  let found = false;
  walk(root, (n) => { if (n.offset) found = true; });
  return found;
}

/** «Розкласти автоматично»: прибрати всі ручні зсуви. */
export function clearOffsets(root: MapNode): boolean {
  let changed = false;
  walk(root, (n) => { if (n.offset) { delete n.offset; changed = true; } });
  return changed;
}

export type DropPosition = 'child' | 'before' | 'after';

/**
 * Переносить вузол разом з гілкою: стати дочірнім для target або стати перед / після нього.
 * side — бік, якщо вузол стає гілкою першого рівня через «child» кореня.
 * Повертає false, якщо перенесення неможливе (корінь, у власну гілку тощо).
 */
export function moveNode(root: MapNode, id: string, targetId: string, position: DropPosition, side?: Side): boolean {
  if (id === root.id || id === targetId || isInside(root, targetId, id)) return false;
  const target = findNode(root, targetId);
  const oldParent = findParent(root, id);
  if (!target || !oldParent) return false;
  const newParent = position === 'child' ? target : findParent(root, targetId);
  if (!newParent) return false; // перед / після кореня не можна

  const node = oldParent.children.splice(oldParent.children.findIndex((c) => c.id === id), 1)[0];
  delete node.offset; // на новому місці — автоматично
  if (position === 'child') {
    delete target.collapsed;
    target.children.push(node);
  } else {
    const at = newParent.children.findIndex((c) => c.id === targetId);
    newParent.children.splice(position === 'before' ? at : at + 1, 0, node);
  }

  if (newParent === root) {
    node.side = position === 'child' ? (side ?? 1) : sideOf(root, root.children.indexOf(target));
  } else {
    delete node.side;
    // гілка лишається одного кольору: вузол бере колір нового батька
    walk(node, (n) => { n.color = newParent.color; });
  }
  return true;
}

/** Переставляє вузол серед сусідів на delta позицій (Alt+↑ / Alt+↓). */
export function shiftNode(root: MapNode, id: string, delta: -1 | 1): boolean {
  const parent = findParent(root, id);
  if (!parent) return false;
  const list = parent.children;
  const i = list.findIndex((c) => c.id === id);
  if (parent === root) {
    // у кореня переставляємо лише серед гілок того самого боку
    const side = sideOf(root, i);
    let j = i + delta;
    while (j >= 0 && j < list.length && sideOf(root, j) !== side) j += delta;
    if (j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j], list[i]];
    return true;
  }
  const j = i + delta;
  if (j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  return true;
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
  if (r.collapsed === true && children.length) node.collapsed = true;
  const o = r.offset as Record<string, unknown> | undefined;
  if (depth > 0 && o && Number.isFinite(o.x) && Number.isFinite(o.y) && (o.x || o.y)) {
    node.offset = { x: Math.round(o.x as number), y: Math.round(o.y as number) };
  }
  return node;
}
