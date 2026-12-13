// Автоматична розкладка: корінь у центрі, гілки першого рівня праворуч
// і ліворуч (бік зберігається в моделі), нащадки — далі від центру.
// Ті самі розміри й рядки використовують і SVG, і PNG.

import { isSide, defaultBold, countNodes, PALETTE, type MapNode, type Side, type TextFormat } from './model';

export const FONT_FAMILY = '"Noto Sans", sans-serif';
const H_GAP = 56; // між рівнями
const V_GAP = 14; // між сусідніми піддеревами
const PAD_X = 16;
const PAD_Y = 10;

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
  total: number;
}

const stackHeight = (trees: Subtree[]) =>
  trees.reduce((s, k) => s + k.total, 0) + Math.max(0, trees.length - 1) * V_GAP;

/** Кружечок згортання стоїть за зовнішнім краєм вузла. */
export const FOLD_R = 11;
export function foldCenter(it: LayoutItem): { x: number; y: number } {
  return { x: it.side < 0 ? it.x - FOLD_R - 3 : it.x + it.w + FOLD_R + 3, y: it.y + it.h / 2 };
}

/**
 * Корінь центровано в (0, 0); x, y кожного вузла — лівий верхній кут.
 * expandAll — ігнорувати згортання (для PNG: на зображенні вся карта).
 */
export function layoutMap(root: MapNode, { expandAll = false } = {}): MapLayout {
  const items: LayoutItem[] = [];
  const edges: LayoutEdge[] = [];

  function build(node: MapNode, depth: number): Subtree {
    const box = measureNode(node, depth);
    const folded = node.collapsed && depth > 0 && !expandAll;
    const kids = folded ? [] : node.children.map((c) => build(c, depth + 1));
    const kidsHeight = stackHeight(kids);
    return { node, depth, box, kids, kidsHeight, total: Math.max(box.h, kidsHeight) };
  }

  // edgeX — край батька, від якого ростемо.
  // shift — сумарний ручний зсув предків: гілка рухається разом із вузлом
  function place(t: Subtree, side: Side, edgeX: number, top: number, parentItem: LayoutItem, shift = { x: 0, y: 0 }): void {
    const { box } = t;
    const own = { x: shift.x + (t.node.offset?.x ?? 0), y: shift.y + (t.node.offset?.y ?? 0) };
    const autoY = top + (t.total - box.h) / 2;
    const autoX = side > 0 ? edgeX : edgeX - box.w;
    const x = autoX + own.x;
    const y = autoY + own.y;
    const folded = t.node.collapsed && !expandAll && t.node.children.length > 0;
    const item: LayoutItem = {
      node: t.node, depth: t.depth, side, x, y, w: box.w, h: box.h,
      lines: box.lines, style: box.style, parentId: parentItem.node.id,
      hidden: folded ? countNodes(t.node) - 1 : 0,
    };
    items.push(item);
    edges.push({ from: parentItem, to: item });
    let childTop = top + (t.total - t.kidsHeight) / 2;
    const childEdge = side > 0 ? autoX + box.w + H_GAP : autoX - H_GAP;
    for (const k of t.kids) {
      place(k, side, childEdge, childTop, item, own);
      childTop += k.total + V_GAP;
    }
  }

  const tree = build(root, 0);
  const rootItem: LayoutItem = {
    node: root, depth: 0, side: 0,
    x: -tree.box.w / 2, y: -tree.box.h / 2, w: tree.box.w, h: tree.box.h,
    lines: tree.box.lines, style: tree.box.style, parentId: null, hidden: 0,
  };
  items.push(rootItem);

  const sideAt = (i: number): Side => {
    const side = root.children[i].side;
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

  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const it of items) {
    // місце для кружечка згорнутої гілки
    const fold = it.hidden ? FOLD_R * 2 + 6 : 0;
    minX = Math.min(minX, it.x - (it.side < 0 ? fold : 0)); minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w + (it.side > 0 ? fold : 0)); maxY = Math.max(maxY, it.y + it.h);
  }
  return { items, edges, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/** Лінія гілки: колір гілки, товща ближче до центру. */
export function edgeStyle(to: LayoutItem): { color: string; width: number } {
  const color = to.node.color == null ? '#9ca3af' : PALETTE[to.node.color].line;
  const width = to.depth <= 1 ? 6 : to.depth === 2 ? 3.5 : 2;
  return { color, width };
}

/** Крива від батька до дитини: з бічного краю до бічного краю. */
export function edgePath(from: LayoutItem, to: LayoutItem) {
  const x1 = to.side > 0 ? from.x + from.w : from.x;
  const y1 = from.y + from.h / 2;
  const x2 = to.side > 0 ? to.x : to.x + to.w;
  const y2 = to.y + to.h / 2;
  const mx = (x1 + x2) / 2;
  return { x1, y1, x2, y2, mx, d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` };
}
