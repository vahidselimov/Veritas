import { expect, test, type Page } from '@playwright/test';

// The flag is part of the build: NEXT_PUBLIC_3D=1 npm run build, then NEXT_PUBLIC_3D=1 npm run test:e2e
test.skip(process.env.NEXT_PUBLIC_3D !== '1', 'This build has no 3D scenes');

const canvas = (page: Page) => page.getByTestId('scene').locator('canvas');
const draws = (page: Page) => page.evaluate(() => (window as unknown as { draws: number }).draws);

/** Counts the draw calls, and lets a test machine without a graphics card draw the scene too. */
async function watchWebGL(page: Page) {
  await page.addInitScript(() => {
    const counter = window as unknown as { draws: number };
    counter.draws = 0;
    const getContext = HTMLCanvasElement.prototype.getContext as (type: string, options?: object) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: object) {
      return getContext.call(this, type, { ...options, failIfMajorPerformanceCaveat: false });
    } as typeof HTMLCanvasElement.prototype.getContext;
    const { drawElements, drawArrays } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      counter.draws++;
      drawElements.apply(this, args);
    };
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      counter.draws++;
      drawArrays.apply(this, args);
    };
  });
}

/** Resolves once no frame has been drawn for half a second. */
async function atRest(page: Page) {
  let last = -1;
  await expect
    .poll(async () => {
      const now = await draws(page);
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [500], timeout: 15_000 })
    .toBe(true);
}

test('the hero scene is decoration: the example page stays real text and nothing scrolls sideways', async ({ page }) => {
  await watchWebGL(page);
  for (const width of [1440, 768, 640]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(canvas(page)).toBeVisible();
    await expect(page.getByTestId('scene')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('figure')).toContainText('Multiversion Concurrency');
    const sideways = await page.evaluate(
      () => [...document.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)).length
    );
    expect(sideways, `${width}px`).toBe(0);
  }
});

test('the scene draws when the pointer moves, rests when it does not, and stops off screen', async ({ page }) => {
  await watchWebGL(page);
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto('/');
  await expect(canvas(page)).toBeVisible();
  await expect.poll(() => draws(page)).toBeGreaterThan(0);
  await atRest(page);

  const resting = await draws(page);
  await page.mouse.move(200, 200);
  await expect.poll(() => draws(page)).toBeGreaterThan(resting);
  await atRest(page);

  await page.getByTestId('start-tour').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-drawing]')).toHaveAttribute('data-drawing', 'false');
  const hidden = await draws(page);
  await page.mouse.move(900, 300);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await draws(page)).toBe(hidden);
});

test('a lost graphics context leaves the 2D page', async ({ page }) => {
  await watchWebGL(page);
  await page.goto('/');
  await expect(canvas(page)).toBeVisible();
  await canvas(page).evaluate((element: HTMLCanvasElement) => {
    element.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
  });
  await expect(page.getByTestId('scene')).toHaveCount(0);
  await expect(page.getByRole('figure')).toBeVisible();
});

for (const [name, options] of [
  ['a phone', { viewport: { width: 390, height: 844 } }],
  ['a reader who asked for less motion', { reducedMotion: 'reduce' }],
] as const) {
  test(`${name} never downloads three.js`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ ...options, baseURL });
    const page = await context.newPage();
    await watchWebGL(page);
    const scripts: Array<Promise<string>> = [];
    page.on('response', (res) => {
      if (res.url().includes('/_next/') && res.url().includes('.js')) scripts.push(res.text().catch(() => ''));
    });
    await page.goto('/');
    await expect(page.getByTestId('upload-audience')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => new Promise((done) => requestIdleCallback(done, { timeout: 3000 })));
    expect((await Promise.all(scripts)).some((code) => code.includes('WebGLRenderer'))).toBe(false);
    await expect(page.getByTestId('scene')).toHaveCount(0);
    await context.close();
  });
}
