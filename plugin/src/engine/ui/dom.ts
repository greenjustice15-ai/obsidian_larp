// Minimal DOM helpers (no innerHTML anywhere; all text goes through textContent).

export interface ElOpts {
  cls?: string;
  text?: string;
  attr?: Record<string, string>;
  title?: string;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, o: ElOpts = {}, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const doc = parent?.ownerDocument ?? document;
  const e = doc.createElement(tag);
  if (o.cls) e.className = o.cls;
  if (o.text !== undefined) e.textContent = o.text;
  if (o.title) e.title = o.title;
  if (o.attr) for (const k in o.attr) e.setAttribute(k, o.attr[k]);
  if (parent) parent.appendChild(e);
  return e;
}

export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attr: Record<string, string>, parent?: Element): SVGElementTagNameMap[K] {
  const doc = parent?.ownerDocument ?? document;
  const e = doc.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attr) e.setAttribute(k, attr[k]);
  if (parent) parent.appendChild(e);
  return e;
}

export function clear(e: HTMLElement): void {
  while (e.firstChild) e.removeChild(e.firstChild);
}

export function fmtNum(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}
