/** Move an element to the end of the body: a page clips and moves whatever is inside it. */
export function portal(node: HTMLElement) {
  document.body.append(node);
  return { destroy: () => node.remove() };
}
