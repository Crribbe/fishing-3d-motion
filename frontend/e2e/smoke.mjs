import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * V0.2 real-browser acceptance for Tide Harbor (first-person, single-player + async directory).
 *
 * It launches a local Chromium-based browser (Edge/Chrome) with real pointer lock:
 *  - Bob plays and catches one fish, then logs out (so Bob is an offline "other angler").
 *  - Alice sees Bob's username, game time and progress in the lobby / angler directory.
 *  - Alice enters the first-person view, moves the mouse to look around, verifies view angles.
 *  - Alice swings with a small mouse amplitude (rejected), then catches with a medium swing
 *    and compares it with a full-amplitude swing: larger swing => farther cast + higher rare bonus.
 *  - Alice buys/equips bait through the workshop and checks coins survive logout/login.
 *  - The script also confirms the old multiplayer room/tide/chat UI is gone and takes docs screenshots.
 *
 * Start the server first (`java -jar target/tide-harbor-0.1.0.jar`), then from frontend/:
 *   pnpm smoke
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

function normalize(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function toInteger(text) {
  return Number.parseInt(text.replace(/[^0-9]/g, ''), 10);
}

function clockSeconds(text) {
  return text.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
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
  await page.waitForFunction(() => Boolean(window.__tideHarbor));
  await page.waitForTimeout(450);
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
  await page.waitForFunction(() => window.__tideHarbor.getFishingState().anglersLoaded === true, null, { timeout: 6000 });
  await page.waitForTimeout(350);
}

async function loginAccount(page, username) {
  await page.locator('#auth-username').fill(username);
  await page.locator('#auth-password').fill(password);
  await page.locator('#auth-submit').click();
  await page.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
  await page.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3);
  await page.waitForFunction(() => window.__tideHarbor.getFishingState().anglersLoaded === true, null, { timeout: 6000 });
  await page.waitForTimeout(300);
}

async function debugState(page) {
  return page.evaluate(() => window.__tideHarbor.getFishingState());
}

async function waitPhase(page, phase, timeout = 8000) {
  await page.waitForFunction((expected) => window.__tideHarbor?.getFishingState().phase === expected, phase, { timeout });
}

async function waitIdleReady(page, timeout = 12_000) {
  await page.waitForFunction(() => {
    const value = window.__tideHarbor?.getFishingState();
    return value && value.spotId && value.phase === 'IDLE' && value.ready && (value.pointerLocked || value.compatMode);
  }, null, { timeout });
}

async function enterFirstSpot(page) {
  const trigger = page.locator('#spot-cards [data-action="enter-spot"]').first();
  const box = await trigger.boundingBox();
  if (!box) {
    throw new Error('Spot entry button has no bounding box');
  }
  const anchor = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await trigger.click();
  await page.waitForSelector('#spot-view:not(.is-hidden)', { timeout: 6000 });
  await page.waitForFunction(() => !document.querySelector('#spot-view').classList.contains('is-hidden'));
  await page.waitForFunction(() => window.__tideHarbor.getFishingState().spotId === 'dawn_pier');
  // Clicking the lobby card is a user gesture: the game auto-locks the pointer, or
  // falls back to compat mode when Pointer Lock is denied by the environment.
  await page.waitForFunction(() => {
    const value = window.__tideHarbor?.getFishingState();
    return value && value.spotId === 'dawn_pier' && (value.pointerLocked || value.compatMode);
  }, null, { timeout: 5000 });
  await page.waitForTimeout(300);
  return anchor;
}

async function lockPointer(page, viaOverlay = false) {
  const button = page.locator('#btn-lock-pointer');
  await button.waitFor({ state: 'visible', timeout: 5000 });
  const box = await button.boundingBox();
  if (!box) {
    throw new Error('Pointer-lock button has no bounding box');
  }
  let anchor = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (viaOverlay) {
    // Exercise the whole pointer-capture surface, not only its primary button.
    const overlay = page.locator('#pointer-capture');
    const overlayBox = await overlay.boundingBox();
    const offset = { x: 36, y: Math.round((overlayBox?.height ?? 800) * 0.55) };
    anchor = { x: (overlayBox?.x ?? 0) + offset.x, y: (overlayBox?.y ?? 0) + offset.y };
    await overlay.click({ position: offset });
  } else {
    await button.click();
  }
  await page.waitForFunction(() => Boolean(document.pointerLockElement), null, { timeout: 5000 });
  await page.waitForFunction(() => window.__tideHarbor.getFishingState().pointerLocked === true, null, { timeout: 3000 });
  await page.waitForFunction(() => document.querySelector('#pointer-capture').classList.contains('is-hidden'), null, { timeout: 3000 });
  await page.waitForTimeout(140);
  return anchor;
}

/** Only clicks the resume overlay when the game actually released the pointer. */
async function ensureLookLock(page, anchor) {
  const locked = await page.evaluate(() => Boolean(document.pointerLockElement));
  const overlayHidden = await page.locator('#pointer-capture').isHidden();
  if (locked && overlayHidden) {
    return anchor;
  }
  return await lockPointer(page, true);
}

/** Releases the pointer so header buttons can be clicked after a catch re-locks it. */
async function releasePointer(page) {
  await page.evaluate(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  });
  await page.waitForFunction(() => !document.pointerLockElement, null, { timeout: 3000 });
  await page.waitForTimeout(150);
}

/** Header buttons sit above the locked canvas, so release the pointer first. */
async function clickChrome(page, selector) {
  await releasePointer(page);
  await page.locator(selector).click();
}

