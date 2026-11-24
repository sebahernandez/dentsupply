import { domainToASCII } from 'node:url';
import { isIP } from 'node:net';

export class InvalidSourceDomainError extends Error {
  constructor(
    readonly code:
      'NOT_HTTPS' | 'EMPTY' | 'INVALID_HOST' | 'IP_ADDRESS' | 'CREDENTIALS',
  ) {
    super(`Invalid source domain: ${code}`);
    this.name = 'InvalidSourceDomainError';
  }
}

/**
 * Normalizes the domain of a source (HU-030): the input must be an https URL;
 * the result is only its host, lowercase, without port, path, query or
 * trailing dot, in punycode (`https://Tienda.Dental.cl:443/x` ->
 * `tienda.dental.cl`). IP literals, single-label hosts, userinfo and any
 * scheme other than https are rejected.
 */
export function normalizeSourceDomain(input: string): string {
  const text = input.trim();
  if (text === '') throw new InvalidSourceDomainError('EMPTY');
  if (!/^https:\/\//i.test(text))
    throw new InvalidSourceDomainError('NOT_HTTPS');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new InvalidSourceDomainError('INVALID_HOST');
  }
  if (url.protocol !== 'https:')
    throw new InvalidSourceDomainError('NOT_HTTPS');
  if (url.username !== '' || url.password !== '') {
    throw new InvalidSourceDomainError('CREDENTIALS');
  }
  const bare = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(bare) !== 0) throw new InvalidSourceDomainError('IP_ADDRESS');
  const ascii = domainToASCII(url.hostname.replace(/\.+$/, '')).toLowerCase();
  const labels = ascii.split('.');
  if (
    ascii === '' ||
    ascii.length > 253 ||
    labels.length < 2 ||
    !labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    throw new InvalidSourceDomainError('INVALID_HOST');
  }
  return ascii;
}
