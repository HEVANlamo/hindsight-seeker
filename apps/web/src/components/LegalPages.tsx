import { ArrowLeft } from 'lucide-react';

export interface LegalPageProps {
  onBackHome: () => void;
}

export function PrivacyPolicyPage({ onBackHome }: LegalPageProps) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <button
        type="button"
        onClick={onBackHome}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Hindsight</span>
      </button>

      <article className="sunlit-glass mt-6 rounded-[26px] p-6 sm:p-10">
        <h1 className="font-[family-name:var(--font-display)] text-3xl font-extrabold tracking-[-0.03em] text-[#0B1220] sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="mt-2 text-sm font-medium text-[#64748B]">
          Effective December 2026 · Hindsight for Solana Seeker (com.tapcheck.app) · Apache-2.0
        </p>

        <div className="mt-8 max-w-[66ch] space-y-6 text-[15px] leading-[1.7] text-[#4B5565]">
          <p>
            Hindsight is engineered with a strict non-custodial, zero-secret-leakage architecture.
            This policy explains what data Hindsight reads when you use the Android app, the Seeker
            home-screen widget, or this web showcase.
          </p>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              1. Private Keys & Seed Phrases
            </h2>
            <p className="mt-2">
              Hindsight never accesses, stores, transmits, or sees your private keys or seed phrase.
              Wallet connections, Sign-In-With-Solana (SIWS) signatures, and transaction approvals
              happen exclusively inside your external wallet (such as the Solana Seeker Seed Vault
              or any Mobile Wallet Adapter wallet). No CoinGecko API keys or private RPC credentials
              are bundled inside the APK or web bundle.
            </p>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              2. Public On-Chain & Token Queries
            </h2>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>
                <strong className="text-[#0B1220]">Public wallet address (optional):</strong> When
                you connect via Mobile Wallet Adapter or enter a{' '}
                <code className="rounded bg-[#F5F7FB] px-1 text-xs">.skr</code> domain, Hindsight
                reads only your public Solana address to audit 30-day DEX sells, verify Seeker
                Genesis Token (SGT) ownership, and scope your alert rules.
              </li>
              <li>
                <strong className="text-[#0B1220]">Token mint lookups:</strong> Mint addresses
                searched, pasted, or scanned are sent to the Cloudflare Workers edge proxy to fetch
                live market, pool, OHLCV, and Jupiter spread telemetry, with short-lived KV caching
                (45s–120s TTL).
              </li>
              <li>
                <strong className="text-[#0B1220]">Local device preferences:</strong> Pinned home
                widget snapshots and trainer scores are stored locally on your device using Android{' '}
                <code className="rounded bg-[#F5F7FB] px-1 text-xs">AsyncStorage</code> and can be
                cleared at any time by clearing app storage.
              </li>
              <li>
                <strong className="text-[#0B1220]">SIWS nonces, SGT binding & alert rules:</strong>{' '}
                Single-use SIWS nonces expire in 5 minutes (300s TTL) and are deleted upon
                verification. Verified Seeker Genesis Token (SGT) mints are bound to their public
                wallet address in Workers KV to enforce one-claim-per-device anti-Sybil protection.
                Alert rules are keyed by your public wallet address and deleted immediately when
                removed in the app.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              3. Device Permissions
            </h2>
            <p className="mt-2">
              Camera and Photo Gallery permissions are used strictly for on-device QR code decoding
              of Solana token addresses and Solana Pay URIs; frames and images are never uploaded.
              Notification permission is used solely to deliver your configured price target alerts.
            </p>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              4. Third-Party Telemetry Providers
            </h2>
            <p className="mt-2">
              To serve live Solana market telemetry, the edge proxy communicates with CoinGecko API
              / GeckoTerminal API, Jupiter Quote & Swap API, and Solana RPC providers (including
              Helius). Hindsight does not sell personal data, does not run ad networks, and does not
              track users across unrelated apps.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}

export function TermsOfUsePage({ onBackHome }: LegalPageProps) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <button
        type="button"
        onClick={onBackHome}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE5F2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0B1220] hover:border-[#007AFF]/40 hover:text-[#007AFF]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Hindsight</span>
      </button>

      <article className="sunlit-glass mt-6 rounded-[26px] p-6 sm:p-10">
        <h1 className="font-[family-name:var(--font-display)] text-3xl font-extrabold tracking-[-0.03em] text-[#0B1220] sm:text-4xl">
          Terms of Use
        </h1>
        <p className="mt-2 text-sm font-medium text-[#64748B]">
          Effective December 2026 · Non-Custodial Analytics Software
        </p>

        <div className="mt-8 max-w-[66ch] space-y-6 text-[15px] leading-[1.7] text-[#4B5565]">
          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              1. Informational Analytics — Not Financial Advice
            </h2>
            <p className="mt-2">
              Hindsight provides real-time on-chain market analytics, 24-hour range indicators,
              slippage estimates, historical wallet exit audits, and educational candlestick drills
              for informational purposes only. Nothing displayed in Hindsight constitutes financial,
              investment, trading, tax, or legal advice.
            </p>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              2. Non-Custodial Operation
            </h2>
            <p className="mt-2">
              Hindsight is non-custodial software. It never holds funds, executes trades on your
              behalf, or accesses private keys. Any Solana swap or Devnet Memo transaction requires
              explicit review and approval inside your external wallet application.
            </p>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              3. Live Market Data & Availability
            </h2>
            <p className="mt-2">
              Token prices, pool reserves, candlestick charts, and slippage quotes are sourced live
              from third-party market providers including CoinGecko and Jupiter. On-chain liquidity
              and prices can move rapidly between quote inspection and transaction settlement; you
              are solely responsible for verifying swap parameters before signing.
            </p>
          </section>

          <section>
            <h2 className="font-[family-name:var(--font-display)] text-lg font-bold text-[#0B1220]">
              4. Open-Source License & Warranty Disclaimer
            </h2>
            <p className="mt-2">
              Hindsight is distributed under the Apache-2.0 License on an “AS IS” and “AS AVAILABLE”
              basis without warranties of any kind, express or implied.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
