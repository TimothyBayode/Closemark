import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { getWallets } from '@wallet-standard/app'
import type { Wallet, WalletAccount } from '@wallet-standard/base'
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from '@wallet-standard/features'
import type { SolanaSignTransactionFeature } from '@solana/wallet-standard-features'
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js'
import { preservesLegacyMessage } from '@/lib/legacy-wallet-transaction'
import type { PredictWallet } from '@/lib/predict-market'

const CHAIN = 'solana:devnet'
/** Remembers which wallet authenticated this browser so a reload reconnects it. */
const STORAGE_KEY = 'closemark.wallet'

export type SolanaWallet = Wallet & {
  features: StandardConnectFeature & SolanaSignTransactionFeature & Partial<StandardEventsFeature & StandardDisconnectFeature>
}

function supportsTrading(wallet: Wallet): wallet is SolanaWallet {
  if (!('standard:connect' in wallet.features) || !('solana:signTransaction' in wallet.features)) return false
  const feature = wallet.features['solana:signTransaction'] as SolanaSignTransactionFeature['solana:signTransaction']
  return Array.isArray(feature.supportedTransactionVersions) && feature.supportedTransactionVersions.includes('legacy')
}

function devnetAccount(accounts: readonly WalletAccount[]) {
  return accounts.find(account => account.chains.includes(CHAIN) && account.features.includes('solana:signTransaction'))
}

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

/** Dev-only evidence when a signature changes bytes we did not allow. */
function reportWalletMismatch(wallet: SolanaWallet, sent: Transaction | VersionedTransaction, received: Transaction | VersionedTransaction, before: Uint8Array, after: Uint8Array) {
  if (!import.meta.env.DEV) return
  let firstDifferingByte = -1
  for (let index = 0; index < Math.min(before.length, after.length); index += 1) {
    if (before[index] !== after[index]) { firstDifferingByte = index; break }
  }
  const programIds = (value: Transaction | VersionedTransaction) => (value instanceof Transaction
    ? value.instructions.map(instruction => instruction.programId.toBase58())
    : value.message.compiledInstructions.map(instruction => value.message.staticAccountKeys[instruction.programIdIndex]?.toBase58() ?? 'unknown'))
  console.error('[wallet] the wallet changed the transaction while signing', {
    wallet: wallet.name,
    beforeLength: before.length,
    afterLength: after.length,
    firstDifferingByte,
    beforePrograms: programIds(sent),
    afterPrograms: programIds(received),
    beforeBase64: toBase64(before),
    afterBase64: toBase64(after),
  })
}

export function walletSigner(wallet: SolanaWallet, account: WalletAccount): PredictWallet {
  async function signTransaction<T extends Transaction | VersionedTransaction>(transaction: T): Promise<T> {
    const legacy = transaction instanceof Transaction
    const bytes = legacy ? transaction.serialize({ requireAllSignatures: false, verifySignatures: false }) : transaction.serialize()
    const message = legacy ? transaction.serializeMessage() : transaction.message.serialize()
    const [signed] = await wallet.features['solana:signTransaction'].signTransaction({ account, chain: CHAIN, transaction: bytes })
    if (!signed) throw new Error('The wallet did not return a signed transaction.')
    const result = legacy ? Transaction.from(signed.signedTransaction) : VersionedTransaction.deserialize(signed.signedTransaction)
    const signedMessage = result instanceof Transaction ? result.serializeMessage() : result.message.serialize()
    if (message.length !== signedMessage.length || message.some((byte, index) => byte !== signedMessage[index])) {
      // Wallets may append a compute-budget instruction (priority fee or CU
      // limit) while signing. That cannot move funds, so accept exactly that
      // change; anything else means the approved transaction was altered.
      if (legacy && result instanceof Transaction && preservesLegacyMessage(message, result)) {
        if (import.meta.env.DEV) {
          console.info('[wallet] kept the added compute-budget instruction from', wallet.name)
        }
        return result as T
      }
      reportWalletMismatch(wallet, transaction, result, message, signedMessage)
      throw new Error('The wallet changed the transaction. Refresh the quote and try again.')
    }
    return result as T
  }

  return {
    publicKey: new PublicKey(account.publicKey),
    signTransaction,
    signAllTransactions: transactions => Promise.all(transactions.map(transaction => signTransaction(transaction))),
  }
}

