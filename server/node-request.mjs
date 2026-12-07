// Adapts a Node IncomingMessage/ServerResponse pair to a web Request/Response.
import { Readable } from 'node:stream'

/**
 * Builds a web Request from a Node request.
 *
 * Handlers parse JSON bodies, and `new Request(url, { body: incomingMessage })`
 * silently yields an empty body, so the Node stream must be wrapped with
 * `Readable.toWeb` for the payload to reach the handler.
 */
export function toWebRequest(request) {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  const init = { method: request.method, headers: request.headers }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = Readable.toWeb(request)
    init.duplex = 'half'
  }
  return new Request(url, init)
}

export async function handleNodeRequest(handler, request, response) {
  const result = await handler(toWebRequest(request))
  response.statusCode = result.status
  result.headers.forEach((value, key) => response.setHeader(key, value))
  response.end(Buffer.from(await result.arrayBuffer()))
}
