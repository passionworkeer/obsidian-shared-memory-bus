import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { checkMcpHealth } from '../../../scripts/test-all.js';

const ready = { ok: true, initialized: true, serverId: 'memory-retrieval' };

test('MCP readiness checks the proxy and initialized child over GET /healthz', async () => {
  const result = await checkMcpHealth(async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:9338/healthz');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(ready);
  }, 3000, {});
  assert.equal(result.status, 'pass');
});

test('MCP readiness follows the split or monolithic spawn plan and base port', async () => {
  for (const mode of ['split', 'monolithic', 'all']) {
    const env = { AI_MEMORY_BASE_PORT: '10000', AI_MEMORY_SERVER_MODE: mode };
    let requested;
    const result = await checkMcpHealth(async (url) => {
      requested = url;
      return Response.json({ ...ready, serverId: mode === 'split' ? 'memory-retrieval' : 'memory' });
    }, 3000, env);
    assert.equal(requested, 'http://127.0.0.1:10008/healthz');
    assert.equal(result.status, 'pass');
  }
});

test('invalid MCP configuration fails without probing a fallback port', async () => {
  for (const env of [
    { AI_MEMORY_BASE_PORT: 'oops' }, { AI_MEMORY_BASE_PORT: '0' },
    { AI_MEMORY_BASE_PORT: '65535' }, { AI_MEMORY_SERVER_MODE: 'invalid' },
  ]) {
    let contacted = false;
    const result = await checkMcpHealth(async () => {
      contacted = true;
      return Response.json(ready);
    }, 3000, env);
    assert.equal(contacted, false);
    assert.equal(result.status, 'fail');
    assert.match(result.message, /AI_MEMORY_(BASE_PORT|SERVER_MODE)/);
  }
});

test('MCP readiness rejects missing identities and both topology mismatches', async () => {
  for (const [mode, serverId] of [
    ['split', undefined],
    ['split', 'memory'],
    ['monolithic', 'memory-retrieval'],
    ['all', 'memory-retrieval'],
  ]) {
    const result = await checkMcpHealth(
      async () => Response.json({ ...ready, serverId }),
      3000,
      { AI_MEMORY_SERVER_MODE: mode },
    );
    assert.equal(result.status, 'fail');
    assert.match(result.message, /serverId/);
  }
});

test('MCP readiness rejects stale, uninitialized or malformed responses', async () => {
  for (const response of [
    Response.json(ready, { status: 503 }),
    Response.json(ready, { status: 405 }),
    Response.redirect('http://127.0.0.1:9338/other'),
    Response.json({ ...ready, ok: false }),
    Response.json({ ...ready, initialized: false }),
    Response.json({ ...ready, initialized: undefined }),
    Response.json({ ...ready, ok: 'true' }),
    new Response('invalid JSON'),
  ]) {
    assert.equal((await checkMcpHealth(async () => response, 3000, {})).status, 'fail');
  }
});

test('only a refused connection skips the optional MCP check', async () => {
  for (const [code, expected] of [['ECONNREFUSED', 'skip'], ['ECONNRESET', 'fail']]) {
    const result = await checkMcpHealth(async () => {
      throw new TypeError('fetch failed', { cause: { code } });
    }, 3000, {});
    assert.equal(result.status, expected);
  }
});

test('a stalled MCP check times out and fails the suite', async () => {
  const result = await checkMcpHealth(async (_, { signal }) => {
    await delay(1000, null, { signal });
    return Response.json(ready);
  }, 10, {});
  assert.equal(result.status, 'fail');
  assert.match(result.message, /timed out/);
});
