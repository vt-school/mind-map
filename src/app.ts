import './app.css';
import {
  PALETTE, createMap, findNode, addChild, addSibling, removeNode,
  setText, setColor, setFormat, sanitize, countNodes, defaultBold, walk,
  toggleCollapsed, isInside, visibleAncestor, moveNode, shiftNode, offsetNode, hasOffsets, clearOffsets,
  addFree, toggleBoxed, frameMembers, frameForSelection, setFrame, setBoxLabel, setSignature, addLink, setLinkLabel, removeLink, setLinkDir, setLinkBend, canCollapse, MAX_LABEL, MAX_BOX_LABEL,
  type MapNode, type DropPosition, type Side, type LinkDir, type LinkBend,
} from './model';
import {
  layoutMap, edgePath, edgeStyle, linkPath, bendThrough, foldCenter, FOLD_R, loadFonts, fontsReady, usesItalic,
  type MapLayout, type LayoutItem,
} from './layout';
import {
  listMaps, loadMap, saveMap, deleteMap, newMapId, getCurrentId, setCurrentId, migrateLegacy, type MapInfo,
} from './storage';
import { History } from './history';
import { makeShareUrl, decodeMap, readHash, LONG_LINK } from './share';
import { downloadPng, nodeFill } from './png';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

function $<T extends Element = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Немає елемента #${id}`);
  return el as unknown as T;
}
const button = (id: string) => $<HTMLButtonElement>(id);

const stage = $('stage');
const svg = $<SVGSVGElement>('canvas');
const viewportG = $<SVGGElement>('viewport');
const edgesG = $<SVGGElement>('edges');
const nodesG = $<SVGGElement>('nodes');
const dropHintG = $<SVGGElement>('drop-hint');
const boxesG = $<SVGGElement>('boxes');
const linksG = $<SVGGElement>('links');
const linkLabelsG = $<SVGGElement>('link-labels');
const signatureBtn = button('signature');
const tools = $('node-tools');
const swatches = $('swatches');
const editor = $('editor');
const editorText = $<HTMLTextAreaElement>('editor-text');
const statusEl = $('status');

type View = MindMapView;

type Item = { kind: 'link'; from: string; to: string } | { kind: 'frame'; id: string };

interface State {
  mapId: string;
  root: MapNode;
  selected: string | null;
  editing: { id: string; original: string } | null;
  /** Режим стрілки: від якого вузла (чекаємо дотику до цілі). */
  linking: string | null;
  /** Вибір вузлів для рамки (вузол разом з усією своєю гілкою). */
  group: string[] | null;
  /** Вибрана стрілка чи рамка (тоді вузол не виділено). */
  item: Item | null;
  /** Підпис стрілки чи рамки редагується на місці. */
  labelEdit: boolean;
  view: View;
  layout: MapLayout;
}

const state: State = {
  mapId: newMapId(),
  root: createMap(),
  selected: null,
  editing: null,
  linking: null,
  group: null,
  item: null,
  labelEdit: false,
  view: { x: 0, y: 0, k: 1 },
  layout: { items: [], edges: [], boxes: [], links: [], bounds: { x: 0, y: 0, w: 0, h: 0 } },
};
const history = new History();

// ---------- збереження ----------

function save(): void {
  try {
    saveMap(state.mapId, state.root);
    setCurrentId(state.mapId);
    statusEl.textContent = 'Збережено на цьому пристрої';
    statusEl.classList.remove('error');
  } catch {
    statusEl.textContent = 'Не вдалося зберегти на пристрої';
    statusEl.classList.add('error');
  }
}

/** Щойно створена карта, у якій нічого не змінено, — її не варто лишати в списку. */
const isPristine = (root: MapNode): boolean =>
  root.children.length === 0 && root.text === createMap().text && root.color == null && !root.format && !root.signature;

/** Відкрити карту: своя історія «Скасувати», вид на всю карту. */
function openMap(id: string, root: MapNode): void {
  finishEdit(true);
  if (id !== state.mapId && isPristine(state.root)) deleteMap(state.mapId);
  state.mapId = id;
  state.root = root;
  state.selected = root.id;
  history.clear();
  save();
  render();
  fitView();
}

// ---------- зміни з історією ----------

const snapshot = (): string => JSON.stringify(state.root);

/** Зміна на копії: якщо нічого не змінилося (вузол уже там), історію не засмічуємо. */
function tryChange(mutate: (root: MapNode) => boolean): boolean {
  const before = snapshot();
  const copy = JSON.parse(before) as MapNode;
  if (!mutate(copy) || JSON.stringify(copy) === before) return false;
  change(() => { state.root = copy; });
  return true;
}

function change(mutate: () => void): void {
  history.record(snapshot());
  mutate();
  save();
  render();
}

function restore(json: string): void {
  state.root = sanitize(JSON.parse(json));
  if (!state.selected || !findNode(state.root, state.selected)) state.selected = state.root.id;
  save();
  render();
}

function undo(): void {
  finishEdit(true);
  const prev = history.undo(snapshot());
  if (prev) restore(prev);
}

function redo(): void {
  finishEdit(true);
  const next = history.redo(snapshot());
  if (next) restore(next);
}

// ---------- відображення ----------

function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function renderNode(it: LayoutItem, picked: Set<string>): SVGGElement {
  const selected = it.node.id === state.selected && !state.group && !state.item;
  const g = svgEl('g', {
    class: 'node' + (it.depth === 0 ? ' root' : '') + (selected ? ' selected' : '') + (picked.has(it.node.id) ? ' picked' : ''),
    id: 'node-' + it.node.id,
    'data-id': it.node.id,
    role: 'treeitem',
    'aria-level': it.depth + 1,
    'aria-selected': selected ? 'true' : 'false',
    'aria-label': it.node.text.trim() || 'Порожній вузол',
  });
  if (canCollapse(state.root, it.node)) g.setAttribute('aria-expanded', String(!it.hidden));
  g.append(svgEl('rect', { class: 'halo', x: it.x - 4, y: it.y - 4, width: it.w + 8, height: it.h + 8, rx: it.style.radius + 4 }));
  g.append(svgEl('rect', { class: 'box', x: it.x, y: it.y, width: it.w, height: it.h, rx: it.style.radius, fill: nodeFill(it.node) }));
  const empty = !it.node.text.trim();
  const text = svgEl('text', {
    'text-anchor': 'middle', 'font-size': it.style.size, 'font-weight': it.style.weight,
    'font-style': it.style.italic ? 'italic' : 'normal',
    'text-decoration': it.style.underline && !empty ? 'underline' : 'none',
    class: empty ? 'empty' : '',
  });
  const lines = empty ? ['…'] : it.lines;
  const top = it.y + (it.h - lines.length * it.style.lineHeight) / 2;
  lines.forEach((line, i) => {
    const t = svgEl('tspan', { x: it.x + it.w / 2, y: top + it.style.lineHeight * (i + 0.5), 'dominant-baseline': 'central' });
    t.textContent = line;
    text.append(t);
  });
  g.append(text);
  return g;
}

const nodeName = (node: MapNode) => node.text.trim() || 'Порожній вузол';

