/**
 * Pure IP address guard. Decides whether an address belongs to a range that
 * outbound requests must never reach (private, loopback, link-local, metadata,
 * multicast, documentation, transition mechanisms embedding blocked IPv4...).
 * Unparseable input is always blocked.
 */

export interface AddressVerdict {
  blocked: boolean;
  reason: string;
}

interface Ipv4Range {
  base: number;
  prefix: number;
  reason: string;
}

function v4(a: number, b: number, c: number, d: number): number {
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

const IPV4_RANGES: readonly Ipv4Range[] = [
  { base: v4(0, 0, 0, 0), prefix: 8, reason: 'IPv4 "this network" 0.0.0.0/8' },
  { base: v4(10, 0, 0, 0), prefix: 8, reason: 'IPv4 private 10.0.0.0/8' },
  { base: v4(100, 64, 0, 0), prefix: 10, reason: 'IPv4 CGNAT 100.64.0.0/10' },
  { base: v4(127, 0, 0, 0), prefix: 8, reason: 'IPv4 loopback 127.0.0.0/8' },
  {
    base: v4(169, 254, 0, 0),
    prefix: 16,
    reason: 'IPv4 link-local / metadata 169.254.0.0/16',
  },
  { base: v4(172, 16, 0, 0), prefix: 12, reason: 'IPv4 private 172.16.0.0/12' },
  {
    base: v4(192, 0, 0, 0),
    prefix: 24,
    reason: 'IPv4 IETF protocol assignments 192.0.0.0/24',
  },
  {
    base: v4(192, 0, 2, 0),
    prefix: 24,
    reason: 'IPv4 documentation 192.0.2.0/24',
  },
  {
    base: v4(192, 88, 99, 0),
    prefix: 24,
    reason: 'IPv4 6to4 relay anycast 192.88.99.0/24',
  },
  {
    base: v4(192, 168, 0, 0),
    prefix: 16,
    reason: 'IPv4 private 192.168.0.0/16',
  },
  {
    base: v4(198, 18, 0, 0),
    prefix: 15,
    reason: 'IPv4 benchmarking 198.18.0.0/15',
  },
  {
    base: v4(198, 51, 100, 0),
    prefix: 24,
    reason: 'IPv4 documentation 198.51.100.0/24',
  },
  {
    base: v4(203, 0, 113, 0),
    prefix: 24,
    reason: 'IPv4 documentation 203.0.113.0/24',
  },
  { base: v4(224, 0, 0, 0), prefix: 4, reason: 'IPv4 multicast 224.0.0.0/4' },
  { base: v4(240, 0, 0, 0), prefix: 4, reason: 'IPv4 reserved 240.0.0.0/4' },
];

function inV4Range(value: number, range: Ipv4Range): boolean {
  const mask =
    range.prefix === 0 ? 0 : (0xffffffff << (32 - range.prefix)) >>> 0;
  return (value & mask) >>> 0 === (range.base & mask) >>> 0;
}

/** Strict dotted-quad parser: four decimal octets, no leading zeros ambiguity beyond 3 digits. */
function parseIpv4(input: string): number[] | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null; // ambiguous octal-looking octet
    const n = Number(part);
    if (n > 255) return null;
    octets.push(n);
  }
  return octets;
}

function checkIpv4Octets(o: readonly number[]): AddressVerdict {
  const value = v4(o[0] ?? 0, o[1] ?? 0, o[2] ?? 0, o[3] ?? 0);
  for (const range of IPV4_RANGES) {
    if (inV4Range(value, range)) return { blocked: true, reason: range.reason };
  }
  return { blocked: false, reason: 'public IPv4' };
}

/**
 * Parses an IPv6 textual address into 16 bytes. Handles `::` compression and
 * an embedded dotted quad in the last 32 bits. Zone ids (`%eth0`) are rejected.
 */
export function parseIpv6(input: string): Uint8Array | null {
  if (input.length === 0 || input.includes('%')) return null;
  if (!/^[0-9a-fA-F:.]+$/.test(input)) return null;

  const doubleColon = input.indexOf('::');
  if (doubleColon !== -1 && input.indexOf('::', doubleColon + 1) !== -1)
    return null;

  const toGroups = (segment: string): number[] | null => {
    if (segment === '') return [];
    const groups: number[] = [];
    const pieces = segment.split(':');
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i] ?? '';
      if (piece.includes('.')) {
        // Embedded dotted quad is only valid as the very last piece.
        if (i !== pieces.length - 1) return null;
        const quad = parseIpv4(piece);
        if (!quad) return null;
        groups.push(
          ((quad[0] ?? 0) << 8) | (quad[1] ?? 0),
          ((quad[2] ?? 0) << 8) | (quad[3] ?? 0),
        );
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(piece)) return null;
        groups.push(parseInt(piece, 16));
      }
    }
    return groups;
  };

  let groups: number[];
  if (doubleColon === -1) {
    const all = toGroups(input);
    if (!all || all.length !== 8) return null;
    groups = all;
  } else {
    const headText = input.slice(0, doubleColon);
    if (headText.includes('.')) return null;
    const head = toGroups(headText);
    const tailText = input.slice(doubleColon + 2);
    // A dotted quad is only allowed in the tail (last position of the address).
    const tail = toGroups(tailText);
    if (!head || !tail) return null;
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array.from({ length: missing }, () => 0), ...tail];
  }

  const bytes = new Uint8Array(16);
  groups.forEach((g, i) => {
    bytes[i * 2] = g >> 8;
    bytes[i * 2 + 1] = g & 0xff;
  });
  return bytes;
}

