import { expect, test, type Page } from '@playwright/test';

const PREFS = 'mj-prefs-v1';
const withPrefs = (page: Page, prefs: object) =>
  page.addInitScript(([k, v]) => localStorage.setItem(k, v), [PREFS, JSON.stringify({ version: 1, ...prefs })] as const);
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test('first visit shows the welcome screen, and a returning reader goes straight to the paper', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'اعمل جورنالك مرة واحدة' })).toBeFocused();
  await noSideScroll(page);
  await page.getByRole('button', { name: 'اقرأ على طول بالاختيارات الافتراضية' }).click();
  await expect(page.getByRole('heading', { name: 'سياسة' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'أقسام العدد' })).toBeVisible();
  await expect(page.locator('.welcome')).toHaveCount(0);
});

test('choices: at least one topic, and 10 minutes means about 12 stories', async ({ page }) => {
  await page.goto('/');
  const topic = (name: string) => page.locator('label.chip', { hasText: name });
  for (const t of ['سياسة', 'رياضة', 'اقتصاد', 'فضاء', 'تكنولوجيا', 'ثقافة']) await topic(t).click();
  await expect(page.getByRole('checkbox', { name: 'سياسة' })).not.toBeChecked();
  await page.getByRole('button', { name: 'ابدأ القراءة' }).click();
  await expect(page.getByRole('alert')).toContainText('اختار موضوع واحد');
  await topic('رياضة').click();
  await topic('فضاء').click();
  await page.getByText('١٠ دقيقة').click();
  await page.getByRole('button', { name: 'ابدأ القراءة' }).click();
  await expect(page.locator('.desk')).toHaveCount(2);
  const stories = await page.locator('article.story').count();
  expect(stories).toBeGreaterThan(0);
  expect(stories).toBeLessThanOrEqual(12);
});

test('settings saved by the old reference page on this address are carried over', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('morning-paper-edition-v3', JSON.stringify({ selected: ['sport', 'tech'], view: 'sheet', layout: 'bands' })),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ملفّات الأقسام' })).toBeVisible();
  await expect(page.locator('.file-cover')).toHaveCount(2);
});

test('stream: every story links to its https source in a new tab, photos show credits', async ({ page }) => {
  await withPrefs(page, { template: 'stream', topics: null, minutes: 30 });
  await page.goto('/');
  const links = page.locator('a.read-action');
  await expect(links).toHaveCount(24);
  for (const link of await links.all()) {
    expect(await link.getAttribute('href')).toMatch(/^https:\/\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
  }
  const info = page.getByRole('button', { name: 'مصدر الصورة' }).first();
  await info.click();
  await expect(info).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('figcaption').first()).toContainText('الصورة:');
  await expect(page.getByRole('heading', { name: 'خلصت عدد النهارده' })).toBeAttached();
  await noSideScroll(page);
});

test('files: open a file, filter by place, and back returns to the same cover', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 30 });
  await page.goto('/');
  await noSideScroll(page);
  const open = page.getByRole('button', { name: 'افتح ملف سياسة' });
  await open.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await open.click();
  await expect(page.getByRole('heading', { name: 'ملف سياسة' })).toBeFocused();
  await page.getByRole('button', { name: 'مصر' }).click();
  await expect(page.getByRole('button', { name: 'مصر' })).toHaveAttribute('aria-pressed', 'true');
  const filtered = await page.locator('.file-story').count();
  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(6);
  await noSideScroll(page);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'ملفّات الأقسام' })).toBeVisible();
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(40);
});

test('focus: covers in order, back keeps the cover, and a clear end with no wrap-around', async ({ page }) => {
  await withPrefs(page, { template: 'focus', topics: null, minutes: 30 });
  await page.goto('/?s=sport');
  await expect(page.getByText('قسم ٢ من ٦')).toBeVisible();
  await page.getByRole('button', { name: 'كل أخبار رياضة' }).click();
  await expect(page.getByRole('heading', { name: 'كل أخبار رياضة' })).toBeFocused();
  await page.goBack();
  await expect(page.getByText('قسم ٢ من ٦')).toBeVisible();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'القسم التالي' }).click();
  await expect(page.getByRole('button', { name: 'القسم التالي' })).toHaveCount(0);
  await page.getByRole('button', { name: 'خلّصت العدد' }).click();
  await expect(page.getByRole('heading', { name: 'خلصت عدد النهارده' })).toBeFocused();
  await noSideScroll(page);
});

test('focus: the index opens as a dialog, Escape closes it, and a section can be picked', async ({ page }) => {
  await withPrefs(page, { template: 'focus', topics: null, minutes: 30 });
  await page.goto('/');
  await page.getByRole('button', { name: 'فهرس العدد' }).click();
  const dialog = page.getByRole('dialog', { name: 'فهرس العدد' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'فهرس العدد' }).click();
  await dialog.getByRole('button', { name: /ثقافة/ }).click();
  await expect(page.getByText('قسم ٦ من ٦')).toBeVisible();
});

test('keyboard: settings button and section chips are reachable in reading order', async ({ page }) => {
  await withPrefs(page, { template: 'stream', topics: null, minutes: 20 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'جورنال الصبح' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'تخصيص' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'الكل' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'سياسة' })).toHaveAttribute('aria-pressed', 'true');
});

test('reduced motion turns transitions off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withPrefs(page, { template: 'focus', topics: null, minutes: 30 });
  await page.goto('/');
  const duration = await page.locator('.focus-meter i').evaluate(el => getComputedStyle(el).transitionDuration);
  expect(duration).toBe('0s');
});

test('settings can be changed and cancelled', async ({ page }) => {
  await withPrefs(page, { template: 'stream', topics: null, minutes: 20 });
  await page.goto('/');
  await page.getByRole('button', { name: 'تخصيص' }).click();
  await expect(page.getByRole('heading', { name: 'تخصيص الجورنال' })).toBeFocused();
  await page.getByRole('button', { name: 'رجوع من غير تغيير' }).click();
  await expect(page.getByRole('navigation', { name: 'أقسام العدد' })).toBeVisible();
});
