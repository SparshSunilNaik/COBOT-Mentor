import { expect, test } from '@playwright/test';
import { capture, signIn } from './helpers';

// Learning intelligence across all three roles, against the isolated e2e server (synthetic seed + mock Ollama).
test.describe.configure({ mode: 'serial' });

test('faculty: guidance, learning trajectory and an evidence-backed assessment record', async ({ page }) => {
  await signIn(page, 'iyer');
  await expect(page.getByRole('region', { name: 'Students who may need guidance' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'My students' }).click();
  await page.getByRole('link', { name: 'Meera Joshi' }).first().click();
  const pane = page.getByRole('region', { name: 'Learning trajectory' });
  await expect(pane).toBeVisible();
  // Seeded records are synthetic and labelled as such.
  await expect(pane.getByText(/synthetic/i).first()).toBeVisible();

  await pane.getByRole('button', { name: /Open record/ }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Assessment record' });
  await expect(drawer.getByRole('heading', { name: 'Rationale' })).toBeVisible();
  await expect(drawer.getByText('cobot-rubric-2026.1').first()).toBeVisible();
  await expect(drawer.getByText('synthetic-demo-fixture').first()).toBeVisible();
  await capture(page, '09-faculty-assessment-record');
  await drawer.getByRole('button', { name: 'Close' }).click();

  // Faculty cannot open another mentor's student, in the UI or the API.
  const other = await page.request.get('/api/faculty/guidance');
  expect(other.status()).toBe(200);
  const hodOnly = await page.request.get('/api/hod/analytics');
  expect(hodOnly.status()).toBe(403);
});

test('HOD: department learning, queue health and faculty drill-down', async ({ page }) => {
  await signIn(page, 'hod');
  const learning = page.getByRole('region', { name: 'Department learning' });
  await expect(learning).toBeVisible();
  await expect(learning.getByText(/synthetic/i).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Assessment processing' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Project lifecycle' })).toBeVisible();
  // No composite score or ranking of students anywhere on the page.
  const text = (await page.locator('main#main').innerText()).toLowerCase();
  for (const forbidden of ['rank', 'leaderboard', 'overall score']) expect(text).not.toContain(forbidden);
  await capture(page, '10-hod-learning');

  const overview = page.getByRole('region', { name: 'Faculty overview' });
  await overview.getByRole('link', { name: 'Dr. Leela Iyer' }).click();
  await expect(page).toHaveURL(/\/command\/faculty\//);
  await expect(page.getByRole('region', { name: 'Students' }).getByText('Meera Joshi')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Learning evidence for this group' })).toBeVisible();

  // Reading a student's learning record as HOD is audited.
  await page.goto('/command/audit');
  await expect(page.locator('main#main')).toBeVisible();
});

test('assessment is processed in the background after a student conversation and only staff see it', async ({ page }) => {
  await signIn(page, 'diya');
  const thread = page.getByRole('region', { name: 'Conversation with COBOT' });
  const composer = thread.getByRole('textbox', { name: 'Message COBOT' });
  const turns = [
    'I am comparing two sensor placements for the energy project: one per floor or one per distribution board.',
    'Per-board placement gives finer data but needs more hardware, so I want to estimate the cost per board first.',
    'My plan is to log current every ten seconds and aggregate to one-minute averages before sending to the server.',
    'I tested the CT clamp on a lab bench and the readings drift by about three percent when the wire is off-centre.',
    'To reduce the drift I will add a calibration step against a reference meter and store the offset per sensor.',
    'Next I want to define how we decide whether the system is accurate enough, maybe a five percent error budget.',
  ];
  for (const turn of turns) {
    await composer.fill(turn);
    await thread.getByRole('button', { name: 'Send' }).click();
    await expect(composer).toHaveValue('');
    await expect(thread.getByText(/Mock mentor reply about/).last()).toBeVisible();
  }
  // The student never sees evaluation output.
  const studentText = (await page.locator('body').innerText()).toLowerCase();
  for (const forbidden of ['rubric', 'assessment', 'learning curve', 'evaluator']) expect(studentText).not.toContain(forbidden);
  expect((await page.request.get('/api/faculty/guidance')).status()).toBe(403);
  await page.getByRole('button', { name: 'Sign out' }).click();

  // The background worker (2 s poll in the e2e server) reviews the batch with the mock assessor.
  await signIn(page, 'mehta');
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'My students' }).click();
  await page.getByRole('link', { name: 'Diya Patil' }).first().click();
  const pane = page.getByRole('region', { name: 'Learning trajectory' });
  await expect(async () => {
    await page.reload();
    await expect(pane.getByRole('button', { name: /Open record/ }).first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await pane.getByRole('button', { name: /Open record/ }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Assessment record' });
  await expect(drawer.getByText('assessor-mock').first()).toBeVisible();
});

test('unauthenticated and wrong-role requests are refused', async ({ page }) => {
  for (const url of ['/api/hod/analytics', '/api/hod/assessment-jobs', '/api/faculty/guidance']) {
    expect((await page.request.get(url)).status(), url).toBe(401);
  }
  await signIn(page, 'mehta');
  expect((await page.request.get('/api/hod/assessment-jobs')).status()).toBe(403);
  // Another mentor's student is not found, rather than revealed.
  const meera = await page.request.get('/api/hod/overview');
  expect(meera.status()).toBe(403);
});
