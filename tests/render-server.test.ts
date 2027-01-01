import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAppServer, searchOrigin } from '../render/server.mjs';

it('serves the production routes while keeping search on the internal SearXNG origin', async () => {
  const assets = await mkdtemp(join(tmpdir(), 'export-desk-render-test-'));
  await writeFile(join(assets, 'index.html'), '<title>Export Desk</title>');
  const upstream: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(searchOrigin);
    expect(new Headers(options?.headers).has('Authorization')).toBe(false);
    if (url.pathname === '/healthz') return new Response('ok');
    expect(url.pathname).toBe('/search');
    expect(url.searchParams.get('format')).toBe('json');
    return Response.json({ results: [{
      url: 'https://bowls.example/products/singing-bowls',
      title: 'Houston Bowl Shop',
      content: 'Our Houston retail store stocks brass singing bowls for sale.',
    }] });
  };
  const server = createAppServer({ assets, fetchUpstream: upstream });
  try {
    const address = await new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const listening = server.address();
        if (listening && typeof listening !== 'string') resolve(`http://127.0.0.1:${listening.port}`);
      });
    });
    expect(await (await fetch(address)).text()).toContain('<title>Export Desk</title>');
    expect((await fetch(`${address}/healthz`)).status).toBe(200);
    const response = await fetch(`${address}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product: 'singing bowls', country: 'United States', location: 'Houston' }),
    });
    expect(response.status).toBe(200);
    const results = await response.json();
    expect(results.sourceMode).toBe('searxng');
    expect(results.directMatches).toHaveLength(1);
    expect(results.directMatches[0].pageAssessments[0].status).toBe('unavailable');
    expect((await fetch(`${address}/api/contacts`, { method: 'POST', body: '{}' })).status).toBe(400);
    expect((await fetch(`${address}/api/search`, { method: 'POST', body: 'x'.repeat(16_385) })).status).toBe(413);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(assets, { recursive: true, force: true });
  }
});
