// PNG малюємо на canvas з моделі, а не знімком сторінки.

import { layoutMap, edgePath, edgeStyle, fontString, loadFonts, usesItalic } from './layout';
import { PALETTE, type MapNode } from './model';

const MARGIN = 40;
const MAX_AREA = 16_000_000; // більшого canvas iPhone і iPad не створять

export function nodeFill(node: MapNode): string {
  return node.color == null ? '#ffffff' : PALETTE[node.color].fill;
}

export async function renderPng(root: MapNode, { scale = 2 } = {}): Promise<{ blob: Blob; width: number; height: number }> {
  await loadFonts(usesItalic(root));
  // на зображенні — уся карта, навіть згорнуті гілки
  const { items, edges, bounds } = layoutMap(root, { expandAll: true });
  const w = bounds.w + MARGIN * 2;
  const h = bounds.h + MARGIN * 2;
  const k = Math.min(scale, Math.sqrt(MAX_AREA / (w * h)));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * k);
  canvas.height = Math.ceil(h * k);
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas недоступний');
  g.scale(k, k);
  g.translate(MARGIN - bounds.x, MARGIN - bounds.y);
  g.fillStyle = '#ffffff';
  g.fillRect(bounds.x - MARGIN, bounds.y - MARGIN, w, h);

  g.lineCap = 'round';
  for (const e of edges) {
    const p = edgePath(e.from, e.to);
    const st = edgeStyle(e.to);
    g.strokeStyle = st.color;
    g.lineWidth = st.width;
    g.beginPath();
    g.moveTo(p.x1, p.y1);
    g.bezierCurveTo(p.mx, p.y1, p.mx, p.y2, p.x2, p.y2);
    g.stroke();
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

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не вдалося створити PNG');
  return { blob, width: canvas.width, height: canvas.height };
}

export function fileName(root: MapNode): string {
  const base = root.text.trim().replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').slice(0, 60).trim();
  return (base || 'Карта знань') + '.png';
}

export async function downloadPng(root: MapNode): Promise<void> {
  const { blob } = await renderPng(root);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(root);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
