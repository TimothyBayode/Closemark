import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRpcProxy, failureCode, MAX_BODY_BYTES, probeRpc } from './rpc-proxy.mjs'

/** A stand-in devnet that records what the proxy forwarded. */
async function withUpstream(handler, run) {
  const seen = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    seen.push({ method: request.method, body })
    const reply = handler(body)
    response.statusCode = reply.status ?? 200
    for (const [key, value] of Object.entries(reply.headers ?? {})) response.setHeader(key, value)
    response.end(reply.body ?? '')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    return await run(`http://127.0.0.1:${port}/?api_key=secret`, seen)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

const rpc = (method = 'getSlot') => JSON.stringify({ jsonrpc: '2.0', id: 1, method })

test('forwards a JSON-RPC call and returns the upstream result', async () => {
  await withUpstream(
    body => ({ body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: 42 }), headers: { 'content-type': 'application/json' } }),
    async (upstream, seen) => {
      const proxy = createRpcProxy({ upstream })
      const response = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: rpc() }))
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { jsonrpc: '2.0', id: 1, result: 42 })
      // The credential lives on the upstream URL alone; the browser never sends it.
      assert.equal(seen[0].body, rpc())
      assert.ok(!seen[0].body.includes('api_key'))
    },
  )
})

test('passes a 429 and its retry-after through untouched', async () => {
  await withUpstream(
    () => ({ status: 429, headers: { 'retry-after': '7' }, body: '{"error":{"code":429}}' }),
    async upstream => {
      const response = await createRpcProxy({ upstream })(
        new Request('http://localhost/api/rpc', { method: 'POST', body: rpc() }),
      )
      assert.equal(response.status, 429)
      // web3.js reads this header to decide how long to pause.
      assert.equal(response.headers.get('retry-after'), '7')
    },
  )
})

test('refuses anything that is not a JSON-RPC POST', async () => {
  const proxy = createRpcProxy({ upstream: 'http://127.0.0.1:1/unused' })

  const get = await proxy(new Request('http://localhost/api/rpc'))
  assert.equal(get.status, 405)

  const notJson = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: 'hello' }))
  assert.equal(notJson.status, 400)

  const wrongShape = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: '{"id":1}' }))
  assert.equal(wrongShape.status, 400)

  const emptyBatch = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: '[]' }))
  assert.equal(emptyBatch.status, 400)
})

test('rejects an oversized body before reading it', async () => {
  const proxy = createRpcProxy({ upstream: 'http://127.0.0.1:1/unused' })
  const response = await proxy(new Request('http://localhost/api/rpc', {
    method: 'POST',
    headers: { 'content-length': String(MAX_BODY_BYTES + 1) },
    body: rpc(),
  }))
  assert.equal(response.status, 413)
})

test('an unreachable upstream does not leak the credential', async () => {
  // Port 1 is closed, so the fetch rejects.
  const proxy = createRpcProxy({ upstream: 'http://127.0.0.1:1/?api_key=ORBIT-SECRET' })
  const response = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: rpc() }))
  assert.equal(response.status, 502)
  const text = await response.text()
  assert.ok(!text.includes('ORBIT-SECRET'))
  assert.ok(!text.includes('api_key'))
})

test('an unreachable provider falls back once instead of breaking the page', async () => {
  const events = []
  await withUpstream(
    () => ({ body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: 12345 }) }),
    async upstream => {
      const proxy = createRpcProxy({
        upstream: 'http://127.0.0.1:1/?api_key=ORBIT-SECRET',
        fallback: upstream,
        onFailure: event => events.push(event),
      })
      const response = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: rpc() }))
      assert.equal(response.status, 200)
      assert.equal((await response.json()).result, 12345)
      // The first attempt is reported, so /api/health can say what went wrong.
      assert.equal(events.length, 1)
      assert.equal(events[0].usingFallback, false)
      assert.equal(events[0].willRetry, true)
      assert.ok(events[0].code)
    },
  )
})

test('reports both attempts when no endpoint answers', async () => {
  const events = []
  const proxy = createRpcProxy({
    upstream: 'http://127.0.0.1:1/?api_key=ORBIT-SECRET',
    fallback: 'http://127.0.0.1:2/?api_key=ORBIT-SECRET',
    onFailure: event => events.push(event),
  })
  const response = await proxy(new Request('http://localhost/api/rpc', { method: 'POST', body: rpc() }))
  assert.equal(response.status, 502)
  assert.deepEqual(events.map(event => event.usingFallback), [false, true])
  assert.equal(events[1].willRetry, false)
})

test('probeRpc reports a slot, an HTTP failure or a network code', async () => {
  await withUpstream(
    () => ({ body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: 99 }) }),
    async upstream => {
      const ok = await probeRpc({ url: upstream })
      assert.equal(ok.ok, true)
      assert.equal(ok.slot, 99)
    },
  )
  await withUpstream(
    () => ({ status: 403, body: JSON.stringify({ error: { code: -32404 } }) }),
    async upstream => {
      const denied = await probeRpc({ url: upstream })
      assert.equal(denied.ok, false)
      assert.equal(denied.code, 'HTTP_403')
    },
  )
  const down = await probeRpc({ url: 'http://127.0.0.1:1/?api_key=ORBIT-SECRET' })
  assert.equal(down.ok, false)
  assert.ok(down.code)
  assert.ok(!JSON.stringify(down).includes('ORBIT-SECRET'))
})

test('names the underlying network failure, not just "TypeError"', () => {
  // undici's shape: TypeError('fetch failed') -> cause: AggregateError -> errors[]
  const dns = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new AggregateError([Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })]), {}),
  })
  assert.equal(failureCode(dns), 'ENOTFOUND')

  const refused = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new AggregateError([Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })]), {}),
  })
  assert.equal(failureCode(refused), 'ECONNREFUSED')

  // A timeout has no code at all, so its message is the best label available.
  assert.equal(failureCode(new DOMException('The operation timed out', 'TimeoutError')), 'The operation timed out')

  // undici rejects blocked ports before opening a socket, with a bare message.
  const badPort = Object.assign(new TypeError('fetch failed'), { cause: new Error('bad port') })
  assert.equal(failureCode(badPort), 'bad port')

  // A URL without a scheme fails to parse, and the message quotes the URL —
  // which carries the license key. It must never reach a log or the health body.
  const parse = Object.assign(new TypeError('Failed to parse URL from devnet.rpc.orbitflare.com?api_key=ORBIT-SECRET-123'), {})
  const scrubbed = failureCode(parse)
  assert.ok(!scrubbed.includes('ORBIT-SECRET'), scrubbed)
  assert.ok(scrubbed.includes('api_key=***'), scrubbed)
})
