import { z } from 'zod';

const REQUIRED = 'Este campo es obligatorio';

export const connectShopifySchema = z.object({
  shop: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .trim()
    .min(
      1,
      'Ingresa el dominio de tu tienda (por ejemplo, mitienda.myshopify.com)',
    )
    .max(255, 'El dominio es demasiado largo'),
});
export type ConnectShopifyBody = z.infer<typeof connectShopifySchema>;

export const shopifyAppSchema = z.object({
  clientId: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .trim()
    .min(1, 'El client ID es obligatorio')
    .max(200, 'El client ID es demasiado largo'),
  clientSecret: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .trim()
    .min(8, 'El client secret es demasiado corto')
    .max(500, 'El client secret es demasiado largo'),
});
export type ShopifyAppBody = z.infer<typeof shopifyAppSchema>;

export const connectWooCommerceSchema = z.object({
  storeUrl: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .trim()
    .min(
      1,
      'Ingresa la dirección https de tu tienda (por ejemplo, https://mitienda.cl)',
    )
    .max(255, 'La dirección es demasiado larga'),
});
export type ConnectWooCommerceBody = z.infer<typeof connectWooCommerceSchema>;
