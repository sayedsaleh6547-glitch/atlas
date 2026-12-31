import assert from 'node:assert/strict';
import test from 'node:test';
import { createE2BDesktopProviderFromEnv } from '../../server/computer/e2bDesktop.ts';

const hasKey = Boolean((process.env.E2B_API_KEY || '').trim());

// This is the only test that can prove real E2B behavior. It is skipped unless
// E2B_API_KEY exists in the server environment. It spends real E2B sandbox time.
test(
  'real E2B desktop: shell, files, screenshot and cleanup',
  { skip: hasKey ? false : 'E2B_API_KEY is not set', timeout: 300_000 },
  async () => {
    const provider = createE2BDesktopProviderFromEnv();
    assert.equal(provider.available, true, 'provider must read E2B_API_KEY from env');
    assert.equal(provider.template, 'desktop', 'must use the ready-made E2B desktop template');

    const runtime = await provider.createRuntime('atlas-integration-test');
    try {
      const echo = await runtime.runCommand('echo atlas-e2b-ok && uname -s', { timeoutMs: 60_000 });
      assert.equal(echo.exitCode, 0, `stderr: ${echo.stderr}`);
      assert.match(echo.stdout, /atlas-e2b-ok/);

      const integrationContent = 'atlas-integration-content';
      const write = await runtime.writeFile('/home/user/atlas-integration.txt', integrationContent);
      assert.equal(write.byteLength, Buffer.byteLength(integrationContent, 'utf8'));
      const read = await runtime.readTextFile('/home/user/atlas-integration.txt', 10_000);
      assert.equal(read.content, integrationContent);
      assert.equal(read.sha256, write.sha256);

      const listed = await runtime.listFiles('/home/user');
      assert.ok(listed.some((entry) => entry.path.endsWith('atlas-integration.txt')));

      const failing = await runtime.runCommand('exit 3', { timeoutMs: 30_000 });
      assert.equal(failing.exitCode, 3);
      assert.equal(failing.ok, false);

      const shot = await runtime.screenshot();
      assert.ok(shot.bytes.byteLength > 0, 'screenshot must contain PNG bytes');
      assert.match(shot.sha256, /^[0-9a-f]{64}$/);
    } finally {
      await runtime.kill();
    }
  }
);
