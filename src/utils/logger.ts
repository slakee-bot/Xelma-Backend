import winston from 'winston';

// Augment winston.Logger type to include our custom method
declare global {
  namespace Express {
    interface Logger {
      withRequestId(requestId?: string): winston.Logger;
    }
  }
}

/**
 * Matches a Stellar account address (ed25519 public key in StrKey form):
 * a 56-character base32 string starting with `G`. The base32 alphabet used
 * by Stellar is `A-Z2-7`.
 */
const STELLAR_ADDRESS_REGEX = /G[A-Z2-7]{55}/g;

/**
 * Truncate a wallet address to a short, non-identifying preview.
 *
 * Mirrors the partial-redaction pattern used in `redact-payload.ts` for
 * wallet-address fields: keep the first and last 4 characters so operators
 * can still correlate log lines across entries without exposing the full
 * PII identifier.
 */
export function truncateWallet(address: string): string {
  if (address.length <= 8) return '[REDACTED]';
  return `${address.slice(0, 4)}\u2026${address.slice(-4)}`;
}

export function redactWalletString(value: string): string {
  return value.replace(STELLAR_ADDRESS_REGEX, truncateWallet);
}

/**
 * Recursively redact wallet addresses from strings nested inside objects
 * and arrays. Non-string primitives and null are returned unchanged.
 */
export function redactWalletValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactWalletString(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactWalletValue);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactWalletValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Winston format that truncates Stellar wallet addresses in log output.
 *
 * Enabled only when `LOG_REDACT_WALLETS=true` so it is opt-in and does not
 * change default logging behavior. `level` and `timestamp` are left intact
 * (they never contain wallet PII); every other string field — including the
 * message, metadata, and error stacks — is scanned and redacted.
 */
export const redactWalletsFormat = winston.format((info) => {
  if (process.env.LOG_REDACT_WALLETS !== 'true') return info;
  const result = { ...info } as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    if (key === 'level' || key === 'timestamp') continue;
    result[key] = redactWalletValue(result[key]);
  }
  return result as winston.Logform.TransformableInfo;
});

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    redactWalletsFormat(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

/**
 * Create a child logger with request ID context.
 * Adds requestId to all log entries for that context.
 */
(logger as any).withRequestId = function (requestId?: string): winston.Logger {
  if (!requestId) return this;

  return this.child({ requestId });
};

export default logger;