/** Кружечок біля вузла з дочірніми: у згорнутої гілки — скільки сховано, у виділеного — «−». */
function renderFold(it: LayoutItem): SVGGElement | null {
  if (!canCollapse(state.root, it.node)) return null;
  const selected = it.node.id === state.selected;
  if (!it.hidden && !selected) return null;
  const { x, y } = foldCenter(it);
  const what = it.depth === 0 ? 'усі гілки' : 'гілку';
  const label = it.hidden
    ? `Розгорнути ${what} «${nodeName(it.node)}» (${it.hidden} ${plural(it.hidden, 'вузол', 'вузли', 'вузлів')})`
    : `Згорнути ${what} «${nodeName(it.node)}»`;
  const g = svgEl('g', { class: 'fold', 'data-fold': it.node.id, role: 'button', 'aria-label': label });
  const title = svgEl('title');
  title.textContent = label;
  g.append(title);
  g.append(svgEl('circle', { class: 'fold-hit', cx: x, cy: y, r: FOLD_R + 9, fill: 'transparent' }));
  g.append(svgEl('circle', { cx: x, cy: y, r: FOLD_R, stroke: it.depth === 0 ? '#1f2937' : edgeStyle(it).color }));
  const t = svgEl('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
  t.textContent = it.hidden ? (it.hidden > 99 ? '99+' : String(it.hidden)) : '−';
  if (!it.hidden) t.setAttribute('font-size', '16');
  g.append(t);
  return g;
}

function linkName(fromId: string, toId: string): string {
  const a = findNode(state.root, fromId);
  const b = findNode(state.root, toId);
  return `Стрілка «${a ? nodeName(a) : ''}» → «${b ? nodeName(b) : ''}»`;
}

function frameName(id: string): string {
  const n = findNode(state.root, id);
  const members = frameMembers(state.root, id);
  const names = members.map((m) => `«${nodeName(m)}»`).join(', ');
  return (members.length > 1 ? `Рамка навколо ${names}` : `Рамка гілки ${names}`) + (n?.boxLabel ? ` (${n.boxLabel})` : '');
}

/** Вибрані для рамки вузли разом з усіма дочірніми — їх підсвічуємо. */
function pickedIds(): Set<string> {
  const out = new Set<string>();
  for (const id of state.group ?? []) {
    const n = findNode(state.root, id);
    if (n) walk(n, (c) => { out.add(c.id); });
  }
  return out;
}

// Рамки — під лініями; їхні підписи — у верхньому шарі разом з підписами стрілок.
const frameLabels: SVGGElement[] = [];
function renderFrames(): void {
  const shapes: SVGElement[] = [];
  frameLabels.length = 0;
  for (const b of state.layout.boxes) {
    const on = state.item?.kind === 'frame' && state.item.id === b.id;
    shapes.push(svgEl('rect', { class: 'frame' + (on ? ' selected' : ''), 'data-frame': b.id, x: b.x, y: b.y, width: b.w, height: b.h, rx: 18, stroke: b.color }));
    // лінію рамки можна торкнути — відкриється підпис рамки
    shapes.push(svgEl('rect', {
      class: 'frame-hit', 'data-frame-hit': b.id, x: b.x, y: b.y, width: b.w, height: b.h, rx: 18,
      role: 'button', 'aria-label': frameName(b.id),
    }));
    if (b.label) {
      const g = svgEl('g', { class: 'frame-label', 'data-frame-hit': b.id });
      g.append(svgEl('rect', { x: b.x + 14, y: b.y - 10, width: 20, height: 20, rx: 6, stroke: b.color }));
      const t = svgEl('text', { x: b.x + 22, y: b.y, 'dominant-baseline': 'central', fill: b.color });
      t.textContent = b.label;
      g.append(t);
      frameLabels.push(g);
    }
  }
  boxesG.replaceChildren(...shapes);
}

function renderLinks(): void {
  const lines: SVGElement[] = [];
  const labels: SVGElement[] = [];
  for (const l of state.layout.links) {
    const p = linkPath(l.from, l.to, l.bend);
    const key = l.fromId + '|' + l.toId;
    const name = linkName(l.fromId, l.toId) + (l.label ? ` (${l.label})` : '');
    const on = state.item?.kind === 'link' && state.item.from === l.fromId && state.item.to === l.toId;
    const line = svgEl('path', { class: 'link' + (on ? ' selected' : ''), 'data-link': key, d: p.d });
    // наконечники за напрямком: немає — до цілі; back — до початку; both — обидва; none — лінія
    if (l.dir !== 'back' && l.dir !== 'none') line.setAttribute('marker-end', 'url(#arrow-head)');
    if (l.dir === 'back' || l.dir === 'both') line.setAttribute('marker-start', 'url(#arrow-head)');
    lines.push(line);
    // широка невидима смуга — щоб у стрілку легко влучити пальцем
    const hit = svgEl('path', { class: 'link-hit' + (on ? ' selected' : ''), d: p.d, 'data-link': key, role: 'button', 'aria-label': name });
    lines.push(hit);
    // у вибраної стрілки — кружечок посередині: потягнути, щоб вигнути чи пересунути дугу
    if (on && !l.label) {
      const g = svgEl('g', { class: 'link-grip', 'data-link': key });
      g.append(svgEl('circle', { class: 'link-handle-hit', cx: p.lx, cy: p.ly, r: 18 }));
      g.append(svgEl('circle', { class: 'link-handle', cx: p.lx, cy: p.ly, r: 7 }));
      labels.push(g);
    }
    if (l.label) {
      const g = svgEl('g', { class: 'link-label' + (on ? ' selected' : ''), 'data-link': key });
      const w = Math.max(24, l.label.length * 7.6 + 14);
      g.append(svgEl('rect', { x: p.lx - w / 2, y: p.ly - 11, width: w, height: 22, rx: 6 }));
      const t = svgEl('text', { x: p.lx, y: p.ly, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      t.textContent = l.label;
      g.append(t);
      labels.push(g);
    }
  }
  linksG.replaceChildren(...lines);
  linkLabelsG.replaceChildren(...frameLabels, ...labels);
  for (const g of frameLabels) {
    const t = g.querySelector('text');
    const r = g.querySelector('rect');
    if (t && r) r.setAttribute('width', String(t.getComputedTextLength() + 16));
  }
  // підпис стрілки міряємо після появи: ширина тексту відома лише браузеру
  for (const g of labels) {
    const t = g.querySelector('text');
    const r = g.querySelector('rect');
    if (!t || !r) continue;
    const w = t.getComputedTextLength() + 14;
    if (w > 14) {
      r.setAttribute('x', String(Number(t.getAttribute('x')) - w / 2));
      r.setAttribute('width', String(w));
    }
  }
}

let loadingItalic = false;

function render(): void {
  const italic = usesItalic(state.root);
  if (italic && !loadingItalic && !fontsReady(true)) {
    // курсив зʼявився вперше — довантажуємо шрифт і перемальовуємо з точними розмірами
    loadingItalic = true;
    void loadFonts(true).then(() => { loadingItalic = false; render(); });
  }
  // виділений вузол сховався в згорнуту гілку — виділяємо найближчий видимий
  if (state.selected && findNode(state.root, state.selected)) state.selected = visibleAncestor(state.root, state.selected);
  if (state.item && !itemExists(state.item)) { state.item = null; state.labelEdit = false; }
  state.layout = layoutMap(state.root);
  const { items, edges } = state.layout;
  edgesG.replaceChildren(...edges.map((e) => {
    const { color, width } = edgeStyle(e.to);
    return svgEl('path', { class: 'edge', 'data-to': e.to.node.id, d: edgePath(e.from, e.to).d, stroke: color, 'stroke-width': width });
  }));
  const picked = pickedIds();
  nodesG.replaceChildren(...items.map((it) => renderNode(it, picked)), ...items.map(renderFold).filter((g) => g !== null));
  dropHintG.replaceChildren();
  renderFrames();
  renderLinks();
  svg.classList.toggle('linking', state.linking !== null);
  $('link-hint').hidden = state.linking === null;
  svg.classList.toggle('grouping', state.group !== null);
  $('group-bar').hidden = state.group === null;
  if (state.group) {
    const n = state.group.length;
    // на телефоні — лише лічильник, щоб смуга не закривала карту
    const hint = document.createElement('span');
    hint.className = 'wide-only';
    hint.textContent = ' — торкніться ще сусідніх або обведіть';
    $('group-count').replaceChildren(n ? `Вибрано ${n} ${plural(n, 'вузол', 'вузли', 'вузлів')}` : 'Торкніться вузлів', ...(n ? [hint] : []));
    button('group-frame').disabled = n === 0;
  }

  if (state.selected) svg.setAttribute('aria-activedescendant', 'node-' + state.selected);
  else svg.removeAttribute('aria-activedescendant');

  const moved = hasOffsets(state.root);
  button('auto-layout').hidden = !moved;
  button('undo').disabled = !history.canUndo;
  button('redo').disabled = !history.canRedo;
  applyView();
}

function itemOf(id: string): LayoutItem | null {
  return state.layout.items.find((it) => it.node.id === id) ?? null;
}

function applyView(): void {
  const { x, y, k } = state.view;
  viewportG.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
  $('zoom-level').textContent = Math.round(k * 100) + '%';
  placeSignature();
  placeTools();
  placeItemTools();
  if (isNarrow()) placeSignature(); // нижня панель могла зʼявитися чи зникнути
  placeEditor();
  placeLabelEditor();
}

/**
 * Підпис роботи — у лівому нижньому куті екрана; порожній — запрошення підписати.
 * Якщо там вузол, рамка чи підпис стрілки — піднімаємо підпис вище, на вільне місце.
 */
function placeSignature(): void {
  const sign = state.root.signature ?? '';
  signatureBtn.textContent = sign || '✎ Підписати роботу';
  signatureBtn.classList.toggle('empty', !sign);
  signatureBtn.setAttribute('aria-label', sign ? `Підпис роботи: ${sign}. Змінити` : 'Підписати роботу');
  // підпис стоїть у лівому нижньому куті й не рухається разом з картою
  const left = 16;
  const el = signEdit ? signatureInput : signatureBtn;
  const h = el.offsetHeight;
  const below = isNarrow()
    ? (!tools.hidden ? tools.offsetHeight : !itemTools.hidden ? itemTools.offsetHeight : 0)
    : statusEl.offsetHeight + 8; // над «Збережено на цьому пристрої»
  let top = stage.clientHeight - 16 - below - h;
  // на телефоні клавіатура закриває низ екрана — поле підпису піднімаємо нагору
  if (signEdit && isNarrow()) top = 8;
  el.style.left = left + 'px';
  el.style.top = Math.round(top) + 'px';
}

const isNarrow = (): boolean => window.matchMedia('(max-width: 700px)').matches;

// Дії з вузлом: на компʼютері — біля вузла, на телефоні — нижня панель (CSS).
function placeTools(): void {
  const node = state.selected && !state.editing && !state.linking && !state.group && !state.item && gesture?.type !== 'drag'
    ? findNode(state.root, state.selected) : null;
  tools.hidden = !node;
  const bar = node ? tools : state.item && !state.labelEdit ? itemTools : null;
  if (bar === itemTools) itemTools.hidden = false;
  stage.style.setProperty('--tools-h', bar && isNarrow() ? bar.offsetHeight + 'px' : '0px');
  if (!node) return;

  const isRoot = node === state.root;
  button('add-sibling').hidden = isRoot || Boolean(node.free);
  button('delete-node').disabled = isRoot;
  button('toggle-box').disabled = isRoot;
  button('toggle-box').setAttribute('aria-pressed', String(Boolean(node.boxed)));
  for (const sw of swatches.querySelectorAll<HTMLButtonElement>('.swatch')) {
    sw.setAttribute('aria-pressed', String(sw.dataset.color === 'white' ? node.color == null : Number(sw.dataset.color) === node.color));
  }
  const it = itemOf(node.id);
  const f = node.format ?? {};
  button('fmt-bold').setAttribute('aria-pressed', String(it ? it.style.weight === 700 : false));
  button('fmt-italic').setAttribute('aria-pressed', String(Boolean(f.italic)));
  button('fmt-underline').setAttribute('aria-pressed', String(Boolean(f.underline)));
  button('fmt-smaller').disabled = f.size === -1;
  button('fmt-bigger').disabled = f.size === 1;
  if (isNarrow() || !it) return;

  const { x, y, k } = state.view;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  const tw = tools.offsetWidth;
  const th = tools.offsetHeight;
  const clampLeft = (l: number) => Math.min(Math.max(8, l), sw - tw - 8);
  const clampTop = (t: number) => Math.min(Math.max(8, t), sh - th - 8);
  const nodeLeft = x + it.x * k;
  const nodeRight = x + (it.x + it.w) * k;
  const center = clampLeft((nodeLeft + nodeRight) / 2 - tw / 2);
  // зсув від гілок: праворуч від центру — панель тягнеться ліворуч, і навпаки
  const aside = clampLeft(it.side < 0 ? nodeLeft : nodeRight - tw);
  const below = y + (it.y + it.h) * k + 12;
  const above = y + it.y * k - th - 12;
  // Під вузлом або над ним — де панель не закриває інших вузлів.
  // перешкоди в екранних координатах: інші вузли, кружечок згортання цього вузла, підпис
  const obstacles = state.layout.items.filter((o) => o !== it)
    .map((o) => ({ l: x + o.x * k, t: y + o.y * k, r: x + (o.x + o.w) * k, b: y + (o.y + o.h) * k }));
  if (canCollapse(state.root, node)) {
    const f = foldCenter(it);
    const r = (FOLD_R + 4) * k;
    obstacles.push({ l: x + f.x * k - r, t: y + f.y * k - r, r: x + f.x * k + r, b: y + f.y * k + r });
  }
  const st = stage.getBoundingClientRect();
  for (const el of [signatureBtn, ...linkLabelsG.children]) {
    const sb = el.getBoundingClientRect();
    obstacles.push({ l: sb.left - st.left, t: sb.top - st.top, r: sb.right - st.left, b: sb.bottom - st.top });
  }
  const covered = (left: number, top: number) => obstacles.filter((o) =>
    o.l < left + tw && o.r > left && o.t < top + th && o.b > top).length;
  const fits = (top: number) => top >= 8 && top + th <= sh - 72;
  const candidates: [number, number][] = [[center, below], [center, above], [aside, below], [aside, above]];
  const fitting = candidates.filter(([, top]) => fits(top));
  // де закриває найменше (порівну — перший за порядком: під вузлом по центру)
  const best = fitting.map(([l, t]) => ({ l, t, n: covered(l, t) })).sort((a, b) => a.n - b.n)[0];
  const [left, top] = best ? [best.l, best.t] : [center, clampTop(below)];
  tools.style.left = Math.round(left) + 'px';
  tools.style.top = Math.round(top) + 'px';
}

// ---------- виділення й редагування ----------

function select(id: string | null): void {
  finishLabelEdit(true);
  state.item = null;
  state.selected = id;
  render();
}

function startEdit(id: string, initialText: string | null = null): void {
  const node = findNode(state.root, id);
  if (!node) return;
  state.selected = id;
  state.editing = { id, original: node.text };
  editorText.value = initialText ?? node.text;
  render();
  const it = itemOf(id);
  if (isNarrow() && it) {
    // клавіатура закриє низ екрана — піднімаємо вузол у верхню третину
    state.view.x = stage.clientWidth / 2 - (it.x + it.w / 2) * state.view.k;
    state.view.y = stage.clientHeight * 0.25 - (it.y + it.h / 2) * state.view.k;
    applyView();
  }
  editor.hidden = false;
  placeEditor();
  editorText.focus({ preventScroll: true });
  const end = editorText.value.length;
  editorText.setSelectionRange(initialText != null ? end : 0, end);
}

function placeEditor(): void {
  if (!state.editing) { editor.hidden = true; return; }
  const it = itemOf(state.editing.id);
  if (!it) return;
  const { x, y } = state.view;
  const k = Math.max(state.view.k, 0.8);
  editorText.style.fontSize = Math.round(it.style.size * k) + 'px';
  editorText.style.fontWeight = String(it.style.weight);
  editorText.style.background = nodeFill(it.node);
  editorText.classList.toggle('italic', it.style.italic);
  editorText.classList.toggle('underline', it.style.underline);
  const width = Math.max(180, Math.min(it.w * k + 40, stage.clientWidth - 120));
  editorText.style.width = width + 'px';
  editorText.style.height = 'auto';
  editorText.style.height = editorText.scrollHeight + 6 + 'px';
  const cx = x + (it.x + it.w / 2) * state.view.k;
  const cy = y + (it.y + it.h / 2) * state.view.k;
  const left = Math.min(Math.max(8, cx - width / 2), stage.clientWidth - width - 100);
  editor.style.left = Math.round(left) + 'px';
  editor.style.top = Math.round(Math.max(8, cy - editorText.offsetHeight / 2)) + 'px';
}

function finishEdit(commit = true): void {
  const ed = state.editing;
  if (!ed) return;
  state.editing = null;
  editor.hidden = true;
  const text = editorText.value.replace(/\s+$/, '');
  if (commit && text !== ed.original && findNode(state.root, ed.id)) {
    change(() => setText(state.root, ed.id, text));
  } else {
    render();
  }
  svg.focus({ preventScroll: true });
}

// ---------- дії ----------

function ensureVisible(id: string): void {
  const it = itemOf(id);
  if (!it) return;
  const { x, y, k } = state.view;
  const margin = 48;
  const bottomReserve = isNarrow() ? tools.offsetHeight + 16 : 80;
  const left = x + it.x * k;
  const right = x + (it.x + it.w) * k;
  const top = y + it.y * k;
  const bottom = y + (it.y + it.h) * k;
  let dx = 0;
  let dy = 0;
  if (left < margin) dx = margin - left;
  else if (right > stage.clientWidth - margin) dx = stage.clientWidth - margin - right;
  if (top < margin) dy = margin - top;
  else if (bottom > stage.clientHeight - bottomReserve) dy = stage.clientHeight - bottomReserve - bottom;
  if (dx || dy) {
    state.view.x += dx;
    state.view.y += dy;
    applyView();
  }
}

function addAndEdit(create: (id: string) => MapNode | null): void {
  const id = state.selected;
  if (!id) return;
  let created: MapNode | null = null;
  change(() => { created = create(id); });
  const node = created as MapNode | null;
  if (node) { ensureVisible(node.id); startEdit(node.id); }
}

function doAddChild(): void {
  addAndEdit((id) => addChild(state.root, id));
}

function doAddSibling(): void {
  if (state.selected === state.root.id) { doAddChild(); return; }
  addAndEdit((id) => addSibling(state.root, id));
}

function doDelete(): void {
  const id = state.selected;
  if (!id || id === state.root.id) return;
  change(() => { state.selected = removeNode(state.root, id); });
  toast('Вузол видалено. Повернути — «Скасувати».');
}

function doColor(color: number | null): void {
  const id = state.selected;
  const node = id ? findNode(state.root, id) : null;
  if (!id || !node || node.color === color) return;
  change(() => setColor(state.root, id, color));
}

type FormatAction = 'bold' | 'italic' | 'underline' | 'smaller' | 'bigger';

function doFormat(action: FormatAction): void {
  const id = state.selected;
  if (!id) return;
  // форматуємо під час набору (Ctrl+B…) — після зміни продовжуємо редагувати
  const editing = state.editing?.id === id ? editorText.value : null;
  finishEdit(true);
  const node = findNode(state.root, id);
  if (!node) return;
  let depth = 0;
  walk(state.root, (n, _p, d) => { if (n.id === id) depth = d; });
  const f = node.format ?? {};
  const size = f.size ?? 0;
  const bold = !(f.bold ?? defaultBold(depth));
  const patch = {
    // збігається з типовим для рівня — зберігаємо як «типово», щоб не роздувати посилання
    bold: { bold: bold === defaultBold(depth) ? undefined : bold },
    italic: { italic: !f.italic },
    underline: { underline: !f.underline },
    smaller: { size: Math.max(-1, size - 1) || undefined },
    bigger: { size: Math.min(1, size + 1) || undefined },
  }[action];
  change(() => setFormat(state.root, id, patch));
  if (editing !== null) startEdit(id, editing);
}

function doNewMap(): void {
  finishEdit(true);
  if (isPristine(state.root)) { fitView(); startEdit(state.root.id); return; }
  openMap(newMapId(), createMap());
  toast('Нова карта. Попередня — у «Мої карти».');
  startEdit(state.root.id);
}

function doToggleFold(id: string): void {
  const node = findNode(state.root, id);
  if (!node || !canCollapse(state.root, node)) return;
  finishEdit(true);
  // згортання не змінює змісту, але потрапляє в посилання — тож теж скасовується
  change(() => toggleCollapsed(state.root, id));
  state.selected = id;
  render();
}

// Кнопка «Рамка»: є рамка — відкриває підпис і «Прибрати»;
// немає — вибір вузлів для рамки, вибраний вузол уже в ній.
function doToggleBox(): void {
  const id = state.selected;
  if (!id || id === state.root.id) return;
  finishEdit(true);
  if (findNode(state.root, id)?.boxed) { selectItem({ kind: 'frame', id }); return; }
  startGroup([id]);
}

function startGroup(ids: string[]): void {
  finishEdit(true);
  state.linking = null;
  state.item = null;
  state.group = ids.filter((id) => id !== state.root.id);
  render();
}

function togglePicked(id: string): void {
  if (!state.group || id === state.root.id) return;
  const i = state.group.indexOf(id);
  if (i >= 0) state.group.splice(i, 1);
  else state.group.push(id);
  state.selected = id;
  render();
}

function cancelGroup(): void {
  if (state.group === null) return;
  state.group = null;
  render();
}

function finishGroup(): void {
  if (!state.group?.length) return;
  const frame = frameForSelection(state.root, state.group);
  if (!frame) {
    toast('Однією рамкою можна обвести лише сусідні вузли: дочірні одного вузла, біля центру — з одного боку.');
    return;
  }
  state.group = null;
  state.selected = frame.first;
  change(() => setFrame(state.root, frame.first, frame.span));
  selectItem({ kind: 'frame', id: frame.first });
  startLabelEdit();
}

// ---------- окремі вузли ----------

function freeSpot(at: Point): Point {
  // місце для нового вузла (≈ 160×44) з запасом; зайняте вузлом чи кружечком — шукаємо нижче
  const taken = state.layout.items.map((o) => ({ l: o.x, t: o.y, r: o.x + o.w, b: o.y + o.h }));
  for (const it of state.layout.items) {
    if (!canCollapse(state.root, it.node)) continue;
    const f = foldCenter(it);
    taken.push({ l: f.x - FOLD_R, t: f.y - FOLD_R, r: f.x + FOLD_R, b: f.y + FOLD_R });
  }
  for (const f of state.layout.boxes) taken.push({ l: f.x, t: f.y, r: f.x + f.w, b: f.y + f.h });
  const free = (p: Point) => !taken.some((o) => o.l < p.x + 80 + 24 && o.r > p.x - 80 - 24 && o.t < p.y + 22 + 24 && o.b > p.y - 22 - 24);
  for (let i = 0; i < 40; i += 1) {
    const p = { x: at.x, y: at.y + i * 30 };
    if (free(p)) return p;
  }
  return at;
}

function doAddFree(at?: Point): void {
  finishEdit(true);
  cancelLinking();
  const narrowBottom = isNarrow() ? 120 : 0;
  const target = at ?? freeSpot(toMap({ x: stage.clientWidth / 2, y: (stage.clientHeight - narrowBottom) / 2 }));
  let created: MapNode | null = null;
  change(() => { created = addFree(state.root, target); });
  const node = created as MapNode | null;
  if (node) { ensureVisible(node.id); startEdit(node.id); }
}

// ---------- стрілки ----------

function startLinking(): void {
  const id = state.selected;
  if (!id) return;
  finishEdit(true);
  state.item = null;
  state.linking = id;
  render();
}

function cancelLinking(): void {
  if (state.linking === null) return;
  state.linking = null;
  render();
}

function finishLinking(targetId: string): void {
  const from = state.linking;
  state.linking = null;
  if (!from || from === targetId) { render(); return; }
  if (tryChange((root) => addLink(root, from, targetId))) {
    selectItem({ kind: 'link', from, to: targetId });
    startLabelEdit();
  } else {
    render();
    toast('Така стрілка вже є');
  }
}

// ---------- вибрана стрілка чи рамка: меню й підпис на місці ----------

const itemTools = $('item-tools');
const labelEditor = $('label-editor');
const labelInput = $<HTMLInputElement>('label-input');

function itemExists(it: Item): boolean {
  if (it.kind === 'frame') return Boolean(findNode(state.root, it.id)?.boxed);
  return Boolean(findNode(state.root, it.from)?.links?.some((l) => l.to === it.to));
}

function sameItem(a: Item | null, b: Item): boolean {
  if (!a) return false;
  if (a.kind === 'frame' && b.kind === 'frame') return a.id === b.id;
  if (a.kind === 'link' && b.kind === 'link') return a.from === b.from && a.to === b.to;
  return false;
}

function selectItem(it: Item | null): void {
  finishEdit(true);
  finishLabelEdit(true);
  state.item = it;
  if (it) state.selected = null;
  render();
}

// дотик до стрілки чи рамки: перший — вибір і меню, повторний — підпис
function tapItem(it: Item): void {
  if (sameItem(state.item, it)) { startLabelEdit(); return; }
  selectItem(it);
}

function currentLabel(it: Item): string {
  if (it.kind === 'frame') return findNode(state.root, it.id)?.boxLabel ?? '';
  return findNode(state.root, it.from)?.links?.find((l) => l.to === it.to)?.label ?? '';
}

/** Точка підпису на екрані: у стрілки — середина, у рамки — лівий верхній кут. */
function itemAnchor(it: Item): Point | null {
  const { x, y, k } = state.view;
  if (it.kind === 'frame') {
    const b = state.layout.boxes.find((f) => f.id === it.id);
    return b ? { x: x + (b.x + 22) * k, y: y + b.y * k } : null;
  }
  const l = state.layout.links.find((o) => o.fromId === it.from && o.toId === it.to);
  if (!l) return null;
  const p = linkPath(l.from, l.to, l.bend);
  return { x: x + p.lx * k, y: y + p.ly * k };
}

function startLabelEdit(): void {
  const it = state.item;
  if (!it) return;
  finishEdit(true);
  state.labelEdit = true;
  const what = it.kind === 'frame' ? 'Підпис рамки' : 'Підпис стрілки';
  labelInput.value = currentLabel(it);
  labelInput.placeholder = what;
  labelInput.setAttribute('aria-label', what);
  labelInput.maxLength = it.kind === 'frame' ? MAX_BOX_LABEL : MAX_LABEL;
  labelEditor.hidden = false;
  render();
  labelInput.focus({ preventScroll: true });
  labelInput.select();
}

function placeLabelEditor(): void {
  const it = state.item;
  if (!state.labelEdit || !it) { labelEditor.hidden = true; return; }
  const at = itemAnchor(it);
  if (!at) return;
  labelEditor.hidden = false;
  const w = labelEditor.offsetWidth;
  const h = labelEditor.offsetHeight;
  // у рамки поле стоїть там, де підпис (зліва вгорі), у стрілки — по центру
  const left = it.kind === 'frame' ? at.x - 12 : at.x - w / 2;
  labelEditor.style.left = Math.round(Math.min(Math.max(8, left), stage.clientWidth - w - 8)) + 'px';
  labelEditor.style.top = Math.round(Math.min(Math.max(8, at.y - h / 2), stage.clientHeight - h - 8)) + 'px';
}

function finishLabelEdit(commit: boolean): void {
  if (!state.labelEdit) return;
  state.labelEdit = false;
  labelEditor.hidden = true;
  const it = state.item;
  const text = labelInput.value.replace(/\s+/g, ' ').trim();
  if (commit && it && itemExists(it) && text !== currentLabel(it)) {
    change(() => {
      if (it.kind === 'frame') setBoxLabel(state.root, it.id, text);
      else setLinkLabel(state.root, it.from, it.to, text);
    });
  } else {
    render();
  }
  svg.focus({ preventScroll: true });
}

labelInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); finishLabelEdit(true); }
  else if (e.key === 'Escape') { e.preventDefault(); finishLabelEdit(false); }
  e.stopPropagation();
});
labelInput.addEventListener('blur', () => { if (state.labelEdit) finishLabelEdit(true); });

