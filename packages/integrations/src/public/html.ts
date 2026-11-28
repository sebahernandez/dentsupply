import { parseDocument } from 'htmlparser2';

/** The few fields of a parsed node that the extractors read. */
export interface HtmlNode {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: HtmlNode[];
  data?: string;
}

export function parseHtml(html: string): HtmlNode {
  return parseDocument(html) as unknown as HtmlNode;
}

export function parseXml(xml: string): HtmlNode {
  return parseDocument(xml, { xmlMode: true }) as unknown as HtmlNode;
}

export const isElement = (node: HtmlNode): boolean =>
  node.type === 'tag' || node.type === 'script' || node.type === 'style';

/** Every element under `root` in document order. Iterative: depth is unbounded. */
export function* elements(root: HtmlNode): Generator<HtmlNode> {
  const stack: HtmlNode[] = [...(root.children ?? [])].reverse();
  while (stack.length > 0) {
    const node = stack.pop() as HtmlNode;
    if (isElement(node)) yield node;
    const children = node.children;
    if (children) {
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i] as HtmlNode);
      }
    }
  }
}

/** The text under a node, as the browser would show it, whitespace collapsed. */
export function textOf(root: HtmlNode): string {
  const parts: string[] = [];
  const stack: HtmlNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as HtmlNode;
    if (node.type === 'text') {
      parts.push(node.data ?? '');
    } else if (node.type !== 'script' && node.type !== 'style') {
      const children = node.children;
      if (children) {
        for (let i = children.length - 1; i >= 0; i -= 1) {
          stack.push(children[i] as HtmlNode);
        }
      }
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** The raw text of a `<script>` (its content is not parsed as markup). */
export function scriptText(node: HtmlNode): string {
  return (node.children ?? []).map((c) => c.data ?? '').join('');
}
