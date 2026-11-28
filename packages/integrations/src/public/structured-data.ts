import type { JsonValue } from '@dentsupply/catalog';
import {
  elements,
  parseHtml,
  scriptText,
  textOf,
  type HtmlNode,
} from './html.js';
import { MAX_PRODUCTS_PER_PAGE } from './constants.js';

type Obj = { [key: string]: JsonValue };

/** One product read from the page's structured data. */
export interface ExtractedProduct {
  source: 'json-ld' | 'microdata';
  /** The Product node as declared (references to other nodes inlined). */
  product: JsonValue;
  /** The ProductGroup it belongs to, without its variants. */
  group: JsonValue | null;
  /** Tells the products of one page apart; null when the page has one. */
  variantKey: string | null;
}

export interface Extraction {
  products: ExtractedProduct[];
  /** `<link rel="canonical">` as written (not resolved or validated). */
  canonicalHref: string | null;
  /** JSON-LD blocks that were not valid JSON and were skipped. */
  malformedBlocks: number;
  /** More products than the page limit were declared; the rest was ignored. */
  productLimitReached: boolean;
}

const PRODUCT_TYPES = new Set([
  'Product',
  'IndividualProduct',
  'ProductModel',
  'ProductGroup',
]);

const asObject = (value: JsonValue | undefined): Obj | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

const asList = (value: JsonValue | undefined): JsonValue[] =>
  value === undefined || value === null
    ? []
    : Array.isArray(value)
      ? value
      : [value];

function shortName(value: string): string {
  const cut = Math.max(
    value.lastIndexOf('/'),
    value.lastIndexOf(':'),
    value.lastIndexOf('#'),
  );
  return cut === -1 ? value : value.slice(cut + 1);
}

function typesOf(node: Obj): string[] {
  return asList(node['@type'])
    .filter((t): t is string => typeof t === 'string')
    .map(shortName);
}

const isProductNode = (node: Obj): boolean =>
  typesOf(node).some((t) => PRODUCT_TYPES.has(t));

// ---- JSON-LD -----------------------------------------------------------

/** Removes the wrappers some sites put around the JSON of a script. */
function unwrapJson(text: string): string {
  return text
    .replace(/^﻿/, '')
    .trim()
    .replace(/^<!--/, '')
    .replace(/-->$/, '')
    .replace(/^\/\/\s*<!\[CDATA\[/, '')
    .replace(/\/\/\s*\]\]>$/, '')
    .replace(/^<!\[CDATA\[/, '')
    .replace(/\]\]>$/, '')
    .trim();
}

/**
 * The nodes of a JSON-LD document that can hold a product: the top level,
 * `@graph` and the `mainEntity` of a page. Anything else (an ItemList of a
 * category page, related products, reviews) is deliberately not entered.
 */
function collectNodes(value: JsonValue, out: Obj[], depth = 0): void {
  if (depth > 6) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectNodes(entry, out, depth + 1);
    return;
  }
  const node = asObject(value);
  if (!node) return;
  out.push(node);
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage'] as const) {
    const inner = node[key];
    if (inner !== undefined) collectNodes(inner, out, depth + 1);
  }
}

const clone = <T extends JsonValue>(value: T): T =>
  JSON.parse(JSON.stringify(value)) as T;

/**
 * Inlines `{ "@id": "..." }` references to other nodes of the same document,
 * two levels deep, so the stored original is self-contained and can be
 * remapped later without the rest of the page.
 */
function resolveRefs(
  value: JsonValue,
  byId: Map<string, Obj>,
  depth: number,
  path: ReadonlySet<string>,
): JsonValue {
  if (Array.isArray(value)) {
    return value.map((v) => resolveRefs(v, byId, depth, path));
  }
  const node = asObject(value);
  if (!node) return value;
  const keys = Object.keys(node);
  const id = node['@id'];
  if (
    keys.length === 1 &&
    typeof id === 'string' &&
    depth < 2 &&
    !path.has(id)
  ) {
    const target = byId.get(id);
    if (target) {
      return resolveRefs(
        clone(target),
        byId,
        depth + 1,
        new Set([...path, id]),
      );
    }
  }
  const result: Obj = {};
  for (const key of keys) {
    result[key] = resolveRefs(node[key] as JsonValue, byId, depth, path);
  }
  return result;
}

interface Candidate {
  product: Obj;
  group: Obj | null;
}

