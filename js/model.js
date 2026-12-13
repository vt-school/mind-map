// Модель карти: дерево вузлів { id, text, color, children, side? }.
// color — номер кольору з палітри (0–7) або null (білий).
// side — лише в гілок першого рівня: 1 праворуч від центру, -1 ліворуч.

export const PALETTE = [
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
export function newId() {
  counter += 1;
  return 'n' + Date.now().toString(36) + counter.toString(36);
}

export function makeNode(text = '', color = null, children = []) {
  return { id: newId(), text, color, children };
}

export function createMap() {
  return makeNode('Тема', null, []);
}

export function cloneTree(node) {
  return JSON.parse(JSON.stringify(node));
}

export function walk(node, fn, parent = null, depth = 0) {
  fn(node, parent, depth);
  for (const child of node.children) walk(child, fn, node, depth + 1);
}

export function findNode(root, id) {
  let found = null;
  walk(root, (n) => { if (n.id === id) found = n; });
  return found;
}

export function findParent(root, id) {
  let found = null;
  walk(root, (n, p) => { if (n.id === id) found = p; });
  return found;
}

export function countNodes(root) {
  let n = 0;
  walk(root, () => { n += 1; });
  return n;
}

// Колір нового дочірнього вузла: від кореня — наступний колір палітри,
// глибше — колір батька.
function colorForChild(root, parent) {
  if (parent === root) return parent.children.length % PALETTE.length;
  return parent.color;
}

export function sideOf(root, index) {
  const child = root.children[index];
  if (child && (child.side === 1 || child.side === -1)) return child.side;
  return index % 2 === 0 ? 1 : -1; // старі карти без side — по черзі
}

export function addChild(root, parentId) {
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

export function addSibling(root, id) {
  const parent = findParent(root, id);
  if (!parent) return null; // у кореня сусідів немає
  const index = parent.children.findIndex((c) => c.id === id);
  const node = makeNode('', parent.children[index].color);
  if (parent === root) node.side = sideOf(root, index); // той самий бік, одразу під
  parent.children.splice(index + 1, 0, node);
  return node;
}

// Повертає id вузла, який варто виділити після видалення.
export function removeNode(root, id) {
  const parent = findParent(root, id);
  if (!parent) return null; // корінь не видаляємо
  const index = parent.children.findIndex((c) => c.id === id);
  parent.children.splice(index, 1);
  const next = parent.children[index] || parent.children[index - 1] || parent;
  return next.id;
}

export function setText(root, id, text) {
  const node = findNode(root, id);
  if (node) node.text = String(text).slice(0, MAX_TEXT);
}

// Колір змінюємо вузлу й усім його нащадкам: гілка лишається одного кольору.
export function setColor(root, id, color) {
  const node = findNode(root, id);
  if (!node) return;
  walk(node, (n) => { n.color = color; });
}

// Перевірка й очищення даних, що прийшли ззовні (посилання, localStorage).
export function sanitize(raw, depth = 0) {
  if (!raw || typeof raw !== 'object' || depth > 50) throw new Error('Некоректна карта');
  const color = Number.isInteger(raw.color) && raw.color >= 0 && raw.color < PALETTE.length ? raw.color : null;
  const children = Array.isArray(raw.children) ? raw.children.map((c) => sanitize(c, depth + 1)) : [];
  const node = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    text: String(raw.text ?? '').slice(0, MAX_TEXT),
    color,
    children,
  };
  if (depth === 1 && (raw.side === 1 || raw.side === -1)) node.side = raw.side;
  return node;
}
