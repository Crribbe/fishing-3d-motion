import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 体感手柄 × 潮汐渔港 联调冒烟（V0.3）：
 * 验证「手机/模拟器 → 控制器 PC 服务（ws?role=game）→ 游戏指令」整条链路。
 *
 * 前置条件：
 *   1. 游戏后端已启动：java -jar target/tide-harbor-0.1.0.jar（http://127.0.0.1:8080）
 *   2. 控制器服务已启动（规则识别，不要加 --ml-model）：controller/pc-receiver-demo/server.py
 *
 * 从 frontend/ 运行：  pnpm controller:e2e   （或 node e2e/controller.mjs）
 * 可选环境变量：GAME_URL、EDGE_PATH、CONTROLLER_PY、CONTROLLER_SIM_URL、HEADED=1
 *
 * 流程（页面以 ?controller=1 打开，自动连接 wss://<host>:8443/ws?role=game）：
 *   - 注册新账号 → 进入第一个钓点
 *   - 模拟器 cast → 游戏收到 CAST（力度来自 detail.power_permille）→ CASTING
 *   - 出现 BITE → 模拟器 lift → STRIKE → FIGHTING
 *   - 模拟器 reel → REEL_START（holding=true）→ REEL_STOP（holding=false）
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(here, '..');
const projectRoot = path.resolve(frontendDir, '..');
const baseUrl = (process.env.GAME_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const simUrl = process.env.CONTROLLER_SIM_URL || 'wss://127.0.0.1:8443/ws?role=phone';
const controllerDir = path.join(projectRoot, 'controller', 'pc-receiver-demo');

function resolvePython() {
  const candidates = [
    process.env.CONTROLLER_PY,
    path.join(controllerDir, '.venv', 'Scripts', 'python.exe'),
    path.join(controllerDir, '.venv', 'bin', 'python'),
    'python',
  ].filter(Boolean);
  return candidates.find((candidate) => candidate === 'python' || existsSync(candidate)) || 'python';
}

function resolveBrowser() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('No Edge/Chrome executable found. Set EDGE_PATH to a Chromium-based browser.');
  }
  return found;
}

const pythonBin = resolvePython();
const executablePath = resolveBrowser();
const suffix = Date.now().toString(36).slice(-5).toUpperCase();
const username = `体感_${suffix}`;
const password = 'TideSmoke!2026';
const browserErrors = [];
const sims = [];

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

