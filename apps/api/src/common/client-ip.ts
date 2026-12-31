import { createHash, timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { isIP } from 'net';
import { config } from './config';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Use the visitor's address passed on by the web app, for rate limits and the audit log (DL-084).
 * It counts only together with the shared secret, because anyone can call the API directly and
 * send any header. The secret is removed at once, so nothing later can log it.
 */
export function clientIp(req: Request, _res: Response, next: NextFunction) {
  const given = req.headers['x-proxy-secret'];
  const ip = req.headers['x-client-ip'];
  delete req.headers['x-proxy-secret'];
  delete req.headers['x-client-ip'];
  const secret = config.proxySecret;
  if (
    secret &&
    typeof given === 'string' &&
    typeof ip === 'string' &&
    isIP(ip) &&
    timingSafeEqual(digest(given), digest(secret))
  )
    Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
}
