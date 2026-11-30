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

test('radio: the dial changes station by key and drag, a program item plays, back returns', async ({ page }) => {
  await withPrefs(page, { template: 'radio', topics: null, minutes: 30 });
  await page.goto('/');
  const dial = page.getByRole('slider', { name: 'مؤشر الأقسام' });
  await expect(dial).toHaveAttribute('aria-valuetext', 'سياسة');
  await expect(page.locator('#r-h')).toHaveText('ستارمر يلتقي بايدن في أول أسبوع له بالحكومة');
  await noSideScroll(page);

  await dial.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(dial).toHaveAttribute('aria-valuetext', 'رياضة');
  await expect(dial).toBeFocused();
  await expect(page).toHaveURL(/station=sport&play=sport-1/);
  await page.keyboard.press('End');
  await expect(dial).toHaveAttribute('aria-valuetext', 'ثقافة');
  await expect(page.locator('.prog-end')).toContainText('دي آخر محطة');

  // Drag the scale one station to the right (towards the start, since stations run right to left).
  const box = (await dial.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(dial).not.toHaveAttribute('aria-valuetext', 'ثقافة');
  const afterDrag = await dial.getAttribute('aria-valuetext');

  await page.locator('.prog').nth(1).click();
  await expect(page.locator('.prog').nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#r-h')).toBeFocused();
  await expect(page).toHaveURL(/play=/);
  await page.goBack();
  await expect(page.locator('.prog').first()).toHaveAttribute('aria-current', 'true');
  await expect(dial).toHaveAttribute('aria-valuetext', afterDrag!);
  await page.goBack();
  await expect(dial).toHaveAttribute('aria-valuetext', 'ثقافة');

  await page.getByRole('button', { name: /ارجع لأول محطة/ }).click();
  await expect(dial).toHaveAttribute('aria-valuetext', 'سياسة');
});

test('radio: the source link and photo credits are safe and present', async ({ page }) => {
  await withPrefs(page, { template: 'radio', topics: null, minutes: 30 });
  await page.goto('/?station=politics');
  const link = page.locator('a.full-link');
  await expect(link).toHaveAttribute('href', /^https:\/\//);
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(page.locator('.cap')).toContainText('الصورة:');
  await page.goto('/?station=economy');
  await expect(page.locator('.testcard')).toBeVisible();
});

test('atlas: pins open a sheet of that place, Escape and back close it and return focus', async ({ page }) => {
  await withPrefs(page, { template: 'atlas', topics: null, minutes: 30 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'أطلس الصبح' })).toBeVisible();
  await noSideScroll(page);
  await expect(page.locator('.pin').first()).toBeVisible();

  const cairo = page.locator('.pin[data-place="cairo"], .pin.cluster', { hasText: 'القاهرة' }).first();
  if (await cairo.evaluate(el => el.classList.contains('cluster'))) {
    await cairo.click();
  }
  const pin = page.locator('.pin[data-place="cairo"]');
  await pin.click();
  const sheet = page.getByRole('dialog');
  await expect(page.locator('#a-sh-h')).toHaveText('القاهرة');
  await expect(page.locator('#a-sh-h')).toBeFocused();
  await expect(sheet.locator('article.st')).toHaveCount(2);
  await expect(sheet).toContainText('٣٠٫٠٤° ش');
  await expect(page).toHaveURL(/place=cairo/);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/place=/);
  await expect(pin).toBeFocused();

  await page.locator('#a-lead').click();
  await expect(page.locator('#a-sh-h')).toHaveText('لندن ← واشنطن');
  await page.goBack();
  await expect(page.locator('.sheet')).toHaveClass(/off/);
  await expect(page.locator('#a-lead')).toBeFocused();
});

test('atlas: stories with no confirmed place are listed, never guessed onto the map', async ({ page }) => {
  await withPrefs(page, { template: 'atlas', topics: null, minutes: 30 });
  await page.goto('/');
  await page.getByRole('button', { name: /بلا مكان مؤكد/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('article.st')).toHaveCount(8);
  await expect(sheet.locator('.nocoord').first()).toContainText('بلا إحداثيات');
  await expect(sheet).toContainText('فيدين');
  await page.getByRole('button', { name: 'الخريطة' }).click();
  await expect(page.locator('.sheet')).toHaveClass(/off/);
  // A deep link to an unknown place opens nothing.
  await page.goto('/?place=atlantis');
  await expect(page.locator('.sheet')).toHaveClass(/off/);
});

test('radio and atlas can be picked on the welcome screen', async ({ page }) => {
  await page.goto('/');
  await page.locator('label.choice', { hasText: 'أطلس الصبح' }).click();
  await page.getByRole('button', { name: 'ابدأ القراءة' }).click();
  await expect(page.getByRole('heading', { name: 'أطلس الصبح' })).toBeVisible();
  await page.locator('.a-settings').click();
  await page.locator('label.choice', { hasText: 'إذاعة الصبح' }).click();
  await page.getByRole('button', { name: 'احفظ' }).click();
  await expect(page.getByRole('slider', { name: 'مؤشر الأقسام' })).toBeVisible();
});

// Stage 5: corrections, stale editions and reading without a network.
const patchLatest = (page: Page, change: (edition: any) => void) =>
  page.route('**/api/editions/latest*', async route => {
    const res = await route.fetch();
    const edition = await res.json();
    change(edition);
    await route.fulfill({ response: res, json: edition });
  });

test('a corrected story shows a visible, dated correction note', async ({ page }) => {
  await withPrefs(page, { template: 'stream', topics: null, minutes: 30 });
  await patchLatest(page, e => {
    e.sections[0].stories[0].correction = { at: '2024-07-15T09:10:00Z', note: 'المصدر عدّل الخبر بعد النشر، فحدّثنا الملخص.' };
  });
  await page.goto('/');
  const note = page.getByRole('note').filter({ hasText: 'تصحيح' });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('المصدر عدّل الخبر بعد النشر');
  await expect(note.locator('time')).toHaveAttribute('datetime', '2024-07-15T09:10:00Z');
});

test('an edition from an earlier day says that today\'s is not ready yet; the archive does not', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ملفّات الأقسام' })).toBeVisible();
  await expect(page.getByText('عدد النهارده لسه ماجهزش')).toHaveCount(0);
  await patchLatest(page, e => {
    e.status = 'partial';
    e.date = '2026-01-01';
  });
  await page.reload();
  await expect(page.getByText('عدد النهارده لسه ماجهزش')).toBeVisible();
});

test('first visit without a network explains that the first open needs one', async ({ page }) => {
  await page.route('**/api/editions/latest*', route => route.abort('internetdisconnected'));
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('أول مرة تفتح الجورنال لازم يكون فيه نت');
  await expect(page.getByRole('button', { name: 'جرّب تاني' })).toBeVisible();
});

test.describe('with the service worker', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the last edition opens offline, with a note that it is the saved copy', async ({ page, context }) => {
    await withPrefs(page, { template: 'stream', topics: null, minutes: 30 });
    await page.goto('/');
    await expect(page.locator('a.read-action')).toHaveCount(24);
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The first load ran before the worker took over; one more online load stores the edition.
    await page.reload();
    await expect(page.locator('a.read-action')).toHaveCount(24);
    await expect.poll(() => page.evaluate(() => caches.has('mj-editions'))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('a.read-action')).toHaveCount(24);
    await expect(page.getByText('مفيش نت دلوقتي، فبنعرض لك النسخة المحفوظة')).toBeVisible();
    await noSideScroll(page);
    await context.setOffline(false);
  });
});

