import { useWallet } from '@/contexts/wallet-context'

/**
 * The app has one wallet connection, owned by WalletProvider. This hook is the
 * name trade tickets already use, so they read the same connection as the header.
 */
export const useDevnetWallet = useWallet
export { walletSigner } from '@/contexts/wallet-context'
export type { SolanaWallet } from '@/contexts/wallet-context'
