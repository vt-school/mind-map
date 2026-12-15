// Автоматична розкладка: корінь у центрі, гілки першого рівня праворуч
// і ліворуч (бік зберігається в моделі), нащадки — далі від центру.
// Ті самі розміри й рядки використовують і SVG, і PNG.

import { isSide, defaultBold, countNodes, visibleAncestor, walk, frameMembers, PALETTE, type MapNode, type Side, type TextFormat, type LinkDir, type LinkBend } from './model';

export const FONT_FAMILY = '"Noto Sans", sans-serif';
const H_GAP = 56; // між рівнями
const V_GAP = 14; // між сусідніми піддеревами
const PAD_X = 16;
const PAD_Y = 10;
/** Відступ рамки від вузлів гілки. */
export const BOX_PAD = 10;

export interface NodeStyle {
  size: number;
  weight: 400 | 700;
  italic: boolean;
  underline: boolean;
  lineHeight: number;
  maxWidth: number;
  radius: number;
}

export interface LayoutItem {
  node: MapNode;
  depth: number;
  /** 0 — корінь, 1 праворуч, -1 ліворуч. */
  side: Side | 0;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  style: NodeStyle;
  parentId: string | null;
  /** Скільки вузлів сховано в згорнутій гілці (0 — нічого не сховано). */
  hidden: number;
  /** Окремий вузол (без лінії до центру). */
  free: boolean;
}

/** Рамка навколо гілки. */
export interface LayoutBox extends Bounds {
  id: string;
  /** Вузли, які обводить рамка (id — перший з них). */
  members: string[];
  color: string;
  label: string;
}

/** Стрілка між вузлами; кінці — видимі вузли (схована ціль — її згорнута гілка). */
export interface LayoutLink {
  fromId: string;
  toId: string;
  from: LayoutItem;
  to: LayoutItem;
  label: string;
  dir: LinkDir | null;
  bend: LinkBend | null;
}

