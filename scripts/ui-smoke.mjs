#!/usr/bin/env node
// Real-browser smoke test at 390x844 against a production build.
//   npm run build && npm run smoke:ui
// Starts `next start` on a spare port with an empty DATA_DIR and no AI key, drives the main flows in
// Chromium (Playwright), and fails on any console error, page error or horizontal overflow.
// Screenshots go to .smoke/ (git-ignored). Kept out of `npm test` on purpose.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const PORT = process.env.UI_SMOKE_PORT || '3931';
const BASE = process.env.UI_SMOKE_URL || `http://localhost:${PORT}`;
const SHOTS = path.resolve('.smoke');
mkdirSync(SHOTS, { recursive: true });

const CSV = `Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/03/25,UPI-SWIGGY-swiggy@icici-4012,0000401,01/03/25,450.00,,99550.00
02/03/25,SALARY ACME LTD,0000402,02/03/25,,50000.00,149550.00
03/03/25,UPI-BESCOM ELECTRICITY-bescom@sbi-77,0000403,03/03/25,"1,200.00",,148350.00
04/03/25,UPI-BLINKIT-blinkit@yesb-99,0000405,04/03/25,684.50,,147665.50
`;

let server = null;
let dataDir = null;
if (!process.env.UI_SMOKE_URL) {
  dataDir = mkdtempSync(path.join(tmpdir(), 'baant-ui-'));
  server = spawn('npx', ['next', 'start', '-p', PORT], {
    // Empty values win over .env.local, so the smoke never has a Gemini key or a database.
    env: { ...process.env, DATA_DIR: dataDir, DATABASE_URL: '', GEMINI_API_KEY: '', APP_ORIGIN: BASE },
    stdio: 'ignore',
  });
}

const problems = [];
let step = 0;
const fail = (message) => {
  problems.push(message);
  console.log(`FAIL ${message}`);
};

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('server did not start');
}

