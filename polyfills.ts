// Solana's SDKs expect a Node-style Buffer in the browser. Install it before any
// module that imports @solana/web3.js is evaluated.
import { Buffer } from 'buffer'

if (!globalThis.Buffer) {
  Object.assign(globalThis, { Buffer })
}
