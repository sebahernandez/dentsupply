import { MapperRegistry } from '../domain/mapper.js';
import { fileImportMapper } from './file-feed.js';
import { publicMapper } from './public-mapper.js';
import { shopifyMapper } from './shopify-mapper.js';
import { woocommerceMapper } from './woocommerce-mapper.js';

/**
 * The mappers the platform ships.
 */
export function defaultMapperRegistry(): MapperRegistry {
  return new MapperRegistry()
    .register(fileImportMapper)
    .register(shopifyMapper)
    .register(woocommerceMapper)
    .register(publicMapper);
}
