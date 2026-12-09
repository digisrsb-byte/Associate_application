import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { resolveDesktopAppUrl } = require('../../electron/urlConfig.cjs') as {
  resolveDesktopAppUrl: (opts: Record<string, unknown>) => {
    ok: boolean;
    url?: string;
    reason?: string;
  };
};

const root = path.resolve(__dirname, '../..');

describe('Electron shared HTTPS authentication shell', () => {
  it('refuses packaged localhost / JSON local stacks', () => {
    const denied = resolveDesktopAppUrl({
      packaged: true,
      env: { DESKTOP_APP_URL: 'http://127.0.0.1:3000' },
      userDataPath: path.join(root, 'tmp-user-data-test'),
      resourcesPath: root,
      exeDir: root,
    });
    expect(denied.ok).toBe(false);
  });

  it('allows packaged HTTPS remote backends only', () => {
    const ok = resolveDesktopAppUrl({
      packaged: true,
      env: { DESKTOP_APP_URL: 'https://example.com/app' },
      userDataPath: path.join(root, 'tmp-user-data-test'),
      resourcesPath: root,
      exeDir: root,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.url).toMatch(/^https:\/\//);
  });

  it('does not ship auth.json or server secrets in electron-builder files', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, 'package.json'), 'utf8')
    );
    const files: string[] = pkg.build?.files || [];
    const joined = files.join('\n');
    expect(joined).not.toMatch(/auth\.json/);
    expect(joined).not.toMatch(/\.env/);
    expect(joined).not.toMatch(/server\.ts/);
    expect(files.some((f) => f.includes('electron'))).toBe(true);
  });
});
