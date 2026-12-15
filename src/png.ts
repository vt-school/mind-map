// PNG малюємо на canvas з моделі, а не знімком сторінки.

import { layoutMap, edgePath, edgeStyle, linkPath, fontString, loadFonts, usesItalic, FONT_FAMILY } from './layout';
import { PALETTE, type MapNode } from './model';

const MARGIN = 40;
const MAX_AREA = 16_000_000; // більшого canvas iPhone і iPad не створять

export function nodeFill(node: MapNode): string {
  return node.color == null ? '#ffffff' : PALETTE[node.color].fill;
}

/** Кольори зображення під тему редактора; вузли однакові в обох темах. */
const THEMES = {
  light: { bg: '#ffffff', frame: 'rgba(255, 255, 255, 0.6)', link: '#475569', labelBg: 'rgba(255, 255, 255, 0.92)', labelInk: '#334155', sign: '#374151' },
  dark: { bg: '#0b1120', frame: 'rgba(255, 255, 255, 0.04)', link: '#94a3b8', labelBg: 'rgba(15, 23, 42, 0.92)', labelInk: '#e2e8f0', sign: '#e5e7eb' },
} as const;
export type PngTheme = keyof typeof THEMES;

export async function renderPng(root: MapNode, { scale = 2, theme = 'light' as PngTheme } = {}): Promise<{ blob: Blob; width: number; height: number }> {
  const c = THEMES[theme];
  await loadFonts(usesItalic(root));
  // на зображенні — уся карта, навіть згорнуті гілки
  const { items, edges, boxes, links, bounds } = layoutMap(root, { expandAll: true });
  const signH = root.signature ? 40 : 0; // підпис роботи — під картою
  const w = bounds.w + MARGIN * 2;
  const h = bounds.h + MARGIN * 2 + signH;
  const k = Math.min(scale, Math.sqrt(MAX_AREA / (w * h)));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * k);
  canvas.height = Math.ceil(h * k);
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas недоступний');
  g.scale(k, k);
  g.translate(MARGIN - bounds.x, MARGIN - bounds.y);
  g.fillStyle = c.bg;
  g.fillRect(bounds.x - MARGIN, bounds.y - MARGIN, w, h);

  for (const b of boxes) {
    g.beginPath();
    g.roundRect(b.x, b.y, b.w, b.h, 18);
    g.fillStyle = c.frame;
    g.fill();
    g.setLineDash([8, 6]);
    g.lineWidth = 2;
    g.strokeStyle = b.color;
    g.stroke();
    g.setLineDash([]);
  }

  g.lineCap = 'round';
  for (const e of edges) {
    const p = edgePath(e.from, e.to);
    const st = edgeStyle(e.to);
    g.strokeStyle = st.color;
    g.lineWidth = st.width;
    g.beginPath();
    g.moveTo(p.x1, p.y1);
    g.bezierCurveTo(p.c1x, p.c1y, p.c2x, p.c2y, p.x2, p.y2);
    g.stroke();
  }

  const labels: { text: string; x: number; y: number }[] = [];
  for (const l of links) {
    const p = linkPath(l.from, l.to, l.bend);
    g.strokeStyle = c.link;
    g.fillStyle = c.link;
    g.lineWidth = 2;
    g.setLineDash([7, 5]);
    g.beginPath();
    g.moveTo(p.x1, p.y1);
    g.quadraticCurveTo(p.cx, p.cy, p.x2, p.y2);
    g.stroke();
    g.setLineDash([]);
    // наконечники: за напрямком стрілки
    const head = (x: number, y: number, angle: number) => {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 12 * Math.cos(angle - 0.45), y - 12 * Math.sin(angle - 0.45));
      g.lineTo(x - 12 * Math.cos(angle + 0.45), y - 12 * Math.sin(angle + 0.45));
      g.closePath();
      g.fill();
    };
    if (l.dir !== 'back' && l.dir !== 'none') head(p.x2, p.y2, p.angle);
    if (l.dir === 'back' || l.dir === 'both') head(p.x1, p.y1, Math.atan2(p.y1 - p.cy, p.x1 - p.cx));
    if (l.label) labels.push({ text: l.label, x: p.lx, y: p.ly });
  }

  for (const it of items) {
    g.beginPath();
    g.roundRect(it.x, it.y, it.w, it.h, it.style.radius);
    g.fillStyle = nodeFill(it.node);
    g.fill();
    g.lineWidth = it.depth === 0 ? 2.5 : 1.5;
    g.strokeStyle = it.depth === 0 ? '#1f2937' : '#6b7280';
    g.stroke();

    g.fillStyle = '#111827';
    g.font = fontString(it.style);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const top = it.y + (it.h - it.lines.length * it.style.lineHeight) / 2;
    it.lines.forEach((line, i) => {
      const cx = it.x + it.w / 2;
      const cy = top + it.style.lineHeight * (i + 0.5);
      g.fillText(line, cx, cy);
      if (it.style.underline && line) {
        const half = g.measureText(line).width / 2;
        g.fillRect(cx - half, cy + it.style.size * 0.45, half * 2, Math.max(1, it.style.size / 14));
      }
    });
  }

  // підписи рамок — на верхній лінії рамки, зліва
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = `700 13px ${FONT_FAMILY}`;
  for (const b of boxes) {
    if (!b.label) continue;
    const tw = g.measureText(b.label).width;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.roundRect(b.x + 14, b.y - 10, tw + 16, 20, 6);
    g.fill();
    g.strokeStyle = b.color;
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = b.color;
    g.fillText(b.label, b.x + 22, b.y);
  }

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `400 14px ${FONT_FAMILY}`;
  for (const lb of labels) {
    const half = g.measureText(lb.text).width / 2 + 6;
    g.fillStyle = c.labelBg;
    g.beginPath();
    g.roundRect(lb.x - half, lb.y - 11, half * 2, 22, 6);
    g.fill();
    g.fillStyle = c.labelInk;
    g.fillText(lb.text, lb.x, lb.y);
  }

  if (root.signature) {
    // як у редакторі — зліва внизу, під картою
    g.font = `400 16px ${FONT_FAMILY}`;
    g.fillStyle = c.sign;
    g.textAlign = 'left';
    g.fillText(root.signature, bounds.x, bounds.y + bounds.h + MARGIN / 2 + signH / 2);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не вдалося створити PNG');
  return { blob, width: canvas.width, height: canvas.height };
}

