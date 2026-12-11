import { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import { SolanaCluster as TapCheckCluster } from '@tapcheck/shared'
import {
  createSolanaDevnet,
  createSolanaLocalnet,
  createSolanaMainnet,
  createSolanaTestnet,
  SolanaCluster,
} from '@wallet-ui/react-native-kit'

const DEFAULT_PROXY_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev'

export class AppConfig {
  static identity: DappIdentity = { name: 'Hindsight', uri: 'https://hindsight.tapcheck-proxy.workers.dev' }

  static proxyUrl: string = (
    process.env.EXPO_PUBLIC_PROXY_URL?.trim() || DEFAULT_PROXY_URL
  ).replace(/\/+$/, '')

  static defaultCluster: TapCheckCluster =
    process.env.EXPO_PUBLIC_SOLANA_CLUSTER?.trim() === 'mainnet-beta' ? 'mainnet-beta' : 'devnet'

  static devnetRpcUrl = `${AppConfig.proxyUrl}/api/rpc/devnet`
  static mainnetRpcUrl = `${AppConfig.proxyUrl}/api/rpc/mainnet`

  static devnetCluster: SolanaCluster = createSolanaDevnet({ url: AppConfig.devnetRpcUrl })
  static mainnetCluster: SolanaCluster = createSolanaMainnet({ url: AppConfig.mainnetRpcUrl })

  static networks: SolanaCluster[] = [
    AppConfig.devnetCluster,
    AppConfig.mainnetCluster,
    createSolanaTestnet({ url: 'https://api.testnet.solana.com' }),
    createSolanaLocalnet({ url: 'http://localhost:8899' }),
  ]

  static getRpcUrl(cluster: TapCheckCluster): string {
    return cluster === 'mainnet-beta' ? AppConfig.mainnetRpcUrl : AppConfig.devnetRpcUrl
  }

  static getClusterConfig(cluster: TapCheckCluster): SolanaCluster {
    return cluster === 'mainnet-beta' ? AppConfig.mainnetCluster : AppConfig.devnetCluster
  }
}
