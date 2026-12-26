import { LogLevel } from '@nestjs/common';
import { JsonLogger, redact, redactText, requestContext } from './logging';

describe('redaction', () => {
  it('masks phone numbers and emails in text', () => {
    expect(redactText('call +233241234567 or 024 123 4567 or 0241234567')).toBe(
      'call [phone] or [phone] or [phone]',
    );
    expect(redactText('mail ama.mensah@example.com now')).toBe('mail [email] now');
  });

  it('leaves ids, dates and amounts alone', () => {
    const text = 'member 12345678-1234-4234-8234-123456789012 on 2026-12-14 paid 15000 minor';
    expect(redactText(text)).toBe(text);
  });

  it('drops values under secret-like keys, at any depth', () => {
    expect(
      redact({
        password: 'x',
        nested: { refreshToken: 'y', qrToken: 'z', list: [{ authorization: 'Bearer q' }] },
        phone: '+233241234567',
        dob: '1990-01-01',
        residentialAddress: 'House 4, Osu',
        count: 3,
      }),
    ).toEqual({
      password: '[redacted]',
      nested: {
        refreshToken: '[redacted]',
        qrToken: '[redacted]',
        list: [{ authorization: '[redacted]' }],
      },
      phone: '[phone]',
      dob: '[redacted]',
      residentialAddress: '[redacted]',
      count: 3,
    });
  });
});

describe('JsonLogger', () => {
  const capture = () => {
    const lines: [string, LogLevel][] = [];
    const logger = new JsonLogger('json', ['log', 'warn', 'error'], (l, lvl) =>
      lines.push([l, lvl]),
    );
    return { logger, lines };
  };

  it('writes one redacted JSON line with context and request id', () => {
    const { logger, lines } = capture();
    requestContext.run({ requestId: 'req-1' }, () =>
      logger.log('Imported member +233241234567', 'Imports'),
    );
    const entry = JSON.parse(lines[0][0]);
    expect(entry).toMatchObject({
      level: 'log',
      context: 'Imports',
      requestId: 'req-1',
      msg: 'Imported member [phone]',
    });
  });

  it('merges object messages and redacts errors and stacks', () => {
    const { logger, lines } = capture();
    logger.log({ msg: 'request', path: '/api/v1/members', email: 'a@b.co' }, 'HTTP');
    logger.error('boom for 0241234567', 'Error: boom for 0241234567\n at x', 'Exceptions');
    const req = JSON.parse(lines[0][0]);
    expect(req).toMatchObject({ msg: 'request', path: '/api/v1/members', email: '[email]' });
    const err = JSON.parse(lines[1][0]);
    expect(lines[1][1]).toBe('error');
    expect(err.msg).toBe('boom for [phone]');
    expect(err.stack).toContain('[phone]');
    expect(err.stack).not.toContain('0241234567');
  });

  it('respects enabled levels', () => {
    const { logger, lines } = capture();
    logger.debug('hidden');
    expect(lines).toHaveLength(0);
  });
});
