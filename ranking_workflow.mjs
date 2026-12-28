import { chromium } from 'playwright';

export const STORAGE_PATHS = ['./storage_state.json', './storage_state2.json'];

export async function optionalText(locator) {
  if (!await locator.count()) return '';
  return locator.first().innerText({ timeout: 1000 }).catch(() => '');
}

export function cardPhase(metadata) {
  const text = String(metadata?.relativeTime || '').trim().toLowerCase();
  if (/^results$/.test(text)) return 'results';
  if (!text || text.includes('left')) return 'open';
  return 'closed';
}

export async function nextCard(frame, selector, phase, seen, readMetadata) {
  // Reacquire cards after every navigation: collecting results can reorder the lobby.
  const cards = frame.locator(selector);
  for (let index = 0; index < await cards.count(); index++) {
    const card = cards.nth(index);
    const metadata = await readMetadata(card);
    const calendar = await optionalText(card.locator('.calendar-flyer'));
    console.log(`  Card ${index + 1}: ${metadata.title} — ${metadata.relativeTime || '(no status)'} [${cardPhase(metadata)}]`);
    const key = JSON.stringify([metadata.title, calendar || metadata.relativeTime]);
    if (cardPhase(metadata) !== phase || seen.has(key)) continue;
    seen.add(key);
    return { card, metadata };
  }
  return null;
}

export async function enterLeaderboard(frame, { timeout = 90000 } = {}) {
  const deadline = Date.now() + timeout;
  let taps = 0;
  let selectedAllPlayers = false;
  while (Date.now() < deadline) {
    const continuation = frame.locator('.component-continue-label').first();
    if (await continuation.isVisible()) {
      if (++taps > 20) throw new Error('Result screen still requires continuation after 20 taps.');
      await continuation.click();
      await frame.waitForTimeout(750);
      continue;
    }
    // Event league summaries have no rank-list-item until All Players is selected.
    // Switch tabs independently of leaderboard visibility to avoid waiting forever.
    const allPlayers = frame.getByText(/^(all players|all arenas)$/i).first();
    if (!selectedAllPlayers && await allPlayers.isVisible()) {
      await allPlayers.click();
      selectedAllPlayers = true;
      await frame.waitForTimeout(1500);
      continue;
    }
    if (await frame.locator('.rank-list-item').first().isVisible()) {
      await frame.locator('.rank-list-item').first().waitFor({ state: 'visible', timeout: 15000 });
      return;
    }
    await frame.waitForTimeout(250);
  }
  throw new Error('Timed out waiting for result rewards and leaderboard.');
}

export async function openRankingSession(storageState) {
  console.log(`Opening account: ${storageState}`);
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ storageState });
    const page = await context.newPage();
    await page.goto('https://www.facebook.com/gaming/play/2211386328877300/', {
      waitUntil: 'domcontentloaded', timeout: 120000,
    });
    const notification = page.locator('div[role="alertdialog"][aria-label="推播通知要求"] button:has-text("關閉")');
    if (await notification.isVisible()) await notification.click();
    const outer = await page.waitForSelector('iframe#games_iframe_web', { timeout: 90000 });
    const bundle = await (await outer.contentFrame()).waitForSelector('iframe[name="game-bundle"]', { timeout: 90000 });
    const frame = await bundle.contentFrame();
    const loseRewards = frame.locator('.secondary-button', { hasText: 'Lose rewards' }).first();
    if (await loseRewards.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false))
      await loseRewards.click();
    await frame.waitForSelector('.cell-daily, .cell-event', { timeout: 90000 });
    console.log(`Lobby ready: ${storageState}`);
    return { browser, context, page, frame };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function runRankingPhases(sessions, daily, event, openSession = openRankingSession) {
  // Finish both kinds of old results for every account before collecting any rewards.
  for (const phase of ['closed', 'results']) {
    for (const entry of sessions) {
      const [storagePath] = entry;
      // Open the next account only after the current account's closed games finish.
      const session = entry[1] ||= await openSession(storagePath);
      for (const scrape of [daily, event]) {
        await session.page?.bringToFront();
        console.log(`Scraping ${storagePath}: ${phase} ${scrape === daily ? 'daily' : 'event'} games`);
        await scrape(storagePath, { session, phase });
      }
    }
  }
}
