/**
 * GraphQL Admin API operations of the Shopify connector (API 2026-10). They
 * only ask for products, variants and inventory: customers and orders are
 * never queried, so they can never be stored (HU-037). Each one was checked
 * with the Shopify GraphQL validator against the pinned version.
 */

const VARIANT_FIELDS = `
        id
        title
        sku
        barcode
        price
        inventoryQuantity
        inventoryPolicy
        inventoryItem {
          id
          tracked
        }`;

export const PRODUCTS_PAGE_QUERY = `query ShopifyProductsPage($first: Int!, $after: String, $variantsFirst: Int!) {
  shop {
    currencyCode
    myshopifyDomain
  }
  products(first: $first, after: $after) {
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      id
      title
      handle
      vendor
      status
      onlineStoreUrl
      variants(first: $variantsFirst) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {${VARIANT_FIELDS}
        }
      }
    }
  }
}`;

export const VARIANTS_PAGE_QUERY = `query ShopifyVariantsPage($productId: ID!, $first: Int!, $after: String) {
  product(id: $productId) {
    id
    variants(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {${VARIANT_FIELDS}
      }
    }
  }
}`;

export const PRODUCT_QUERY = `query ShopifyProduct($id: ID!, $variantsFirst: Int!) {
  shop {
    currencyCode
    myshopifyDomain
  }
  product(id: $id) {
    id
    title
    handle
    vendor
    status
    onlineStoreUrl
    variants(first: $variantsFirst) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {${VARIANT_FIELDS}
      }
    }
  }
}`;

export const INVENTORY_ITEM_PRODUCT_QUERY = `query ShopifyInventoryItemProduct($id: ID!) {
  inventoryItem(id: $id) {
    id
    variants(first: 1) {
      nodes {
        id
        product {
          id
        }
      }
    }
  }
}`;

export const SHOP_QUERY = `query ShopifyShop {
  shop {
    myshopifyDomain
    currencyCode
  }
}`;

export const WEBHOOK_SUBSCRIBE_MUTATION = `mutation ShopifyWebhookSubscribe($topic: WebhookSubscriptionTopic!, $uri: String!) {
  webhookSubscriptionCreate(
    topic: $topic
    webhookSubscription: { uri: $uri, format: JSON }
  ) {
    webhookSubscription {
      id
      topic
    }
    userErrors {
      field
      message
    }
  }
}`;
