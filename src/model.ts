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
  /** Рамка навколо вузла з усією його гілкою. */
  boxed?: boolean;
  /** Підпис рамки (назва групи). */
  boxLabel?: string;
  /** Рамка охоплює цей вузол і ще boxSpan − 1 сусідніх нижче (≥ 2; немає — лише цей). */
  boxSpan?: number;
  /** Окремий вузол: дитина кореня без лінії до нього, стоїть у точці pos (центр вузла). */
  free?: boolean;
  pos?: { x: number; y: number };
  /** Стрілки від цього вузла до інших (довільні звʼязки між гілками). */
  links?: MapLink[];
  /** Лише в кореня: підпис роботи (імʼя, клас). */
  signature?: string;
}

/** Напрямок стрілки: немає — від вузла до цілі; back — назад; both — в обидва боки; none — лінія. */
export type LinkDir = 'back' | 'both' | 'none';
export const LINK_DIRS: readonly LinkDir[] = ['back', 'both', 'none'];

export interface MapLink {
  to: string;
  label?: string;
  dir?: LinkDir;
  /**
   * Вигин, якщо стрілку пересунули вручну: вершина дуги відносно середини між центрами вузлів,
   * у частках відстані між ними (t — уздовж, n — упоперек). Кінці лишаються на вузлах,
   * а форма зберігається, хоч куди ці вузли пересунуть.
   */
  bend?: LinkBend;
}

export interface LinkBend { t: number; n: number }
export const MAX_BEND = 4;

/** Округлений і обмежений вигин; null — некоректний. */
export function cleanBend(raw: unknown): LinkBend | null {
  if (!raw || typeof raw !== 'object') return null;
  const { t, n } = raw as Record<string, unknown>;
  if (!Number.isFinite(t) || !Number.isFinite(n)) return null;
  const fix = (v: number) => Math.round(Math.max(-MAX_BEND, Math.min(MAX_BEND, v)) * 1000) / 1000;
  return { t: fix(t as number), n: fix(n as number) };
}

export const MAX_LABEL = 60;
export const MAX_BOX_LABEL = 40;
export const MAX_SIGNATURE = 80;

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
  const child = root.children[index];
  if (isSide(child?.side)) return child.side;
  if (child?.free) return 1;
  // старі карти без side — по черзі (окремі вузли не рахуємо)
  const n = root.children.slice(0, index).filter((c) => !c.free).length;
  return n % 2 === 0 ? 1 : -1;
}

