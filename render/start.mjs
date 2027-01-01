import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createAppServer, searchServiceReady } from './server.mjs';

const localSettings = await mkdtemp(join(tmpdir(), 'export-desk-searxng-'));
const settingsFile = join(localSettings, 'settings.yml');
await writeFile(settingsFile, [
  'use_default_settings: true',
  'general:',
  '  debug: false',
  '  enable_metrics: false',
  'search:',
  '  formats: [html, json]',
  'server:',
  '  bind_address: 127.0.0.1',
  '  port: 8080',
  '  public_instance: false',
  '  limiter: false',
  `  secret_key: "${randomBytes(32).toString('hex')}"`,
  '',
].join('\n'), { mode: 0o600, flag: 'wx' });

const search = spawn('/opt/searxng/venv/bin/python', ['-I', '-m', 'searx.webapp'], {
  cwd: '/opt/searxng/src',
  env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', SEARXNG_SETTINGS_PATH: settingsFile },
  stdio: 'inherit',
});
const server = createAppServer();
let stopping = false;

async function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  server.close();
  server.closeAllConnections();
  if (search.exitCode === null && search.signalCode === null) search.kill('SIGTERM');
  await rm(localSettings, { recursive: true, force: true });
}

process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
search.on('error', () => {
  console.error('Could not start SearXNG.');
  void stop(1);
});
search.on('exit', () => {
  if (!stopping) console.error('SearXNG exited.');
  void stop(stopping ? 0 : 1);
});
server.on('error', () => {
  console.error('Could not start the dashboard HTTP server.');
  void stop(1);
});

const deadline = Date.now() + 45_000;
while (!stopping && Date.now() < deadline) {
  if (await searchServiceReady()) {
    if (!stopping) server.listen(Number(process.env.PORT ?? '10000'), '0.0.0.0');
    break;
  }
  await delay(500);
}
if (!stopping && Date.now() >= deadline && !server.listening) {
  console.error('SearXNG did not become ready.');
  await stop(1);
}