function deleteItem(): void {
  const it = state.item;
  if (!it) return;
  finishLabelEdit(false);
  state.item = null;
  if (it.kind === 'frame') {
    change(() => toggleBoxed(state.root, it.id));
    toast('Рамку прибрано. Повернути — «Скасувати».');
  } else {
    change(() => removeLink(state.root, it.from, it.to));
    toast('Стрілку видалено. Повернути — «Скасувати».');
  }
}

function linkDir(it: Item): LinkDir | null {
  if (it.kind !== 'link') return null;
  return findNode(state.root, it.from)?.links?.find((l) => l.to === it.to)?.dir ?? null;
}

function setDir(dir: LinkDir | null): void {
  const it = state.item;
  if (it?.kind !== 'link' || linkDir(it) === dir) return;
  change(() => setLinkDir(state.root, it.from, it.to, dir));
}

for (const b of itemTools.querySelectorAll<HTMLButtonElement>('[data-dir]')) {
  b.addEventListener('click', () => setDir((b.dataset.dir || null) as LinkDir | null));
}

// Меню стрілки чи рамки: на компʼютері — під підписом, на телефоні — нижня панель.
function placeItemTools(): void {
  const it = state.item;
  itemTools.hidden = !it || state.labelEdit || gesture?.type === 'drag' || gesture?.type === 'bend';
  if (!it || itemTools.hidden) return;
  const isLink = it.kind === 'link';
  itemTools.setAttribute('aria-label', isLink ? 'Дії зі стрілкою' : 'Дії з рамкою');
  $('link-dirs').hidden = !isLink;
  button('link-unbend').hidden = !linkBend(it);
  const del = button('item-delete');
  del.setAttribute('aria-label', isLink ? 'Видалити стрілку' : 'Прибрати рамку');
  del.title = isLink ? 'Видалити стрілку (Delete)' : 'Прибрати рамку (Delete)';
  const cap = del.querySelector<HTMLElement>('.cap');
  if (cap) cap.textContent = isLink ? 'Видалити' : 'Прибрати';
  const dir = linkDir(it) ?? '';
  for (const b of itemTools.querySelectorAll<HTMLButtonElement>('[data-dir]')) {
    b.setAttribute('aria-pressed', String(b.dataset.dir === dir));
  }
  if (isNarrow()) { itemTools.style.left = ''; itemTools.style.top = ''; return; }
  const { x, y, k } = state.view;
  const tw = itemTools.offsetWidth;
  const th = itemTools.offsetHeight;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  // у стрілки — під підписом чи над ним; у рамки — над рамкою чи під нею (не всередині, де вузли)
  let cx: number; let above: number; let below: number;
  if (it.kind === 'frame') {
    const b = state.layout.boxes.find((f) => f.id === it.id);
    if (!b) return;
    cx = x + (b.x + b.w / 2) * k;
    above = y + b.y * k - th - 22;
    below = y + (b.y + b.h) * k + 12;
  } else {
    const at = itemAnchor(it);
    if (!at) return;
    cx = at.x;
    above = at.y - th - 20;
    below = at.y + 20;
  }
  const left = Math.min(Math.max(8, cx - tw / 2), sw - tw - 8);
  const nodes = state.layout.items.map((o) => ({ l: x + o.x * k, t: y + o.y * k, r: x + (o.x + o.w) * k, b: y + (o.y + o.h) * k }));
  const covered = (top: number) => nodes.filter((o) => o.l < left + tw && o.r > left && o.t < top + th && o.b > top).length;
  const fits = (top: number) => top >= 8 && top + th <= sh - 72;
  const best = [below, above].filter(fits).sort((a, c) => covered(a) - covered(c))[0];
  itemTools.style.left = Math.round(left) + 'px';
  itemTools.style.top = Math.round(best ?? Math.min(Math.max(8, below), sh - th - 8)) + 'px';
}

