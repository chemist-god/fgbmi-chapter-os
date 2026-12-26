import { LoggerService, LogLevel } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

/** Per-request context, so any log line written while handling a request carries its id. */
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

/** Keys whose values are never logged: secrets, and personal data that text masking can't spot. */
const SECRET_KEY =
  /pass(word)?|secret|token|authorization|cookie|^sig$|signature|otp|hash|^dob$|birth|address/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const E164 = /\+\d{9,15}\b/g;
/** Ghana local numbers: 0XX XXX XXXX, with optional spaces or dashes. */
const LOCAL_PHONE = /(?<![\w-])0\d{2}[\s-]?\d{3}[\s-]?\d{4}(?![\w-])/g;

export function redactText(text: string): string {
  return text.replace(EMAIL, '[email]').replace(E164, '[phone]').replace(LOCAL_PHONE, '[phone]');
}

/**
 * Remove personal data and secrets from anything about to be logged: values under secret-like
 * keys are dropped, emails and phone numbers inside strings are masked.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 6) return '[depth]';
  if (value instanceof Error) return { name: value.name, message: redactText(value.message) };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1),
    ]),
  );
}

const LEVELS: LogLevel[] = ['error', 'warn', 'log', 'debug', 'verbose'];

/**
 * One JSON object per line on stdout (stderr for errors), with request id and redaction.
 * `pretty` keeps the same redaction but prints a readable line for local development.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly format: 'json' | 'pretty' = 'json',
    private readonly enabled: LogLevel[] = ['error', 'warn', 'log'],
    private readonly write: (line: string, level: LogLevel) => void = (line, level) =>
      (level === 'error' ? process.stderr : process.stdout).write(line + '\n'),
  ) {}

  private emit(level: LogLevel, message: unknown, params: unknown[]) {
    if (!this.enabled.includes(level)) return;
    // Nest passes the context last; for errors the stack comes before it.
    const rest = [...params];
    const context = typeof rest.at(-1) === 'string' ? (rest.pop() as string) : undefined;
    const stack =
      level === 'error' && typeof rest[0] === 'string' ? (rest.shift() as string) : undefined;
    const entry: Record<string, unknown> = {
      time: new Date().toISOString(),
      level,
      ...(context ? { context } : {}),
      requestId: requestContext.getStore()?.requestId,
    };
    if (message !== null && typeof message === 'object' && !(message instanceof Error)) {
      Object.assign(entry, redact(message) as object);
    } else {
      entry.msg = redact(message instanceof Error ? message.message : String(message));
    }
    if (rest.length) entry.extra = redact(rest);
    if (stack) entry.stack = redactText(stack);
    if (this.format === 'json') this.write(JSON.stringify(entry), level);
    else {
      const { time, level: l, context: c, requestId, msg, ...more } = entry;
      const tail = Object.keys(more).length ? ' ' + JSON.stringify(more) : '';
      this.write(
        `${time} ${String(l).toUpperCase()}${c ? ` [${c}]` : ''}${requestId ? ` (${requestId})` : ''} ${msg ?? ''}${tail}`,
        level,
      );
    }
  }

  log(message: unknown, ...params: unknown[]) {
    this.emit('log', message, params);
  }
  error(message: unknown, ...params: unknown[]) {
    this.emit('error', message, params);
  }
  warn(message: unknown, ...params: unknown[]) {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]) {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]) {
    this.emit('verbose', message, params);
  }
  setLogLevels(levels: LogLevel[]) {
    this.enabled.splice(0, this.enabled.length, ...levels.filter((l) => LEVELS.includes(l)));
  }
}
