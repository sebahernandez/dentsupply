import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
  type JWK,
} from 'jose';

export interface IdTokenClaims {
  sub: string;
  email: string;
  email_verified: boolean;
  name: string;
  picture?: string;
  /** Overrides for negative scenarios. */
  iss?: string;
  aud?: string;
  nonce?: string;
  /** Seconds since epoch. */
  exp?: number;
  iat?: number;
}

/**
 * Local stand-in for Google's OIDC endpoints (discovery, JWKS and token
 * endpoint). Real Google cannot be reached from tests, so the Better Auth
 * flow runs for real against this server: state, PKCE, nonce and the
 * id_token checks (signature, issuer, audience, expiry) are all exercised.
 */
export class MockOidcProvider {
  private server!: Server;
  private privateKey!: CryptoKey;
  private otherPrivateKey!: CryptoKey;
  private jwk!: JWK;
  private readonly kid = 'mock-key-1';

  /** id_token the token endpoint returns for the next exchange. */
  nextIdToken: string | null = null;
  /** When set, the token endpoint answers with this HTTP status and no tokens. */
  tokenEndpointStatus: number | null = null;
  tokenRequests = 0;

  issuer = '';
  readonly clientId = 'mock-google-client-id';

  get discoveryUrl(): string {
    return `${this.issuer}/.well-known/openid-configuration`;
  }

  async start(): Promise<void> {
    const pair = await generateKeyPair('RS256', { extractable: true });
    this.privateKey = pair.privateKey;
    this.otherPrivateKey = (
      await generateKeyPair('RS256', { extractable: true })
    ).privateKey;
    this.jwk = {
      ...(await exportJWK(pair.publicKey)),
      kid: this.kid,
      alg: 'RS256',
      use: 'sig',
    };

    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', this.issuer);
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        });
      }
      if (url.pathname === '/jwks') return json(200, { keys: [this.jwk] });
      if (url.pathname === '/token' && req.method === 'POST') {
        this.tokenRequests += 1;
        req.resume();
        if (this.tokenEndpointStatus) {
          return json(this.tokenEndpointStatus, { error: 'server_error' });
        }
        return json(200, {
          access_token: 'mock-access-token',
          token_type: 'Bearer',
          expires_in: 3600,
          id_token: this.nextIdToken,
        });
      }
      return json(404, { error: 'not_found' });
    });
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /**
   * Signs an id_token. `signWithOtherKey` produces a token whose signature
   * does not match the published JWKS.
   */
  async signIdToken(
    claims: IdTokenClaims,
    options: { signWithOtherKey?: boolean } = {},
  ): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const { iss, aud, nonce, exp, iat, ...profile } = claims;
    return new SignJWT({ ...profile, ...(nonce ? { nonce } : {}) })
      .setProtectedHeader({ alg: 'RS256', kid: this.kid })
      .setIssuer(iss ?? this.issuer)
      .setAudience(aud ?? this.clientId)
      .setIssuedAt(iat ?? now)
      .setExpirationTime(exp ?? now + 300)
      .sign(options.signWithOtherKey ? this.otherPrivateKey : this.privateKey);
  }
}