// ---------- підпис роботи ----------

// підпис вписується на місці: кнопка в кутку стає полем
const signatureInput = $<HTMLInputElement>('signature-input');
let signEdit = false;
let reopenShare = false;

function openSignature(): void {
  finishEdit(true);
  finishLabelEdit(true);
  signEdit = true;
  signatureInput.value = state.root.signature ?? '';
  signatureInput.hidden = false;
  signatureBtn.hidden = true;
  placeSignature();
  signatureInput.focus();
  signatureInput.select();
}

function finishSignature(commit: boolean): void {
  if (!signEdit) return;
  signEdit = false;
  signatureInput.hidden = true;
  signatureBtn.hidden = false;
  const before = state.root.signature ?? '';
  const after = signatureInput.value.replace(/\s+/g, ' ').trim();
  if (commit && after !== before) change(() => setSignature(state.root, after));
  else placeSignature();
  svg.focus({ preventScroll: true });
  // підписували з вікна «Поділитися» — повертаємося туди, вже з підписом
  if (reopenShare) { reopenShare = false; if (commit) setTimeout(() => void openShare(), 0); }
}

signatureInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); finishSignature(true); }
  else if (e.key === 'Escape') { e.preventDefault(); finishSignature(false); }
  e.stopPropagation();
});
signatureInput.addEventListener('blur', () => { if (signEdit) finishSignature(true); });

