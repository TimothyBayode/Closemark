import { useEffect, useState } from 'react'
import { getWallets } from '@wallet-standard/app'
import type { Wallet, WalletAccount } from '@wallet-standard/base'
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from '@wallet-standard/features'
import type { SolanaSignTransactionFeature } from '@solana/wallet-standard-features'
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js'
import type { PredictWallet } from '@/lib/predict-market'

const CHAIN = 'solana:devnet'

type SolanaWallet = Wallet & {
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

export function useDevnetWallet() {
  const [wallets, setWallets] = useState<SolanaWallet[]>([])
  const [connected, setConnected] = useState<{ wallet: SolanaWallet; account: WalletAccount } | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      return account ? { wallet: activeWallet, account } : null
    })
  }), [activeWallet])

  async function connect(wallet: SolanaWallet) {
    setConnecting(true)
    setError(null)
    try {
      const { accounts } = await wallet.features['standard:connect'].connect()
      const account = devnetAccount(accounts)
      if (!account) throw new Error('Enable Solana devnet in your wallet, then reconnect.')
      setConnected({ wallet, account })
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Wallet connection failed.')
    } finally {
      setConnecting(false)
    }
  }

  async function disconnect() {
    setConnected(null)
    setError(null)
    try {
      await connected?.wallet.features['standard:disconnect']?.disconnect()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Wallet disconnect failed.')
    }
  }

  return { wallets, connected, connecting, error, connect, disconnect }
}