/** 启动一个模拟手柄进程（发送合成本地手势） */
function spawnSim(script, options = {}) {
  const args = [
    path.join(controllerDir, 'simulate_controller.py'),
    '--url', simUrl,
    '--insecure',
    '--script', script,
    '--duration', String(options.duration ?? 3),
  ];
  if (options.leadSeconds !== undefined) {
    args.push('--lead-seconds', String(options.leadSeconds));
  }
  if (options.triggerStdin) {
    args.push('--trigger-stdin');
  }
  const child = spawn(pythonBin, args, { cwd: controllerDir, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => process.stdout.write(`    [sim:${script}] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`    [sim:${script}!] ${chunk}`));
  child.on('error', (error) => console.error(`    [sim:${script}] spawn error: ${error.message}`));
  child.on('exit', (code, signal) => console.log(`    [sim:${script}] exit code=${code} signal=${signal ?? ''}`));
  sims.push(child);
  return child;
}

/** 给待命模拟器发「开始」指令（--trigger-stdin：收到一行 stdin 立刻播放手势） */
function triggerSim(child) {
  try {
    child.stdin.write('go\n');
  } catch {
    // 进程已退出
  }
}

function killSim(child) {
  if (child && child.exitCode === null) {
    try {
      child.kill();
    } catch {
      // 已退出
    }
  }
}

/**
 * 预热 Python：本机首次 spawn 解释器可能要几秒（冷启动/杀软扫描），
 * 而提竿必须在 1.7s 的咬钩窗口内送达——先跑一次只 import 的进程把缓存热起来。
 */
async function warmUpPython() {
  await new Promise((resolve) => {
    const child = spawn(pythonBin, ['-c', 'import asyncio, websockets'], { cwd: controllerDir, stdio: 'ignore' });
    const timer = setTimeout(resolve, 15_000);
    child.on('exit', () => { clearTimeout(timer); resolve(); });
    child.on('error', () => { clearTimeout(timer); resolve(); });
  });
}

async function debugState(page) {
  return page.evaluate(() => window.__tideHarbor.getFishingState());
}

async function waitPhase(page, phase, timeout = 8000) {
  await page.waitForFunction((expected) => window.__tideHarbor?.getFishingState().phase === expected, phase, { timeout });
}

async function main() {
  console.log(`Controller bridge E2E · game=${baseUrl} · sim=${simUrl} · python=${pythonBin}`);
  await warmUpPython();

  // 用硬件 WebGL（不加 --use-angle=swiftshader）：软件渲染会吃满 CPU，把模拟器进程饿到掉帧
  const browser = await chromium.launch({
    executablePath,
    headless: process.env.HEADED !== '1',
    args: ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 640 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    track(page, 'Game');

    // 1. 打开游戏页面（?controller=1 → 自动连接 ws?role=game）
    await page.goto(`${baseUrl}/?controller=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#auth-screen');
    await page.waitForFunction(() => Boolean(window.__tideHarbor), null, { timeout: 10_000 });
    await page.waitForFunction(() => window.__tideHarbor.getControllerState().linkUp === true, null, { timeout: 10_000 });
    const link = await page.evaluate(() => window.__tideHarbor.getControllerState());
    assert(link.linkUp === true, `page connected to controller server (${link.endpoint})`);

    // 2. 注册新账号 → 进入第一个钓点
    await page.locator('#tab-register').click();
    await page.locator('#auth-username').fill(username);
    await page.locator('#auth-password').fill(password);
    await page.locator('#auth-submit').click();
    await page.waitForSelector('#game-shell:not(.is-hidden)', { timeout: 15_000 });
    await page.waitForFunction(() => document.querySelectorAll('.spot-card').length === 3, null, { timeout: 8000 });
    await page.locator('#spot-cards [data-action="enter-spot"]').first().click();
    await page.waitForSelector('#spot-view:not(.is-hidden)', { timeout: 6000 });
    await page.waitForFunction(() => window.__tideHarbor.getFishingState().phase === 'IDLE', null, { timeout: 6000 });
    await page.waitForTimeout(300);

    // 待命模拟器：提竿必须在 1.7s 的咬钩窗口内送达，且本机冷启动 Python 要几秒——
    // 先连好、保持初始姿态静置待命（--trigger-stdin），收到指令的瞬间才开始动作。
    console.log('  → 启动待命模拟器（lift / reel）');
    const liftSim = spawnSim('lift', { duration: 25, leadSeconds: 0.15, triggerStdin: true });
    const reelSim = spawnSim('reel', { duration: 25, triggerStdin: true });
    await page.waitForFunction(() => window.__tideHarbor.getControllerState().phoneConnected === true, null, { timeout: 10_000 });
    await page.waitForTimeout(400);

    // 3. 体感抛竿：模拟器 cast → 游戏 CAST → CASTING
    console.log('  → 体感抛竿（sim: cast）');
    const castSim = spawnSim('cast', { duration: 2.2, leadSeconds: 0.5 });
    await waitPhase(page, 'CASTING', 6000);
    killSim(castSim);
    const afterCast = await debugState(page);
    assert(afterCast.lastCast !== null && afterCast.lastCast.powerPermille >= 120,
      `controller cast reached the game (powerPermille=${afterCast.lastCast?.powerPermille}, distance=${afterCast.lastCast?.distanceMeters?.toFixed?.(1)}m)`);
    assert(afterCast.lastCast.distanceMeters > 5.0, 'cast power produced a distance beyond the 5m minimum');

    // 4. 咬钩 → 体感提竿：收到 BITE 后立刻触发待命的 lift 模拟器 → STRIKE → FIGHTING
    console.log('  → 等待咬钩（BITE），触发 sim: lift');
    await waitPhase(page, 'BITE', 8000);
    triggerSim(liftSim);
    await waitPhase(page, 'FIGHTING', 6000);
    killSim(liftSim);
    const afterStrike = await debugState(page);
    assert(afterStrike.phase === 'FIGHTING' && afterStrike.holding === false,
      'controller lift triggered STRIKE → FIGHTING (not reeling yet)');
    const fishMetaBefore = (await page.locator('#fight-fish-meta').innerText()).trim();
    assert(fishMetaBefore.includes('泄力中'), `fight HUD shows idle tension state (${fishMetaBefore})`);

    // 5. 体感收线：触发待命的 reel 模拟器 → REEL_START（holding=true）→ REEL_STOP（holding=false）
    console.log('  → 体感收线（触发 sim: reel）');
    triggerSim(reelSim);
    await page.waitForFunction(() => window.__tideHarbor.getFishingState().holding === true, null, { timeout: 6000 });
    const reelingMeta = (await page.locator('#fight-fish-meta').innerText()).trim();
    assert(reelingMeta.includes('收线中'), `controller reel/start sends REEL_START (HUD: ${reelingMeta})`);
    await page.waitForFunction(() => window.__tideHarbor.getFishingState().holding === false, null, { timeout: 8000 });
    killSim(reelSim);
    const relaxedMeta = (await page.locator('#fight-fish-meta').innerText()).trim();
    assert(relaxedMeta.includes('泄力中'), `controller reel/stop sends REEL_STOP (HUD: ${relaxedMeta})`);
    const progressText = (await page.locator('#progress-value').innerText()).trim();
    assert(Number.parseInt(progressText, 10) > 0, `reeling made progress (progress=${progressText})`);

    const controllerState = await page.evaluate(() => window.__tideHarbor.getControllerState());
    assert(controllerState.lastEvent?.name === 'reel', `last controller event tracked (${JSON.stringify(controllerState.lastEvent)})`);

    if (browserErrors.length > 0) {
      throw new Error(`Browser reported errors:\n${browserErrors.join('\n')}`);
    }
    console.log('\nCONTROLLER BRIDGE E2E PASSED');
  } finally {
    for (const child of sims) {
      killSim(child);
    }
    await browser.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error('\nCONTROLLER BRIDGE E2E FAILED');
  console.error(error);
  if (browserErrors.length > 0) {
    console.error('Collected browser errors:\n' + browserErrors.join('\n'));
  }
  process.exitCode = 1;
});