export function fileName(root: MapNode): string {
  const base = root.text.trim().replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').slice(0, 60).trim();
  const sign = (root.signature ?? '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').trim().slice(0, 40);
  return (base || 'Карта знань') + (sign ? ' — ' + sign : '') + '.png';
}

interface SaveHandle { createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }
type SavePicker = (options: {
  suggestedName: string; types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<SaveHandle>;

/**
 * Зберегти PNG. Де браузер уміє (Chrome, Edge на комп'ютері) — у вікні «Зберегти як»
 * з вибором теки й назви; деінде — звичайне завантаження (місце обирають у налаштуваннях браузера).
 * false — користувач закрив вікно вибору, нічого не збережено.
 */
export async function downloadPng(root: MapNode, theme: PngTheme = 'light'): Promise<boolean> {
  const name = fileName(root);
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  let handle: SaveHandle | null = null;
  if (picker) {
    try {
      // вікно відкриваємо одразу, поки діє натискання кнопки, а малюємо потім
      handle = await picker.call(window, { suggestedName: name, types: [{ description: 'Зображення PNG', accept: { 'image/png': ['.png'] } }] });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return false;
      // вікно недоступне (напр., у вбудованому фреймі) — завантажимо звичайно
    }
  }
  const { blob } = await renderPng(root, { theme });
  if (handle) {
    const out = await handle.createWritable();
    await out.write(blob);
    await out.close();
    return true;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