export interface LayoutEdge {
  from: LayoutItem;
  to: LayoutItem;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapLayout {
  items: LayoutItem[];
  edges: LayoutEdge[];
  boxes: LayoutBox[];
  links: LayoutLink[];
  bounds: Bounds;
}

const LEVELS = [
  { size: 22, lineHeight: 30, maxWidth: 260, radius: 16 },
  { size: 17, lineHeight: 24, maxWidth: 220, radius: 12 },
  { size: 15, lineHeight: 21, maxWidth: 200, radius: 10 },
];
const SIZE_FACTOR = { [-1]: 0.82, 0: 1, 1: 1.3 } as const;

export function nodeStyle(depth: number, format: TextFormat = {}): NodeStyle {
  const base = LEVELS[Math.min(depth, 2)];
  const k = SIZE_FACTOR[format.size ?? 0];
  return {
    size: Math.round(base.size * k),
    lineHeight: Math.round(base.lineHeight * k),
    maxWidth: Math.round(base.maxWidth * Math.max(1, k)),
    radius: base.radius,
    weight: (format.bold ?? defaultBold(depth)) ? 700 : 400,
    italic: Boolean(format.italic),
    underline: Boolean(format.underline),
  };
}

export function fontString(style: NodeStyle): string {
  return `${style.italic ? 'italic ' : ''}${style.weight} ${style.size}px ${FONT_FAMILY}`;
}

/** Курсив вантажимо лише тоді, коли він зʼявився на карті. */
export function usesItalic(root: MapNode): boolean {
  return Boolean(root.format?.italic) || root.children.some(usesItalic);
}

/**
 * Шрифт лежить у самому сайті; чекаємо, поки завантажаться обидві товщини
 * й обидва набори літер, інакше розміри вузлів будуть неточні.
 */
export async function loadFonts(italic = false): Promise<void> {
  if (!document.fonts) return;
  const sample = 'Тема Theme 1';
  const faces = [400, 700].flatMap((w) => (italic ? [`${w}`, `italic ${w}`] : [`${w}`]));
  await Promise.all(faces.map((f) => document.fonts.load(`${f} 16px ${FONT_FAMILY}`, sample))).catch(() => {});
}

export function fontsReady(italic: boolean): boolean {
  if (!document.fonts) return true;
  return !italic || (document.fonts.check(`italic 400 16px ${FONT_FAMILY}`, 'Тема') && document.fonts.check(`italic 700 16px ${FONT_FAMILY}`, 'Тема'));
}

let ctx: CanvasRenderingContext2D | null = null;
function measurer(): CanvasRenderingContext2D {
  if (!ctx) {
    const c = document.createElement('canvas').getContext('2d');
    if (!c) throw new Error('Canvas недоступний');
    ctx = c;
  }
  return ctx;
}

/** Розбиває текст на рядки не ширші за maxWidth. */
export function wrapText(text: string, style: NodeStyle): { lines: string[]; textWidth: number } {
  const m = measurer();
  m.font = fontString(style);
  const width = (s: string) => m.measureText(s).width;
  const lines: string[] = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (let word of words) {
      // слово, довше за рядок, ріжемо на шматки
      while (width(word) > style.maxWidth) {
        let cut = word.length - 1;
        while (cut > 1 && width(word.slice(0, cut)) > style.maxWidth) cut -= 1;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const next = line ? line + ' ' + word : word;
      if (line && width(next) > style.maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  const textWidth = Math.max(...lines.map(width), 0);
  return { lines, textWidth };
}

interface Box {
  style: NodeStyle;
  lines: string[];
  w: number;
  h: number;
}

function measureNode(node: MapNode, depth: number): Box {
  const style = nodeStyle(depth, node.format);
  const shown = node.text.trim() ? node.text : ' ';
  const { lines, textWidth } = wrapText(shown, style);
  const minWidth = depth === 0 ? 120 : 64;
  return {
    style,
    lines,
    w: Math.ceil(Math.max(minWidth, textWidth + PAD_X * 2)),
    h: Math.ceil(lines.length * style.lineHeight + PAD_Y * 2),
  };
}

interface Subtree {
  node: MapNode;
  depth: number;
  box: Box;
  kids: Subtree[];
  kidsHeight: number;
  /** Місце під рамки: над першим і під останнім вузлом рамки. */
  padTop: number;
  padBottom: number;
  total: number;
}

const stackHeight = (trees: Subtree[]) =>
  trees.reduce((s, k) => s + k.total, 0) + Math.max(0, trees.length - 1) * V_GAP;

/** Кружечок згортання стоїть за зовнішнім краєм вузла; у центрального вузла — під ним. */
export const FOLD_R = 11;
export function foldCenter(it: LayoutItem): { x: number; y: number } {
  if (it.depth === 0) return { x: it.x + it.w / 2, y: it.y + it.h + FOLD_R + 4 };
  return { x: it.side < 0 ? it.x - FOLD_R - 3 : it.x + it.w + FOLD_R + 3, y: it.y + it.h / 2 };
}

const lineColor = (node: MapNode) => (node.color == null ? '#9ca3af' : PALETTE[node.color].line);

/**
 * Корінь центровано в (0, 0); x, y кожного вузла — лівий верхній кут.
 * expandAll — ігнорувати згортання (для PNG: на зображенні вся карта).
 */
export function layoutMap(root: MapNode, { expandAll = false } = {}): MapLayout {
  const items: LayoutItem[] = [];
  const edges: LayoutEdge[] = [];

  function build(node: MapNode, depth: number): Subtree {
    const box = measureNode(node, depth);
    const folded = node.collapsed && !expandAll;
    const children = depth === 0 ? node.children.filter((c) => !c.free) : node.children;
    const kids = folded ? [] : children.map((c) => build(c, depth + 1));
    // рамка забирає трохи місця над першим і під останнім своїм вузлом, щоб не налазити на сусідів;
    // з підписом — більше, бо підпис сидить на верхній лінії рамки
    const byId = new Map(kids.map((k) => [k.node.id, k]));
    for (const k of kids) {
      const members = frameMembers(root, k.node.id).map((m) => byId.get(m.id)).filter((m) => m !== undefined);
      if (!members.length) continue;
      members[0].padTop += BOX_PAD + (k.node.boxLabel ? 16 : 0);
      members[members.length - 1].padBottom += BOX_PAD;
    }
    for (const k of kids) k.total += k.padTop + k.padBottom;
    const kidsHeight = stackHeight(kids);
    return { node, depth, box, kids, kidsHeight, padTop: 0, padBottom: 0, total: Math.max(box.h, kidsHeight) };
  }

  // edgeX — край батька, від якого ростемо.
  // shift — сумарний ручний зсув предків: гілка рухається разом із вузлом
  function place(t: Subtree, side: Side, edgeX: number, top: number, parentItem: LayoutItem | null, shift = { x: 0, y: 0 }): void {
    const { box } = t;
    const own = { x: shift.x + (t.node.offset?.x ?? 0), y: shift.y + (t.node.offset?.y ?? 0) };
    const inner = t.total - t.padTop - t.padBottom;
    const autoY = top + t.padTop + (inner - box.h) / 2;
    const autoX = side > 0 ? edgeX : edgeX - box.w;
    const x = autoX + own.x;
    const y = autoY + own.y;
    const folded = t.node.collapsed && !expandAll && t.node.children.length > 0;
    const item: LayoutItem = {
      node: t.node, depth: t.depth, side, x, y, w: box.w, h: box.h,
      lines: box.lines, style: box.style, parentId: parentItem?.node.id ?? null,
      hidden: folded ? countNodes(t.node) - 1 : 0,
      free: Boolean(t.node.free),
    };
    items.push(item);
    if (parentItem) edges.push({ from: parentItem, to: item });
    let childTop = top + t.padTop + (inner - t.kidsHeight) / 2;
    const childEdge = side > 0 ? autoX + box.w + H_GAP : autoX - H_GAP;
    for (const k of t.kids) {
      place(k, side, childEdge, childTop, item, own);
      childTop += k.total + V_GAP;
    }
  }

  const tree = build(root, 0);
  const rootFolded = Boolean(root.collapsed) && !expandAll;
  const rootItem: LayoutItem = {
    node: root, depth: 0, side: 0,
    x: -tree.box.w / 2, y: -tree.box.h / 2, w: tree.box.w, h: tree.box.h,
    lines: tree.box.lines, style: tree.box.style, parentId: null,
    hidden: rootFolded ? root.children.filter((c) => !c.free).reduce((s, c) => s + countNodes(c), 0) : 0,
    free: false,
  };
  items.push(rootItem);

  const branches = root.children.filter((c) => !c.free);
  const sideAt = (i: number): Side => {
    const side = branches[i].side;
    return isSide(side) ? side : (i % 2 === 0 ? 1 : -1);
  };
  const groups: [Subtree[], Side][] = [
    [tree.kids.filter((_, i) => sideAt(i) === 1), 1],
    [tree.kids.filter((_, i) => sideAt(i) === -1), -1],
  ];
  for (const [group, side] of groups) {
    let top = -stackHeight(group) / 2;
    const edgeX = side > 0 ? rootItem.x + rootItem.w + H_GAP : rootItem.x - H_GAP;
    for (const k of group) {
      place(k, side, edgeX, top, rootItem);
      top += k.total + V_GAP;
    }
  }

  // окремі вузли: центр — у pos; без pos (старі дані) — рядком під картою
  let autoTop = Math.max(...items.map((it) => it.y + it.h)) + 60;
  for (const node of root.children.filter((c) => c.free)) {
    const t = build(node, 1);
    const cx = node.pos?.x ?? 0;
    const cy = node.pos?.y ?? autoTop + t.box.h / 2;
    if (!node.pos) autoTop += t.total + V_GAP;
    place(t, 1, cx - t.box.w / 2, cy - t.box.h / 2 - (t.total - t.box.h) / 2, null);
  }

  const byId = new Map(items.map((it) => [it.node.id, it]));

  // рамки: навколо видимої частини гілки
  const boxes: LayoutBox[] = [];
  for (const it of items) {
    if (!it.node.boxed || it.depth === 0) continue;
    let minX = it.x; let minY = it.y; let maxX = it.x + it.w; let maxY = it.y + it.h;
    const ids: string[] = [];
    for (const m of frameMembers(root, it.node.id)) {
      const mi = byId.get(m.id);
      if (!mi) continue;
      ids.push(m.id);
      walk(m, (n) => {
        const o = byId.get(n.id);
        if (!o) return;
        minX = Math.min(minX, o.x); minY = Math.min(minY, o.y);
        maxX = Math.max(maxX, o.x + o.w); maxY = Math.max(maxY, o.y + o.h);
      });
      if (mi.hidden) {
        const f = foldCenter(mi);
        minX = Math.min(minX, f.x - FOLD_R); maxX = Math.max(maxX, f.x + FOLD_R);
      }
    }
    const lift = it.node.boxLabel ? 8 : 0;
    boxes.push({
      id: it.node.id, members: ids, color: lineColor(it.node), label: it.node.boxLabel ?? '',
      x: minX - BOX_PAD, y: minY - BOX_PAD - lift, w: maxX - minX + BOX_PAD * 2, h: maxY - minY + BOX_PAD * 2 + lift,
    });
  }

  // стрілки: кінець у згорнутій гілці веде до самої гілки
  const links: LayoutLink[] = [];
  const shown = (id: string) => byId.get(expandAll ? id : visibleAncestor(root, id));
  walk(root, (n) => {
    for (const l of n.links ?? []) {
      const from = shown(n.id);
      const to = shown(l.to);
      if (!from || !to || from === to) continue;
      links.push({ fromId: n.id, toId: l.to, from, to, label: l.label ?? '', dir: l.dir ?? null, bend: l.bend ?? null });
    }
  });

  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const grow = (x1: number, y1: number, x2: number, y2: number) => {
    minX = Math.min(minX, x1); minY = Math.min(minY, y1); maxX = Math.max(maxX, x2); maxY = Math.max(maxY, y2);
  };
  for (const it of items) {
    grow(it.x, it.y, it.x + it.w, it.y + it.h);
    if (it.hidden) {
      // місце для кружечка згорнутої гілки
      const f = foldCenter(it);
      grow(f.x - FOLD_R - 3, f.y - FOLD_R - 3, f.x + FOLD_R + 3, f.y + FOLD_R + 3);
    }
  }
  for (const b of boxes) grow(b.x, b.y - (b.label ? 11 : 0), b.x + Math.max(b.w, b.label.length * 8 + 40), b.y + b.h);
  for (const l of links) {
    const g = linkPath(l.from, l.to, l.bend);
    grow(g.lx - 40, g.ly - 14, g.lx + 40, g.ly + 14);
    grow(Math.min(g.x1, g.cx, g.x2), Math.min(g.y1, g.cy, g.y2), Math.max(g.x1, g.cx, g.x2), Math.max(g.y1, g.cy, g.y2));
  }
  return { items, edges, boxes, links, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/**
 * Стрілка: дуга між краями вузлів (вигин — щоб не йти по лініях гілок).
 * lx, ly — середина дуги (там підпис), angle — напрям наконечника.
 */
export function linkPath(from: LayoutItem, to: LayoutItem, bend: LinkBend | null = null) {
  const ax = from.x + from.w / 2; const ay = from.y + from.h / 2;
  const bx = to.x + to.w / 2; const by = to.y + to.h / 2;
  const dx = bx - ax; const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  // вигнуту вручну стрілку рахуємо від центрів, щоб форма йшла слідом за вузлами
  const t = bend ? bend.t * len : 0;
  const n = bend ? bend.n * len : Math.min(90, len * 0.25);
  const cx = (ax + bx) / 2 + (dx / len) * t - (dy / len) * n;
  const cy = (ay + by) / 2 + (dy / len) * t + (dx / len) * n;
  // точка на краю вузла в напрямку до контрольної точки
  const edge = (it: LayoutItem, ox: number, oy: number) => {
    const ux = ox - (it.x + it.w / 2); const uy = oy - (it.y + it.h / 2);
    const t = Math.min((it.w / 2 + 4) / Math.abs(ux || 1e-9), (it.h / 2 + 4) / Math.abs(uy || 1e-9));
    return { x: it.x + it.w / 2 + ux * t, y: it.y + it.h / 2 + uy * t };
  };
  const p1 = edge(from, cx, cy);
  const p2 = edge(to, cx, cy);
  const lx = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x;
  const ly = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y;
  const angle = Math.atan2(p2.y - cy, p2.x - cx);
  return { x1: p1.x, y1: p1.y, cx, cy, x2: p2.x, y2: p2.y, lx, ly, angle, d: `M${p1.x} ${p1.y} Q${cx} ${cy} ${p2.x} ${p2.y}` };
}

/**
 * Вигин, за якого середина дуги пройде через точку (px, py) карти — туди, куди її перетягнули.
 * Середина квадратичної кривої — це (p1 + 2c + p2) / 4; кінці беремо з поточної дуги.
 */
export function bendThrough(from: LayoutItem, to: LayoutItem, bend: LinkBend | null, px: number, py: number): LinkBend {
  const ax = from.x + from.w / 2; const ay = from.y + from.h / 2;
  const bx = to.x + to.w / 2; const by = to.y + to.h / 2;
  const dx = bx - ax; const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  let out = bend ?? { t: 0, n: 0 };
  // кінці залежать від вершини, тож уточнюємо кілька разів
  for (let k = 0; k < 4; k += 1) {
    const g = linkPath(from, to, k ? out : bend);
    const ox = 2 * px - (g.x1 + g.x2) / 2 - (ax + bx) / 2;
    const oy = 2 * py - (g.y1 + g.y2) / 2 - (ay + by) / 2;
    out = { t: (ox * dx + oy * dy) / len / len, n: (oy * dx - ox * dy) / len / len };
  }
  return out;
}

/** Лінія гілки: колір гілки, товща ближче до центру. */
export function edgeStyle(to: LayoutItem): { color: string; width: number } {
  const color = to.node.color == null ? '#9ca3af' : PALETTE[to.node.color].line;
  const width = to.depth <= 1 ? 6 : to.depth === 2 ? 3.5 : 2;
  return { color, width };
}

/**
 * Крива від батька до дитини. Край вибираємо за тим, де дитина насправді стоїть
 * (після ручного перенесення вона може бути вище, нижче чи з іншого боку),
 * щоб лінія не перетинала ні батька, ні саму дитину.
 */
export function edgePath(from: LayoutItem, to: LayoutItem) {
  const fy = from.y + from.h / 2;
  const ty = to.y + to.h / 2;
  let x1: number; let y1: number; let x2: number; let y2: number;
  let c1x: number; let c1y: number; let c2x: number; let c2y: number;
  if (to.x >= from.x + from.w || to.x + to.w <= from.x) {
    // збоку: з бокового краю батька до ближчого краю дитини
    const right = to.x >= from.x + from.w;
    x1 = right ? from.x + from.w : from.x;
    x2 = right ? to.x : to.x + to.w;
    y1 = fy; y2 = ty;
    const mx = (x1 + x2) / 2;
    c1x = mx; c1y = y1; c2x = mx; c2y = y2;
  } else {
    // над чи під батьком: з верхнього чи нижнього краю
    const below = ty > fy;
    x1 = from.x + from.w / 2; x2 = to.x + to.w / 2;
    y1 = below ? from.y + from.h : from.y;
    y2 = below ? to.y : to.y + to.h;
    const my = (y1 + y2) / 2;
    c1x = x1; c1y = my; c2x = x2; c2y = my;
  }
  return { x1, y1, x2, y2, c1x, c1y, c2x, c2y, d: `M${x1} ${y1} C${c1x} ${c1y} ${c2x} ${c2y} ${x2} ${y2}` };
}
