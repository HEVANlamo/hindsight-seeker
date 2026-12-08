import { AppConfig } from '@/constants/app-config'
import type { SignInPayload } from '@solana-mobile/mobile-wallet-adapter-protocol'
import { transact as mwaTransact } from '@solana-mobile/mobile-wallet-adapter-protocol-kit'
import {
  SeekerConnect,
  SeekerConnectError,
  type SeekerConnectErrorCode,
  type SeekerSignInPayload,
  type SeekerSignInResult,
  type StoredAuthorization,
  type WalletAvailability,
} from '@solana-mobile/seeker-connect-react-native'
import {
  type Address,
  appendTransactionMessageInstructions,
  type Base64EncodedWireTransaction,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Decoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'
import type { SolanaCluster as TapCheckCluster } from '@tapcheck/shared'
import {
  type Client,
  createDefaultClient,
  MobileWalletProvider,
  type MobileWalletProviderProps,
  type SignInOutput as MwaSignInOutput,
  type SolanaCluster as WalletUiCluster,
  toUint8Array,
  useMobileWallet,
} from '@wallet-ui/react-native-kit'
import React, {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

export type WalletTransport = 'seeker' | 'mwa'

export interface NormalizedSignInOutput {
  address: string
  signedMessage: number[]
  signature: number[]
}

export interface TapCheckWalletAccount {
  address: Address
  label: string
}

export interface ClusterContextValue {
  cluster: TapCheckCluster
  chainId: 'solana:devnet' | 'solana:mainnet'
  clusterConfig: WalletUiCluster
  setCluster: (cluster: TapCheckCluster) => void
}

export function toSolanaChainId(cluster: TapCheckCluster): 'solana:devnet' | 'solana:mainnet' {
  return cluster === 'mainnet-beta' ? 'solana:mainnet' : 'solana:devnet'
}

export function isWalletCancelledError(error: unknown): boolean {
  if (error instanceof SeekerConnectError) {
    return error.code === ('cancelled' satisfies SeekerConnectErrorCode)
  }

  if (error !== null && typeof error === 'object') {
    const code = 'code' in error ? String(error.code) : ''
    const name = 'name' in error ? String(error.name) : ''
    const message = error instanceof Error ? error.message : 'message' in error ? String(error.message) : ''

    if (code === 'cancelled' || code === 'ERROR_ASSOCIATION_CANCELLED') {
      return true
    }
    if (name === 'CancellationException') {
      return true
    }
    if (
      message.includes('CancellationException') ||
      message.includes('Local association cancelled by user')
    ) {
      return true
    }
  }

  return false
}

export function isSignTransactionsUnsupportedError(error: unknown): boolean {
  if (isWalletCancelledError(error)) {
    return false
  }

  if (error instanceof SeekerConnectError) {
    if (error.code === 'request-declined' || error.code === 'authorization-declined') {
      return false
    }
  }

  if (error !== null && typeof error === 'object') {
    const code = 'code' in error ? String(error.code) : ''
    if (code === 'request-declined' || code === 'authorization-declined') {
      return false
    }
    const name = 'name' in error ? String(error.name) : ''
    const message = error instanceof Error ? error.message : 'message' in error ? String(error.message) : ''
    const lowerMessage = message.toLowerCase()
    const lowerCode = code.toLowerCase()
    const lowerName = name.toLowerCase()

    if (
      lowerCode === '-32601' ||
      lowerCode === 'method_not_supported' ||
      lowerCode.includes('unsupported') ||
      lowerName.includes('unsupported') ||
      lowerMessage.includes('not supported') ||
      lowerMessage.includes('unsupported') ||
      lowerMessage.includes('-32601') ||
      lowerMessage.includes('method_not_supported') ||
      lowerMessage.includes('method not found') ||
      lowerMessage.includes('signtransactions is not') ||
      lowerMessage.includes('does not support')
    ) {
      return true
    }
  }

  return false
}

export async function broadcastSignedTransactionBytes(
  signedTxBytes: Uint8Array,
  targetCluster: TapCheckCluster,
): Promise<string> {
  const base64WireTx = getBase64Decoder().decode(signedTxBytes) as Base64EncodedWireTransaction
  const rpc = createSolanaRpc(AppConfig.getRpcUrl(targetCluster))
  const signature = await rpc
    .sendTransaction(base64WireTx, {
      encoding: 'base64',
      preflightCommitment: 'confirmed',
    })
    .send()
  return String(signature)
}

export function normalizeSeekerSignInResult(result: SeekerSignInResult): NormalizedSignInOutput {
  return {
    address: result.address,
    signedMessage: Array.from(result.signedMessage),
    signature: Array.from(result.signature),
  }
}

export function normalizeMwaSignInResult(result: MwaSignInOutput): NormalizedSignInOutput {
  return {
    address: String(result.account.address),
    signedMessage: Array.from(result.signedMessage),
    signature: Array.from(result.signature),
  }
}

export function normalizeSignInResult(
  result: SeekerSignInResult | MwaSignInOutput,
): NormalizedSignInOutput {
  if ('account' in result && result.account) {
    return normalizeMwaSignInResult(result)
  }
  return normalizeSeekerSignInResult(result as SeekerSignInResult)
}

const ClusterContext = createContext<ClusterContextValue | null>(null)

export function useCluster(): ClusterContextValue {
  const ctx = useContext(ClusterContext)
  if (!ctx) {
    throw new Error('useCluster must be used within a TapCheckWalletProvider')
  }
  return ctx
}

export interface TapCheckWalletContextValue {
  cluster: TapCheckCluster
  chainId: 'solana:devnet' | 'solana:mainnet'
  setCluster: (cluster: TapCheckCluster) => void
  activeTransport: WalletTransport | null
  walletAvailability: WalletAvailability | null
  connected: boolean
  account: TapCheckWalletAccount | undefined
  client: Client
  isConnecting: boolean
  connectWithSeeker: () => Promise<TapCheckWalletAccount>
  connectWithMwa: () => Promise<TapCheckWalletAccount>
  connect: (preferred?: WalletTransport) => Promise<TapCheckWalletAccount>
  disconnect: () => Promise<void>
  signIn: (
    payload: SeekerSignInPayload & SignInPayload,
    preferred?: WalletTransport,
  ) => Promise<NormalizedSignInOutput>
  signAndSendTransactionBytes: (
    txBytes: Uint8Array,
    options?: { targetCluster?: TapCheckCluster; minContextSlot?: bigint },
  ) => Promise<string>
  sendInstructions: (
    instructions: Instruction[],
    options?: { targetCluster?: TapCheckCluster },
  ) => Promise<string>
  signMessage: (message: Uint8Array) => Promise<Uint8Array>
  refreshAvailability: () => Promise<WalletAvailability>
}

const TapCheckWalletContext = createContext<TapCheckWalletContextValue | null>(null)

export function useTapCheckWallet(): TapCheckWalletContextValue {
  const ctx = useContext(TapCheckWalletContext)
  if (!ctx) {
    throw new Error('useTapCheckWallet must be used within a TapCheckWalletProvider')
  }
  return ctx
}

function toSeekerAccount(
  auth: StoredAuthorization | null | undefined,
): TapCheckWalletAccount | undefined {
  const acc = auth?.accounts[0]
  if (!acc) {
    return undefined
  }
  return {
    address: acc.address as Address,
    label: acc.label ?? acc.address,
  }
}

function TapCheckWalletBridge({
  children,
  cluster,
  chainId,
  setCluster,
}: PropsWithChildren<ClusterContextValue>) {
  const mwa = useMobileWallet()
  const [seekerAuth, setSeekerAuth] = useState<StoredAuthorization | null>(null)
  const [preferredTransport, setPreferredTransport] = useState<WalletTransport | null>(null)
  const [walletAvailability, setWalletAvailability] = useState<WalletAvailability | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)
  const sessionVersionRef = useRef(0)
  const currentChainIdRef = useRef(chainId)

  useEffect(() => {
    currentChainIdRef.current = chainId
  }, [chainId])

  const refreshAvailability = useCallback(async (): Promise<WalletAvailability> => {
    try {
      const avail = await SeekerConnect.walletAvailability()
      setWalletAvailability(avail)
      return avail
    } catch {
      setWalletAvailability('none')
      return 'none'
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const versionAtStart = sessionVersionRef.current
    async function syncSeekerForCluster() {
      try {
        await SeekerConnect.configure({
          chain: chainId,
          identity: AppConfig.identity,
        })
        const [avail, restored] = await Promise.all([
          SeekerConnect.walletAvailability().catch(() => 'none' as WalletAvailability),
          SeekerConnect.restore().catch(() => null),
        ])
        if (cancelled || sessionVersionRef.current !== versionAtStart) return
        setWalletAvailability(avail)
        setSeekerAuth((prev) => {
          if (restored && restored.chain === chainId) {
            return restored
          }
          if (prev && prev.accounts.length > 0) {
            return prev
          }
          if (restored && restored.accounts.length > 0) {
            return restored
          }
          return null
        })
      } catch {
        if (!cancelled) {
          setWalletAvailability('none')
        }
      }
    }
    syncSeekerForCluster()
    return () => {
      cancelled = true
    }
  }, [chainId])

  const seekerAccount = useMemo(() => toSeekerAccount(seekerAuth), [seekerAuth])
  const mwaAccount = useMemo<TapCheckWalletAccount | undefined>(
    () =>
      mwa.account
        ? {
            address: mwa.account.address,
            label: mwa.account.label ?? String(mwa.account.address),
          }
        : undefined,
    [mwa.account],
  )

  const activeTransport: WalletTransport | null = useMemo(() => {
    if (preferredTransport === 'seeker' && seekerAccount) return 'seeker'
    if (preferredTransport === 'mwa' && mwaAccount) return 'mwa'
    if (seekerAccount) return 'seeker'
    if (mwaAccount) return 'mwa'
    return null
  }, [mwaAccount, preferredTransport, seekerAccount])

  const account = activeTransport === 'mwa' ? (mwaAccount ?? seekerAccount) : (seekerAccount ?? mwaAccount)
  const connected = Boolean(account)

  const connectWithSeeker = useCallback(async (): Promise<TapCheckWalletAccount> => {
    setIsConnecting(true)
    sessionVersionRef.current += 1
    try {
      await SeekerConnect.configure({
        chain: chainId,
        identity: AppConfig.identity,
      })
      const auth = await SeekerConnect.connect()
      setSeekerAuth(auth)
      setPreferredTransport('seeker')
      const acc = toSeekerAccount(auth)
      if (!acc) {
        throw new Error('Seeker Connect returned no authorized accounts')
      }
      return acc
    } finally {
      setIsConnecting(false)
    }
  }, [chainId])

  const connectWithMwa = useCallback(async (): Promise<TapCheckWalletAccount> => {
    setIsConnecting(true)
    try {
      const mwaAcc = await mwa.connect()
      setPreferredTransport('mwa')
      return {
        address: mwaAcc.address,
        label: mwaAcc.label ?? String(mwaAcc.address),
      }
    } finally {
      setIsConnecting(false)
    }
  }, [mwa])

  const connect = useCallback(
    async (preferred?: WalletTransport): Promise<TapCheckWalletAccount> => {
      if (preferred === 'mwa') {
        return connectWithMwa()
      }
      if (preferred === 'seeker') {
        return connectWithSeeker()
      }
      const avail = walletAvailability ?? (await refreshAvailability())
      if (avail === 'certified') {
        return connectWithSeeker()
      }
      return connectWithMwa()
    },
    [connectWithMwa, connectWithSeeker, refreshAvailability, walletAvailability],
  )

  const disconnect = useCallback(async () => {
    sessionVersionRef.current += 1
    await Promise.allSettled([SeekerConnect.disconnect(), mwa.disconnect()])
    setSeekerAuth(null)
    setPreferredTransport(null)
  }, [mwa])

  const signIn = useCallback(
    async (
      payload: SeekerSignInPayload & SignInPayload,
      preferred?: WalletTransport,
    ): Promise<NormalizedSignInOutput> => {
      const avail = walletAvailability ?? (await refreshAvailability())
      const useSeeker = avail === 'certified' && preferred !== 'mwa'

      const siwsChain = payload.chainId === 'solana:devnet' ? 'solana:devnet' : 'solana:mainnet'

      if (useSeeker) {
        const activeChainId = currentChainIdRef.current
        try {
          await SeekerConnect.configure({
            chain: siwsChain,
            identity: AppConfig.identity,
          })
          const result = await SeekerConnect.signIn(payload)
          const restored = await SeekerConnect.restore().catch(() => null)
          if (restored) {
            sessionVersionRef.current += 1
            setSeekerAuth(restored)
            setPreferredTransport('seeker')
          }
          return normalizeSeekerSignInResult(result)
        } finally {
          // Restore active UI cluster configuration afterwards if different
          if (siwsChain !== activeChainId) {
            await SeekerConnect.configure({
              chain: activeChainId,
              identity: AppConfig.identity,
            }).catch(() => undefined)
          }
        }
      }

      // Non-Seeker Android / Fake Wallet / MWA: run ONE single deterministic mwaTransact SIWS session
      const result = await mwaTransact(async (wallet) => {
        const authResult = await wallet.authorize({
          chain: siwsChain,
          identity: AppConfig.identity,
          sign_in_payload: payload,
        })
        if (!authResult.sign_in_result) {
          throw new Error('Sign in result not retrieved from mobile wallet.')
        }
        const firstAcc = authResult.accounts[0]
        const addr = firstAcc?.address
          ? (getBase58Decoder().decode(toUint8Array(firstAcc.address)) as Address)
          : authResult.sign_in_result.address
            ? (getBase58Decoder().decode(toUint8Array(authResult.sign_in_result.address)) as Address)
            : ((payload.address ?? '') as Address)
        return {
          address: String(addr),
          signedMessage: Array.from(toUint8Array(authResult.sign_in_result.signed_message)),
          signature: Array.from(toUint8Array(authResult.sign_in_result.signature)),
        } satisfies NormalizedSignInOutput
      })
      setPreferredTransport('mwa')
      return result
    },
    [refreshAvailability, walletAvailability],
  )

  const signAndSendTransactionBytes = useCallback(
    async (
      txBytes: Uint8Array,
      options?: { targetCluster?: TapCheckCluster; minContextSlot?: bigint },
    ): Promise<string> => {
      const targetCluster = options?.targetCluster ?? cluster
      const targetChainId = toSolanaChainId(targetCluster)
      const transport = activeTransport ?? (seekerAccount ? 'seeker' : 'mwa')

      if (transport === 'seeker') {
        const activeChainId = currentChainIdRef.current
        try {
          await SeekerConnect.configure({
            chain: targetChainId,
            identity: AppConfig.identity,
          })
          const restored = await SeekerConnect.restore().catch(() => null)
          if (!restored || restored.chain !== targetChainId) {
            const reauth = await SeekerConnect.connect()
            sessionVersionRef.current += 1
            setSeekerAuth(reauth)
          }
          let signedTxBytes: Uint8Array | undefined
          if (typeof SeekerConnect.signTransactions === 'function') {
            try {
              const signed = await SeekerConnect.signTransactions([txBytes])
              const firstSigned = signed?.[0]
              if (!firstSigned || firstSigned.length === 0) {
                throw new Error('Wallet did not return a signed transaction')
              }
              signedTxBytes = firstSigned
            } catch (err) {
              if (!isSignTransactionsUnsupportedError(err)) {
                throw err
              }
            }
          }
          if (signedTxBytes) {
            return await broadcastSignedTransactionBytes(signedTxBytes, targetCluster)
          }
          const sigs = await SeekerConnect.signAndSendTransactions(
            [txBytes],
            options?.minContextSlot !== undefined
              ? { minContextSlot: Number(options.minContextSlot) }
              : undefined,
          )
          const sigBytes = sigs?.[0]
          if (!sigBytes || sigBytes.length === 0) {
            throw new Error('Wallet did not return a transaction signature')
          }
          return getBase58Decoder().decode(sigBytes)
        } finally {
          if (targetChainId !== activeChainId) {
            await SeekerConnect.configure({
              chain: activeChainId,
              identity: AppConfig.identity,
            }).catch(() => undefined)
          }
        }
      }

      const decodedTx = getTransactionDecoder().decode(txBytes)
      const resolveMinContextSlot = async (): Promise<bigint> => {
        if (options?.minContextSlot !== undefined) {
          return options.minContextSlot
        }
        const targetRpc = createSolanaRpc(AppConfig.getRpcUrl(targetCluster))
        const {
          context: { slot },
        } = await targetRpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
        return slot
      }

      if (targetChainId === chainId) {
        let signedTxBytes: Uint8Array | undefined
        if (typeof mwa.signTransactions === 'function') {
          try {
            const signedTx = await mwa.signTransactions(decodedTx)
            if (!signedTx) {
              throw new Error('Wallet did not return a signed transaction')
            }
            const encoded = new Uint8Array(getTransactionEncoder().encode(signedTx))
            if (encoded.length === 0) {
              throw new Error('Wallet did not return a signed transaction')
            }
            signedTxBytes = encoded
          } catch (err) {
            if (!isSignTransactionsUnsupportedError(err)) {
              throw err
            }
          }
        }
        if (signedTxBytes) {
          return await broadcastSignedTransactionBytes(signedTxBytes, targetCluster)
        }
        const minContextSlot = await resolveMinContextSlot()
        const sigBytes = await mwa.signAndSendTransactions(decodedTx, minContextSlot)
        if (!sigBytes || sigBytes.length === 0) {
          throw new Error('Wallet did not return a transaction signature')
        }
        return getBase58Decoder().decode(sigBytes)
      }

      const mwaResult = await mwaTransact(
        async (wallet): Promise<{ signedTxBytes?: Uint8Array; signature?: string }> => {
          await wallet.authorize({
            chain: targetChainId,
            identity: AppConfig.identity,
          })
          if (typeof wallet.signTransactions === 'function') {
            try {
              const signedList = await wallet.signTransactions({
                transactions: [decodedTx],
              })
              const signedTx = signedList?.[0]
              if (!signedTx) {
                throw new Error('Wallet did not return a signed transaction')
              }
              const encoded = new Uint8Array(getTransactionEncoder().encode(signedTx))
              if (encoded.length === 0) {
                throw new Error('Wallet did not return a signed transaction')
              }
              return {
                signedTxBytes: encoded,
              }
            } catch (err) {
              if (!isSignTransactionsUnsupportedError(err)) {
                throw err
              }
            }
          }
          const sigs = await wallet.signAndSendTransactions({
            ...(options?.minContextSlot !== undefined
              ? { minContextSlot: Number(options.minContextSlot) }
              : {}),
            transactions: [decodedTx],
          })
          const sigBytes = sigs?.[0]
          if (!sigBytes || sigBytes.length === 0) {
            throw new Error('Wallet did not return a transaction signature')
          }
          return {
            signature: getBase58Decoder().decode(sigBytes),
          }
        },
      )

      if (mwaResult.signedTxBytes) {
        return broadcastSignedTransactionBytes(mwaResult.signedTxBytes, targetCluster)
      }
      if (!mwaResult.signature) {
        throw new Error('Wallet did not return a signed transaction or signature.')
      }
      return mwaResult.signature
    },
    [activeTransport, chainId, cluster, mwa, seekerAccount],
  )

  const sendInstructions = useCallback(
    async (
      instructions: Instruction[],
      options?: { targetCluster?: TapCheckCluster },
    ): Promise<string> => {
      const targetCluster = options?.targetCluster ?? cluster
      const targetChainId = toSolanaChainId(targetCluster)
      const transport = activeTransport ?? (seekerAccount ? 'seeker' : 'mwa')

      const targetRpc = createSolanaRpc(AppConfig.getRpcUrl(targetCluster))
      const {
        context: { slot: minContextSlot },
        value: latestBlockhash,
      } = await targetRpc.getLatestBlockhash({ commitment: 'confirmed' }).send()

      let feePayerAddress = account?.address
      if (transport === 'seeker') {
        const activeChainId = currentChainIdRef.current
        try {
          await SeekerConnect.configure({
            chain: targetChainId,
            identity: AppConfig.identity,
          })
          const restored = await SeekerConnect.restore().catch(() => null)
          if (!restored || restored.chain !== targetChainId) {
            const auth = await SeekerConnect.connect()
            sessionVersionRef.current += 1
            setSeekerAuth(auth)
            feePayerAddress = (auth.accounts[0]?.address as Address | undefined) ?? feePayerAddress
          } else {
            feePayerAddress = (restored.accounts[0]?.address as Address | undefined) ?? feePayerAddress
          }
        } catch (err) {
          if (targetChainId !== activeChainId) {
            await SeekerConnect.configure({
              chain: activeChainId,
              identity: AppConfig.identity,
            }).catch(() => undefined)
          }
          throw err
        }
      }

      if (!feePayerAddress) {
        if (transport === 'seeker' && targetChainId !== currentChainIdRef.current) {
          await SeekerConnect.configure({
            chain: currentChainIdRef.current,
            identity: AppConfig.identity,
          }).catch(() => undefined)
        }
        throw new Error('Connect a wallet before sending a transaction.')
      }

      const compiled = pipe(
        createTransactionMessage({ version: 0 }),
        (msg) => setTransactionMessageFeePayer(feePayerAddress, msg),
        (msg) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, msg),
        (msg) => appendTransactionMessageInstructions(instructions, msg),
        compileTransaction,
      )
      const txBytes = new Uint8Array(getTransactionEncoder().encode(compiled))
      return signAndSendTransactionBytes(txBytes, { targetCluster, minContextSlot })
    },
    [account?.address, activeTransport, cluster, seekerAccount, signAndSendTransactionBytes],
  )

  const signMessage = useCallback(
    async (message: Uint8Array): Promise<Uint8Array> => {
      const transport = activeTransport ?? (seekerAccount ? 'seeker' : 'mwa')
      if (transport === 'seeker') {
        if (!account) {
          throw new Error('Connect a wallet first')
        }
        await SeekerConnect.configure({ chain: chainId, identity: AppConfig.identity })
        const [signed] = await SeekerConnect.signMessages([String(account.address)], [message])
        return signed
      }
      return mwa.signMessages(message)
    },
    [account, activeTransport, chainId, mwa, seekerAccount],
  )

  const client = useMemo(
    () => createDefaultClient(AppConfig.getClusterConfig(cluster)),
    [cluster],
  )

  const value = useMemo<TapCheckWalletContextValue>(
    () => ({
      cluster,
      chainId,
      setCluster,
      activeTransport,
      walletAvailability,
      connected,
      account,
      client,
      isConnecting,
      connectWithSeeker,
      connectWithMwa,
      connect,
      disconnect,
      signIn,
      signAndSendTransactionBytes,
      sendInstructions,
      signMessage,
      refreshAvailability,
    }),
    [
      account,
      activeTransport,
      chainId,
      client,
      cluster,
      connect,
      connectWithMwa,
      connectWithSeeker,
      connected,
      disconnect,
      isConnecting,
      refreshAvailability,
      sendInstructions,
      setCluster,
      signAndSendTransactionBytes,
      signIn,
      signMessage,
      walletAvailability,
    ],
  )

  return React.createElement(TapCheckWalletContext.Provider, { value }, children)
}

export function TapCheckWalletProvider({
  children,
  initialCluster = AppConfig.defaultCluster,
}: PropsWithChildren<{ initialCluster?: TapCheckCluster }>) {
  const [cluster, setCluster] = useState<TapCheckCluster>(initialCluster)
  const chainId = toSolanaChainId(cluster)
  const clusterConfig = useMemo(() => AppConfig.getClusterConfig(cluster), [cluster])

  const clusterValue = useMemo<ClusterContextValue>(
    () => ({
      cluster,
      chainId,
      clusterConfig,
      setCluster,
    }),
    [chainId, cluster, clusterConfig],
  )

  const MwaProvider = MobileWalletProvider as React.ComponentType<
    Omit<MobileWalletProviderProps, 'children'> & { children?: React.ReactNode }
  >

  return React.createElement(
    ClusterContext.Provider,
    { value: clusterValue },
    React.createElement(
      MwaProvider,
      {
        cluster: clusterConfig,
        identity: AppConfig.identity,
      },
      React.createElement(
        TapCheckWalletBridge,
        {
          cluster,
          chainId,
          clusterConfig,
          setCluster,
        },
        children,
      ),
    ),
  )
}
