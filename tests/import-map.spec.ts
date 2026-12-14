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

test('reports when another user populated the map before confirmation', async ({ page }) => {
  await page.route('**/api/import', route => route.fulfill({ status: 409, json: { error: 'Map is not empty' } }));
  await page.goto('/');
  await page.getByLabel('Import a Cognitive Tours JSON backup').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)),
  });
  await page.getByRole('button', { name: 'Import map' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'no longer empty' })).toBeVisible();
});
