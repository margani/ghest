import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportFile } from '../www/js/store.js';

// Stand-in for the browser: a share sheet that fails with `error`, and a record of downloads.
function browser(error) {
  const downloads = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { canShare: () => true, share: async () => { throw error; } },
  });
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.download); } }) };
  return downloads;
}

test('export downloads the file when the browser refuses to share it (#125)', async () => {
  const downloads = browser(new DOMException('Permission denied', 'NotAllowedError'));
  await exportFile({ app: 'ghest' }, '2026-12-27');
  assert.deepEqual(downloads, ['ghest-2026-12-27.json']);
});

test('export does not download when the user cancels the share sheet', async () => {
  const downloads = browser(new DOMException('Share canceled', 'AbortError'));
  await assert.rejects(exportFile({ app: 'ghest' }, '2026-12-27'), { name: 'AbortError' });
  assert.deepEqual(downloads, []);
});