async function lookAroundAndBack(page, anchor) {
  const before = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  await page.mouse.move(anchor.x + 150, anchor.y - 70, { steps: 6 });
  await page.waitForTimeout(140);
  const after = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  assert(Math.abs(after.yaw - before.yaw) > 0.12, `moving the mouse turns the first-person view (yaw ${before.yaw.toFixed(2)} → ${after.yaw.toFixed(2)})`);
  assert(after.yaw < before.yaw, 'moving the mouse to the right turns the view to the right');
  assert(after.pitch > before.pitch, 'moving the mouse upward raises the pitch');
  assert(Math.abs(after.yaw) <= Math.PI + 0.001 && after.pitch <= 1.25001, 'yaw wraps through a full turn while pitch stays clamped');
  await page.mouse.move(anchor.x + 760, anchor.y, { steps: 8 });
  await page.waitForTimeout(160);
  const turned = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  assert(Math.abs(turned.yaw - before.yaw) > 1.2, `the view turns past the old ±60° limit (yaw ${before.yaw.toFixed(2)} → ${turned.yaw.toFixed(2)})`);
  await screenshot(page, 'look-around.png');
  await page.mouse.move(anchor.x, anchor.y, { steps: 7 });
  await page.waitForTimeout(160);
  const returned = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  assert(Math.abs(returned.yaw - before.yaw) < 0.04, 'moving the mouse back recentres yaw for the next cast');
  assert(Math.abs(returned.pitch - before.pitch) < 0.04, 'moving the mouse back recentres pitch for the next cast');
}

async function tooSoftSwing(page, anchor) {
  await waitIdleReady(page, 12_000);
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(anchor.x + 18, anchor.y - 6, { steps: 2 });
  await page.waitForTimeout(90);
  const charging = await debugState(page);
  assert(Boolean(charging.gesture?.active), 'holding the left button starts a swing gesture');
  assert(charging.gesture.power > 0 && charging.gesture.power < 0.12, 'a tiny movement gives a very small swing amplitude');
  const tinyPower = toInteger(await page.locator('#gesture-power-value').innerText());
  assert(tinyPower < 12, `gesture HUD shows a too-soft swing (${tinyPower}%)`);
  await page.mouse.up();
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-warn')].some((node) => node.textContent?.includes('挥竿幅度太小')), null, { timeout: 3000 });
  const after = await debugState(page);
  assert(after.phase === 'IDLE' && after.lastCast === null && after.pendingAction === null, 'a too-soft swing is rejected without wasting a cast');
  const sceneState = await page.evaluate(() => window.__tideHarbor.getSceneState());
  assert(sceneState.bobberMode === 'idle' && sceneState.charging === false, 'a too-soft swing leaves the rod and bobber at rest');
  await page.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 5000 });
}

/**
 * V0.3 swing timing: the gauge stops at the far point and recoils once. The release
 * value — not the peak — decides the cast, so the top "sweet window" must be the
 * strongest moment. Also checks that the view still turns while swinging, at roughly
 * the calmer swing sensitivity.
 */
async function swingTimingAndLook(page, anchor) {
  await waitIdleReady(page, 12_000);

  // --- the view follows the mouse during the swing, at ~55% of the normal rate ---
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.waitForTimeout(60);
  const lookBefore = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  await page.mouse.move(anchor.x + 100, anchor.y, { steps: 5 });
  await page.waitForTimeout(120);
  const lookAfter = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  const freeYawDelta = Math.abs(lookAfter.yaw - lookBefore.yaw);
  await page.mouse.move(anchor.x, anchor.y, { steps: 6 });
  await page.waitForTimeout(120);

  await page.mouse.down();
  const swingBefore = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  await page.mouse.move(anchor.x + 100, anchor.y, { steps: 5 });
  await page.waitForTimeout(120);
  const swingAfter = await page.evaluate(() => window.__tideHarbor.getViewAngles());
  const swingYawDelta = Math.abs(swingAfter.yaw - swingBefore.yaw);
  const sensitivity = await page.evaluate(() => window.__tideHarbor.getFishingState().swingSensitivityRatio);
  assert(sensitivity > 0.5 && sensitivity < 0.6, `swing look sensitivity is configured at ${Math.round(sensitivity * 100)}%`);
  assert(swingYawDelta > 0.01, 'the view still turns while the rod is being swung');
  const ratio = swingYawDelta / Math.max(freeYawDelta, 0.0001);
  assert(ratio > 0.4 && ratio < 0.75, `swinging turns the view at about ${Math.round(ratio * 100)}% of the normal rate`);
  await page.mouse.up();
  await page.waitForFunction(() => window.__tideHarbor.getFishingState().phase !== 'IDLE' || !window.__tideHarbor.getFishingState().gesture, null, { timeout: 5000 });
  await waitIdleReady(page, 14_000);

  // --- the gauge recoils after the far point and can no longer be charged ---
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(anchor.x + 330, anchor.y, { steps: 12 });
  await page.waitForTimeout(60);
  const atTop = await debugState(page);
  assert(atTop.gesturePhase === 'recoil', 'reaching the far point starts the automatic recoil instead of looping');
  const peakPower = atTop.gesture?.power ?? 0;
  await page.waitForTimeout(420);
  const recoiled = await debugState(page);
  assert(recoiled.gesturePhase === 'recoil', 'the recoil phase stays active while the gauge falls back');
  assert(recoiled.gesture.power < peakPower - 0.1, `the gauge falls back after the peak (${Math.round(peakPower * 100)}% → ${Math.round(recoiled.gesture.power * 100)}%)`);
  await screenshot(page, 'charging-recoil.png');
  await page.mouse.up();
  await waitPhase(page, 'CASTING', 6000);
  const recoilCast = await debugState(page);
  const recoilPower = recoilCast.lastCast?.powerPermille ?? 0;
  await waitIdleReady(page, 16_000);

  // --- releasing in the sweet window must beat releasing mid-recoil ---
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(anchor.x + 330, anchor.y, { steps: 12 });
  await page.waitForTimeout(30);
  const sweet = await debugState(page);
  assert(sweet.sweetWindow === true, 'releasing right at the far point lands inside the sweet window');
  await page.mouse.up();
  await waitPhase(page, 'CASTING', 6000);
  const sweetCast = await debugState(page);
  const sweetPower = sweetCast.lastCast?.powerPermille ?? 0;
  assert(sweetPower >= 900, `a sweet-window release keeps almost the full power (${sweetPower}‰)`);
  assert(sweetPower > recoilPower, `sweet-window power (${sweetPower}‰) beats a late-release recoil cast (${recoilPower}‰)`);
  await waitIdleReady(page, 16_000);

  // --- holding too long voids the swing and asks for another try ---
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(anchor.x + 330, anchor.y, { steps: 10 });
  await page.waitForFunction(() => {
    const state = window.__tideHarbor.getFishingState();
    return state.gesture === null && state.phase === 'IDLE';
  }, null, { timeout: 5000 });
  await page.mouse.up();
  const voidedDiagnostics = await page.evaluate(() => ({
    toasts: [...document.querySelectorAll('.toast')].map((node) => node.textContent),
    fishing: window.__tideHarbor.getFishingState(),
  }));
  if (!voidedDiagnostics.toasts.some((text) => (text ?? '').includes('最佳时机'))) {
    console.log('  · voided swing diagnostics', JSON.stringify(voidedDiagnostics));
  }
  assert(voidedDiagnostics.toasts.some((text) => (text ?? '').includes('最佳时机')),
    'letting the recoil fall below the minimum warns about the missed timing window');
  const voided = await debugState(page);
  assert(voided.phase === 'IDLE' && voided.lastCast === null, 'letting the recoil fall below the minimum voids the swing without spending a cast');
  await page.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 5000 });
}

