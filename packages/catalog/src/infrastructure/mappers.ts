import { MapperRegistry } from '../domain/mapper.js';
import { fileImportMapper } from './file-feed.js';
import { shopifyMapper } from './shopify-mapper.js';
import { woocommerceMapper } from './woocommerce-mapper.js';

/**
 * The mappers the platform ships. The public-site mapper (7e) registers here
 * when its connector arrives.
 */
export function defaultMapperRegistry(): MapperRegistry {
  return new MapperRegistry()
    .register(fileImportMapper)
    .register(shopifyMapper)
    .register(woocommerceMapper);
}
