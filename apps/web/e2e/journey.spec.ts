import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const numeric = (page: Page, field: string) => page.locator(`#field-${field} input:not([type="range"])`);
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Design name' });

async function download(page: Page, format: 'pdf' | 'svg' | 'dxf' | 'png'): Promise<{ name: string; data: Buffer }> {
  await page.getByTestId('export-button').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`export-${format}`).click()]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), data: readFileSync(path) };
}

test('register -> describe -> create -> adjust -> save -> reload -> reopen -> edit -> save -> versions -> export', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;

  // register a fresh account
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('tab', { name: 'Register' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('a long test password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'My designs' })).toBeVisible();
  await expect(page.getByText('No designs yet')).toBeVisible();

  // a new design opens as the reference sheet, which is already a full drawing
  await page.getByTestId('new-design').click();
  await expect(page.getByTestId('drawing-sheet')).toBeVisible();
  await expect(page.getByTestId('saved-chip')).toHaveText('Not saved yet');
  await expect(numeric(page, 'spanM')).toHaveValue('25');
  await expect(page.getByTestId('drawing-sheet').locator('text', { hasText: /^Min\.235$/ }).first()).toBeAttached();

  // "Describe your crane" fills the form and marks what it filled
  await page.getByTestId('describe-crane').getByRole('button', { name: /Describe your crane/ }).click();
  await page.getByTestId('describe-crane').getByRole('textbox').fill('5 tonne crane, 21 m span');
  await page.getByTestId('describe-crane').getByRole('button', { name: 'Fill the form' }).click();
  await expect(numeric(page, 'spanM')).toHaveValue('21');
  await expect(page.locator('#field-spanM').getByText('From your description')).toBeVisible();

  // adjust inputs and name
  await numeric(page, 'liftHeightM').fill('7.5');
  await nameInput(page).fill('E2E paint shop crane');
  await expect(page.getByTestId('dirty-chip')).toBeVisible();
  await expect(page.getByTestId('drawing-sheet').locator('text', { hasText: /^21000$/ })).toHaveCount(1);

  // an invalid value is explained and the drawing is kept, dimmed
  await numeric(page, 'spanM').fill('99');
  await expect(page.getByTestId('issues-errors')).toContainText('Span must be at most 31.5 m');
  await expect(page.getByText('Showing the last valid drawing')).toBeVisible();
  await numeric(page, 'spanM').fill('21');
  await expect(page.getByTestId('issues-errors')).toHaveCount(0);

  // undo brings the previous value back
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(numeric(page, 'spanM')).not.toHaveValue('21');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(numeric(page, 'spanM')).toHaveValue('21');
  await expect(nameInput(page)).toHaveValue('E2E paint shop crane');

  // save
  await page.getByTestId('save-button').click();
  await expect(page.getByTestId('saved-chip')).toContainText('Saved v1');
  await expect(page).toHaveURL(/\/design\/[a-z0-9]+$/);
  const designUrl = page.url();

  // reload: everything comes back from the database
  await page.reload();
  await expect(nameInput(page)).toHaveValue('E2E paint shop crane');
  await expect(numeric(page, 'spanM')).toHaveValue('21');

  // list shows it; reopen from the list
  await page.getByRole('link', { name: 'My designs' }).first().click();
  await expect(page.getByRole('button', { name: /^Open E2E paint shop crane/ })).toBeVisible();
  await page.getByRole('button', { name: /^Open E2E paint shop crane/ }).click();
  await expect(page).toHaveURL(designUrl);

  // edit and save again
  await numeric(page, 'spanM').fill('15');
  await page.getByRole('button', { name: 'Sheet and title block' }).click();
  await page.getByLabel('Notes').fill('Revised for the smaller bay.');
  await page.getByTestId('save-button').click();
  await expect(page.getByTestId('saved-chip')).toContainText('Saved v2');

  // checks, with a plain-language reason and the disclaimer
  await page.getByRole('tab', { name: /Checks/ }).click();
  await page.getByTestId('check-required-stiffness').getByRole('button', { name: 'Why?' }).click();
  await expect(page.getByTestId('check-required-stiffness')).toContainText('Midspan deflection');
  await expect(page.getByTestId('checks-footer')).toContainText('Not a certified design');

  // dimensions link to their sources; the technical-data table is bound to the inputs
  await page.getByRole('tab', { name: 'Dimensions' }).click();
  await page.getByTestId('dim-hookApproachL').getByRole('button').first().click();
  await expect(page.getByTestId('dim-hookApproachL')).toContainText('F-21');
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.getByTestId('technical-table')).toContainText('TRAVELLING SPEED');

  // version history: restore v1 as a new version
  await page.getByTestId('versions-button').click();
  const dialog = page.getByRole('dialog', { name: 'Versions' });
  await expect(dialog.getByTestId('version-2')).toContainText('Current');
  await dialog.getByTestId('version-1').click();
  await dialog.getByTestId('restore-version').click();
  await expect(page.getByTestId('saved-chip')).toContainText('Saved v3');
  await page.getByRole('tab', { name: /Inputs/ }).click();
  await expect(numeric(page, 'spanM')).toHaveValue('21');

  // export every format; each is a real file
  const pdf = await download(page, 'pdf');
  expect(pdf.name).toMatch(/^E2E-paint-shop-crane-v3\.pdf$/);
  expect(pdf.data.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.data.length).toBeGreaterThan(5000);

  const svg = await download(page, 'svg');
  expect(svg.data.toString('utf8')).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
  expect(svg.data.toString('utf8')).toContain('E2E paint shop crane');

  const dxf = await download(page, 'dxf');
  expect(dxf.data.toString('utf8')).toContain('SECTION');
  expect(dxf.data.toString('utf8').trimEnd().endsWith('EOF')).toBe(true);

  const png = await download(page, 'png');
  expect(png.data.subarray(1, 4).toString()).toBe('PNG');
  expect(png.data.length).toBeGreaterThan(20_000);

  // delete with confirmation
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByTestId('delete-design').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No designs yet')).toBeVisible();
});

test('demo login opens the reference sheet, and another account cannot open it', async ({ page, browser }) => {
  await page.goto('/login');
  await page.getByTestId('demo-login').click();
  await expect(page.getByRole('button', { name: /^Open Reference sheet/ })).toBeVisible();
  await page.getByRole('button', { name: /^Open Reference sheet/ }).click();
  await expect(page.getByTestId('drawing-sheet')).toBeVisible();
  const url = page.url();

  const other = await browser.newPage();
  await other.goto('/login');
  await other.getByRole('tab', { name: 'Register' }).click();
  await other.getByLabel('Email').fill(`e2e-other-${Date.now()}@example.com`);
  await other.getByLabel('Password').fill('another long password');
  await other.getByRole('button', { name: 'Create account' }).click();
  await expect(other.getByRole('heading', { name: 'My designs' })).toBeVisible();
  await other.goto(url);
  await expect(other.getByText('That design belongs to another account.')).toBeVisible();
  await other.close();
});
