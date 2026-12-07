import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { toWebRequest, handleNodeRequest } from './node-request.mjs'

/** Runs one request through a throwaway server that echoes what the handler saw. */
async function roundTrip({ method = 'GET', body } = {}) {
  let seen = null
  const server = createServer(async (request, response) => {
    try {
      const web = toWebRequest(request)
      seen = { method: web.method, url: web.url, text: await web.text() }
      await handleNodeRequest(() => new Response('ok'), request, response)
    } catch (error) {
      response.statusCode = 500
      response.end(String(error))
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/deadline/quotes?x=1`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body,
    })
    assert.equal(response.status, 200)
    return seen
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('a JSON body reaches the handler intact', async () => {
  const payload = JSON.stringify({ seriesId: 'fed', trader: 'D74R', side: 'long', quantity: '10' })
  const seen = await roundTrip({ method: 'POST', body: payload })
  // The regression this covers: the body used to arrive empty, so quote and
  // fill requests failed with INVALID_REQUEST in production but not in dev.
  assert.equal(seen.text, payload)
  assert.equal(seen.method, 'POST')
})

test('the query string and path are preserved', async () => {
  const seen = await roundTrip()
  const url = new URL(seen.url)
  assert.equal(url.pathname, '/api/v1/deadline/quotes')
  assert.equal(url.search, '?x=1')
  assert.equal(seen.text, '')
})