function doAutoLayout(): void {
  finishEdit(true);
  if (tryChange(clearOffsets)) toast('Вузли повернуто на автоматичні місця');
}

function doShift(delta: -1 | 1): void {
  const id = state.selected;
  if (!id || id === state.root.id) return;
  if (tryChange((root) => shiftNode(root, id, delta))) ensureVisible(id);
}

async function doPng(): Promise<void> {
  finishEdit(true);
  try {
    if (await downloadPng(state.root, document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')) toast('Зображення збережено');
  } catch (err) {
    console.error(err);
    toast('Не вдалося створити зображення');
  }
}

// ---------- масштаб і перетягування ----------

function zoomAt(factor: number, sx: number, sy: number): void {
  const v = state.view;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor));
  v.x = sx - (sx - v.x) * (k / v.k);
  v.y = sy - (sy - v.y) * (k / v.k);
  v.k = k;
  applyView();
}

/** Видима частина полотна без нижніх панелей (так само рахує «Показати всю карту»). */
function viewArea(): { w: number; h: number } {
  return { w: stage.clientWidth, h: stage.clientHeight - (isNarrow() ? 170 : 72) };
}

function viewCenter(): Point {
  const { w, h } = viewArea();
  return { x: w / 2, y: h / 2 };
}

function fitView(): void {
  const b = state.layout.bounds;
  const pad = 32;
  const { w: availW, h: availH } = viewArea();
  const k = Math.min(1.25, Math.max(MIN_ZOOM, Math.min((availW - pad * 2) / b.w, (availH - pad * 2) / b.h)));
  state.view = {
    k,
    x: availW / 2 - (b.x + b.w / 2) * k,
    y: availH / 2 - (b.y + b.h / 2) * k,
  };
  applyView();
}

interface Point { x: number; y: number }
interface DropTarget { id: string; position: DropPosition; side?: Side }
type Gesture =
  | {
    type: 'tap' | 'pan'; start: Point; last: Point; nodeId: string | null; foldId: string | null;
    linkKey: string | null; frameId: string | null; touch: boolean; multi: boolean;
  }
  | { type: 'drag'; start: Point; last: Point; nodeId: string; target: DropTarget | null }
  | { type: 'bend'; from: string; to: string; bend: LinkBend | null }
  | { type: 'pinch'; dist: number }
  | { type: 'pan-after-pinch' };

const pointers = new Map<number, Point>();
let gesture: Gesture | null = null;

function pointFromEvent(e: PointerEvent | WheelEvent): Point {
  const r = svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  // інакше після дотику браузер переведе фокус на полотно й закриє поле тексту
  e.preventDefault();
  svg.setPointerCapture(e.pointerId);
  const p = pointFromEvent(e);
  pointers.set(e.pointerId, p);
  clearTimeout(holdTimer);
  if (pointers.size === 1) {
    const target = e.target as Element;
    const foldId = target.closest<SVGGElement>('[data-fold]')?.dataset.fold ?? null;
    const linkKey = foldId ? null : target.closest<SVGElement>('[data-link]')?.dataset.link ?? null;
    const frameId = foldId || linkKey ? null : target.closest<SVGElement>('[data-frame-hit]')?.dataset.frameHit ?? null;
    const nodeId = foldId || linkKey || frameId ? null : target.closest<SVGGElement>('[data-id]')?.dataset.id ?? null;
    const touch = e.pointerType !== 'mouse';
    const multi = e.ctrlKey || e.metaKey || e.shiftKey;
    gesture = { type: 'tap', start: p, last: p, nodeId, foldId, linkKey, frameId, touch, multi };
    // на сенсорному екрані вузол перетягують, притримавши палець: звичайний рух — це прокрутка полотна
    if (touch && nodeId && nodeId !== state.root.id && !state.editing && !state.linking && !state.group) {
      holdTimer = window.setTimeout(() => {
        if (gesture?.type === 'tap' && gesture.nodeId === nodeId) {
          navigator.vibrate?.(15);
          startDrag(nodeId, gesture.start);
        }
      }, 400);
    }
  } else if (pointers.size === 2) {
    if (gesture?.type === 'drag') cancelDrag();
    if (gesture?.type === 'bend') finishBend(false);
    const [a, b] = [...pointers.values()];
    gesture = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
});

