import { expect } from '@playwright/test';

export async function openEditor(page, url = '/') {
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
}

export const node = (page, name) => page.getByRole('treeitem', { name, exact: true });
export const button = (page, name) => page.getByRole('button', { name, exact: true });

// Кнопки біля вузла додають вузол і одразу відкривають поле для тексту.
export async function typeText(page, text) {
  const field = page.getByRole('textbox', { name: 'Текст вузла' });
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toBeHidden();
}

export async function addChild(page, text) {
  await button(page, 'Додати дочірній вузол').click();
  await typeText(page, text);
}

export async function addSibling(page, text) {
  await button(page, 'Додати сусідній вузол').click();
  await typeText(page, text);
}

export async function fit(page) {
  await button(page, 'Показати всю карту').click();
}

// Виділяє вузол (якщо ще не виділений).
export async function selectNode(page, name) {
  const n = node(page, name);
  if ((await n.getAttribute('aria-selected')) !== 'true') {
    await fit(page);
    await n.click();
  }
  await expect(n).toHaveAttribute('aria-selected', 'true');
}

export async function renameNode(page, from, to) {
  await selectNode(page, from);
  await node(page, from).click(); // дотик до виділеного вузла — редагування
  await typeText(page, to);
}

export const mapOf = (page) => page.evaluate(() => {
  const strip = (n) => ({ text: n.text, color: n.color, children: n.children.map(strip) });
  return strip(window.mindMap.root);
});

// Невелика карта «Рослини»: 2 гілки, 3 листки.
export async function buildPlants(page) {
  await renameNode(page, 'Тема', 'Рослини');
  await addChild(page, 'Будова');
  await addChild(page, 'корінь');
  await addSibling(page, 'листок');
  await selectNode(page, 'Рослини');
  await addChild(page, 'Значення');
  await addChild(page, 'кисень');
}
