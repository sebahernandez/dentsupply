import { MapperRegistry } from '../domain/mapper.js';
import { fileImportMapper } from './file-feed.js';

/**
 * The mappers the platform ships. The Shopify (7c), WooCommerce (7d) and
 * public-site (7e) mappers register here when their connectors arrive.
 */
export function defaultMapperRegistry(): MapperRegistry {
  return new MapperRegistry().register(fileImportMapper);
}