svg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  const p = pointFromEvent(e);
  pointers.set(e.pointerId, p);
  if (gesture.type === 'pinch') {
    if (pointers.size < 2) return;
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    zoomAt(dist / gesture.dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
    gesture.dist = dist;
    return;
  }
  if (gesture.type === 'pan-after-pinch') return;
  if (gesture.type === 'drag') { moveDrag(p); return; }
  if (gesture.type === 'bend') { moveBend(p); return; }
  if (gesture.type === 'tap' && Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > 6) {
    clearTimeout(holdTimer);
    const { nodeId } = gesture;
    // мишею вузол тягнеться одразу; корінь не рухається — тягнемо полотно
    if (!gesture.touch && nodeId && nodeId !== state.root.id && !state.editing && !state.linking && !state.group) {
      startDrag(nodeId, gesture.start);
      moveDrag(p);
      return;
    }
    // стрілку тягнуть за лінію: мишею — одразу, пальцем — вибрану (інакше це прокрутка полотна)
    const { linkKey } = gesture;
    if (linkKey && !state.linking && !state.group && !state.editing) {
      const [from, to] = linkKey.split('|');
      if (!gesture.touch || sameItem(state.item, { kind: 'link', from, to })) {
        startBend(from, to);
        moveBend(p);
        return;
      }
    }
    gesture.type = 'pan';
    svg.classList.add('panning');
  }
  if (gesture.type === 'pan') {
    state.view.x += p.x - gesture.last.x;
    state.view.y += p.y - gesture.last.y;
    applyView();
  }
  gesture.last = p;
});

function endPointer(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  clearTimeout(holdTimer);
  svg.classList.remove('panning');
  if (gesture?.type === 'drag') {
    if (e.type === 'pointerup') finishDrag(); else cancelDrag();
  } else if (gesture?.type === 'bend') {
    finishBend(e.type === 'pointerup');
  } else if (gesture?.type === 'tap' && e.type === 'pointerup') {
    if (gesture.foldId) doToggleFold(gesture.foldId);
    else if (state.group) {
      if (gesture.nodeId) togglePicked(gesture.nodeId);
      else if (!gesture.frameId && !gesture.linkKey) cancelGroup();
    } else if (gesture.multi && gesture.nodeId && gesture.nodeId !== state.root.id) {
      // Ctrl/Shift + клік — вибір кількох вузлів для рамки
      const first = state.selected && state.selected !== state.root.id && state.selected !== gesture.nodeId ? [state.selected] : [];
      startGroup([...first, gesture.nodeId]);
      state.selected = gesture.nodeId;
      render();
    } else if (gesture.linkKey && !state.linking) {
      const [from, to] = gesture.linkKey.split('|');
      tapItem({ kind: 'link', from, to });
    } else if (gesture.frameId && !state.linking) tapItem({ kind: 'frame', id: gesture.frameId });
    else onTap(gesture.nodeId, gesture.start);
  }
  if (pointers.size === 0) gesture = null;
  else if (gesture?.type === 'pinch') gesture = { type: 'pan-after-pinch' };
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);

// ---------- перетягування вузла ----------
// Кинути на вузол: верхня чверть — перед ним, нижня — після, середина — дочірнім.
// На центральний вузол — дочірнім, на той бік, де відпустили.

let holdTimer = 0;

function toMap(p: Point): Point {
  const { x, y, k } = state.view;
  return { x: (p.x - x) / k, y: (p.y - y) / k };
}

const nodeG = (id: string) => document.getElementById('node-' + id);

function startDrag(nodeId: string, start: Point): void {
  finishEdit(true);
  state.selected = nodeId;
  gesture = { type: 'drag', start, last: start, nodeId, target: null };
  svg.classList.add('dragging');
  nodeG(nodeId)?.classList.add('dragging');
  placeTools();
}

function dropTargetAt(p: Point, dragId: string): DropTarget | null {
  const m = toMap(p);
  const pad = 6;
  const it = state.layout.items.find((o) => m.x >= o.x - pad && m.x <= o.x + o.w + pad
    && m.y >= o.y - pad && m.y <= o.y + o.h + pad
    && !isInside(state.root, o.node.id, dragId));
  if (!it) return null;
  if (it.depth === 0) return { id: it.node.id, position: 'child', side: m.x < it.x + it.w / 2 ? -1 : 1 };
  if (it.free) return { id: it.node.id, position: 'child' };
  const rel = (m.y - it.y) / it.h;
  return { id: it.node.id, position: rel < 0.25 ? 'before' : rel > 0.75 ? 'after' : 'child' };
}

function moveDrag(p: Point): void {
  if (gesture?.type !== 'drag') return;
  const { k } = state.view;
  gesture.last = p;
  // разом із вузлом їде його гілка
  const dx = (p.x - gesture.start.x) / k;
  const dy = (p.y - gesture.start.y) / k;
  const shift = `translate(${dx} ${dy})`;
  const dragId = gesture.nodeId;
  const inside = (id: string) => isInside(state.root, id, dragId);
  const moved = (it: LayoutItem): LayoutItem => (inside(it.node.id) ? { ...it, x: it.x + dx, y: it.y + dy } : it);
  // лінія від батька тягнеться за вузлом
  const edge = state.layout.edges.find((e) => e.to.node.id === dragId);
  if (edge) edgesG.querySelector(`[data-to="${dragId}"]`)?.setAttribute('d', edgePath(edge.from, moved(edge.to)).d);
  // і стрілки, що починаються чи закінчуються в гілці
  for (const l of state.layout.links) {
    if (!inside(l.from.node.id) && !inside(l.to.node.id)) continue;
    const before = linkPath(l.from, l.to, l.bend);
    const after = linkPath(moved(l.from), moved(l.to), l.bend);
    for (const el of linksG.querySelectorAll(`[data-link="${l.fromId}|${l.toId}"]`)) el.setAttribute('d', after.d);
    linkLabelsG.querySelector(`[data-link="${l.fromId}|${l.toId}"]`)
      ?.setAttribute('transform', `translate(${after.lx - before.lx} ${after.ly - before.ly})`);
  }
  for (const it of state.layout.items) {
    if (!inside(it.node.id)) continue;
    nodeG(it.node.id)?.setAttribute('transform', shift);
    nodesG.querySelector(`[data-fold="${it.node.id}"]`)?.setAttribute('transform', shift);
    for (const el of svg.querySelectorAll(`[data-frame="${it.node.id}"], [data-frame-hit="${it.node.id}"]`)) el.setAttribute('transform', shift);
    if (it.node.id !== gesture.nodeId) edgesG.querySelector(`[data-to="${it.node.id}"]`)?.setAttribute('transform', shift);
  }
  const target = dropTargetAt(p, gesture.nodeId);
  gesture.target = target;
  nodesG.querySelector('.drop-child')?.classList.remove('drop-child');
  dropHintG.replaceChildren();
  if (!target) return;
  const it = itemOf(target.id);
  if (!it) return;
  if (target.position === 'child') {
    nodeG(target.id)?.classList.add('drop-child');
  } else {
    const ly = target.position === 'before' ? it.y - 9 : it.y + it.h + 9;
    dropHintG.append(svgEl('line', { class: 'drop-line', x1: it.x, y1: ly, x2: it.x + it.w, y2: ly }));
  }
}

function endDrag(): string | null {
  if (gesture?.type !== 'drag') return null;
  const id = gesture.nodeId;
  gesture = null;
  svg.classList.remove('dragging');
  return id;
}

function cancelDrag(): void {
  if (endDrag()) render();
}

function finishDrag(): void {
  if (gesture?.type !== 'drag') return;
  const { target, start, last } = gesture;
  const { k } = state.view;
  const id = endDrag();
  if (!id) return;
  // на інший вузол — перенести в гілку; на порожнє місце — просто пересунути
  const moved = target !== null
    ? tryChange((root) => moveNode(root, id, target.id, target.position, target.side))
    : tryChange((root) => offsetNode(root, id, (last.x - start.x) / k, (last.y - start.y) / k));
  if (!moved) { render(); return; }
  state.selected = id;
  render();
  ensureVisible(id);
}

// ---------- перетягування стрілки ----------
// Кінці лишаються на вузлах, а середина дуги йде за пальцем чи мишею.

function startBend(from: string, to: string): void {
  finishLabelEdit(true);
  const l = state.layout.links.find((o) => o.fromId === from && o.toId === to);
  if (!l) return;
  if (!sameItem(state.item, { kind: 'link', from, to })) { state.item = { kind: 'link', from, to }; state.selected = null; render(); }
  gesture = { type: 'bend', from, to, bend: l.bend };
  svg.classList.add('bending');
  placeItemTools();
}