/** Products (variants of a ProductGroup included) of a list of nodes. */
function productsOf(nodes: Obj[]): Candidate[] {
  const byId = new Map<string, Obj>();
  for (const node of nodes) {
    const id = node['@id'];
    if (typeof id === 'string' && !byId.has(id)) byId.set(id, node);
  }
  const result: Candidate[] = [];
  const consumed = new Set<string>();
  const productNodes = nodes.filter(isProductNode);

  for (const node of productNodes) {
    if (!typesOf(node).includes('ProductGroup')) continue;
    const resolved = resolveRefs(clone(node), byId, 0, new Set()) as Obj;
    const variants = asList(resolved.hasVariant)
      .map(asObject)
      .filter((v): v is Obj => v !== null);
    if (variants.length === 0) continue;
    const { hasVariant: _variants, ...group } = resolved;
    for (const variant of variants) {
      result.push({ product: variant, group });
    }
    for (const raw of asList(node.hasVariant)) {
      const id = asObject(raw)?.['@id'];
      if (typeof id === 'string') consumed.add(id);
    }
  }
  const groupsWithVariants = new Set(
    result
      .map((c) => c.group?.['@id'])
      .filter((id): id is string => typeof id === 'string'),
  );
  for (const node of productNodes) {
    const types = typesOf(node);
    const id = node['@id'];
    if (types.includes('ProductGroup')) {
      // A group whose variants were read is not a product itself.
      if (typeof id === 'string' && groupsWithVariants.has(id)) continue;
      if (asList(node.hasVariant).length > 0) continue;
    }
    // A variant already read through its group.
    if (typeof id === 'string' && consumed.has(id)) continue;
    result.push({
      product: resolveRefs(clone(node), byId, 0, new Set()) as Obj,
      group: null,
    });
  }
  return result;
}

function fromJsonLd(root: HtmlNode): {
  candidates: Candidate[];
  malformed: number;
} {
  const nodes: Obj[] = [];
  let malformed = 0;
  for (const element of elements(root)) {
    if (element.name !== 'script') continue;
    const type = (element.attribs?.type ?? '').split(';')[0]?.trim();
    if (type?.toLowerCase() !== 'application/ld+json') continue;
    const text = unwrapJson(scriptText(element));
    if (text === '') continue;
    try {
      collectNodes(JSON.parse(text) as JsonValue, nodes);
    } catch {
      malformed += 1;
    }
  }
  return { candidates: productsOf(nodes), malformed };
}

// ---- Microdata ---------------------------------------------------------

const MICRODATA_PRODUCT =
  /^https?:\/\/schema\.org\/(Product|IndividualProduct|ProductModel|ProductGroup)\/?$/i;
const MAX_ITEM_DEPTH = 8;

const tokens = (value: string | undefined): string[] =>
  (value ?? '').split(/\s+/).filter((t) => t !== '');

/** The value of a property element, as the microdata specification defines it. */
function propertyValue(element: HtmlNode): string {
  const attribs = element.attribs ?? {};
  switch (element.name) {
    case 'meta':
      return (attribs.content ?? '').trim();
    case 'a':
    case 'area':
    case 'link':
      return (attribs.href ?? '').trim();
    case 'img':
    case 'audio':
    case 'video':
    case 'source':
    case 'embed':
    case 'iframe':
    case 'track':
      return (attribs.src ?? '').trim();
    case 'object':
      return (attribs.data ?? '').trim();
    case 'data':
    case 'meter':
      return (attribs.value ?? '').trim();
    case 'time':
      return (attribs.datetime ?? textOf(element)).trim();
    default:
      return textOf(element);
  }
}

function addProperty(target: Obj, name: string, value: JsonValue): void {
  const current = target[name];
  if (current === undefined) target[name] = value;
  else if (Array.isArray(current)) current.push(value);
  else target[name] = [current, value];
}

