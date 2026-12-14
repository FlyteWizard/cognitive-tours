import { test, expect } from '@playwright/test';

const map = {
  waypoints: [
    { id: 'import-w1', label: 'Imported feature', type: 'Feature', position: { x: 0, y: 0 } },
    { id: 'import-w2', label: 'Imported goal', type: 'Goal', position: { x: 200, y: 0 } },
  ],
  edges: [{ id: 'import-e1', source: 'import-w1', target: 'import-w2' }],
  tours: [{ id: 'import-t1', name: 'Imported tour', description: '', stops: [{ waypointId: 'import-w1' }] }],
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cognitive-tours:start-here-seen', '1'));
  await page.route('**/api/data', route => route.fulfill({ json: { waypoints: [], edges: [], tours: [] } }));
});

test('previews a valid file and imports only after confirmation', async ({ page }) => {
  let posts = 0;
  await page.route('**/api/import', route => {
    posts++;
    expect(route.request().postDataJSON()).toEqual(map);
    return route.fulfill({ json: map });
  });
  await page.goto('/');
  const file = page.getByLabel('Import a Cognitive Tours JSON backup');
  await file.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert').filter({ hasText: 'The file is not valid JSON.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import map' })).toHaveCount(0);
  await file.setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)) });
  await expect(page.getByText('2 waypoints, 1 link, 1 tour')).toBeVisible();
  expect(posts).toBe(0);
  await page.getByRole('button', { name: 'Import map' }).click();
  await expect(page.locator('.react-flow__node', { hasText: 'Imported feature' })).toBeVisible();
  expect(posts).toBe(1);
});

test('imports copies into a populated map without hiding existing waypoints', async ({ page }) => {
  const existing = {
    waypoints: [{ id: 'existing', label: 'Existing waypoint', type: 'Goal', position: { x: 0, y: 0 } }],
    edges: [], tours: [],
  };
  const imported = {
    waypoints: map.waypoints.map((w, index) => ({ ...w, id: `copy-${index}`, position: { x: w.position.x + 300, y: w.position.y } })),
    edges: [{ id: 'copy-edge', source: 'copy-0', target: 'copy-1' }],
    tours: [{ ...map.tours[0], id: 'copy-tour', stops: [{ waypointId: 'copy-0' }] }],
  };
  await page.addInitScript(() => localStorage.setItem('cognitiveTours.seen', JSON.stringify({ waypoints: [], stops: [] })));
  await page.route('**/api/data', route => route.fulfill({ json: existing }));
  await page.route('**/api/import', route => route.fulfill({ json: imported }));
  await page.goto('/');
  await expect(page.locator('.react-flow__node', { hasText: 'Existing waypoint' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'Existing waypoint' }).locator('[data-new]'))
    .toHaveAttribute('data-new', 'true');
  await page.getByRole('button', { name: 'Import JSON' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import JSON' });
  await expect(dialog).toContainText('another copy');
  await dialog.getByLabel('Import a Cognitive Tours JSON backup').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)),
  });
  await dialog.getByRole('button', { name: 'Import map' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.react-flow__node', { hasText: 'Existing waypoint' })).toBeVisible();
  await expect(page.locator('.react-flow__node', { hasText: 'Existing waypoint' }).locator('[data-new]'))
    .toHaveAttribute('data-new', 'true');
  await expect(page.locator('.react-flow__node', { hasText: 'Imported feature' })).toBeVisible();
  await expect(page.locator('#tour-select option', { hasText: 'Imported tour' })).toHaveCount(1);
});
