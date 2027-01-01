import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { handleSearchRequest } from '../functions/api/search.ts';
import { handleContactsRequest } from '../functions/api/contacts.ts';

export const searchOrigin = 'http://127.0.0.1:8080';
const maxRequestBytes = 16 * 1024;
const api = {
  '/api/search': handleSearchRequest,
  '/api/contacts': handleContactsRequest,
};
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export async function searchServiceReady(fetchUpstream = fetch) {
  try {
    const response = await fetchUpstream(`${searchOrigin}/healthz`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(2_000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function readRequestBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxRequestBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createAppServer({ assets = resolve('dist'), fetchUpstream = fetch } = {}) {
  const directory = resolve(assets);
  const env = { SEARCH_PROVIDER: 'searxng', SEARXNG_URL: searchOrigin };

  async function route(request, reply) {
    const url = new URL(request.url, 'http://localhost');
    const handler = Object.hasOwn(api, url.pathname) ? api[url.pathname] : undefined;
    if (handler) {
      if (request.method !== 'POST') {
        reply.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const body = await readRequestBody(request);
      if (body === null) {
        reply.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      const headers = new Headers();
      headers.set('content-type', request.headers['content-type'] ?? 'application/json');
      headers.set('CF-Connecting-IP', request.socket.remoteAddress ?? 'local');
      const response = await handler(
        new Request(url, { method: 'POST', headers, body }),
        env,
        fetchUpstream,
      );
      reply.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), reply);
      else reply.end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      reply.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (url.pathname === '/healthz') {
      const ready = await searchServiceReady(fetchUpstream);
      reply.writeHead(ready ? 200 : 503, { 'Cache-Control': 'no-store' });
      reply.end(request.method === 'HEAD' ? undefined : ready ? 'ok' : 'search unavailable');
      return;
    }

    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = resolve(directory, `.${pathname}`);
    const relativePath = relative(directory, file);
    if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
      reply.writeHead(404).end();
      return;
    }
    try {
      const bytes = await readFile(file);
      reply.writeHead(200, {
        'Content-Type': mimeTypes[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      reply.end(request.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
      reply.writeHead(404).end();
    }
  }

  return createServer((request, reply) => {
    route(request, reply).catch(() => {
      if (reply.headersSent) reply.destroy();
      else reply.writeHead(500).end('Server error');
    });
  });
}