/** V0.3: the hooked fish is a real 3D model that leaps, fights and shakes the view. */
async function assertHookedFishPresentation(page, rarity) {
  const scene = await page.evaluate(() => window.__tideHarbor.getSceneState());
  assert(Boolean(scene.fish), 'a 3D fish appears when the fight starts');
  assert(typeof scene.fish.fishId === 'string' && scene.fish.fishId.length > 0, `the hooked fish carries its species id (${scene.fish?.fishId})`);
  assert(scene.fish.phase === 'hooked', 'the fish is attached to the line during the fight');
  assert(scene.fish.worldLength > 0.4, `the fish is scaled to a visible size (${scene.fish.worldLength.toFixed(2)} m)`);
  // The struggle shake pulses, so sample a few frames instead of one possible trough.
  const shake = await page.waitForFunction(() => {
    const state = window.__tideHarbor.getSceneState();
    return state.shake.active === true && state.shake.amplitude > 0 ? state.shake : false;
  }, null, { timeout: 4000 }).then((handle) => handle.jsonValue());
  assert(shake.amplitude > 0, `the fight shakes the camera (amplitude ${shake.amplitude.toFixed(4)})`);
  assert(shake.rarity === rarity, `the shake intensity follows the fish rarity (${rarity})`);
  const profiles = await page.evaluate(() => window.__tideHarbor.getStruggleProfiles());
  assert(profiles.COMMON.amplitude < profiles.RARE.amplitude && profiles.RARE.amplitude < profiles.LEGENDARY.amplitude,
    'rarer fish shake the view harder');
}