async function main() {
  await waitForServer();
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') fail(`console error on ${page.url()}: ${msg.text()}`);
  });
  page.on('pageerror', (error) => fail(`page error on ${page.url()}: ${error.message}`));

  const check = async (label, fn) => {
    step += 1;
    try {
      await fn();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) fail(`${label}: horizontal overflow of ${overflow}px`);
      const file = `${String(step).padStart(2, '0')}-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
      await page.screenshot({ path: path.join(SHOTS, file) });
      console.log(`ok   ${label}`);
    } catch (error) {
      fail(`${label}: ${error.message.split('\n')[0]}`);
      await page.screenshot({ path: path.join(SHOTS, `FAILED-${step}.png`) }).catch(() => {});
    }
  };
  const toast = (text) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 5000 });
  const undo = () => page.getByRole('button', { name: 'Undo' }).click();

  await check('first-run setup', async () => {
    await page.goto(BASE);
    await page.getByLabel('What do you call your place?').fill('Flat 4B');
    await page.getByLabel('Your name').fill('Aman');
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByLabel('Flatmate 1', { exact: true }).fill('Riya');
    await page.getByLabel('Flatmate 2', { exact: true }).fill('Arjun');
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByLabel('Amount in rupees').fill('900');
    await page.getByLabel('What was it for?').fill('Blinkit groceries');
    await page.getByRole('button', { name: 'Save and finish' }).click();
    await page.getByRole('heading', { name: /Settle everything in 2 payments/ }).waitFor({ timeout: 5000 });
  });

  await check('add expense', async () => {
    await page.getByRole('link', { name: 'Add expense' }).click();
    for (const k of ['1', '2', '0']) await page.getByRole('button', { name: k, exact: true }).click();
    await page.getByLabel('What was it for?').fill('Wifi bill');
    await page.getByRole('button', { name: /^Save/ }).click();
    await toast('Wifi bill');
    await page.getByRole('link', { name: 'Activity' }).click();
    await page.getByText('Wifi bill').first().waitFor();
  });

  await check('settle plan Paid and Undo', async () => {
    await page.getByRole('link', { name: 'Home' }).click();
    const paid = page.getByRole('button', { name: /as paid$/ }).first();
    await paid.click();
    await toast('as paid');
    await undo();
    await toast('Undone');
    await page.getByRole('button', { name: /as paid$/ }).first().waitFor();
  });

  await check('delete with the button and Undo', async () => {
    await page.getByRole('link', { name: 'Activity' }).click();
    await page.getByRole('button', { name: 'Delete Wifi bill' }).click();
    await toast('Deleted Wifi bill');
    await page.getByRole('button', { name: 'Open Wifi bill' }).waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
    await undo();
    await page.getByText('Wifi bill').first().waitFor();
  });

  await check('delete by swipe and Undo', async () => {
    const row = page.getByRole('button', { name: /Wifi bill/ }).first();
    const box = await row.boundingBox();
    const y = box.y + box.height / 2;
    const cdp = await context.newCDPSession(page);
    const touch = (type, x) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', 360);
    for (const x of [320, 260, 200, 140, 80]) await touch('touchMove', x);
    await touch('touchEnd', 80);
    await toast('Deleted Wifi bill');
    await undo();
    await page.getByText('Wifi bill').first().waitFor();
  });

  await check('activity filters', async () => {
    await page.getByRole('button', { name: 'Payments', exact: true }).click();
    await page.getByText('Nothing matches that.').waitFor();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('button', { name: 'Expenses', exact: true }).click();
    await page.getByText('Blinkit groceries').first().waitFor();
    await page.getByLabel('Search notes').fill('wifi');
    await page.getByText('Blinkit groceries').waitFor({ state: 'detached' });
    await page.getByLabel('Search notes').fill('');
    await page.getByLabel('Filter by person').selectOption({ label: 'Riya' });
    await page.getByLabel('Filter by category').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Clear filters' }).click().catch(() => {});
    await page.getByRole('button', { name: 'All', exact: true }).click();
  });

  await check('person summary', async () => {
    await page.getByRole('link', { name: 'Home' }).click();
    await page.getByRole('link', { name: /Riya/ }).first().click();
    await page.getByRole('heading', { name: /Between you and Riya/ }).waitFor();
  });

  await check('statement import preview confirm and re-import', async () => {
    await page.goto(`${BASE}/import`);
    await page.getByLabel('Paste your statement (CSV text)').fill(CSV);
    await page.getByRole('button', { name: 'Read statement' }).click();
    await page.getByText(/Found 3 payments/).waitFor();
    await page.getByRole('button', { name: 'Select all shared-looking' }).click();
    await page.getByRole('button', { name: /^Add \d+ expense/ }).click();
    await page.getByText(/^Added \d+ expense/).first().waitFor();
    await page.getByRole('button', { name: 'Import another' }).click();
    await page.getByLabel('Paste your statement (CSV text)').fill(CSV);
    await page.getByRole('button', { name: 'Read statement' }).click();
    await page.getByText('Already added').first().waitFor();
  });

  await check('settings notifications and phones', async () => {
    await page.goto(`${BASE}/settings`);
    await page.getByRole('heading', { name: 'Notifications' }).waitFor();
    await page.getByText('Notifications need a shared household.').waitFor();
    await page.getByRole('button', { name: /Share this household/ }).click();
    await page.getByTestId('invite-link').waitFor();
    await page.locator('#notif-status').waitFor({ timeout: 10000 });
    console.log(`     notifications state: ${(await page.locator('#notif-status').innerText()).slice(0, 70)}`);
    await page.getByText('Phones signed in').click();
    await page.getByText('(this phone)').waitFor();
  });

  await check('Hinglish toggle', async () => {
    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'Hinglish' }).click();
    await page.getByRole('link', { name: 'Hisaab' }).waitFor();
    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'English' }).click();
    await page.getByRole('link', { name: 'Activity' }).waitFor();
  });

  await browser.close();
}

try {
  await main();
} catch (error) {
  fail(`crashed: ${error.message}`);
} finally {
  if (server) server.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
if (problems.length > 0) {
  console.log(`\n${problems.length} problem(s). Screenshots in ${SHOTS}`);
  process.exit(1);
}
console.log(`\nUI smoke passed. Screenshots in ${SHOTS}`);
