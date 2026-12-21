/**
 * Minimal XML tree and serializer.
 *
 * Output is already in canonical form (C14N 1.1) for the parts of the document that are hashed:
 * attributes are written in a fixed order, empty elements are written as start and end tags, and
 * text uses the canonical escaping. That lets the invoice hash be computed from the serializer
 * output without a separate canonicalization pass.
 */

export interface XmlElement {
  name: string;
  attrs: Array<[string, string]>;
  children: XmlNode[];
}

/** Pre-rendered markup, inserted as is (used for the signature block, which is excluded from the hash). */
export interface XmlRaw {
  raw: string;
}

export type XmlNode = XmlElement | XmlRaw | string;

export const INDENT = '    ';

export function el(name: string, attrs: Record<string, string> | null, ...children: Array<XmlNode | null | undefined | false>): XmlElement {
  return {
    name,
    attrs: attrs ? Object.entries(attrs) : [],
    children: children.filter((c): c is XmlNode => c !== null && c !== undefined && c !== false),
  };
}

/** Element with a single text child. */
export function text(name: string, value: string, attrs: Record<string, string> | null = null): XmlElement {
  return el(name, attrs, value);
}

export function isElement(node: XmlNode): node is XmlElement {
  return typeof node === 'object' && 'name' in node;
}

export function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

export function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

export interface SerializeOptions {
  /** Nodes for which this returns true are left out, but the whitespace around them is kept (like an XPath filter transform). */
  skip?: (node: XmlElement | XmlRaw) => boolean;
  /** Write empty elements as `<a/>`. Only used for the signature block, which the official SDK writes that way. */
  selfCloseEmpty?: boolean;
}

/** Serializes an element with 4-space indentation. Elements that hold only text stay on one line. */
export function serialize(node: XmlElement, depth = 0, options: SerializeOptions = {}): string {
  const attrs = node.attrs.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
  const open = `<${node.name}${attrs}>`;
  const close = `</${node.name}>`;
  if (options.selfCloseEmpty && node.children.length === 0) {
    return `<${node.name}${attrs}/>`;
  }
  const hasStructure = node.children.some((c) => typeof c !== 'string');
  if (!hasStructure) {
    return `${open}${node.children.map((c) => escapeText(c as string)).join('')}${close}`;
  }
  const pad = INDENT.repeat(depth + 1);
  let out = open;
  for (const child of node.children) {
    out += `\n${pad}`;
    if (typeof child === 'string') out += escapeText(child);
    else if (options.skip?.(child)) continue;
    else if (isElement(child)) out += serialize(child, depth + 1, options);
    else out += child.raw;
  }
  return `${out}\n${INDENT.repeat(depth)}${close}`;
}
