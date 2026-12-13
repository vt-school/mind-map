import { test, expect } from '@playwright/test';
import {
  openEditor, node, button, typeText, addChild, fit, selectNode,
  renameNode, mapOf, buildPlants,
} from './helpers';

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test('нова карта: один вузол «Тема», у кореня немає «Сусіднього»', async ({ page }) => {
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await expect(node(page, 'Тема')).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Додати дочірній вузол')).toBeVisible();
  await expect(button(page, 'Додати сусідній вузол')).toBeHidden();
  await expect(button(page, 'Видалити вузол')).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Колір вузла' }).getByRole('button')).toHaveCount(8);
  await expect(button(page, 'Скасувати')).toBeDisabled();
});

test('будуємо карту кнопками: дочірні, сусідні, текст, колір', async ({ page }) => {
  await buildPlants(page);
  expect(await mapOf(page)).toEqual({
    text: 'Рослини', color: null, children: [
      { text: 'Будова', color: 0, children: [
        { text: 'корінь', color: 0, children: [] },
        { text: 'листок', color: 0, children: [] },
      ] },
      { text: 'Значення', color: 1, children: [
        { text: 'кисень', color: 1, children: [] },
      ] },
    ],
  });

  // колір змінюється у всієї гілки
  await selectNode(page, 'Будова');
  await button(page, 'Зелений').click();
  await expect(button(page, 'Зелений')).toHaveAttribute('aria-pressed', 'true');
  const map = await mapOf(page);
  expect(map.children[0].color).toBe(7);
  expect(map.children[0].children.map((c) => c.color)).toEqual([7, 7]);
});

test('гілки розходяться праворуч і ліворуч від центру', async ({ page }) => {
  await buildPlants(page);
  await fit(page);
  const box = async (name: string) => (await node(page, name).boundingBox())!;
  const root = await box('Рослини');
  const right = await box('Будова');
  const left = await box('Значення');
  expect(right.x).toBeGreaterThan(root.x + root.width);
  expect(left.x + left.width).toBeLessThan(root.x);
});

test('видалення, скасувати й повторити', async ({ page }) => {
  await buildPlants(page);
  await selectNode(page, 'Будова');
  await button(page, 'Видалити вузол').click();
  await expect(node(page, 'Будова')).toHaveCount(0);
  await expect(node(page, 'корінь')).toHaveCount(0);

  await button(page, 'Скасувати').click();
  await expect(node(page, 'Будова')).toHaveCount(1);
  await expect(node(page, 'корінь')).toHaveCount(1);

  await button(page, 'Повторити').click();
  await expect(node(page, 'Будова')).toHaveCount(0);
});

test('нова пуста гілка показує «…», текст можна дописати пізніше', async ({ page }) => {
  await button(page, 'Додати дочірній вузол').click();
  await page.getByRole('textbox', { name: 'Текст вузла' }).press('Escape');
  await expect(node(page, 'Порожній вузол')).toHaveCount(1);
  await renameNode(page, 'Порожній вузол', 'Готово');
  await expect(node(page, 'Готово')).toHaveCount(1);
});

test('автозбереження: після перезавантаження карта на місці', async ({ page }) => {
  await buildPlants(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await expect(node(page, 'кисень')).toHaveCount(1);
});

test('«Нова карта» замінює карту, «Скасувати» повертає попередню', async ({ page, isMobile }) => {
  await buildPlants(page);
  if (isMobile) {
    await button(page, 'Ще').click();
    await page.getByRole('dialog', { name: 'Ще' }).getByRole('button', { name: /Нова карта/ }).click();
  } else {
    await button(page, 'Нова карта').click();
  }
  await expect(page.getByRole('treeitem')).toHaveCount(1);
  await expect(node(page, 'Тема')).toHaveCount(1);
  await button(page, 'Скасувати').click();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
});

test('масштаб: «Показати всю карту» вміщує велику карту в екран', async ({ page }) => {
  await renameNode(page, 'Тема', 'Центр');
  for (let i = 1; i <= 12; i += 1) {
    await selectNode(page, 'Центр');
    await addChild(page, `Гілка ${i}`);
    await addChild(page, `Деталь ${i}`);
  }
  await fit(page);
  const stage = (await page.locator('#stage').boundingBox())!;
  for (const name of ['Гілка 1', 'Гілка 12', 'Деталь 11', 'Деталь 12']) {
    const b = (await node(page, name).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(stage.x);
    expect(b.y).toBeGreaterThanOrEqual(stage.y);
    expect(b.x + b.width).toBeLessThanOrEqual(stage.x + stage.width);
    expect(b.y + b.height).toBeLessThanOrEqual(stage.y + stage.height);
  }
});

test('перетягування полотна зсуває карту', async ({ page }) => {
  const before = (await node(page, 'Тема').boundingBox())!;
  const stage = (await page.locator('#stage').boundingBox())!;
  const sx = stage.x + 60;
  const sy = stage.y + 60;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 120, sy + 80, { steps: 5 });
  await page.mouse.up();
  const after = (await node(page, 'Тема').boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(120, 0);
  expect(after.y - before.y).toBeCloseTo(80, 0);
});

test('клавіатура: Tab, Enter, F2, стрілки, Delete', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні немає клавіатури');
  const canvas = page.getByRole('tree', { name: 'Карта знань' });
  await canvas.focus();
  await page.keyboard.press('F2');
  await typeText(page, 'Мова');
  await page.keyboard.press('Tab');
  await typeText(page, 'Іменник');
  await page.keyboard.press('Enter');
  await typeText(page, 'Дієслово');
  await expect(node(page, 'Дієслово')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(node(page, 'Іменник')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(node(page, 'Мова')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  await expect(node(page, 'Дієслово')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(node(page, 'Дієслово')).toHaveCount(1);
});

test('на телефоні дії з вузлом — нижня панель з підписами', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'лише телефон');
  const tools = page.getByRole('toolbar', { name: 'Дії з вузлом' });
  const vp = page.viewportSize()!;
  const box = (await tools.boundingBox())!;
  expect(box.y + box.height).toBeCloseTo(vp.height, 0);
  await expect(tools.getByText('Дочірній')).toBeVisible();
  await expect(button(page, 'Поділитися посиланням')).toBeHidden();
  await expect(button(page, 'Ще')).toBeVisible();

  // дотиком
  await node(page, 'Тема').tap();
  await expect(page.getByRole('textbox', { name: 'Текст вузла' })).toBeFocused();
  await typeText(page, 'Дотик');
  await button(page, 'Додати дочірній вузол').tap();
  await typeText(page, 'Гілка');
  await expect(node(page, 'Гілка')).toHaveCount(1);
});