async function playCatch(page, anchor, dx, dy, options = {}) {
  await waitIdleReady(page, 12_000);
  await page.mouse.move(anchor.x, anchor.y, { steps: 2 });
  await page.waitForTimeout(70);
  await page.mouse.down();
  await page.mouse.move(anchor.x + dx, anchor.y + dy, { steps: 10 });
  await page.waitForTimeout(130);
  const charging = await debugState(page);
  assert(Boolean(charging.gesture?.active), 'left button held + mouse movement drives the swing gesture');
  const displayedPower = normalize(await page.locator('#gesture-power-value').innerText());
  assert(displayedPower.endsWith('%'), `gesture HUD updates while charging (${displayedPower})`);
  if (options.screenshotCharge) {
    await screenshot(page, options.screenshotCharge);
  }
  await page.mouse.up();
  await waitPhase(page, 'CASTING', 6000);
  const castState = await debugState(page);
  assert(Boolean(castState.lastCast), 'releasing the left button sends the cast with its measured amplitude');
  if (options.screenshotCast) {
    await page.waitForTimeout(360);
    await screenshot(page, options.screenshotCast);
  }
  await waitPhase(page, 'BITE', 8000);
  await page.waitForTimeout(70);
  await page.mouse.down();
  await page.mouse.up();
  await waitPhase(page, 'FIGHTING', 5000);
  if (options.assertFish) {
    const scene = await page.evaluate(() => window.__tideHarbor.getSceneState());
    await assertHookedFishPresentation(page, scene.fish?.rarity);
  }
  if (options.screenshotFish) {
    await page.waitForTimeout(320);
    await screenshot(page, options.screenshotFish);
  }
  if (options.screenshotFight) {
    await page.waitForTimeout(260);
    await screenshot(page, options.screenshotFight);
  }

  let holding = false;
  const started = Date.now();
  try {
    while (Date.now() - started < 42_000) {
      const status = await page.evaluate(() => ({
        phase: window.__tideHarbor.getFishingState().phase,
        tension: Number.parseFloat(document.querySelector('#tension-value')?.textContent ?? '100'),
        catchModal: Boolean(document.querySelector('.catch-modal')),
        cinematic: window.__tideHarbor.getFishingState().cinematic,
      }));
      if (status.catchModal || status.cinematic || status.phase !== 'FIGHTING') {
        break;
      }
      if (!holding && status.tension <= 44) {
        await page.mouse.down();
        holding = true;
      } else if (holding && status.tension >= 78) {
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

  if ((await page.locator('.catch-modal').count()) === 0) {
    const cinematic = await page.evaluate(() => window.__tideHarbor.getFishingState().cinematic);
    if (!cinematic) {
      return null;
    }
    // V0.3: the fish is lifted out of the water for ~1.2 s before the summary card.
    await page.waitForTimeout(420);
    const presentation = await page.evaluate(() => ({
      cinematic: window.__tideHarbor.getFishingState().cinematic,
      fish: window.__tideHarbor.getSceneState().fish,
      hudHidden: document.body.classList.contains('is-cinematic'),
    }));
    assert(presentation.fish?.phase === 'caught', 'the landed fish is shown in the catch cinematic');
    assert(presentation.hudHidden, 'the fishing HUD steps aside while the catch is presented');
    if (options.screenshotCinematic) {
      await screenshot(page, options.screenshotCinematic);
    }
    await page.waitForFunction(() => Boolean(document.querySelector('.catch-modal')), null, { timeout: 6000 });
  }
  await page.waitForFunction(() => !document.pointerLockElement, null, { timeout: 3000 });
  await page.waitForTimeout(380);
  const fishName = (await page.locator('.catch-modal .catch-name').innerText()).trim();
  const castInfo = normalize(await page.locator('.catch-modal .catch-cast').innerText());
  const valueText = normalize(await page.locator('.catch-modal .catch-stat-gold strong').innerText());
  if (options.screenshotCatch) {
    await screenshot(page, options.screenshotCatch);
  }
  return { fishName, castInfo, valueText, lastCast: castState.lastCast };
}

async function catchUntilSuccess(page, anchor, dx, dy, options = {}) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await playCatch(page, anchor, dx, dy, options);
    if (result) {
      return result;
    }
    console.log(`  · the fish escaped on attempt ${attempt}; waiting for cooldown and retrying`);
    await waitIdleReady(page, 12_000);
  }
  throw new Error('Could not complete a catch after three attempts');
}

async function closeCatchModal(page) {
  await page.waitForFunction(() => !document.pointerLockElement, null, { timeout: 3000 });
  const button = page.locator('.catch-modal .modal-actions [data-action="close-modal"]');
  await button.click();
  await page.waitForFunction(() => !document.querySelector('.catch-modal'));
  // V0.4: the summary re-locks the pointer, so either the view is locked again or
  // (if the browser refused) the manual resume overlay stays visible.
  await page.waitForFunction(() => Boolean(document.pointerLockElement)
    || !document.querySelector('#pointer-capture').classList.contains('is-hidden'), null, { timeout: 5000 });
}

async function main() {
  console.log(`Tide Harbor V0.4 first-person + PK browser smoke → ${baseUrl}`);
  console.log(`Accounts: ${aliceName} (Alice) / ${bobName} (Bob)`);
  console.log(`Screenshots: ${screenshotDir}`);
  const browser = await chromium.launch({
    executablePath,
    headless: process.env.HEADED !== '1',
    args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
  });
  let aliceContext;
  let bobContext;
  let mobileContext;
  let compatContext;
  try {
    // -----------------------------------------------------------------
    // 1. Bob: one complete first-person fishing session, then logout
    // -----------------------------------------------------------------
    bobContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const bob = await bobContext.newPage();
    track(bob, 'Bob');
    await waitForPageReady(bob);
    await registerAccount(bob, bobName);
    const bobAnchor = await enterFirstSpot(bob);
    const bobBefore = await debugState(bob);
    assert(bobBefore.pointerLocked === true, 'clicking “进入第一视角” immediately locks the mouse for Bob');
    assert((await bob.locator('#reticle').isVisible()), 'the crosshair appears in first-person mode');
    await lookAroundAndBack(bob, bobAnchor);
    const bobCatch = await catchUntilSuccess(bob, bobAnchor, 160, -65, { assertFish: true });
    assert(Boolean(bobCatch?.fishName), `Bob lands a fish in first person (${bobCatch?.fishName}, ${bobCatch?.castInfo})`);
    await closeCatchModal(bob);
    await releasePointer(bob);
    await bob.locator('#btn-logout').click();
    await bob.waitForSelector('#auth-screen:not(.is-hidden)', { timeout: 5000 });
    await bob.waitForTimeout(600);
    await bobContext.close();
    bobContext = null;

    // -----------------------------------------------------------------
    // 2. Alice registers; sees offline Bob's time/progress in lobby
    // -----------------------------------------------------------------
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
    assert((await alice.locator('#stat-coins').innerText()).trim() === '60', 'Alice starts with 60 coins');
    assert((await alice.locator('#stat-catches').innerText()).trim() === '0', 'Alice starts with zero catches');
    const soundState = await alice.evaluate(() => window.__tideHarbor.getSoundState());
    assert(soundState.ready === true, 'the WebAudio engine starts after the first click');
    await alice.locator('#btn-sound').click();
    assert((await alice.evaluate(() => window.__tideHarbor.getSoundState().muted)) === true, 'the topbar sound button mutes the game');
    await alice.locator('#btn-sound').click();
    assert((await alice.evaluate(() => window.__tideHarbor.getSoundState().muted)) === false, 'the sound button unmutes again');
    assert(await alice.locator('#room-sidebar').count() === 0 && await alice.locator('#tide-widget').count() === 0 && await alice.locator('#chat-input').count() === 0,
      'no live room, shared tide meter or chat UI exists in V0.2');

    await alice.waitForFunction(() => (document.querySelector('#lobby-aside')?.textContent ?? '').includes('图鉴'), null, { timeout: 6000 });
    let lobbyText = normalize(await alice.locator('#lobby-aside').innerText());
    assert(/用时 (?!00:00:00)\d{2}:\d{2}:\d{2}/.test(lobbyText), 'the lobby shows other anglers’ persisted play time');
    assert(lobbyText.includes('图鉴'), 'the fellow-angler preview shows catalogue progress');
    await screenshot(alice, 'lobby.png');

    // The preview only holds the three busiest anglers, so Bob is looked up in the
    // full directory (older test accounts may rank above him on a reused database).
    await clickChrome(alice, '#btn-anglers');
    await alice.waitForSelector('.anglers-modal', { timeout: 6000 });
    await alice.waitForFunction((name) => document.querySelector('.anglers-modal')?.textContent?.includes(name), bobName, { timeout: 6000 });
    const directoryText = normalize(await alice.locator('.anglers-modal').innerText());
    assert(directoryText.includes(bobName), 'Alice finds offline Bob in the angler directory');
    assert(directoryText.includes('图鉴 1/17') && directoryText.includes('1 条'), 'Bob’s fish collection and catch progress are visible to Alice');
    await screenshot(alice, 'anglers.png');
    await alice.locator('.anglers-modal [data-action="close-modal"]').first().click();
    await alice.waitForFunction(() => !document.querySelector('.anglers-modal'), null, { timeout: 4000 });

    await alice.reload({ waitUntil: 'domcontentloaded' });
    await alice.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
    await alice.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3);
    await alice.waitForFunction(() => window.__tideHarbor.getFishingState().anglersLoaded === true, null, { timeout: 6000 });
    assert((await alice.locator('#stat-coins').innerText()).trim() === '60', 'a stored login token restores Alice’s session after reload');

    // -----------------------------------------------------------------
    // 3. Alice enters first-person mode, aims, swings and catches
    // -----------------------------------------------------------------
    await enterFirstSpot(alice);
    let autoState = await debugState(alice);
    assert(autoState.pointerLocked === true, 'clicking “进入第一视角” locks the mouse immediately — no second unlock click is needed');
    assert(await alice.locator('#reticle').isVisible(), 'the crosshair appears once pointer lock is active');
    assert(await alice.locator('#pointer-capture').isHidden(), 'the entry overlay is skipped when pointer lock succeeds');
    assert(await alice.locator('#fishing-hud').isVisible(), 'the fishing HUD is visible immediately after entering the spot');
    const initialView = await alice.evaluate(() => window.__tideHarbor.getViewAngles());
    assert(Math.abs(initialView.yaw) < 0.001 && initialView.pitch < -0.1, 'first-person mode starts facing the water');
    await screenshot(alice, 'first-person.png');

    // Simulate pressing Esc: releasing the pointer must show the resume overlay.
    await alice.evaluate(() => document.exitPointerLock());
    await alice.waitForFunction(() => {
      const value = window.__tideHarbor.getFishingState();
      return value.pointerLocked === false && !document.querySelector('#pointer-capture').classList.contains('is-hidden');
    }, null, { timeout: 3000 });
    await alice.waitForTimeout(300);
    assert(await alice.locator('#pointer-capture').isVisible(), 'releasing the cursor shows the resume overlay');
    assert(!(await alice.locator('#fishing-hud').isVisible()), 'the fishing HUD hides behind the resume overlay so the view stays clear');
    assert((normalize(await alice.locator('.pointer-card').innerText())).includes('按住左键 + 移动'), 'the overlay teaches left-button hold + movement for casting');
    await screenshot(alice, 'first-person-entry.png');

    let anchor = await lockPointer(alice, true);
    const lockedState = await debugState(alice);
    assert(lockedState.pointerLocked === true, 'clicking the overlay locks the mouse pointer again');
    assert(await alice.locator('#reticle').isVisible(), 'the crosshair appears once pointer lock is active');
    assert(await alice.locator('#pointer-capture').isHidden(), 'the overlay disappears while playing');
    await lookAroundAndBack(alice, anchor);
    await tooSoftSwing(alice, anchor);
    await swingTimingAndLook(alice, anchor);
    if (!(await alice.evaluate(() => Boolean(document.pointerLockElement)))) {
      anchor = await ensureLookLock(alice, anchor);
    }

    const firstCatch = await catchUntilSuccess(alice, anchor, 140, -60, {
      screenshotCharge: 'charging.png',
      screenshotCast: 'casting.png',
      screenshotFish: 'fish-hooked.png',
      screenshotFight: 'fight.png',
      screenshotCinematic: 'catch-cinematic.png',
      screenshotCatch: 'catch.png',
      assertFish: true,
    });
    assert(Boolean(firstCatch?.fishName), `Alice catches her first fish in first person (${firstCatch?.fishName}, ${firstCatch?.castInfo})`);
    const artKind = await alice.locator('.catch-art').evaluate((element) => (element.querySelector('.catch-photo') ? 'photo' : 'svg'));
    console.log(`  · catch artwork: ${artKind}`);
    assert(/^远投 \d+(\.\d+)? 米 · 远投稀有加成 \+\d+%$/.test(firstCatch.castInfo), 'the catch dialog reports cast distance and ranged rarity bonus');
    assert((await alice.locator('#stat-catches').innerText()).trim() === '1', 'header catch total updates to 1');
    assert(firstCatch.lastCast.powerPermille >= 420 && firstCatch.lastCast.powerPermille <= 620, `a medium mouse swing yields a medium power (${firstCatch.lastCast.powerPermille}‰)`);
    await closeCatchModal(alice);
    await alice.waitForFunction(() => Boolean(document.pointerLockElement), null, { timeout: 3000 });
    await alice.waitForFunction(() => document.querySelector('#pointer-capture').classList.contains('is-hidden'), null, { timeout: 3000 });
    assert(await alice.locator('#pointer-capture').isHidden(), 'closing the catch summary returns straight to the locked view — no resume overlay after every fish');

    let coins = toInteger(await alice.locator('#stat-coins').innerText());
    let catches = 1;
    let fullCast = firstCatch;
    let attempts = 0;
    while ((coins < 90 || catches < 2) && attempts < 6) {
      attempts += 1;
      anchor = await ensureLookLock(alice, anchor);
      const big = await catchUntilSuccess(alice, anchor, 315, -105, { screenshotFight: catches === 1 ? 'full-swing-fight.png' : undefined });
      assert(Boolean(big?.fishName), `extra full-amplitude catch #${attempts} succeeds (${big?.fishName}, power ${big?.lastCast.powerPermille}‰)`);
      fullCast = big;
      catches += 1;
      coins = toInteger(await alice.locator('#stat-coins').innerText());
      console.log(`  · after ${catches} catches: ${coins} coins · power ${big.lastCast.powerPermille}‰ · ${big.lastCast.distanceMeters.toFixed(2)} m · rare bonus +${Math.round(big.lastCast.rarityBonus * 100)}%`);
      await closeCatchModal(alice);
    }
    assert(catches >= 2, 'Alice lands more than one fish to compare gesture amplitudes');
    assert(fullCast.lastCast.powerPermille > firstCatch.lastCast.powerPermille + 250, 'a larger mouse swing produces a clearly larger power value');
    assert(fullCast.lastCast.distanceMeters > firstCatch.lastCast.distanceMeters + 3, 'a larger swing casts the float farther (distance grows with amplitude)');
    assert(fullCast.lastCast.rarityBonus > firstCatch.lastCast.rarityBonus + 0.15, 'a larger swing grants a higher rare-fish probability bonus');
    assert(fullCast.lastCast.powerPermille >= 950 && fullCast.lastCast.powerPermille <= 1000, 'a full mouse sweep reaches the maximum cast power');
    assert(coins >= 90, 'Alice has enough coins to buy the 90-coin shrimp bait');
    assert((await alice.locator('#stat-catches').innerText()).trim() === String(catches), 'header catch count matches every successful landing');
    const timeBeforeShop = clockSeconds((await alice.locator('#stat-time').innerText()).trim());

    // -----------------------------------------------------------------
    // 4. Workshop purchase/equip, then asynchronous angler directory
    // -----------------------------------------------------------------
    await clickChrome(alice, '#btn-shop');
    await alice.waitForSelector('.shop-modal');
    await alice.locator('.slot-tab[data-slot="BAIT"]').click();
    await alice.waitForSelector('[data-action="buy"][data-item-id="bait_shrimp"]', { timeout: 4000 });
    const coinsBeforeBuy = toInteger(await alice.locator('.shop-wallet').innerText());
    await alice.locator('[data-action="buy"][data-item-id="bait_shrimp"]').click();
    await alice.waitForSelector('[data-action="equip"][data-item-id="bait_shrimp"]', { timeout: 6000 });
    assert(toInteger(await alice.locator('.shop-wallet').innerText()) === coinsBeforeBuy - 90, 'buying the shrimp bait deducts exactly 90 coins');
    await alice.locator('[data-action="equip"][data-item-id="bait_shrimp"]').click();
    await alice.waitForFunction(() => {
      const card = document.querySelector('.item-card.is-equipped');
      return card && card.textContent?.includes('鲜虾秘饵');
    }, null, { timeout: 6000 });
    assert((await alice.locator('.shop-summary').innerText()).includes('鲜虾秘饵'), 'equipped bait appears in the workshop summary');
    await alice.waitForTimeout(220);
    await alice.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 6000 });
    await screenshot(alice, 'shop.png');
    const coinsAfterPurchase = toInteger(await alice.locator('#stat-coins').innerText());
    assert(coinsAfterPurchase === coinsBeforeBuy - 90, 'top-bar coins agree with the workshop balance after equipping');
    await alice.locator('[aria-label="关闭渔具工坊"]').click();
    await alice.waitForFunction(() => !document.querySelector('.shop-modal'));
    assert(await alice.locator('#pointer-capture').isVisible(), 'closing the workshop returns to the click-to-resume overlay in first-person mode');

    await clickChrome(alice, '#btn-anglers');
    await alice.waitForSelector('.anglers-modal');
    await alice.waitForFunction(({ bob, alice }) => {
      const rows = [...document.querySelectorAll('.angler-row')];
      return rows.length >= 2
        && rows.some((row) => row.textContent?.includes(bob) && row.textContent?.includes('1/17') && row.textContent?.includes('00:00:00') === false)
        && rows.some((row) => row.textContent?.includes(alice) && row.textContent?.includes('鲜虾秘饵'));
    }, { bob: bobName, alice: aliceName }, { timeout: 6000 });
    const directoryRows = (await alice.locator('.angler-row').allInnerTexts()).map(normalize);
    const bobRow = directoryRows.find((row) => row.includes(bobName));
    const aliceRow = directoryRows.find((row) => row.includes(aliceName));
    assert(Boolean(bobRow) && Boolean(aliceRow), 'the directory lists both Alice and offline Bob');
    assert(/游戏用时 (?!00:00:00)\d{2}:\d{2}:\d{2}/.test(bobRow), 'Bob’s game time is visible in the angler directory');
    assert(bobRow.includes('图鉴 1/17') && bobRow.includes('解锁海域 1/3') && bobRow.includes('累计渔获 1 条'), 'Bob’s collection, unlocked spots and catch progress are visible');
    assert(bobRow.includes('最大') && bobRow.includes('当前钓具：'), 'Bob’s biggest catch and current tackle are visible');
    assert(aliceRow.includes(`累计渔获 ${catches} 条`) && aliceRow.includes('鲜虾秘饵'), 'Alice’s own progress and newly equipped bait are in the directory');
    // Let the modal's fade-in finish before capturing documentation screenshots.
    await alice.waitForTimeout(350);
    assert(await alice.locator('.anglers-modal').isVisible(), 'the angler directory modal is visible');
    await screenshot(alice, 'anglers.png');
    await alice.locator('[aria-label="关闭渔夫名录"]').click();
    await alice.waitForFunction(() => !document.querySelector('.anglers-modal'));

    // -----------------------------------------------------------------
    // 4.5 V0.4: walking along the shore and the PK arena
    // -----------------------------------------------------------------
    anchor = await ensureLookLock(alice, anchor);
    const walkStart = await alice.evaluate(() => window.__tideHarbor.getSceneState().player);
    assert(walkStart.walkable === true, 'the angler has a walkable area at the pier');
    // The view can face any direction now, so movement is checked against the camera axes.
    const walkView = await alice.evaluate(() => window.__tideHarbor.getViewAngles());
    const forwardX = -Math.sin(walkView.yaw);
    const forwardZ = -Math.cos(walkView.yaw);
    const rightX = Math.cos(walkView.yaw);
    const rightZ = -Math.sin(walkView.yaw);
    await alice.keyboard.down('KeyW');
    await alice.waitForTimeout(650);
    await alice.keyboard.up('KeyW');
    await alice.waitForTimeout(120);
    const walkForward = await alice.evaluate(() => window.__tideHarbor.getSceneState().player);
    const forwardStep = (walkForward.x - walkStart.x) * forwardX + (walkForward.z - walkStart.z) * forwardZ;
    assert(forwardStep > 0.2, `W walks along the current heading (${forwardStep.toFixed(2)} m forward)`);
    await alice.keyboard.down('KeyD');
    await alice.waitForTimeout(2600);
    await alice.keyboard.up('KeyD');
    await alice.waitForTimeout(120);
    const walkRight = await alice.evaluate(() => window.__tideHarbor.getSceneState().player);
    const rightStep = (walkRight.x - walkForward.x) * rightX + (walkRight.z - walkForward.z) * rightZ;
    assert(rightStep > 0.5, `D strafes to the right of the current heading (${rightStep.toFixed(2)} m)`);
    await alice.keyboard.down('KeyW');
    await alice.waitForTimeout(2600);
    await alice.keyboard.up('KeyW');
    await alice.waitForTimeout(120);
    const walkEdge = await alice.evaluate(() => window.__tideHarbor.getSceneState().player);
    assert(walkEdge.x >= -8.16 && walkEdge.x <= 8.16 && walkEdge.z >= -2.46 && walkEdge.z <= 3.41,
      `the walkable area clamps the angler (x ${walkEdge.x.toFixed(2)}, z ${walkEdge.z.toFixed(2)})`);
    await screenshot(alice, 'walking.png');

    // Casting from the new position still works and uses the camera as origin.
    if (!(await alice.evaluate(() => Boolean(document.pointerLockElement)))) {
      anchor = await ensureLookLock(alice, anchor);
    }
    const movedCast = await catchUntilSuccess(alice, anchor, 140, -60, {});
    assert(Boolean(movedCast?.fishName), `casting works from a walked-to position (${movedCast?.fishName})`);
    await closeCatchModal(alice);
    catches += 1;
    coins = toInteger(await alice.locator('#stat-coins').innerText());
    await clickChrome(alice, '#btn-leave-spot');
    await alice.waitForSelector('#lobby-view:not(.is-hidden)', { timeout: 6000 });

    // PK arena: host a 2v2 room alone, robots fill the other three slots.
    await alice.locator('[data-action="pk-mode"][data-mode="DUO_2V2"]').click();
    await alice.locator('[data-action="pk-create"]').click();
    await alice.waitForSelector('#pk-room-panel:not(.is-hidden)', { timeout: 8000 });
    const pkCode = (await alice.locator('#pk-room-code').innerText()).trim();
    assert(/^[A-Z0-9]{6}$/.test(pkCode), `PK room exposes a six character code (${pkCode})`);
    await screenshot(alice, 'pk-room.png');
    await alice.locator('[data-action="pk-start"]').click();
    await alice.waitForSelector('#pk-hud:not(.is-hidden)', { timeout: 8000 });
    assert((await alice.locator('#pk-hud').innerText()).includes('队'), 'the in-match banner shows both teams');
    await alice.waitForFunction(() => window.__tideHarbor.getFishingState().spotId !== null, null, { timeout: 8000 });
    await alice.waitForTimeout(1500);
    await screenshot(alice, 'pk-match.png');
    await alice.waitForFunction(() => {
      const panel = document.querySelector('.modal-panel');
      return panel && panel.textContent?.includes('PK RESULT');
    }, null, { timeout: 45000 });
    const pkResultText = normalize(await alice.locator('.modal-panel').innerText());
    assert(pkResultText.includes('2V2'), 'the PK result names the 2v2 mode');
    assert(pkResultText.includes('机器人'), 'robots appear in the PK result rows');
    assert(/A 队 .* B 队 .*/.test(pkResultText) || pkResultText.includes('金币'), 'the PK result lists each angler and their value');
    await screenshot(alice, 'pk-result.png');
    await alice.locator('.modal-panel [data-action="close-modal"]').click();
    await alice.waitForSelector('#lobby-view:not(.is-hidden)', { timeout: 8000 });
    await alice.waitForFunction(() => (document.querySelector('#pk-history')?.innerText ?? '').includes('2v2'), null, { timeout: 6000 });
    assert((await alice.locator('#pk-history').innerText()).includes('2v2'), 'the finished match is listed in the lobby PK history');
    await screenshot(alice, 'pk-history.png');

    // -----------------------------------------------------------------
    // 5. Persistence across logout/login, then mobile lobby layout
    // -----------------------------------------------------------------
    const playTimeBeforeLogout = (await alice.locator('#stat-time').innerText()).trim();
    const coinsBeforeLogout = toInteger(await alice.locator('#stat-coins').innerText());
    assert(playTimeBeforeLogout !== '00:00:00', `live game time advances while logged in (${playTimeBeforeLogout})`);
    assert(clockSeconds(playTimeBeforeLogout) >= timeBeforeShop, 'displayed game time stays monotonic through catch, workshop and directory updates');
    await alice.locator('#btn-logout').click();
    await alice.waitForSelector('#auth-screen:not(.is-hidden)', { timeout: 5000 });
    await alice.waitForFunction(() => document.querySelector('#auth-submit-label')?.textContent?.includes('登录，去海边'));
    await loginAccount(alice, aliceName);
    assert(toInteger(await alice.locator('#stat-coins').innerText()) === coinsBeforeLogout, 'coins persist after logout and login');
    assert((await alice.locator('#stat-catches').innerText()).trim() === String(catches), 'catch total persists after logout and login');
    const playTimeAfterLogin = (await alice.locator('#stat-time').innerText()).trim();
    assert(clockSeconds(playTimeAfterLogin) >= clockSeconds(playTimeBeforeLogout) && clockSeconds(playTimeBeforeLogout) > 0,
      `game time persists and never resets (${playTimeBeforeLogout} → ${playTimeAfterLogin})`);
    assert((await alice.locator('.loadout-rows').innerText()).includes('鲜虾秘饵'), 'the equipped bait persists in the next session');
    const lobbyAsideText = normalize(await alice.locator('#lobby-aside').innerText());
    assert(/用时 \d{2}:\d{2}:\d{2}/.test(lobbyAsideText), 'the fellow-angler preview still lists other anglers after Alice logs back in');
    await alice.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 5000 });
    await screenshot(alice, 'lobby-return.png');
    await alice.locator('#btn-logout').click();
    await alice.waitForSelector('#auth-screen:not(.is-hidden)', { timeout: 5000 });

    mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const mobile = await mobileContext.newPage();
    track(mobile, 'Mobile');
    await waitForPageReady(mobile);
    await screenshot(mobile, 'mobile-auth.png');
    await loginAccount(mobile, aliceName);
    const mobileOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(mobileOverflow <= 1, `mobile lobby has no horizontal overflow (${mobileOverflow}px)`);
    await mobile.waitForFunction(() => (document.querySelector('#lobby-aside')?.textContent ?? '').includes('图鉴'), null, { timeout: 6000 });
    assert((normalize(await mobile.locator('#lobby-aside').innerText())).includes('图鉴'), 'mobile lobby also shows other anglers’ progress');
    await mobile.waitForTimeout(350);
    await screenshot(mobile, 'mobile-lobby.png');
    await mobileContext.close();
    mobileContext = null;

    // -----------------------------------------------------------------
    // 6. Compatibility mode: the game still starts when Pointer Lock is denied
    // -----------------------------------------------------------------
    compatContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await compatContext.addInitScript(() => {
      // Simulate an iframe/webview/browser policy that denies Pointer Lock.
      const denyPointerLock = () => {
        window.setTimeout(() => document.dispatchEvent(new Event('pointerlockerror')), 0);
        return Promise.reject(new DOMException('Pointer Lock is blocked in this environment', 'NotAllowedError'));
      };
      Object.defineProperty(Element.prototype, 'requestPointerLock', {
        configurable: true,
        writable: true,
        value: denyPointerLock,
      });
    });
    const compat = await compatContext.newPage();
    track(compat, 'Compat');
    await waitForPageReady(compat);
    await loginAccount(compat, aliceName);
    await enterFirstSpot(compat);
    const compatState = await debugState(compat);
    assert(compatState.compatMode === true && compatState.pointerLocked === false,
      'when Pointer Lock is denied, entering a spot automatically switches to compatibility mode');
    assert(await compat.locator('#pointer-capture').isHidden() && await compat.locator('#fishing-hud').isVisible(),
      'compat mode starts the game immediately with the HUD visible and no blocking overlay');
    assert((await compat.locator('#hud-input-state').innerText()).includes('兼容模式'), 'the HUD clearly labels compatibility mode');
    assert((await compat.locator('.toast-warn').allInnerTexts()).join(' ').includes('兼容模式'), 'a toast explains the compatibility controls');
    await compat.mouse.move(360, 500);
    await compat.waitForTimeout(120);
    const compatViewBefore = await compat.evaluate(() => window.__tideHarbor.getViewAngles());
    await compat.mouse.move(520, 420, { steps: 6 });
    await compat.waitForTimeout(140);
    const compatViewAfter = await compat.evaluate(() => window.__tideHarbor.getViewAngles());
    assert(Math.abs(compatViewAfter.yaw - compatViewBefore.yaw) > 0.1, 'compat mode: moving the mouse over the water looks around without pointer lock');
    await compat.mouse.move(420, 480);
    await compat.waitForTimeout(70);
    await compat.mouse.down();
    await compat.mouse.move(720, 400, { steps: 8 });
    await compat.waitForTimeout(140);
    const compatCharge = await debugState(compat);
    assert(compatCharge.compatMode === true && Boolean(compatCharge.gesture?.active) && compatCharge.gesture.power > 0.5,
      'compat mode: holding the left button on the water and dragging charges a swing');
    await compat.mouse.up();
    await waitPhase(compat, 'CASTING', 6000);
    assert((await debugState(compat)).lastCast?.powerPermille >= 500, 'compat mode: releasing the button casts the float');
    await compat.waitForTimeout(380);
    await screenshot(compat, 'compat-mode.png');
    await compatContext.close();
    compatContext = null;

    if (browserErrors.length > 0) {
      throw new Error(`Browser reported errors:\n${browserErrors.join('\n')}`);
    }
  console.log('\nALL V0.4 BROWSER CHECKS PASSED');
    console.log(`Result: ${catches} catches by Alice, coins ${coinsBeforeBuy} → ${coinsAfterPurchase}, medium power ${firstCatch.lastCast.powerPermille}‰ → full power ${fullCast.lastCast.powerPermille}‰ (${firstCatch.lastCast.distanceMeters.toFixed(2)} m → ${fullCast.lastCast.distanceMeters.toFixed(2)} m).`);
    console.log(`Bob (offline in directory): ${bobCatch.fishName} · ${bobCatch.castInfo}`);
  } finally {
    await compatContext?.close().catch(() => {});
    await mobileContext?.close().catch(() => {});
    await aliceContext?.close().catch(() => {});
    await bobContext?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error('\nV0.4 BROWSER SMOKE FAILED');
  console.error(error);
  if (browserErrors.length > 0) {
    console.error('Collected browser errors:\n' + browserErrors.join('\n'));
  }
  process.exitCode = 1;
});
