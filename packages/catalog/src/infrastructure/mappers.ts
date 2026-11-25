import { MapperRegistry } from '../domain/mapper.js';
import { fileImportMapper } from './file-feed.js';
import { shopifyMapper } from './shopify-mapper.js';

/**
 * The mappers the platform ships. The WooCommerce (7d) and public-site (7e)
 * mappers register here when their connectors arrive.
 */
export function defaultMapperRegistry(): MapperRegistry {
  return new MapperRegistry()
    .register(fileImportMapper)
    .register(shopifyMapper);
}
