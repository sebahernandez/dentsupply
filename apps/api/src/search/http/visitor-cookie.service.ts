import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { hashIp, resolveClientIp } from '../domain/client-ip.js';
import {
  VISITOR_COOKIE_MAX_AGE_MS,
  VISITOR_COOKIE_NAME,
  newVisitorId,
  readCookie,
  signVisitorId,
  verifyVisitorCookie,
} from '../domain/visitor-cookie.js';
import { SEARCH_CONFIG, type SearchConfig } from '../search.config.js';
import type { AnonymousCaller } from '../application/search.service.js';

export interface ResolvedVisitor {
  id: string;
  /** True when no valid cookie came with the request (absent or tampered). */
  isNew: boolean;
}

/**
 * The signed visitor cookie (HU-001): HttpOnly, Secure (relaxed only in
 * dev/test over http://localhost, exactly like the session cookie),
 * SameSite=Lax, one year. A cookie with a bad signature is a new visitor.
 */
@Injectable()
export class VisitorCookieService {
  constructor(@Inject(SEARCH_CONFIG) private readonly config: SearchConfig) {}

  /** The visitor of a request, or null when there is no valid cookie. */
  read(request: Request): string | null {
    return verifyVisitorCookie(
      this.config.visitorCookieSecret,
      readCookie(request.headers.cookie, VISITOR_COOKIE_NAME),
    );
  }

  resolve(request: Request): ResolvedVisitor {
    const existing = this.read(request);
    return existing
      ? { id: existing, isNew: false }
      : { id: newVisitorId(), isNew: true };
  }

  issue(response: Response, visitorId: string): void {
    response.cookie(
      VISITOR_COOKIE_NAME,
      signVisitorId(this.config.visitorCookieSecret, visitorId),
      {
        httpOnly: true,
        secure: this.config.secureCookies,
        sameSite: 'lax',
        path: '/',
        maxAge: VISITOR_COOKIE_MAX_AGE_MS,
      },
    );
  }

  clientIp(request: Request): string {
    return resolveClientIp({
      socketIp: request.socket.remoteAddress,
      forwardedFor: request.headers['x-forwarded-for'],
      trusted: this.config.trustedProxies,
    });
  }

  caller(request: Request, visitorId: string): AnonymousCaller {
    return {
      visitorId,
      ipHash: hashIp(this.config.ipHashSecret, this.clientIp(request)),
    };
  }
}
