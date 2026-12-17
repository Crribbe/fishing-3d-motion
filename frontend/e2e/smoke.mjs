import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Real-browser smoke test for Tide Harbor.
 *
 * It launches a local Chromium-based browser (Edge/Chrome), registers two accounts,
 * plays a catch with the mouse in one window, verifies the live feed, tide and chat in
 * the other, buys and equips an item, triggers a broken line with the keyboard, then
 * logs out and back in to check persisted profile data.
 *
 * Start the server first (`java -jar target/tide-harbor-0.1.0.jar`), then run:
 *   pnpm smoke            (from frontend/)
 * Optional env: GAME_URL, EDGE_PATH, SCREENSHOT_DIR, HEADED=1
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..', '..');
const baseUrl = (process.env.GAME_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const screenshotDir = path.resolve(process.env.SCREENSHOT_DIR || path.join(projectRoot, 'docs', 'screenshots'));
const browserCandidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => existsSync(candidate));
if (!executablePath) {
  throw new Error('No Edge/Chrome executable found. Set EDGE_PATH to a Chromium-based browser.');
}
await mkdir(screenshotDir, { recursive: true });

const suffix = Date.now().toString(36).slice(-5).toUpperCase();
const aliceName = `海风_${suffix}`;
const bobName = `灯塔_${suffix}`;
const password = 'TideSmoke!2026';
const browserErrors = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

function track(page, label) {
  page.on('pageerror', (error) => {
    browserErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      browserErrors.push(`[${label}] console.error: ${message.text()}`);
    }
  });
}

async function screenshot(page, name) {
  await page.screenshot({ path: path.join(screenshotDir, name), fullPage: false });
  console.log(`  · screenshot ${name}`);
}

async function waitForPageReady(page) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth-screen');
  await page.waitForFunction(() => Boolean(document.querySelector('canvas.scene-canvas')) || document.body.classList.contains('no-webgl'));
  await page.waitForTimeout(500);
}

async function registerAccount(page, username) {
  await page.locator('#tab-register').click();
  await page.locator('#auth-username').fill(username);
  await page.locator('#auth-password').fill(password);
  await page.locator('#auth-submit').click();
  await page.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
  await page.waitForFunction(() => {
    const lobby = document.querySelector('#lobby-view');
    return lobby && !lobby.classList.contains('is-hidden') && document.querySelectorAll('.spot-card').length === 3;
  });
  await page.waitForFunction(() => document.querySelectorAll('.pulse-number').length === 1);
  await page.waitForTimeout(450);
}

async function enterFirstRoom(page) {
  await page.locator('#spot-cards [data-action="enter-room"]').first().click();
  await page.waitForSelector('#room-view:not(.is-hidden)', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('#room-title')?.textContent?.includes('晨雾码头'));
  await page.waitForTimeout(350);
}

async function closeCatchModal(page) {
  const button = page.locator('.catch-modal .modal-actions [data-action="close-modal"]');
  await button.click();
  await page.waitForFunction(() => !document.querySelector('.catch-modal'));
}

