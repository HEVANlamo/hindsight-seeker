import { describe, expect, it } from 'vitest';
import {
  SAMPLE_MINTS,
  SKR_MINT,
  decodeBase58,
  extractSolanaMintFromInput,
  isValidSolanaAddress,
} from '../src';

describe('Base58 & extractSolanaMintFromInput', () => {
  it('validates canonical 32-byte Solana addresses', () => {
    expect(isValidSolanaAddress(SAMPLE_MINTS.SOL)).toBe(true);
    expect(isValidSolanaAddress(SAMPLE_MINTS.JUP)).toBe(true);
    expect(isValidSolanaAddress(SAMPLE_MINTS.USDC)).toBe(true);
    expect(isValidSolanaAddress(SAMPLE_MINTS.LONG_TAIL_SAMPLE)).toBe(true);
    expect(isValidSolanaAddress(SKR_MINT)).toBe(true);
    expect(isValidSolanaAddress('11111111111111111111111111111111')).toBe(true);
    expect(decodeBase58(SAMPLE_MINTS.SOL)?.length).toBe(32);
  });

  it('extracts mint from direct raw Base58 addresses with whitespace', () => {
    expect(extractSolanaMintFromInput(`  ${SAMPLE_MINTS.JUP}  `)).toBe(SAMPLE_MINTS.JUP);
    expect(extractSolanaMintFromInput(SAMPLE_MINTS.LONG_TAIL_SAMPLE)).toBe(
      SAMPLE_MINTS.LONG_TAIL_SAMPLE,
    );
  });

  it('extracts spl-token or recipient from Solana Pay URIs', () => {
    const uriWithSpl = `solana:9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM?amount=1.25&spl-token=${SAMPLE_MINTS.USDC}&label=TapCheck`;
    expect(extractSolanaMintFromInput(uriWithSpl)).toBe(SAMPLE_MINTS.USDC);

    const uriRecipientOnly = `solana:${SAMPLE_MINTS.JUP}?amount=0.5`;
    expect(extractSolanaMintFromInput(uriRecipientOnly)).toBe(SAMPLE_MINTS.JUP);
  });

  it('extracts mint from DexScreener, Birdeye, Pump.fun, Solscan, GeckoTerminal, and Jupiter URLs', () => {
    expect(
      extractSolanaMintFromInput(
        `https://dexscreener.com/solana/${SAMPLE_MINTS.JUP}?maker=123`,
      ),
    ).toBe(SAMPLE_MINTS.JUP);

    expect(
      extractSolanaMintFromInput(
        `https://birdeye.so/token/${SAMPLE_MINTS.LONG_TAIL_SAMPLE}?chain=solana`,
      ),
    ).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE);

    expect(
      extractSolanaMintFromInput(
        'https://pump.fun/coin/5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      ),
    ).toBe('5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump');

    expect(
      extractSolanaMintFromInput(
        'https://pump.fun/5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump',
      ),
    ).toBe('5xpFkGq6bQ7YdBu55UNcqv75XUH3KMA5FqqtMgSupump');

    expect(
      extractSolanaMintFromInput(`https://solscan.io/token/${SKR_MINT}`),
    ).toBe(SKR_MINT);

    expect(
      extractSolanaMintFromInput(
        `https://www.geckoterminal.com/solana/tokens/${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`,
      ),
    ).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE);

    expect(
      extractSolanaMintFromInput(
        'https://www.geckoterminal.com/solana/pools/AnrsZsvGXjzjGthi9H7bWy9Xr4RELdnwHKMS5cTfqVeR',
      ),
    ).toBe('AnrsZsvGXjzjGthi9H7bWy9Xr4RELdnwHKMS5cTfqVeR');

    expect(
      extractSolanaMintFromInput(`https://jup.ag/tokens/${SAMPLE_MINTS.JUP}`),
    ).toBe(SAMPLE_MINTS.JUP);

    expect(
      extractSolanaMintFromInput(
        `https://jup.ag/swap/${SAMPLE_MINTS.SOL}-${SAMPLE_MINTS.JUP}`,
      ),
    ).toBe(SAMPLE_MINTS.JUP);

    expect(
      extractSolanaMintFromInput(
        `https://jup.ag/swap/${SAMPLE_MINTS.USDC}-${SAMPLE_MINTS.LONG_TAIL_SAMPLE}`,
      ),
    ).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE);
  });

  it('extracts mint from Telegram / X / Discord noisy snippets', () => {
    const snippet = `Alpha call! Check CA: ${SAMPLE_MINTS.LONG_TAIL_SAMPLE}, before liquidity dries up!`;
    expect(extractSolanaMintFromInput(snippet)).toBe(SAMPLE_MINTS.LONG_TAIL_SAMPLE);
  });

  it('rejects empty strings, EVM 0x addresses, invalid Base58 chars, and wrong-byte-length strings', () => {
    expect(extractSolanaMintFromInput('')).toBeNull();
    expect(extractSolanaMintFromInput('   ')).toBeNull();
    expect(extractSolanaMintFromInput(null as unknown as string)).toBeNull();

    // EVM addresses
    expect(extractSolanaMintFromInput('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')).toBeNull();
    expect(extractSolanaMintFromInput('0x1234567891234567891234567891234567891234')).toBeNull();

    // Forbidden Base58 chars (0, O, I, l)
    expect(extractSolanaMintFromInput('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvC0')).toBeNull();
    expect(extractSolanaMintFromInput('OUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')).toBeNull();
    expect(extractSolanaMintFromInput('IUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')).toBeNull();
    expect(extractSolanaMintFromInput('lUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')).toBeNull();

    // 32 Base58 chars that decode to < 32 bytes
    expect(extractSolanaMintFromInput('22222222222222222222222222222222')).toBeNull();
    expect(extractSolanaMintFromInput('just some random chat message without a mint')).toBeNull();
  });

  it('regression: rejects corrupted tokens with adjacent 0/O/I/l and strips trailing punctuation from Solana Pay spl-token', () => {
    expect(extractSolanaMintFromInput(`O${SAMPLE_MINTS.JUP}`)).toBeNull();
    expect(extractSolanaMintFromInput(`0${SAMPLE_MINTS.SOL}`)).toBeNull();
    expect(extractSolanaMintFromInput(`I${SAMPLE_MINTS.JUP}`)).toBeNull();
    expect(extractSolanaMintFromInput(`${SAMPLE_MINTS.JUP}l`)).toBeNull();
    expect(extractSolanaMintFromInput(`${SAMPLE_MINTS.JUP}0`)).toBeNull();

    const noisySolanaPay = `Pay: solana:9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM?amount=1&spl-token=${SAMPLE_MINTS.USDC}.`;
    expect(extractSolanaMintFromInput(noisySolanaPay)).toBe(SAMPLE_MINTS.USDC);
  });
});
