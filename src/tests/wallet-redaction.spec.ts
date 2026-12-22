/**
 * Tests for the optional wallet-address log redaction (Issue #1042).
 *
 * When `LOG_REDACT_WALLETS=true`, Stellar wallet addresses (56-char `G...`
 * strings) in log output are truncated to a short preview. The helpers are
 * unit-tested directly; the winston format is verified end-to-end by
 * capturing the console transport's output.
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const WALLET = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const SHORT_WALLET = 'G' + 'A'.repeat(50); // 51 chars — not a full address

describe('truncateWallet', () => {
  const { truncateWallet } = require('../utils/logger');

  it('keeps the first 4 and last 4 characters with an ellipsis', () => {
    expect(truncateWallet(WALLET)).toBe('GABC\u2026TUVW');
  });

  it('fully redacts addresses that are too short to preview', () => {
    expect(truncateWallet('GABC')).toBe('[REDACTED]');
  });
});

describe('redactWalletString', () => {
  const { redactWalletString } = require('../utils/logger');

  it('redacts a standalone wallet address', () => {
    expect(redactWalletString(WALLET)).toBe('GABC\u2026TUVW');
  });

  it('redacts a wallet address embedded in a sentence', () => {
    const text = `user ${WALLET} placed a bet`;
    expect(redactWalletString(text)).toBe('user GABC\u2026TUVW placed a bet');
  });

  it('redacts multiple wallet addresses in one string', () => {
    const wallet2 = 'GZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
    const text = `${WALLET} and ${wallet2}`;
    const result = redactWalletString(text);
    expect(result).toContain('GABC\u2026TUVW');
    expect(result).toContain('GZZZ\u2026ZZZZ');
    expect(result).not.toContain(WALLET);
    expect(result).not.toContain(wallet2);
  });

  it('does not touch strings without a full wallet address', () => {
    expect(redactWalletString('hello world')).toBe('hello world');
    expect(redactWalletString(SHORT_WALLET)).toBe(SHORT_WALLET);
  });
});

describe('redactWalletValue (recursive)', () => {
  const { redactWalletValue } = require('../utils/logger');

  it('redacts strings inside objects and arrays', () => {
    const input = {
      wallet: WALLET,
      nested: { addr: WALLET },
      list: [WALLET, 'other', { deep: WALLET }],
      count: 3,
      flag: true,
    };
    const result = redactWalletValue(input) as typeof input;
    expect(result.wallet).toBe('GABC\u2026TUVW');
    expect(result.nested.addr).toBe('GABC\u2026TUVW');
    expect(result.list[0]).toBe('GABC\u2026TUVW');
    expect((result.list[2] as any).deep).toBe('GABC\u2026TUVW');
    expect(result.count).toBe(3);
    expect(result.flag).toBe(true);
  });

  it('returns non-string primitives and null unchanged', () => {
    expect(redactWalletValue(42)).toBe(42);
    expect(redactWalletValue(true)).toBe(true);
    expect(redactWalletValue(null)).toBeNull();
    expect(redactWalletValue(undefined)).toBeUndefined();
  });
});

describe('LOG_REDACT_WALLETS winston format (Issue #1042)', () => {
  const original = process.env.LOG_REDACT_WALLETS;

  /**
   * Build a throwaway winston logger that uses the project's
   * `redactWalletsFormat` and writes JSON to an in-memory stream so we
   * can assert on the serialized output without fighting the shared
   * console transport or process.stdout spies.
   */
  function buildLogger() {
    const winston = require('winston');
    const { redactWalletsFormat } = require('../utils/logger');
    const { Writable } = require('stream');
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc: string, cb: () => void) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        redactWalletsFormat(),
        winston.format.json(),
      ),
      transports: [new winston.transports.Stream({ stream: sink })],
    });
    return { logger, sink, chunks };
  }

  afterEach(() => {
    if (original === undefined) delete process.env.LOG_REDACT_WALLETS;
    else process.env.LOG_REDACT_WALLETS = original;
  });

  it('truncates wallet addresses when LOG_REDACT_WALLETS=true', () => {
    process.env.LOG_REDACT_WALLETS = 'true';
    const { logger, chunks } = buildLogger();

    logger.info('user login', { wallet: WALLET });
    const output = chunks.join('\n');

    expect(output).toContain('GABC\u2026TUVW');
    expect(output).not.toContain(WALLET);
  });

  it('leaves wallet addresses intact when LOG_REDACT_WALLETS is unset', () => {
    delete process.env.LOG_REDACT_WALLETS;
    const { logger, chunks } = buildLogger();

    logger.info('user login', { wallet: WALLET });
    const output = chunks.join('\n');

    expect(output).toContain(WALLET);
  });

  it('redacts wallet addresses in error stacks when enabled', () => {
    process.env.LOG_REDACT_WALLETS = 'true';
    const { logger, chunks } = buildLogger();

    logger.error('failed', new Error(`wallet ${WALLET} error`));
    const output = chunks.join('\n');

    expect(output).toContain('GABC\u2026TUVW');
    expect(output).not.toContain(WALLET);
  });
});
