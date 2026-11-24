import { createHmac } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

/**
 * Client IP resolution (HU-001). The API sits behind the Next proxy, so the
 * socket address is the proxy's. `X-Forwarded-For` is honored ONLY when the
 * socket peer is a configured trusted proxy; from anyone else it is ignored,
 * so a client talking to the API directly cannot choose its own IP.
 */

/** Canonical textual IP: no brackets or zone, IPv4-mapped IPv6 as IPv4. */
export function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  const zone = value.indexOf('%');
  if (zone >= 0) value = value.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  if (mapped) value = mapped[1] as string;
  return isIP(value) ? value.toLowerCase() : null;
}

export class TrustedProxies {
  private readonly list = new BlockList();

  /** Entries are IPs ("10.0.0.5", "::1") or CIDR ranges ("10.0.0.0/24"). */
  constructor(entries: readonly string[]) {
    for (const entry of entries) {
      const [addr, prefix] = entry.trim().split('/');
      const ip = normalizeIp(addr);
      if (!ip) throw new Error(`TRUSTED_PROXY_IPS: invalid entry "${entry}"`);
      const type = isIP(ip) === 4 ? 'ipv4' : 'ipv6';
      if (prefix === undefined) {
        this.list.addAddress(ip, type);
      } else {
        const bits = Number(prefix);
        const max = type === 'ipv4' ? 32 : 128;
        if (!Number.isInteger(bits) || bits < 0 || bits > max) {
          throw new Error(`TRUSTED_PROXY_IPS: invalid prefix in "${entry}"`);
        }
        this.list.addSubnet(ip, bits, type);
      }
    }
  }

  has(ip: string): boolean {
    return this.list.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');
  }
}

export interface ClientIpInput {
  /** `request.socket.remoteAddress`. */
  socketIp: string | undefined;
  /** Raw `X-Forwarded-For` header value(s). */
  forwardedFor: string | string[] | undefined;
  trusted: TrustedProxies;
}

/**
 * The client IP: the socket address unless the socket peer is trusted, in which
 * case the forwarded chain is walked from the right and the first address that
 * is NOT a trusted proxy wins. Everything to the left of it was supplied by
 * whoever sat behind that address, so it is never used. A malformed chain is
 * ignored entirely (the proxy's own address is used: shared bucket, fail
 * closed).
 */
export function resolveClientIp(input: ClientIpInput): string {
  const socket = normalizeIp(input.socketIp);
  if (!socket) return 'unknown';
  if (!input.trusted.has(socket)) return socket;
  const header = Array.isArray(input.forwardedFor)
    ? input.forwardedFor.join(',')
    : input.forwardedFor;
  if (!header) return socket;
  const chain: string[] = [];
  for (const part of header.split(',')) {
    const ip = normalizeIp(part);
    if (!ip) return socket;
    chain.push(ip);
  }
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const candidate = chain[i] as string;
    if (!input.trusted.has(candidate)) return candidate;
  }
  return chain[0] ?? socket;
}

/** Expands an IPv6 address to its eight 16-bit groups. */
function expandIpv6(ip: string): string[] | null {
  if (ip.includes('.')) return null;
  const [head = '', tail] = ip.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? left.length !== 8 : missing < 0) return null;
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(missing).fill('0'), ...right];
  return groups.map((group) => group.padStart(4, '0'));
}

/**
 * The unit the network cap counts. An IPv6 customer controls a whole /64, so
 * counting single addresses would let one machine rotate through them; IPv6 is
 * therefore bucketed by its /64 prefix. IPv4 is used as is.
 */
export function ipBucketKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const groups = expandIpv6(ip);
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : ip;
}

/** HMAC-SHA256 of the bucket: the only form in which an IP is ever stored. */
export function hashIp(secret: string, ip: string): string {
  return createHmac('sha256', secret)
    .update('ip:')
    .update(ipBucketKey(ip))
    .digest('hex');
}