/** An item (`itemscope`) as a JSON-LD-like object. */
function readItem(item: HtmlNode, depth: number): Obj {
  const itemTypes = tokens(item.attribs?.itemtype).map(shortName);
  const result: Obj = {};
  if (itemTypes.length === 1) result['@type'] = itemTypes[0] as string;
  else if (itemTypes.length > 1) result['@type'] = itemTypes;
  const itemId = item.attribs?.itemid;
  if (itemId) result['@id'] = itemId;

  const stack: HtmlNode[] = [...(item.children ?? [])].reverse();
  while (stack.length > 0) {
    const node = stack.pop() as HtmlNode;
    if (node.type !== 'tag') continue;
    const names = tokens(node.attribs?.itemprop);
    const isScope = node.attribs !== undefined && 'itemscope' in node.attribs;
    if (names.length > 0) {
      const value: JsonValue = isScope
        ? depth < MAX_ITEM_DEPTH
          ? readItem(node, depth + 1)
          : {}
        : propertyValue(node);
      for (const name of names) addProperty(result, name, clone(value));
    }
    // A nested item keeps its own properties; anything else is searched on.
    if (isScope) continue;
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i] as HtmlNode);
    }
  }
  return result;
}

function fromMicrodata(root: HtmlNode): Candidate[] {
  const nodes: Obj[] = [];
  // Top-level items only: a nested one is read as a property of its parent.
  const stack: HtmlNode[] = [...(root.children ?? [])].reverse();
  while (stack.length > 0) {
    const node = stack.pop() as HtmlNode;
    if (node.type !== 'tag') continue;
    const attribs = node.attribs ?? {};
    if ('itemscope' in attribs) {
      const types = tokens(attribs.itemtype);
      if (types.some((t) => MICRODATA_PRODUCT.test(t))) {
        nodes.push(readItem(node, 0));
      }
      // Items nested inside it belong to it, but a Product may sit inside
      // another kind of item (a WebPage): keep searching those.
      if (!types.some((t) => MICRODATA_PRODUCT.test(t))) {
        const children = node.children ?? [];
        for (let i = children.length - 1; i >= 0; i -= 1) {
          stack.push(children[i] as HtmlNode);
        }
      }
      continue;
    }
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i] as HtmlNode);
    }
  }
  return productsOf(nodes);
}

// ---- Public API --------------------------------------------------------

function scalarOf(value: JsonValue | undefined): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = scalarOf(entry);
      if (found !== null) return found;
    }
  }
  return null;
}

/** A stable key that tells the products of a page apart (sku, id, index). */
function keyOf(product: Obj, index: number): string {
  const key =
    scalarOf(product.sku) ??
    scalarOf(product.productID) ??
    scalarOf(product['@id']) ??
    scalarOf(product.mpn) ??
    scalarOf(product.gtin13) ??
    scalarOf(product.gtin) ??
    `n${index + 1}`;
  return encodeURIComponent(key);
}

/**
 * Reads the schema.org Product/Offer structured data of a page: JSON-LD
 * (`@graph`, arrays, several scripts; malformed blocks are skipped) and, when
 * the page has none, microdata. NOTHING else is read: a page without Product
 * structured data yields no product, and no value is ever guessed from the
 * visible HTML.
 */
export function extractStructuredData(html: string): Extraction {
  const root = parseHtml(html);
  let canonicalHref: string | null = null;
  for (const element of elements(root)) {
    if (
      element.name === 'link' &&
      tokens(element.attribs?.rel?.toLowerCase()).includes('canonical') &&
      element.attribs?.href
    ) {
      canonicalHref = element.attribs.href.trim();
      break;
    }
  }

  const jsonLd = fromJsonLd(root);
  let source: ExtractedProduct['source'] = 'json-ld';
  let candidates = jsonLd.candidates;
  if (candidates.length === 0) {
    // JSON-LD wins when present: the same product is often declared twice.
    candidates = fromMicrodata(root);
    source = 'microdata';
  }

  // The same product declared twice in one page is one product.
  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    const fingerprint = JSON.stringify(c.product);
    if (seen.has(fingerprint)) return false;
    seen.add(fingerprint);
    return true;
  });
  const limited = unique.slice(0, MAX_PRODUCTS_PER_PAGE);

  const keys = new Set<string>();
  const products = limited.map((candidate, index): ExtractedProduct => {
    let variantKey: string | null = null;
    if (limited.length > 1) {
      variantKey = keyOf(candidate.product, index);
      while (keys.has(variantKey)) variantKey = `${variantKey}-${index + 1}`;
      keys.add(variantKey);
    }
    return {
      source,
      product: candidate.product,
      group: candidate.group,
      variantKey,
    };
  });
  return {
    products,
    canonicalHref,
    malformedBlocks: jsonLd.malformed,
    productLimitReached: unique.length > MAX_PRODUCTS_PER_PAGE,
  };
}