async function attemptCatch(page, screenshotName = null) {
  await page.waitForFunction(() => {
    const button = document.querySelector('#action-button');
    return button && button.dataset.state === 'cast' && !button.disabled && !document.querySelector('.catch-modal');
  }, null, { timeout: 12_000 });
  await page.locator('#action-button').click({ force: true });
  await page.waitForFunction(() => {
    const button = document.querySelector('#action-button');
    return button?.dataset.state === 'bite' && !button.disabled;
  }, null, { timeout: 8000 });
  // The bite button pulses with a CSS transform. `force` dispatches the click at the
  // intended moment rather than waiting for Playwright's two-frame stability check.
  await page.locator('#action-button').click({ force: true });
  await page.waitForFunction(() => document.querySelector('#action-button')?.dataset.state === 'reel', null, { timeout: 5000 });
  await page.waitForSelector('#fight-panel:not(.is-hidden)');

  const box = await page.locator('#action-button').boundingBox();
  if (!box) {
    throw new Error('Action button is not visible while fighting');
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  let holding = false;
  const started = Date.now();
  try {
    while (Date.now() - started < 42_000) {
      const status = await page.evaluate(() => {
        const button = document.querySelector('#action-button');
        return {
          state: button?.dataset.state ?? '',
          tension: Number.parseFloat(document.querySelector('#tension-value')?.textContent ?? '100'),
          progress: Number.parseFloat(document.querySelector('#progress-value')?.textContent ?? '0'),
          catchModal: Boolean(document.querySelector('.catch-modal')),
        };
      });
      if (status.catchModal || status.state !== 'reel') {
        break;
      }
      if (!holding && status.tension <= 42) {
        await page.mouse.down();
        holding = true;
      } else if (holding && status.tension >= 74) {
        await page.mouse.up();
        holding = false;
      }
      await page.waitForTimeout(35);
    }
  } finally {
    if (holding) {
      await page.mouse.up();
    }
  }

  const caught = await page.locator('.catch-modal').count() > 0;
  if (!caught) {
    return null;
  }
  await page.waitForTimeout(380);
  const fishName = (await page.locator('.catch-modal .catch-name').innerText()).trim();
  const valueText = (await page.locator('.catch-modal .catch-stat-gold strong').innerText()).trim();
  if (screenshotName) {
    await screenshot(page, screenshotName);
  }
  return { fishName, valueText };
}

async function catchUntilSuccess(page, screenshotName = null) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await attemptCatch(page, screenshotName);
    if (result) {
      return result;
    }
    console.log(`  · the fish escaped on attempt ${attempt}; waiting for cooldown and retrying`);
    await page.waitForFunction(() => {
      const button = document.querySelector('#action-button');
      return button && button.dataset.state === 'cast' && !button.disabled;
    }, null, { timeout: 12_000 });
  }
  throw new Error('Could not complete a catch after three attempts');
}

function toInteger(text) {
  return Number.parseInt(text.replace(/[^0-9]/g, ''), 10);
}

