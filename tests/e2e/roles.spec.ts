import { expect, test } from '@playwright/test';
import { capture, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

test('login page shows the intelligence core and local demo accounts', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'COBOT is ready' })).toBeVisible();
  await expect(page.getByText('Local demo accounts')).toBeVisible();
  await capture(page, '00-login');
});

test('wrong password shows a clear error and the core reacts', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('hod@demo.cobot.local');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect');
  await expect(page.locator('[data-core-state="error"]')).toBeVisible();
});

test('HOD: command centre, mentor assignment and audit trail', async ({ page }) => {
  await signIn(page, 'hod');
  await expect(page).toHaveURL(/\/command$/);
  await expect(page.getByRole('heading', { name: /Good to see you, Anaya/ })).toBeVisible();
  await expect(page.getByText('Students without a mentor')).toBeVisible();
  await expect(page.getByText('Department project progression')).toBeVisible();
  await capture(page, '01-hod-command');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Students' }).click();
  const isha = page.getByRole('row', { name: /Isha Desai/ });
  await expect(isha.getByText('No mentor yet')).toBeVisible();
  await isha.getByLabel('Mentor for Isha Desai').selectOption({ label: 'Dr. Leela Iyer' });
  await expect(isha.locator('span', { hasText: 'Dr. Leela Iyer' })).toBeVisible();
  await expect(isha.getByText('No mentor yet')).toHaveCount(0);
  await capture(page, '02-hod-students');

  await page.getByRole('link', { name: 'Aarav Kulkarni' }).click();
  await expect(page.getByRole('heading', { name: 'Aarav Kulkarni' })).toBeVisible();
  await expect(page.getByText('Awaiting evidence')).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Audit trail' }).click();
  await expect(page.getByText('assigned a mentor').first()).toBeVisible();
});

test('faculty: create, publish and assign a problem statement', async ({ page }) => {
  await signIn(page, 'mehta');
  await expect(page).toHaveURL(/\/mentor$/);
  await expect(page.getByRole('heading', { name: 'Good to see you, Prof. Mehta.' })).toBeVisible();
  await capture(page, '03-faculty-overview');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Problem statements' }).click();
  await page.getByRole('button', { name: 'New problem statement' }).click();
  const drawer = page.getByRole('dialog', { name: 'New problem statement' });
  await drawer.getByLabel('Title').fill('Queue-length estimation for the campus canteen');
  await drawer.getByLabel('One-paragraph summary').fill('Estimate canteen queue length from a single camera feed so students can choose when to go.');
  await drawer
    .getByLabel('Full brief')
    .fill('Students waste lunch breaks in long queues. Design a privacy-preserving system that estimates queue length and waiting time.');
  await drawer.getByLabel('Domain').fill('Computer vision');
  await drawer.getByLabel('Expected outcomes').fill('Estimation pipeline\nPrivacy assessment');
  await drawer.getByRole('button', { name: 'Publish' }).click();
  await expect(drawer).toBeHidden();

  const card = page.getByRole('article').filter({ hasText: 'Queue-length estimation' });
  await expect(card.getByText('Published')).toBeVisible();
  await card.getByRole('button', { name: 'Assign to students' }).click();
  const assign = page.getByRole('dialog', { name: 'Assign to students' });
  await assign.getByRole('checkbox', { name: /Rohan Shetty/ }).check();
  await assign.getByRole('button', { name: /Assign to 1 student/ }).click();
  await expect(assign).toBeHidden();
  await expect(card.getByText('1 assigned')).toBeVisible();
  await capture(page, '04-faculty-problems');

  // Faculty only sees their own students.
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'My students' }).click();
  await expect(page.getByRole('link', { name: 'Rohan Shetty' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Meera Joshi' })).toHaveCount(0);
});

test('student: workspace shows brief, roadmap and project memory, never telemetry', async ({ page }) => {
  await signIn(page, 'aarav');
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Campus energy monitoring with low-cost edge sensors' })).toBeVisible();
  const memory = page.getByRole('complementary', { name: 'Project memory' });
  await expect(memory.getByText('Use split-core CT sensors instead of inline meters')).toBeVisible();
  await expect(memory.getByText('Proposed — needs your decision')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Brief and roadmap' }).getByText('Scope and success criteria agreed')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conversation with COBOT' }).getByText(/can review them/)).toBeVisible();

  const text = (await page.locator('body').innerText()).toLowerCase();
  for (const forbidden of ['rubric', 'assessment', 'learning curve', 'confidence', 'evaluator']) expect(text).not.toContain(forbidden);
  await capture(page, '05-student-workspace');

  // Navigating to staff areas redirects; the API itself refuses.
  await page.goto('/command');
  await expect(page).toHaveURL(/\/workspace$/);
  const api = await page.request.get('/api/hod/overview');
  expect(api.status()).toBe(403);
});

test('student workspace adapts to mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, 'aarav');
  await expect(page.getByRole('tab', { name: 'COBOT' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Project memory' }).click();
  await expect(page.getByRole('tabpanel').getByText('Agreed scope')).toBeVisible();
  await capture(page, '06-student-mobile');
});

test('sign out revokes access', async ({ page }) => {
  await signIn(page, 'iyer');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/faculty/overview')).status()).toBe(401);
});
