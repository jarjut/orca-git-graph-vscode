type Child = Node | string | null | undefined | false

/** Elements from data. Strings become text nodes, so repository text is never markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'class') element.className = value as string
    else if (key === 'style') element.style.cssText = value as string
    else if (key.startsWith('data-') || key.startsWith('aria-')) element.setAttribute(key, String(value))
    else if (value !== undefined) (element as any)[key] = value
  }
  element.append(...children.filter((child): child is Node | string => !!child || child === ''))
  return element
}

export function svg(tag: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value))
  return element
}