async function main() {
  console.log(`Tide Harbor browser smoke → ${baseUrl}`);
  console.log(`Accounts: ${aliceName} / ${bobName}`);
  console.log(`Screenshots: ${screenshotDir}`);
  const browser = await chromium.launch({
    executablePath,
    headless: process.env.HEADED !== '1',
    args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
  });
  let aliceContext;
  let bobContext;
  try {
    aliceContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const alice = await aliceContext.newPage();
    track(alice, 'Alice');
    await waitForPageReady(alice);
    assert(await alice.locator('#auth-screen').isVisible(), 'auth screen is visible on first visit');
    assert(await alice.locator('canvas.scene-canvas').count() === 1, 'Three.js WebGL canvas is mounted');
    const webgl = await alice.evaluate(() => {
      const canvas = document.querySelector('canvas.scene-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      return gl ? { version: gl.getParameter(gl.VERSION), lost: gl.isContextLost(), width: canvas.width, height: canvas.height } : null;
    });
    assert(Boolean(webgl) && !webgl.lost && webgl.width > 1000, `WebGL works (${webgl?.version}) at ${webgl?.width}×${webgl?.height}`);
    await screenshot(alice, 'auth.png');
    await registerAccount(alice, aliceName);
    assert((await alice.locator('#stat-coins').innerText()).trim() === '60', 'new account starts with 60 coins');
    assert((await alice.locator('#stat-catches').innerText()).trim() === '0', 'new account starts with zero catches');
    await alice.reload({ waitUntil: 'domcontentloaded' });
    await alice.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
    await alice.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3);
    assert((await alice.locator('#stat-coins').innerText()).trim() === '60', 'a stored login token restores the game after a page reload');

    bobContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const bob = await bobContext.newPage();
    track(bob, 'Bob');
    await waitForPageReady(bob);
    await registerAccount(bob, bobName);
    await alice.waitForFunction(() => document.querySelector('.pulse-number')?.textContent?.trim() === '2', null, { timeout: 6000 });
    assert((await alice.locator('.lobby-aside').innerText()).includes('2 位渔夫'), 'lobby live count reaches two players');
    await screenshot(alice, 'lobby.png');

    await enterFirstRoom(alice);
    assert((await alice.locator('#room-title').innerText()).trim() === '晨雾码头', 'Alice enters Dawn Pier');
    await bob.locator('#spot-cards [data-action="enter-room"]').first().click();
    await bob.waitForSelector('#room-view:not(.is-hidden)', { timeout: 8000 });
    await alice.waitForFunction(() => document.querySelectorAll('.room-player-row').length === 2, null, { timeout: 6000 });
    await bob.waitForFunction(() => document.querySelectorAll('.room-player-row').length === 2, null, { timeout: 6000 });
    assert((await alice.locator('.room-player-row').allInnerTexts()).join('|').includes(bobName), 'Alice sees Bob join the same room');
    assert((await bob.locator('.tide-widget').innerText()).includes('共享潮汐能量'), 'room tide widget is shown');

    // ---- Chat over the real WebSocket -----------------------------------------
    await bob.locator('#sidebar-tab-chat').click();
    await bob.locator('#chat-input').fill('海风正好，一起等鱼咬钩！');
    await bob.locator('#chat-input').press('Enter');
    await alice.waitForSelector('#chat-unread-dot:not(.is-hidden)', { timeout: 5000 });
    await alice.locator('#sidebar-tab-chat').click();
    await alice.waitForFunction(() => [...document.querySelectorAll('.chat-item')].some((node) => node.textContent?.includes('海风正好')), null, { timeout: 5000 });
    assert((await alice.locator('.chat-thread').innerText()).includes(bobName), 'Alice receives Bob’s chat with the right author');
    // The production server rate-limits chat to one message every 700 ms; keep the
    // browser test honest by waiting out that window before sending the quick phrase.
    await bob.waitForTimeout(850);
    await bob.locator('[data-action="quick-chat"]').first().click();
    await alice.waitForFunction(() => document.querySelectorAll('.chat-item').length >= 2, null, { timeout: 5000 });
    assert((await alice.locator('.chat-thread').innerText()).includes('把鱼潮拉满'), 'quick phrase is delivered live');
    await alice.locator('#sidebar-tab-activity').click();
    await bob.locator('#sidebar-tab-activity').click();

    // ---- Alice catches her first fish with the on-screen controls -------------
    const firstCatch = await catchUntilSuccess(alice, 'catch.png');
    assert(Boolean(firstCatch), `Alice catches a fish (${firstCatch?.fishName}, ${firstCatch?.valueText})`);
    const firstCoinsText = (await alice.locator('.catch-modal .catch-stat-gold strong').innerText()).trim();
    const firstValue = toInteger(firstCoinsText);
    assert(firstValue > 0, 'catch dialog shows a positive coin reward');
    assert((await alice.locator('#stat-catches').innerText()).trim() === '1', 'header cumulative catch count updates to 1');
    await closeCatchModal(alice);

    await bob.waitForFunction((name) => [...document.querySelectorAll('.feed-item')].some((node) => node.textContent?.includes(name)), firstCatch.fishName, { timeout: 6000 });
    const firstFeed = (await bob.locator('.feed-item').first().innerText()).trim();
    assert(firstFeed.includes(aliceName) && !firstFeed.includes(bobName), 'room feed attributes the catch to the right player');
    assert((await bob.locator('.feed-item').first().innerText()).includes(aliceName), 'Bob receives Alice’s catch in the live feed');
    const firstTide = (await alice.locator('#tide-widget').innerText()).trim();
    assert((await alice.locator('#tide-widget.is-active').count()) > 0 || /[1-9]\d*\s*\/\s*\d+/.test(firstTide), 'Alice’s catch adds energy to the shared tide meter');

    // ---- Keep fishing until an upgrade is affordable and the room tide fills ---
    let coins = toInteger(await alice.locator('#stat-coins').innerText());
    let catches = 1;
    let moreAttempts = 0;
    while ((coins < 90 || (await alice.locator('#tide-widget.is-active').count()) === 0) && moreAttempts < 9) {
      moreAttempts += 1;
      const result = await catchUntilSuccess(alice);
      assert(Boolean(result), `extra catch #${moreAttempts} succeeds (${result?.fishName})`);
      await closeCatchModal(alice);
      catches += 1;
      coins = toInteger(await alice.locator('#stat-coins').innerText());
      const tideText = (await alice.locator('#tide-widget').innerText()).replace(/\s+/g, ' ').trim();
      console.log(`  · after ${catches} catches: ${coins} coins · tide: ${tideText}`);
    }
    assert(coins >= 90, 'Alice has enough coins to buy the 90-coin shrimp bait');
    assert((await alice.locator('#tide-widget.is-active').count()) > 0, 'Alice sees the shared golden tide activate once the room tide fills');
    assert((await alice.locator('#stat-catches').innerText()).trim() === String(catches), 'header catch count matches every successful landing');
    await alice.waitForSelector('#tide-widget.is-active', { timeout: 6000 });
    await bob.waitForFunction((expected) => document.querySelectorAll('.feed-item').length >= expected, catches, { timeout: 6000 });
    await bob.waitForSelector('#tide-widget.is-active', { timeout: 6000 });
    assert((await bob.locator('#tide-widget').innerText()).includes('黄金鱼潮'), 'the golden tide is broadcast live to the other player in the room');
    await alice.waitForTimeout(400);
    await screenshot(alice, 'room.png');

    // ---- Buy and equip through the tackle workshop ----------------------------
    await alice.locator('#btn-shop').click();
    await alice.waitForSelector('.shop-modal');
    await screenshot(alice, 'shop-rods.png');
    await alice.locator('.slot-tab[data-slot="BAIT"]').click();
    await alice.waitForSelector('[data-action="buy"][data-item-id="bait_shrimp"]', { timeout: 4000 });
    const coinsBeforeBuy = toInteger(await alice.locator('.shop-wallet').innerText());
    await alice.locator('[data-action="buy"][data-item-id="bait_shrimp"]').click();
    await alice.waitForSelector('[data-action="equip"][data-item-id="bait_shrimp"]', { timeout: 6000 });
    assert(toInteger(await alice.locator('.shop-wallet').innerText()) === coinsBeforeBuy - 90, 'buying the shrimp bait deducts exactly 90 coins');
    assert((await alice.locator('.shop-modal').innerText()).includes('已购入「鲜虾秘饵」') || (await alice.locator('.toast-root').innerText()).includes('鲜虾秘饵'), 'purchase confirmation is shown');
    await alice.locator('[data-action="equip"][data-item-id="bait_shrimp"]').click();
    await alice.waitForFunction(() => {
      const card = document.querySelector('.item-card.is-equipped');
      return card && card.textContent?.includes('鲜虾秘饵');
    }, null, { timeout: 6000 });
    assert((await alice.locator('.shop-summary').innerText()).includes('鲜虾秘饵'), 'equipped bait appears in the loadout summary');
    await alice.waitForTimeout(200);
    await screenshot(alice, 'shop.png');
    const coinsAfterPurchase = toInteger(await alice.locator('#stat-coins').innerText());
    assert(coinsAfterPurchase === coinsBeforeBuy - 90, 'top bar coins agree with the shop balance after equipping');
    await alice.locator('[aria-label="关闭渔具工坊"]').click();
    await alice.waitForFunction(() => !document.querySelector('.shop-modal'));

    // ---- Bob uses the keyboard and breaks his line by holding too long --------
    await bob.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    await bob.waitForFunction(() => {
      const button = document.querySelector('#action-button');
      return button && button.dataset.state === 'cast' && !button.disabled;
    }, null, { timeout: 12_000 });
    await bob.keyboard.press('Space');
    await bob.waitForFunction(() => document.querySelector('#action-button')?.dataset.state === 'bite', null, { timeout: 8000 });
    await bob.keyboard.press('Space');
    await bob.waitForFunction(() => document.querySelector('#action-button')?.dataset.state === 'reel', null, { timeout: 5000 });
    await bob.keyboard.down('Space');
    let bobCaughtWhileHolding = false;
    try {
      await bob.waitForFunction(() => document.querySelector('#action-button')?.dataset.state !== 'reel', null, { timeout: 20_000 });
      bobCaughtWhileHolding = (await bob.locator('.catch-modal').count()) > 0;
    } finally {
      await bob.keyboard.up('Space');
    }
    assert(!bobCaughtWhileHolding, 'continuous holding with starter gear cannot land the fish; releasing tension is required');
    await bob.waitForFunction(() => [...document.querySelectorAll('.toast-warn')].some((node) => node.textContent?.includes('断线')), null, { timeout: 4000 });
    assert((await bob.locator('.toast-warn').last().innerText()).includes('断线'), 'holding the reel too long breaks the line and explains why');
    assert((await bob.locator('#stat-catches').innerText()).trim() === '0', 'a broken line does not grant a catch or coins');

    // ---- Reload state through logout/login -------------------------------------
    const playTimeBeforeLogout = (await alice.locator('#stat-time').innerText()).trim();
    assert(playTimeBeforeLogout !== '00:00:00', `live play time has advanced (${playTimeBeforeLogout})`);
    await alice.locator('#btn-logout').click();
    await alice.waitForSelector('#auth-screen:not(.is-hidden)', { timeout: 5000 });
    await alice.waitForFunction(() => document.querySelector('#auth-submit-label')?.textContent?.includes('登录，去海边'));
    await alice.locator('#auth-username').fill(aliceName);
    await alice.locator('#auth-password').fill(password);
    await alice.locator('#auth-submit').click();
    await alice.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
    await alice.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3);
    await alice.waitForTimeout(350);
    assert(toInteger(await alice.locator('#stat-coins').innerText()) === coinsAfterPurchase, 'coins persist after logout and login');
    assert((await alice.locator('#stat-catches').innerText()).trim() === String(catches), 'catch total persists after logout and login');
    const playTimeAfterLogin = (await alice.locator('#stat-time').innerText()).trim();
    const secondsBefore = playTimeBeforeLogout.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
    const secondsAfter = playTimeAfterLogin.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
    assert(secondsAfter >= secondsBefore && secondsAfter > 0, `play time persists and does not reset (${playTimeBeforeLogout} → ${playTimeAfterLogin})`);
    assert((await alice.locator('.loadout-rows').innerText()).includes('鲜虾秘饵'), 'the equipped bait persists in the next session');
    await alice.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 5000 });
    await screenshot(alice, 'lobby-return.png');

    // ---- A mobile-sized viewport can log in, see the lobby and enter a room ----
    await alice.locator('#btn-logout').click();
    await alice.waitForSelector('#auth-screen:not(.is-hidden)', { timeout: 5000 });
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const mobile = await mobileContext.newPage();
    track(mobile, 'Mobile');
    await waitForPageReady(mobile);
    await mobile.screenshot({ path: path.join(screenshotDir, 'mobile-auth.png') });
    await mobile.locator('#auth-username').fill(aliceName);
    await mobile.locator('#auth-password').fill(password);
    await mobile.locator('#auth-submit').click();
    await mobile.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
    await mobile.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3);
    await mobile.waitForTimeout(400);
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `mobile lobby has no horizontal overflow (${overflow}px)`);
    await mobile.screenshot({ path: path.join(screenshotDir, 'mobile-lobby.png') });
    await mobile.locator('#spot-cards [data-action="enter-room"]').first().click();
    await mobile.waitForSelector('#room-view:not(.is-hidden)', { timeout: 8000 });
    await mobile.waitForTimeout(450);
    assert(await mobile.locator('#action-button').isVisible(), 'mobile room shows the primary fishing button');
    const mobileRoomOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(mobileRoomOverflow <= 1, `mobile room has no horizontal overflow (${mobileRoomOverflow}px)`);
    await mobile.screenshot({ path: path.join(screenshotDir, 'mobile-room.png') });
    await mobileContext.close();

    if (browserErrors.length > 0) {
      throw new Error(`Browser reported errors:\n${browserErrors.join('\n')}`);
    }
    console.log('\nALL BROWSER CHECKS PASSED');
    console.log(`Result: ${catches} catches, ${coinsAfterPurchase} coins, equipped bait persisted, play time ${playTimeBeforeLogout} → ${playTimeAfterLogin}.`);
  } finally {
    await aliceContext?.close().catch(() => {});
    await bobContext?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error('\nBROWSER SMOKE FAILED');
  console.error(error);
  if (browserErrors.length > 0) {
    console.error('Collected browser errors:\n' + browserErrors.join('\n'));
  }
  process.exitCode = 1;
});