interface Ipv6Range {
  bytes: Uint8Array;
  prefix: number;
  reason: string;
}

function v6range(address: string, prefix: number, reason: string): Ipv6Range {
  const bytes = parseIpv6(address);
  if (!bytes) throw new Error(`invalid built-in IPv6 range ${address}`);
  return { bytes, prefix, reason };
}

const IPV6_RANGES: readonly Ipv6Range[] = [
  v6range('::', 128, 'IPv6 unspecified ::'),
  v6range('::1', 128, 'IPv6 loopback ::1'),
  v6range('::', 96, 'IPv6 IPv4-compatible ::/96'),
  v6range('fc00::', 7, 'IPv6 unique local fc00::/7'),
  v6range('fe80::', 10, 'IPv6 link-local fe80::/10'),
  v6range('fec0::', 10, 'IPv6 deprecated site-local fec0::/10'),
  v6range('ff00::', 8, 'IPv6 multicast ff00::/8'),
  v6range('2001:db8::', 32, 'IPv6 documentation 2001:db8::/32'),
  v6range('2001::', 32, 'IPv6 Teredo 2001::/32'),
  v6range('100::', 64, 'IPv6 discard-only 100::/64'),
  v6range('64:ff9b:1::', 48, 'IPv6 local-use NAT64 64:ff9b:1::/48'),
];

function inV6Range(bytes: Uint8Array, range: Ipv6Range): boolean {
  const fullBytes = Math.floor(range.prefix / 8);
  for (let i = 0; i < fullBytes; i++) {
    if (bytes[i] !== range.bytes[i]) return false;
  }
  const remainder = range.prefix % 8;
  if (remainder === 0) return true;
  const mask = (0xff << (8 - remainder)) & 0xff;
  return (
    ((bytes[fullBytes] ?? 0) & mask) === ((range.bytes[fullBytes] ?? 0) & mask)
  );
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, i) => bytes[i] === value);
}

function embeddedV4(bytes: Uint8Array, offset: number): number[] {
  return [
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  ];
}

function checkIpv6(bytes: Uint8Array): AddressVerdict {
  for (const range of IPV6_RANGES) {
    if (inV6Range(bytes, range)) return { blocked: true, reason: range.reason };
  }

  // IPv4-mapped ::ffff:0:0/96
  if (hasPrefix(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])) {
    const inner = checkIpv4Octets(embeddedV4(bytes, 12));
    return inner.blocked
      ? {
          blocked: true,
          reason: `IPv4-mapped IPv6 embedding blocked address (${inner.reason})`,
        }
      : { blocked: false, reason: 'IPv4-mapped IPv6 with public IPv4' };
  }

  // NAT64 well-known prefix 64:ff9b::/96
  if (hasPrefix(bytes, [0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) {
    const inner = checkIpv4Octets(embeddedV4(bytes, 12));
    return inner.blocked
      ? {
          blocked: true,
          reason: `NAT64 IPv6 embedding blocked address (${inner.reason})`,
        }
      : { blocked: false, reason: 'NAT64 IPv6 with public IPv4' };
  }

  // 6to4 2002::/16 embeds the IPv4 in bytes 2..5
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    const inner = checkIpv4Octets(embeddedV4(bytes, 2));
    return inner.blocked
      ? {
          blocked: true,
          reason: `6to4 IPv6 embedding blocked address (${inner.reason})`,
        }
      : { blocked: false, reason: '6to4 IPv6 with public IPv4' };
  }

  return { blocked: false, reason: 'public IPv6' };
}

/** Returns whether outbound traffic to `ip` must be refused. Unparseable input is blocked. */
export function isBlockedAddress(ip: string): AddressVerdict {
  const value = ip.trim();
  const octets = parseIpv4(value);
  if (octets) {
    if (value === '255.255.255.255') {
      return {
        blocked: true,
        reason: 'IPv4 limited broadcast 255.255.255.255',
      };
    }
    return checkIpv4Octets(octets);
  }
  const bytes = parseIpv6(value);
  if (bytes) return checkIpv6(bytes);
  return { blocked: true, reason: 'unparseable IP address' };
}
