import { ComputeBudgetProgram, Message, Transaction, type TransactionInstruction } from '@solana/web3.js'

function sameInstruction(a: TransactionInstruction, b: TransactionInstruction) {
  return a.programId.equals(b.programId) && a.data.equals(b.data)
    && a.keys.length === b.keys.length
    && a.keys.every((key, index) => key.pubkey.equals(b.keys[index].pubkey)
      && key.isSigner === b.keys[index].isSigner && key.isWritable === b.keys[index].isWritable)
}

/** Accept wallet fee adjustments while keeping the instructions the user approved. */
export function preservesLegacyMessage(message: Uint8Array, returned: Transaction) {
  // Solana combines signer and writable flags across the whole message. Decode
  // the approved message too, so an ATA instruction and swap that share an
  // account are compared with the same effective permissions on both sides.
  const approved = Transaction.populate(Message.from(message))
  if (!approved.feePayer || !returned.feePayer?.equals(approved.feePayer)
      || approved.recentBlockhash !== returned.recentBlockhash) return false

  const otherInstructions = (tx: Transaction) => tx.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId))
  const before = otherInstructions(approved)
  const after = otherInstructions(returned)
  return before.length === after.length && before.every((instruction, index) => sameInstruction(instruction, after[index]))
}
