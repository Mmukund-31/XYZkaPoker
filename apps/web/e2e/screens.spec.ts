import { type Browser, type Page, expect, test } from '@playwright/test';

/** Visual review helper: captures key screens at desktop and phone sizes. Run with SCREENS_DIR set. */
const dir = process.env.SCREENS_DIR;
test.skip(!dir, 'SCREENS_DIR not set');

const suffix = Math.random().toString(36).slice(2, 6);

async function player(browser: Browser, name: string, url: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1 });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.getByLabel('Display name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'I’ve saved it' }).click();
  return page;
}

async function act(pages: Page[], prefer: 'raise' | 'passive' = 'passive') {
  for (const p of pages) {
    const bar = p.getByTestId('action-buttons');
    if (await bar.isVisible().catch(() => false)) {
      if (prefer === 'raise' && (await bar.getByRole('button', { name: /^(Raise|Bet)$/ }).isEnabled())) {
        await bar.getByRole('button', { name: /^(Raise|Bet)$/ }).click();
        await p.getByTestId('bet-sizing').getByRole('button', { name: /^(Raise to|Bet)/ }).click();
      } else if ((await bar.getByRole('button', { name: 'Check', exact: true }).count()) > 0) {
        await bar.getByRole('button', { name: 'Check', exact: true }).click();
      } else {
        await bar.getByRole('button', { name: /^Call/ }).click();
      }
      await expect(bar).toBeHidden();
      return p;
    }
  }
  return null;
}

test('capture screens', async ({ browser }) => {
  const landing = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await landing.goto('/');
  await landing.waitForTimeout(800);
  await landing.screenshot({ path: `${dir}/01-landing.png` });

  const a = await player(browser, `Maya${suffix}`, '/');
  await a.waitForTimeout(500);
  await a.screenshot({ path: `${dir}/02-dashboard.png` });
  await a.getByRole('link', { name: /Create new game/ }).click();
  await a.getByRole('button', { name: 'Advanced settings' }).click();
  await a.waitForTimeout(400);
  await a.screenshot({ path: `${dir}/03-create.png`, fullPage: true });
  await a.getByRole('button', { name: 'Create room' }).click();
  const code = (await a.getByTestId('room-code').textContent())!.trim();

  const b = await player(browser, `Theo${suffix}`, `/room/${code}`);
  const c = await player(browser, `Priya${suffix}`, `/room/${code}`, { width: 390, height: 844 });
  const d = await player(browser, `Sam${suffix}`, `/room/${code}`);
  await b.getByTestId('ready-toggle').click();
  await c.getByTestId('ready-toggle').click();
  await a.waitForTimeout(500);
  await a.screenshot({ path: `${dir}/04-lobby.png` });
  await c.screenshot({ path: `${dir}/05-lobby-mobile.png` });
  await a.getByTestId('start-game').click();
  const pages = [a, b, c, d];
  for (const p of pages) await expect(p.getByTestId('my-cards').locator('[data-card]')).toHaveCount(2);

  // Get to the flop with a raise so there are bets on the table
  await act(pages, 'raise');
  for (let i = 0; i < 3; i++) await act(pages);
  await a.waitForTimeout(900);
  await a.screenshot({ path: `${dir}/06-table-desktop.png` });
  await c.screenshot({ path: `${dir}/07-table-mobile.png` });
  // Find whoever is to act and show the sizing panel
  for (const p of pages) {
    const bar = p.getByTestId('action-buttons');
    if (await bar.isVisible().catch(() => false)) {
      const btn = bar.getByRole('button', { name: /^(Raise|Bet)$/ });
      if (await btn.isEnabled()) {
        await btn.click();
        await p.waitForTimeout(300);
        await p.screenshot({ path: `${dir}/08-bet-sizing.png` });
        await p.getByRole('button', { name: 'Back' }).click();
      }
      break;
    }
  }
  // Play to hand end
  let guard = 0;
  while (!(await a.getByTestId('hand-result').isVisible().catch(() => false)) && guard++ < 60) {
    if (!(await act(pages))) await a.waitForTimeout(100);
  }
  await a.waitForTimeout(400);
  await a.screenshot({ path: `${dir}/09-showdown.png` });
  await c.screenshot({ path: `${dir}/10-showdown-mobile.png` });

  await a.getByTestId('table-menu').click();
  await a.waitForTimeout(200);
  await a.screenshot({ path: `${dir}/11-menu.png` });
  await a.getByTestId('menu-end-game').click();
  await a.waitForTimeout(300);
  await a.screenshot({ path: `${dir}/12-end-dialog.png` });
  await a.getByRole('button', { name: 'End now' }).or(a.getByTestId('confirm-end-game')).first().click();
  await expect(a.getByTestId('settlement-table')).toBeVisible({ timeout: 20_000 });
  await a.waitForTimeout(600);
  await a.screenshot({ path: `${dir}/13-settlement.png`, fullPage: true });
  await expect(c.getByTestId('settlement-table')).toBeVisible({ timeout: 20_000 });
  await c.waitForTimeout(600);
  await c.screenshot({ path: `${dir}/14-settlement-mobile.png`, fullPage: true });
});
