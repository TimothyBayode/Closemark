import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRpcProxy, MAX_BODY_BYTES } from './rpc-proxy.mjs'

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