function moveBend(p: Point): void {
  if (gesture?.type !== 'bend') return;
  const { from, to } = gesture;
  const l = state.layout.links.find((o) => o.fromId === from && o.toId === to);
  if (!l) return;
  const m = toMap(p);
  const bend = bendThrough(l.from, l.to, gesture.bend, m.x, m.y);
  gesture.bend = bend;
  const before = linkPath(l.from, l.to, l.bend);
  const after = linkPath(l.from, l.to, bend);
  const key = `${from}|${to}`;
  for (const el of linksG.querySelectorAll(`[data-link="${key}"]`)) el.setAttribute('d', after.d);
  linkLabelsG.querySelector(`[data-link="${key}"]`)
    ?.setAttribute('transform', `translate(${after.lx - before.lx} ${after.ly - before.ly})`);
}

function finishBend(commit: boolean): void {
  if (gesture?.type !== 'bend') return;
  const { from, to, bend } = gesture;
  gesture = null;
  svg.classList.remove('bending');
  if (!commit || !bend || !tryChange((root) => { setLinkBend(root, from, to, bend); return true; })) render();
}

function unbendItem(): void {
  const it = state.item;
  if (it?.kind !== 'link' || !linkBend(it)) return;
  change(() => setLinkBend(state.root, it.from, it.to, null));
}

function linkBend(it: Item): LinkBend | null {
  if (it.kind !== 'link') return null;
  return findNode(state.root, it.from)?.links?.find((l) => l.to === it.to)?.bend ?? null;
}

// Дотик до виділеного вузла — редагування; до іншого — виділення.
// Тож подвійний клік чи дотик теж відкриває редагування.
let lastEmptyTap = { time: 0, x: 0, y: 0 };

function onTap(nodeId: string | null, at: Point): void {
  if (state.linking) {
    if (nodeId) finishLinking(nodeId);
    else cancelLinking();
    return;
  }
  if (state.editing) { finishEdit(true); if (!nodeId) return; }
  if (!nodeId) {
    // подвійний дотик по порожньому місцю — окремий вузол тут
    const now = Date.now();
    if (now - lastEmptyTap.time < 450 && Math.hypot(at.x - lastEmptyTap.x, at.y - lastEmptyTap.y) < 30) {
      lastEmptyTap = { time: 0, x: 0, y: 0 };
      doAddFree(toMap(at));
      return;
    }
    lastEmptyTap = { time: now, ...at };
    select(null);
    return;
  }
  if (nodeId === state.selected) { startEdit(nodeId); return; }
  select(nodeId);
  svg.focus({ preventScroll: true });
}

svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
  if (e.ctrlKey || mouseWheel) {
    // колесо миші (і з Ctrl) — дрібні кроки, близько 10 % за клацання;
    // щипок на тачпаді приходить як Ctrl + малі дробові зсуви — йому потрібна більша чутливість
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
    const step = Math.max(-100, Math.min(100, px)) * (mouseWheel ? 0.001 : 0.01);
    // масштабуємо відносно середини видимої частини: карта лишається по центру
    const z = viewCenter();
    zoomAt(Math.exp(-step), z.x, z.y);
  } else {
    // двопальцеве гортання на тачпаді — рух полотна
    state.view.x -= e.deltaX;
    state.view.y -= e.deltaY;
    applyView();
  }
}, { passive: false });

// Safari на iPad шле власні жести масштабу — гасимо, щоб не збільшувалася вся сторінка.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault());
}

// ---------- клавіатура ----------

type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

function navigate(key: Arrow): void {
  const id = state.selected ?? state.root.id;
  const it = itemOf(id);
  if (!it) return;
  const items = state.layout.items;
  let target: LayoutItem | null | undefined = null;
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (it.depth === 0) target = items.find((x) => x.depth === 1 && x.side === dir && !x.free);
    else if (it.side === dir) target = items.find((x) => x.parentId === id);
    else if (it.parentId) target = itemOf(it.parentId);
  } else {
    // вгору/вниз — найближчий вузол того самого рівня й боку
    const dir = key === 'ArrowDown' ? 1 : -1;
    target = items
      .filter((x) => x.depth === it.depth && x.side === it.side && x !== it && (x.y - it.y) * dir > 0)
      .sort((a, b) => Math.abs(a.y - it.y) - Math.abs(b.y - it.y))[0];
  }
  if (target) { select(target.node.id); ensureVisible(target.node.id); }
}

const FORMAT_KEYS: Record<string, FormatAction | undefined> = {
  b: 'bold', i: 'italic', u: 'underline', и: 'bold', ш: 'italic', г: 'underline',
};

const NODE_KEYS = ['Tab', 'Enter', 'F2', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) return;

  // Ctrl+B / I / U — і на виділеному вузлі, і під час набору (форматується весь вузол).
  // На українській розкладці ті самі клавіші дають и, ш, г.
  const formatAction = mod && !e.altKey && !e.shiftKey ? FORMAT_KEYS[e.key.toLowerCase()] : undefined;
  if (formatAction && (e.target === svg || e.target === editorText)) {
    e.preventDefault();
    doFormat(formatAction);
    return;
  }

  if (e.target === editorText) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    else if (e.key === 'Tab') { e.preventDefault(); finishEdit(true); doAddChild(); }
    return;
  }
  if (mod && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && !e.altKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }

  if (state.linking && e.key === 'Escape') { e.preventDefault(); cancelLinking(); return; }
  if (state.group && e.key === 'Escape') { e.preventDefault(); cancelGroup(); return; }
  // Delete працює й тоді, коли фокус лишився на кнопці панелі (після кліку по ній), — аби не в полі для тексту
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
    || (e.target instanceof HTMLElement && e.target.isContentEditable);
  if ((e.key === 'Delete' || e.key === 'Backspace') && !mod && !e.altKey && !typing && e.target !== svg) {
    if (state.item) { e.preventDefault(); deleteItem(); return; }
    if (state.selected && !state.editing && !state.linking && !state.group) { e.preventDefault(); doDelete(); svg.focus({ preventScroll: true }); return; }
  }
  if (state.item && e.target === svg) {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteItem(); return; }
    if (e.key === 'Escape') { e.preventDefault(); selectItem(null); return; }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startLabelEdit(); return; }
  }
  if (state.group && e.key === 'Enter' && e.target === svg) { e.preventDefault(); finishGroup(); return; }
  if (e.target !== svg) return;
  if (!state.selected && NODE_KEYS.includes(e.key)) {
    if (e.key === 'Tab') return; // нічого не виділено — Tab веде далі сторінкою
    state.selected = state.root.id;
  }
  const selected = state.selected;
  switch (e.key) {
    case 'Tab': if (!e.shiftKey) { e.preventDefault(); doAddChild(); } return;
    case 'Enter': e.preventDefault(); doAddSibling(); return;
    case 'F2': e.preventDefault(); if (selected) startEdit(selected); return;
    case 'Delete':
    case 'Backspace': e.preventDefault(); doDelete(); return;
    case 'Escape': select(null); return;
    case ' ': e.preventDefault(); if (selected) doToggleFold(selected); return;
    case 'ArrowUp': case 'ArrowDown':
      // Alt+↑/↓ — переставити вузол серед сусідніх
      if (e.altKey && !mod) { e.preventDefault(); doShift(e.key === 'ArrowUp' ? -1 : 1); return; }
      e.preventDefault(); navigate(e.key); return;
    case 'ArrowLeft': case 'ArrowRight':
      e.preventDefault(); navigate(e.key); return;
    default:
      // друк літери на виділеному вузлі — одразу починаємо писати
      if (selected && e.key.length === 1 && !mod && !e.altKey) {
        e.preventDefault();
        startEdit(selected, e.key);
      }
  }
});

editorText.addEventListener('input', placeEditor);
editorText.addEventListener('blur', () => {
  // кнопка «Готово» сама завершить редагування
  setTimeout(() => { if (state.editing && document.activeElement !== editorText) finishEdit(true); }, 0);
});
button('editor-done').addEventListener('pointerdown', (e) => e.preventDefault());
button('editor-done').addEventListener('click', () => finishEdit(true));

// ---------- кнопки ----------

// Білий — без кольору (лінія гілки сіра).
{
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch white';
  b.dataset.color = 'white';
  b.setAttribute('aria-label', 'Білий');
  b.title = 'Білий';
  b.addEventListener('click', () => doColor(null));
  swatches.append(b);
}

PALETTE.forEach((c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.color = String(i);
  b.style.background = c.fill;
  b.setAttribute('aria-label', c.name);
  b.title = c.name;
  b.addEventListener('click', () => doColor(i));
  swatches.append(b);
});