// Stage 6: the optional daily reminder. The browser's push parts are stubbed: no real push service is called.
const fakePush = (page: Page, permission: 'granted' | 'denied' | 'default' = 'granted') =>
  page.addInitScript(answer => {
    let state = 'default';
    Object.defineProperty(Notification, 'permission', { get: () => state });
    Notification.requestPermission = async () => (state = answer) as NotificationPermission;
    let sub: unknown = null;
    const fake = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-device',
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-device', keys: { p256dh: 'BP' + 'A'.repeat(85), auth: 'B'.repeat(22) } }),
      unsubscribe: async () => ((sub = null), true),
    };
    const reg = { pushManager: { getSubscription: async () => sub, subscribe: async () => (sub = fake) } };
    Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve(reg) });
    navigator.serviceWorker.getRegistration = async () => reg as unknown as ServiceWorkerRegistration;
  }, permission);

test('the first visit never asks about notifications', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'اعمل جورنالك مرة واحدة' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'تفكير الصبح' })).toHaveCount(0);
});

test('reminder: asks only on a press, saves the chosen time, and can be stopped', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
  await fakePush(page);
  await page.route('**/api/push/config', route => route.fulfill({ json: { publicKey: 'BP' + 'A'.repeat(85), defaultTime: '10:00' } }));
  const sent: { method: string; body: any; auth: string | null }[] = [];
  await page.route('**/api/push/subscriptions**', async route => {
    const r = route.request();
    sent.push({ method: r.method(), body: r.postDataJSON(), auth: r.headers()['authorization'] ?? null });
    if (r.method() === 'POST') return route.fulfill({ status: 201, json: { id: 'A'.repeat(22), manageKey: 'K'.repeat(43), time: r.postDataJSON().time, timezone: 'Africa/Cairo' } });
    return route.fulfill({ status: 204 });
  });
  await page.goto('/?settings=1');
  const panel = page.locator('section.notify');
  await expect(panel.getByRole('heading', { name: 'تفكير الصبح' })).toBeVisible();
  expect(await page.evaluate(() => Notification.permission)).toBe('default');
  await panel.getByLabel('المعاد').selectOption('10:30');
  await panel.getByRole('button', { name: 'فكّرني كل يوم' }).click();
  await expect(panel).toContainText('هنفكّرك كل يوم ١٠:٣٠ الصبح');
  expect(sent[0]).toMatchObject({ method: 'POST', body: { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-device', time: '10:30' } });
  expect(sent[0]!.body.keys.auth).toBe('B'.repeat(22));
  await noSideScroll(page);

  await panel.getByRole('button', { name: 'وقّف الإشعارات' }).click();
  await expect(panel).toContainText('وقّفنا الإشعارات');
  expect(sent.at(-1)).toMatchObject({ method: 'DELETE', auth: `Bearer ${'K'.repeat(43)}` });
  await expect(panel.getByRole('button', { name: 'فكّرني كل يوم' })).toBeVisible();
});

test('reminder refused in the browser: reading goes on, with a plain note', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
  await fakePush(page, 'denied');
  await page.route('**/api/push/config', route => route.fulfill({ json: { publicKey: 'BP' + 'A'.repeat(85) } }));
  await page.goto('/?settings=1');
  await page.getByRole('button', { name: 'فكّرني كل يوم' }).click();
  await expect(page.locator('section.notify')).toContainText('تقدر تقرا من غير إشعارات');
});

test('reminder when the server has no notification keys yet says so', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
  await fakePush(page, 'default'); // headless Chromium starts with notifications blocked
  await page.goto('/?settings=1');
  await expect(page.locator('section.notify')).toContainText('الإشعارات لسه مش متفعّلة على السيرفر');
});

test.describe('on an iPhone in Safari (not added to the home screen)', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' });
  test('the reminder explains how to add the app to the home screen first', async ({ page }) => {
    await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
    await page.goto('/?settings=1');
    const panel = page.locator('section.notify');
    await expect(panel).toContainText('إضافة إلى الشاشة الرئيسية');
    await expect(panel.getByRole('button', { name: 'فكّرني كل يوم' })).toHaveCount(0);
  });
});

test('the notification link opens that exact edition; an unknown one says so', async ({ page }) => {
  await withPrefs(page, { template: 'files', topics: null, minutes: 20 });
  await page.goto('/edition/eg-2024-07-15-archive');
  await expect(page.getByRole('heading', { name: 'ملفّات الأقسام' })).toBeVisible();
  await page.goto('/edition/eg-2099-01-01-r1');
  await expect(page.getByRole('alert')).toContainText('العدد ده مش موجود');
});
