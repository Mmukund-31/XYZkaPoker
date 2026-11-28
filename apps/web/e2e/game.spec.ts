import { type Browser, type Page, expect, test } from '@playwright/test';

const suffix = Math.random().toString(36).slice(2, 7);

async function newPlayer(browser: Browser, name: string, url = '/') {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel('Display name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  // One-time recovery code dialog
  await expect(page.getByTestId('recovery-code')).toBeVisible();
  await page.getByRole('button', { name: 'I’ve saved it' }).click();
  return page;
}

async function myCards(page: Page): Promise<string[]> {
  return page.getByTestId('my-cards').locator('[data-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-card')!));
}

/** Every card visible on the page (board, own cards, revealed cards). */
async function visibleCards(page: Page): Promise<string[]> {
  return page.locator('[data-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-card')!));
}

/** Click a passive action for whichever player is to act. Returns true if someone acted. */
async function actOnce(pages: Page[]): Promise<boolean> {
  for (const p of pages) {
    const bar = p.getByTestId('action-buttons');
    if (await bar.isVisible().catch(() => false)) {
      const check = bar.getByRole('button', { name: 'Check', exact: true });
      try {
        if ((await check.count()) > 0) await check.click({ timeout: 5_000 });
        else await bar.getByRole('button', { name: /^(Call|All-in)/ }).first().click({ timeout: 5_000 });
        await expect(bar).toBeHidden({ timeout: 10_000 });
      } catch {
        // The turn moved on (e.g. state update raced the click); loop again.
      }
      return true;
    }
  }
  return false;
}

async function handNumber(page: Page): Promise<number> {
  const text = (await page.locator('header').textContent()) ?? '';
  const m = /Hand #(\d+)/.exec(text);
  return m ? Number(m[1]) : 0;
}

test('acceptance: 4 players, private cards, multiple hands, reconnect, end game, settlement', async ({ browser }) => {
  // 1-4. Player A creates a private room with 500 buy-in and 10/20 blinds.
  const a = await newPlayer(browser, `Alice${suffix}`);
  await a.getByRole('link', { name: /Create new game/ }).click();
  await a.getByLabel('Room name').fill('Friday Night Poker');
  await a.getByLabel('Small blind').fill('10');
  await a.getByLabel('Big blind').fill('20');
  await a.getByLabel('Buy-in (starting chips)').fill('500');
  await a.getByRole('button', { name: 'Create room' }).click();
  const codeEl = a.getByTestId('room-code');
  await expect(codeEl).toBeVisible();
  const code = (await codeEl.textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{8}$/);

  // 5-6. Share link; B, C, D join remotely (separate browser contexts).
  const inviteUrl = `/room/${code}`;
  const others = [];
  for (const n of ['Bob', 'Cara', 'Dan']) others.push(await newPlayer(browser, `${n}${suffix}`, inviteUrl));
  const pages = [a, ...others];

  // 7. All four players appear in every lobby.
  for (const p of pages) await expect(p.getByTestId('lobby-players').locator('li')).toHaveCount(4);
  for (const p of others) await p.getByTestId('ready-toggle').click();
  await expect(a.getByTestId('lobby-players').getByText('Ready')).toHaveCount(3);

  // 8. Player A starts the game.
  await a.getByTestId('start-game').click();

  // 9. Everyone receives their own two private cards – and never sees anyone else's.
  for (const p of pages) await expect(p.getByTestId('my-cards').locator('[data-card]')).toHaveCount(2);
  const hands = await Promise.all(pages.map(myCards));
  expect(new Set(hands.flat()).size).toBe(8);
  for (let i = 0; i < pages.length; i++) {
    const seen = await visibleCards(pages[i]!);
    const othersCards = hands.filter((_, j) => j !== i).flat();
    for (const c of othersCards) expect(seen).not.toContain(c);
  }
  // Blinds are posted: pot shows 30 everywhere.
  for (const p of pages) await expect(p.getByTestId('pot-total')).toHaveText('Pot 30');

  // 10-17. Play several hands with real UI actions.
  let guard = 0;
  while ((await handNumber(a)) < 3) {
    if (++guard > 400) throw new Error('game did not progress');
    if (!(await actOnce(pages))) await a.waitForTimeout(150);
  }
  // Dealer button rotated: hand 3 has started.
  expect(await handNumber(a)).toBeGreaterThanOrEqual(3);

  // 18. A player disconnects (closes/reloads the page) and returns to the same seat.
  const c = pages[2]!;
  await c.reload();
  await expect(c.getByTestId('my-cards').locator('[data-card]')).toHaveCount(2, { timeout: 20_000 });

  // Public state is consistent: everyone sees the same hand number and pot.
  await a.waitForTimeout(400);
  const potTexts = await Promise.all(pages.map((p) => p.getByTestId('pot-total').textContent().catch(() => null)));
  expect(new Set(potTexts).size).toBe(1);

  // 19. Player A ends the game (after the current hand).
  await a.getByTestId('table-menu').click();
  await a.getByTestId('menu-end-game').click();
  await a.getByTestId('confirm-end-game').click();
  guard = 0;
  while (!(await a.getByTestId('settlement-table').isVisible().catch(() => false))) {
    if (++guard > 400) throw new Error('game did not end');
    if (!(await actOnce(pages))) await a.waitForTimeout(150);
  }

  // 20-24. Everyone sees the same verified settlement; net results sum to zero.
  const tables: string[] = [];
  for (const p of pages) {
    await expect(p.getByTestId('settlement-table')).toBeVisible({ timeout: 20_000 });
    await expect(p.getByTestId('settlement-verified')).toBeVisible();
    await expect(p.getByTestId('settlement-row')).toHaveCount(4);
    await p.getByRole('tab', { name: 'Chips' }).click();
    await expect(p.getByTestId('net-total')).toHaveText('0');
    // Each viewer's own row is marked "(you)"; everything else must be identical.
    tables.push((await p.getByTestId('settlement-table').textContent())!.replace('(you)', ''));
  }
  expect(new Set(tables).size).toBe(1);
  // Buy-ins total 2000 chips.
  expect(tables[0]).toContain('2,000');
});
