// Автоматична розкладка: корінь у центрі, гілки першого рівня по черзі
// праворуч і ліворуч, нащадки — далі від центру.
// Ті самі розміри й рядки використовують і SVG, і PNG.

export const FONT_FAMILY = '"Noto Sans", sans-serif';
const H_GAP = 56; // між рівнями
const V_GAP = 14; // між сусідніми піддеревами
const PAD_X = 16;
const PAD_Y = 10;

export function nodeStyle(depth) {
  if (depth === 0) return { size: 22, weight: 700, lineHeight: 30, maxWidth: 260, radius: 16 };
  if (depth === 1) return { size: 17, weight: 700, lineHeight: 24, maxWidth: 220, radius: 12 };
  return { size: 15, weight: 400, lineHeight: 21, maxWidth: 200, radius: 10 };
}

export function fontString(style) {
  return `${style.weight} ${style.size}px ${FONT_FAMILY}`;
}

// Шрифт лежить у самому сайті; чекаємо, поки завантажаться обидві товщини
// й обидва набори літер, інакше розміри вузлів будуть неточні.
export function loadFonts() {
  if (!document.fonts) return Promise.resolve();
  const sample = 'Тема Theme 1';
  return Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px ${FONT_FAMILY}`, sample))).catch(() => {});
}

let ctx = null;
function measurer() {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  return ctx;
}

// Розбиває текст на рядки не ширші за maxWidth.
export function wrapText(text, style) {
  const m = measurer();
  m.font = fontString(style);
  const width = (s) => m.measureText(s).width;
  const lines = [];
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

function measureNode(node, depth) {
  const style = nodeStyle(depth);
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

// Повертає { items: [{node, depth, side, x, y, w, h, lines, style, parentId}], edges, bounds }.
// x, y — лівий верхній кут; корінь центровано в (0, 0).
export function layoutMap(root) {
  const items = [];
  const edges = [];

  function build(node, depth) {
    const box = measureNode(node, depth);
    const kids = node.children.map((c) => build(c, depth + 1));
    const kidsHeight = kids.reduce((s, k) => s + k.total, 0) + Math.max(0, kids.length - 1) * V_GAP;
    return { node, depth, box, kids, kidsHeight, total: Math.max(box.h, kidsHeight) };
  }

  // side: 1 праворуч, -1 ліворуч. edgeX — край батька, від якого ростемо.
  function place(t, side, edgeX, top, parentItem) {
    const { box } = t;
    const y = top + (t.total - box.h) / 2;
    const x = side > 0 ? edgeX : edgeX - box.w;
    const item = { node: t.node, depth: t.depth, side, x, y, w: box.w, h: box.h, lines: box.lines, style: box.style, parentId: parentItem.node.id };
    items.push(item);
    edges.push({ from: parentItem, to: item });
    let childTop = top + (t.total - t.kidsHeight) / 2;
    const childEdge = side > 0 ? x + box.w + H_GAP : x - H_GAP;
    for (const k of t.kids) {
      place(k, side, childEdge, childTop, item);
      childTop += k.total + V_GAP;
    }
  }

  const tree = build(root, 0);
  const rootItem = {
    node: root, depth: 0, side: 0,
    x: -tree.box.w / 2, y: -tree.box.h / 2, w: tree.box.w, h: tree.box.h,
    lines: tree.box.lines, style: tree.box.style, parentId: null,
  };
  items.push(rootItem);

  const sideAt = (i) => {
    const side = root.children[i].side;
    return side === 1 || side === -1 ? side : (i % 2 === 0 ? 1 : -1);
  };
  const right = tree.kids.filter((_, i) => sideAt(i) === 1);
  const left = tree.kids.filter((_, i) => sideAt(i) === -1);
  for (const [group, side] of [[right, 1], [left, -1]]) {
    const height = group.reduce((s, k) => s + k.total, 0) + Math.max(0, group.length - 1) * V_GAP;
    let top = -height / 2;
    const edgeX = side > 0 ? rootItem.x + rootItem.w + H_GAP : rootItem.x - H_GAP;
    for (const k of group) {
      place(k, side, edgeX, top, rootItem);
      top += k.total + V_GAP;
    }
  }

  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x); minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w); maxY = Math.max(maxY, it.y + it.h);
  }
  return { items, edges, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

// Крива від батька до дитини: з бічного краю до бічного краю.
export function edgePath(from, to) {
  const side = to.side;
  const x1 = side > 0 ? from.x + from.w : from.x;
  const y1 = from.y + from.h / 2;
  const x2 = side > 0 ? to.x : to.x + to.w;
  const y2 = to.y + to.h / 2;
  const mx = (x1 + x2) / 2;
  return { x1, y1, x2, y2, mx, d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` };
}