export interface WalletConnection {
  wallet: SolanaWallet
  account: WalletAccount
}

interface WalletState {
  /** Wallet Standard wallets that can sign Solana devnet transactions. */
  wallets: SolanaWallet[]
  connected: WalletConnection | null
  address: string | null
  connecting: boolean
  /** True while a remembered wallet is being reconnected after a reload. */
  restoring: boolean
  error: string | null
  connect: (wallet: SolanaWallet) => Promise<void>
  disconnect: () => Promise<void>
}

const WalletContext = createContext<WalletState | null>(null)

/**
 * One wallet connection for the whole app. The header uses it to show either a
 * connect button or the account controls, and every trade ticket reads the same
 * connection, so connecting once is enough to trade anywhere.
 *
 * Authentication here is the wallet's own authorization: an account that can
 * sign Solana devnet transactions. No backend session is created, and nothing
 * is signed just to "log in".
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<SolanaWallet[]>([])
  const [connected, setConnected] = useState<WalletConnection | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const restored = useRef(false)

  const remember = useCallback((name: string | null) => {
    try {
      if (name) window.localStorage.setItem(STORAGE_KEY, name)
      else window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Private mode: the connection still works for this page view.
    }
  }, [])

  useEffect(() => {
    const registry = getWallets()
    const sync = () => {
      const available = registry.get().filter(supportsTrading)
      setWallets(available)
      setConnected(current => current && available.includes(current.wallet) ? current : null)
    }
    const stopRegister = registry.on('register', sync)
    const stopUnregister = registry.on('unregister', sync)
    sync()
    return () => { stopRegister(); stopUnregister() }
  }, [])

  const activeWallet = connected?.wallet
  useEffect(() => activeWallet?.features['standard:events']?.on('change', ({ accounts }) => {
    if (!accounts) return
    setConnected(current => {
      if (current?.wallet !== activeWallet) return current
      const account = devnetAccount(accounts.filter(item => item.address === current.account.address)) ?? devnetAccount(accounts)
      if (!account) remember(null)
      return account ? { wallet: activeWallet, account } : null
    })
  }), [activeWallet, remember])

  const connect = useCallback(async (wallet: SolanaWallet) => {
    setConnecting(true)
    setError(null)
    try {
      const { accounts } = await wallet.features['standard:connect'].connect()
      const account = devnetAccount(accounts)
      if (!account) throw new Error('Enable Solana devnet in your wallet, then reconnect.')
      setConnected({ wallet, account })
      remember(wallet.name)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Wallet connection failed.')
    } finally {
      setConnecting(false)
    }
  }, [remember])

  // Reconnect the wallet this browser authenticated with last time. The wallet
  // reuses its existing authorization, so this normally shows no prompt; if the
  // user revoked it, drop the remembered name and stay signed out.
  useEffect(() => {
    if (restored.current || connected || wallets.length === 0) return
    restored.current = true
    let saved: string | null = null
    try {
      saved = window.localStorage.getItem(STORAGE_KEY)
    } catch {
      saved = null
    }
    if (!saved) return
    const wallet = wallets.find(candidate => candidate.name === saved)
    if (!wallet) {
      remember(null)
      return
    }
    setRestoring(true)
    wallet.features['standard:connect'].connect()
      .then(({ accounts }) => {
        const account = devnetAccount(accounts)
        if (!account) throw new Error('No devnet account.')
        setConnected({ wallet, account })
      })
      .catch(() => { remember(null) })
      .finally(() => setRestoring(false))
  }, [connected, wallets, remember])

  const disconnect = useCallback(async () => {
    const wallet = connected?.wallet
    setConnected(null)
    setError(null)
    remember(null)
    try {
      await wallet?.features['standard:disconnect']?.disconnect()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Wallet disconnect failed.')
    }
  }, [connected, remember])

  return (
    <WalletContext.Provider
      value={{
        wallets,
        connected,
        address: connected?.account.address ?? null,
        connecting,
        restoring,
        error,
        connect,
        disconnect,
      }}
    >
      {children}
    </WalletContext.Provider>
  )
}

export function useWallet(): WalletState {
  const context = useContext(WalletContext)
  if (!context) throw new Error('useWallet must be used inside <WalletProvider>')
  return context
}
