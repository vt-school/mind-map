import { expect, type Page } from '@playwright/test';
import type { MapNode, TextFormat } from '../src/model';

export interface PlainNode { text: string; color: number | null; format?: TextFormat; children: PlainNode[] }

const plainDownloads = new WeakSet<Page>();

export async function openEditor(page: Page, url = '/') {
  // Chromium уміє вікно «Зберегти як»; у тестах чекаємо звичайне завантаження,
  // а саме вікно перевіряємо окремо, підмінивши його
  if (!plainDownloads.has(page)) {
    plainDownloads.add(page);
    await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  }
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
}

export const node = (page: Page, name: string) => page.getByRole('treeitem', { name, exact: true });
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

// Кнопки біля вузла додають вузол і одразу відкривають поле для тексту.
export async function typeText(page: Page, text: string) {
  const field = page.getByRole('textbox', { name: 'Текст вузла' });
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toBeHidden();
}

export async function addChild(page: Page, text: string) {
  await button(page, 'Додати дочірній вузол').click();
  await typeText(page, text);
}

export async function addSibling(page: Page, text: string) {
  await button(page, 'Додати сусідній вузол').click();
  await typeText(page, text);
}

// На телефоні частина дій — у меню «Ще».
export async function fromMenu(page: Page, isMobile: boolean, name: string) {
  if (isMobile) {
    await button(page, 'Ще').click();
    await page.getByRole('dialog', { name: 'Ще' }).getByRole('button', { name: new RegExp('^' + name) }).click();
  } else {
    await button(page, name).click();
  }
}

export const newMap = (page: Page, isMobile: boolean) => fromMenu(page, isMobile, 'Нова карта');

export async function openMyMaps(page: Page, isMobile: boolean) {
  await fromMenu(page, isMobile, 'Мої карти');
  const dialog = page.getByRole('dialog', { name: 'Мої карти' });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function fit(page: Page) {
  await button(page, 'Показати всю карту').click();
}

// Виділяє вузол (якщо ще не виділений).
export async function selectNode(page: Page, name: string) {
  const n = node(page, name);
  if ((await n.getAttribute('aria-selected')) !== 'true') {
    await fit(page);
    await n.click();
  }
  await expect(n).toHaveAttribute('aria-selected', 'true');
}

export async function renameNode(page: Page, from: string, to: string) {
  await selectNode(page, from);
  await node(page, from).click(); // дотик до виділеного вузла — редагування
  await typeText(page, to);
}

export const mapOf = (page: Page): Promise<PlainNode> => page.evaluate(() => {
  const strip = (n: MapNode): PlainNode => ({ text: n.text, color: n.color, format: n.format, children: n.children.map(strip) });
  return strip(window.mindMap.root);
});

// Невелика карта «Рослини»: 2 гілки, 3 листки.
export async function buildPlants(page: Page) {
  await renameNode(page, 'Тема', 'Рослини');
  await addChild(page, 'Будова');
  await addChild(page, 'корінь');
  await addSibling(page, 'листок');
  await selectNode(page, 'Рослини');
  await addChild(page, 'Значення');
  await addChild(page, 'кисень');
}
