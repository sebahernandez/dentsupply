export {
  isBlockedAddress,
  parseIpv6,
  type AddressVerdict,
} from './ip-guard.js';
export { EgressError, type EgressErrorCode } from './errors.js';
export {
  HostRateLimiter,
  type HostRateLimiterOptions,
} from './rate-limiter.js';
export {
  BOT_PRODUCT_TOKEN,
  buildBotUserAgent,
  createEgressClient,
  createPinnedLookup,
  parseTestAllowHosts,
  type EgressClient,
  type EgressClientConfig,
  type EgressRequest,
  type EgressResponse,
  type ResolvedAddress,
  type Resolver,
  type TestAllowEntry,
} from './client.js';
export {
  HttpRobotsPolicy,
  RobotsUnavailableError,
  type HttpRobotsPolicyOptions,
  type RobotsDecision,
  type RobotsPolicy,
} from './robots.js';