const centerZoom = (factor: number) => () => { const z = viewCenter(); zoomAt(factor, z.x, z.y); };
const actions: Record<string, () => void> = {
  'add-child': doAddChild,
  'add-sibling': doAddSibling,
  'delete-node': doDelete,
  undo,
  redo,
  'new-map': doNewMap,
  'my-maps': () => openMaps(),
  'maps-new': () => { mapsDialog.close(); doNewMap(); },
  'save-png': () => void doPng(),
  share: () => void openShare(),
  fit: fitView,
  'auto-layout': doAutoLayout,
  'add-link': startLinking,
  'link-cancel': cancelLinking,
  'item-label': startLabelEdit,
  'item-delete': deleteItem,
  'link-unbend': unbendItem,
  'group-frame': finishGroup,
  'group-cancel': cancelGroup,
  'toggle-box': doToggleBox,
  'add-free': () => doAddFree(),
  signature: openSignature,
  // поле відкриваємо, коли вікно вже закрилося й повернуло фокус, — інакше воно одразу втратить фокус
  'share-sign': () => {
    shareDialog.close();
    requestAnimationFrame(() => setTimeout(() => { openSignature(); reopenShare = true; }, 0));
  },
  'zoom-in': centerZoom(1.2),
  'zoom-out': centerZoom(1 / 1.2),
  'fmt-bold': () => doFormat('bold'),
  'fmt-italic': () => doFormat('italic'),
  'fmt-underline': () => doFormat('underline'),
  'fmt-smaller': () => doFormat('smaller'),
  'fmt-bigger': () => doFormat('bigger'),
};
const mapsDialog = $<HTMLDialogElement>('maps-dialog');
for (const [id, fn] of Object.entries(actions)) button(id).addEventListener('click', fn);

const menu = $<HTMLDialogElement>('menu-dialog');
const menuActions: Record<string, () => void> = {
  share: actions.share, png: actions['save-png'], new: doNewMap, maps: () => openMaps(),
};
button('more').addEventListener('click', () => { finishEdit(true); menu.showModal(); });
menu.addEventListener('click', (e) => {
  if (e.target === menu) { menu.close(); return; }
  const btn = (e.target as Element).closest<HTMLElement>('[data-action]');
  if (!btn?.dataset.action) return;
  menu.close();
  menuActions[btn.dataset.action]?.();
});

for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-close]')) dlg.close(); });
  // подія close приходить уже після дії з меню: якщо та відкрила поле тексту, фокус не забираємо
  dlg.addEventListener('close', () => { if (!state.editing) svg.focus({ preventScroll: true }); });
}

// ---------- мої карти ----------

function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return one;
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return few;
  return many;
}

function when(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return 'сьогодні о ' + time;
  return d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' }) + ' о ' + time;
}

const mapsList = $('maps-list');

function iconButton(icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn plain';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = `<svg class="i" aria-hidden="true"><use href="#${icon}"/></svg>`;
  b.addEventListener('click', onClick);
  return b;
}

function renderMapsList(): void {
  const maps = listMaps();
  // поточна карта може бути ще не збережена (порожній старт)
  if (!maps.some((m) => m.id === state.mapId)) {
    maps.unshift({ id: state.mapId, title: state.root.text.trim() || 'Без назви', updated: Date.now(), nodes: countNodes(state.root) });
  }
  mapsList.replaceChildren(...maps.map((m: MapInfo) => {
    const li = document.createElement('li');
    const current = m.id === state.mapId;
    li.className = 'map-row' + (current ? ' current' : '');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'map-open';
    open.setAttribute('aria-label', `Відкрити карту «${m.title}»`);
    if (current) open.setAttribute('aria-current', 'true');
    const title = document.createElement('b');
    title.textContent = m.title;
    const info = document.createElement('small');
    info.textContent = `${current ? 'відкрита · ' : ''}${m.nodes} ${plural(m.nodes, 'вузол', 'вузли', 'вузлів')} · ${when(m.updated)}`;
    open.append(title, info);
    open.addEventListener('click', () => {
      mapsDialog.close();
      if (current) return;
      const root = loadMap(m.id);
      if (root) openMap(m.id, root);
      else toast('Цю карту не вдалося прочитати.');
    });
    const copy = iconButton('i-copy', `Копія карти «${m.title}»`, () => copyMap(m.id));
    const del = iconButton('i-trash', `Видалити карту «${m.title}»`, () => removeMap(m.id, m.title));
    li.append(open, copy, del);
    return li;
  }));
}

function openMaps(): void {
  finishEdit(true);
  renderMapsList();
  mapsDialog.showModal();
  mapsList.querySelector<HTMLElement>('.map-open')?.focus();
}

function copyMap(id: string): void {
  const root = id === state.mapId ? (JSON.parse(snapshot()) as MapNode) : loadMap(id);
  if (!root) return;
  const copy = sanitize(JSON.parse(JSON.stringify(root)));
  // нові id вузлів не потрібні: карти зберігаються окремо
  copy.text = (copy.text.trim() || 'Без назви') + ' (копія)';
  try {
    saveMap(newMapId(), copy);
    toast('Копію збережено');
  } catch {
    toast('Не вдалося зберегти: на пристрої немає місця');
  }
  renderMapsList();
}

function removeMap(id: string, title: string): void {
  if (!window.confirm(`Видалити карту «${title}»? Повернути її не вийде.`)) return;
  deleteMap(id);
  if (id === state.mapId) {
    const next = listMaps()[0];
    const root = next ? loadMap(next.id) : null;
    state.root = createMap(); // щоб openMap не плутав видалену карту з новою
    if (next && root) openMap(next.id, root);
    else openMap(newMapId(), createMap());
  }
  renderMapsList();
  toast('Карту видалено');
}

// ---------- поділитися посиланням ----------

const shareDialog = $<HTMLDialogElement>('share-dialog');
const shareInput = $<HTMLInputElement>('share-link');
const shareInfo = $('share-info');

async function openShare(): Promise<void> {
  finishEdit(true);
  const url = await makeShareUrl(state.root);
  shareInput.value = url;
  const len = url.length.toLocaleString('uk-UA');
  shareInfo.textContent = `Довжина посилання — ${len} символів.`;
  const long = url.length > LONG_LINK;
  $('share-warn').hidden = !long;
  $('share-warn-text').textContent = long
    ? `Карта велика: посилання має ${len} символів. Месенджер чи щоденник може його обрізати. Надійніше надіслати зображення.`
    : '';
  button('native-share').hidden = !('share' in navigator);
  $('share-sign-note').hidden = Boolean(state.root.signature);
  shareDialog.showModal();
  shareInput.focus();
  shareInput.select();
}

button('copy-link').addEventListener('click', async () => {
  let ok = false;
  try {
    await navigator.clipboard.writeText(shareInput.value);
    ok = true;
  } catch {
    shareInput.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
  }
  shareInfo.textContent = ok
    ? 'Скопійовано. Вставте посилання в повідомлення.'
    : 'Не вдалося скопіювати. Виділіть посилання й скопіюйте вручну.';
});

button('native-share').addEventListener('click', async () => {
  try {
    await navigator.share({ title: state.root.text || 'Карта знань', url: shareInput.value });
  } catch { /* користувач передумав */ }
});

button('share-png').addEventListener('click', () => { shareDialog.close(); void doPng(); });

// ---------- повідомлення ----------

let toastTimer = 0;
function toast(text: string): void {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- відкриття посилання ----------

async function importFromHash(): Promise<boolean> {
  const data = readHash();
  if (!data) return false;
  try {
    const root = await decodeMap(data);
    openMap(newMapId(), root);
    const n = countNodes(root);
    const who = root.signature ? `, підпис: ${root.signature}` : '';
    toast(`Відкрито карту з посилання (${n} ${plural(n, 'вузол', 'вузли', 'вузлів')}${who}). Ваші карти — у «Мої карти».`);
  } catch (err) {
    console.error(err);
    toast('Посилання пошкоджене: карту не вдалося відкрити.');
  }
  window.history.replaceState(null, '', location.pathname + location.search);
  return true;
}

window.addEventListener('hashchange', () => void importFromHash());

let resizeFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(applyView);
});

// ---------- тема ----------

const THEME_KEY = 'mind-map:theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/** Вибір користувача (кнопка) важливіший за налаштування системи. */
function applyTheme(): void {
  let theme: string | null = null;
  try { theme = localStorage.getItem(THEME_KEY); } catch { /* приватний режим */ }
  if (theme !== 'dark' && theme !== 'light') theme = darkQuery.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const dark = theme === 'dark';
  button('theme').setAttribute('aria-pressed', String(dark));
  button('theme').title = dark ? 'Темна тема (увімкнено)' : 'Темна тема';
}

button('theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, next); } catch { /* тема лише до перезавантаження */ }
  applyTheme();
});
darkQuery.addEventListener('change', applyTheme);
applyTheme();

// ---------- старт ----------

async function init(): Promise<void> {
  await loadFonts();
  migrateLegacy();
  const id = getCurrentId() ?? listMaps()[0]?.id;
  const saved = id ? loadMap(id) : null;
  if (id && saved) { state.mapId = id; state.root = saved; }
  state.selected = state.root.id;
  render();
  fitView();
  await importFromHash();
  document.documentElement.dataset.ready = 'true';
  // робота без інтернету: сайт кешує себе (sw.js генерує збирання)
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Без офлайну:', err));
  }
}

void init();

// Для тестів і рушія запису відео (тип — у global.d.ts).
window.mindMap = {
  get root() { return state.root; },
  get mapId() { return state.mapId; },
  get view() { return { ...state.view }; },
};