export function addChild(root: MapNode, parentId: string): MapNode | null {
  const parent = findNode(root, parentId);
  if (!parent) return null;
  delete parent.collapsed; // нова гілка має бути видна
  const node = makeNode('', colorForChild(root, parent));
  if (parent === root) {
    // нова гілка центру — на той бік, де гілок менше
    const sides = root.children.flatMap((c, i) => (c.free ? [] : [sideOf(root, i)]));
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
  if (parent.children[index].free) return null; // і в окремого вузла теж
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
  const row = [...frameRow(root, id)];
  const [gone] = parent.children.splice(index, 1);
  pruneLinks(root);
  // рамка на кілька вузлів переходить на наступний у ряду
  if (gone.boxed && (gone.boxSpan ?? 1) > 1) {
    const heir = row[row.indexOf(gone) + 1];
    if (heir && !heir.boxed) {
      heir.boxed = true;
      if (gone.boxLabel) heir.boxLabel = gone.boxLabel;
      if (gone.boxSpan! > 2) heir.boxSpan = gone.boxSpan! - 1;
    }
  }
  // наступний виділений — сусід того самого роду (не стрибаємо з гілки на окремий вузол)
  const same = (n?: MapNode) => n && Boolean(n.free) === Boolean(gone.free);
  const next = [parent.children[index], parent.children[index - 1]].find(same) ?? parent;
  return next.id;
}

/** Окремий вузол у точці pos (координати карти, центр вузла). */
export function addFree(root: MapNode, pos: { x: number; y: number }): MapNode {
  const node = makeNode('', root.children.length % PALETTE.length);
  node.free = true;
  node.pos = { x: Math.round(pos.x), y: Math.round(pos.y) };
  root.children.push(node);
  return node;
}

export function toggleBoxed(root: MapNode, id: string): void {
  const node = findNode(root, id);
  if (!node || node === root) return;
  if (node.boxed) { delete node.boxed; delete node.boxLabel; delete node.boxSpan; } else node.boxed = true;
}

/**
 * Ряд, у якому вузли стоять один під одним: сусіди зі спільним батьком;
 * біля центру — гілки того самого боку; окремий вузол стоїть сам.
 */
export function frameRow(root: MapNode, id: string): MapNode[] {
  const parent = findParent(root, id);
  const node = findNode(root, id);
  if (!parent || !node) return [];
  if (node.free) return [node];
  if (parent !== root) return parent.children;
  const side = sideOf(root, root.children.indexOf(node));
  return root.children.filter((c, i) => !c.free && sideOf(root, i) === side);
}

export const MAX_SPAN = 100;

/** Вузли, які обводить рамка, що починається на id (без рамки — порожньо). */
export function frameMembers(root: MapNode, id: string): MapNode[] {
  const node = findNode(root, id);
  if (!node?.boxed || node === root) return [];
  const row = frameRow(root, id);
  const i = row.indexOf(node);
  return row.slice(i, i + Math.max(1, node.boxSpan ?? 1));
}

/**
 * Рамка для вибраних вузлів: вони мають стояти в одному ряду.
 * Вузол, вибраний разом із предком, уже всередині — його не рахуємо.
 * Обводимо від верхнього до нижнього, разом із тими, що між ними.
 */
export function frameForSelection(root: MapNode, ids: string[]): { first: string; span: number } | null {
  const tops = ids.filter((id) => id !== root.id && findNode(root, id)
    && !ids.some((other) => other !== id && other !== root.id && isInside(root, id, other)));
  if (!tops.length || tops.length !== new Set(tops).size) return null;
  const row = frameRow(root, tops[0]);
  const at = tops.map((id) => row.findIndex((n) => n.id === id));
  if (at.some((i) => i < 0)) return null;
  const first = Math.min(...at);
  return { first: row[first].id, span: Math.max(...at) - first + 1 };
}

/** Обвести рамкою span вузлів ряду, починаючи з first. Підпис лишається. */
export function setFrame(root: MapNode, first: string, span: number): void {
  const node = findNode(root, first);
  if (!node || node === root) return;
  node.boxed = true;
  if (span > 1) node.boxSpan = Math.min(span, MAX_SPAN);
  else delete node.boxSpan;
}

export function setBoxLabel(root: MapNode, id: string, label: string): void {
  const node = findNode(root, id);
  if (!node?.boxed) return;
  const s = label.replace(/\s+/g, ' ').trim().slice(0, MAX_BOX_LABEL);
  if (s) node.boxLabel = s;
  else delete node.boxLabel;
}

export function setSignature(root: MapNode, text: string): void {
  const s = text.replace(/\s+/g, ' ').trim().slice(0, MAX_SIGNATURE);
  if (s) root.signature = s;
  else delete root.signature;
}

/** Стрілка from → to. false — якщо така вже є або це той самий вузол. */
export function addLink(root: MapNode, from: string, to: string): boolean {
  const a = findNode(root, from);
  if (!a || from === to || !findNode(root, to)) return false;
  if (a.links?.some((l) => l.to === to)) return false;
  (a.links ??= []).push({ to });
  return true;
}

export function setLinkLabel(root: MapNode, from: string, to: string, label: string): void {
  const link = findNode(root, from)?.links?.find((l) => l.to === to);
  if (!link) return;
  const s = label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
  if (s) link.label = s;
  else delete link.label;
}

export function setLinkDir(root: MapNode, from: string, to: string, dir: LinkDir | null): void {
  const link = findNode(root, from)?.links?.find((l) => l.to === to);
  if (!link) return;
  if (dir) link.dir = dir;
  else delete link.dir;
}

/** Вигнути стрілку; null — повернути автоматичну дугу. */
export function setLinkBend(root: MapNode, from: string, to: string, bend: LinkBend | null): void {
  const link = findNode(root, from)?.links?.find((l) => l.to === to);
  if (!link) return;
  const b = cleanBend(bend);
  if (b) link.bend = b;
  else delete link.bend;
}

export function removeLink(root: MapNode, from: string, to: string): void {
  const node = findNode(root, from);
  if (!node?.links) return;
  node.links = node.links.filter((l) => l.to !== to);
  if (!node.links.length) delete node.links;
}

/** Прибирає стрілки до вузлів, яких уже немає. */
export function pruneLinks(root: MapNode): void {
  const ids = new Set<string>();
  walk(root, (n) => { ids.add(n.id); });
  walk(root, (n) => {
    if (!n.links) return;
    n.links = n.links.filter((l) => ids.has(l.to) && l.to !== n.id);
    if (!n.links.length) delete n.links;
  });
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
/** Чи є що згортати: у кореня — гілки (окремі вузли не згортаються). */
export function canCollapse(root: MapNode, node: MapNode): boolean {
  return node === root ? node.children.some((c) => !c.free) : node.children.length > 0;
}

export function toggleCollapsed(root: MapNode, id: string): void {
  const node = findNode(root, id);
  if (!node || !canCollapse(root, node)) return;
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
  // окремий вузол не ховається, коли згорнуто корінь
  const from = path[1]?.free ? 1 : 0;
  for (const n of path.slice(from, -1)) {
    if (n.collapsed) { result = n.id; break; }
  }
  return result;
}

/** Пересунути вузол вручну на dx, dy (додається до попереднього зсуву). */
export function offsetNode(root: MapNode, id: string, dx: number, dy: number): boolean {
  const node = findNode(root, id);
  if (!node || node === root) return false;
  if (node.free && node.pos) {
    node.pos = { x: Math.round(node.pos.x + dx), y: Math.round(node.pos.y + dy) };
    return true;
  }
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
  if (position !== 'child' && target.free) return false; // окремий вузол не має сусідів

  const node = oldParent.children.splice(oldParent.children.findIndex((c) => c.id === id), 1)[0];
  delete node.offset; // на новому місці — автоматично
  delete node.boxSpan; // на новому місці рамка обводить лише цей вузол
  delete node.free; // окремий вузол, прикріплений до гілки, стає звичайним
  delete node.pos;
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
  if (list[i].free) return false;
  if (parent === root) {
    // у кореня переставляємо лише серед гілок того самого боку
    const side = sideOf(root, i);
    let j = i + delta;
    while (j >= 0 && j < list.length && (list[j].free || sideOf(root, j) !== side)) j += delta;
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
  if (depth > 0 && r.boxed === true) {
    node.boxed = true;
    if (typeof r.boxLabel === 'string' && r.boxLabel.trim()) node.boxLabel = r.boxLabel.trim().slice(0, MAX_BOX_LABEL);
    if (Number.isInteger(r.boxSpan) && (r.boxSpan as number) > 1) node.boxSpan = Math.min(r.boxSpan as number, MAX_SPAN);
  }
  const p = r.pos as Record<string, unknown> | undefined;
  if (depth === 1 && r.free === true) {
    node.free = true;
    delete node.side;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) node.pos = { x: Math.round(p.x as number), y: Math.round(p.y as number) };
  }
  if (Array.isArray(r.links)) {
    const links = r.links.filter((l): l is Record<string, unknown> => Boolean(l) && typeof (l as MapLink).to === 'string')
      .map((l) => {
        const link: MapLink = { to: l.to as string };
        const label = typeof l.label === 'string' ? l.label.trim().slice(0, MAX_LABEL) : '';
        if (label) link.label = label;
        if (LINK_DIRS.includes(l.dir as LinkDir)) link.dir = l.dir as LinkDir;
        const bend = cleanBend(l.bend);
        if (bend) link.bend = bend;
        return link;
      });
    if (links.length) node.links = links;
  }
  if (depth === 0) {
    if (typeof r.signature === 'string' && r.signature.trim()) node.signature = r.signature.trim().slice(0, MAX_SIGNATURE);
    pruneLinks(node);
  }
  return node;
}
