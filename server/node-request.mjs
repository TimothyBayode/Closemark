// Adapts a Node IncomingMessage/ServerResponse pair to a web Request/Response.
import { Readable } from 'node:stream'

export async function handleNodeRequest(handler, request, response) {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  const init = { method: request.method, headers: request.headers }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = Readable.toWeb(request)
    init.duplex = 'half'
  }
  const result = await handler(new Request(url, init))
  response.statusCode = result.status
  result.headers.forEach((value, key) => response.setHeader(key, value))
  response.end(Buffer.from(await result.arrayBuffer()))
}
