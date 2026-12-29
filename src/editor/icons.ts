import { svg } from './dom.ts'

/** Own drawings on a 16×16 grid: a path to stroke, and optionally circles. */
const SHAPES = {
  branch: ['M5 4.5v7M11 6.5c0 3-6 2.5-6 5', [[5, 3, 1.6], [5, 13, 1.6], [11, 5, 1.6]]],
  tag: ['M2.5 2.5h5l6 6-5 5-6-6z', [[5.3, 5.3, 1]]],
  stash: ['M2.5 4.5h11v3h-11zM3.5 7.5v6h9v-6M6 10h4', []],
  refresh: ['M13 8a5 5 0 1 1-1.6-3.7M13 1.8v3.4H9.6', []],
  fetch: ['M4.5 11.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7 1 2.6 2.6 0 0 1-.4 5M8 7.5v6.5M5.8 11.8 8 14l2.2-2.2', []],
  review: ['M4 3 1.5 8 4 13M12 3l2.5 5-2.5 5M9 9.5l2 2', [[7.5, 8, 2.3]]],
  close: ['M3.5 3.5l9 9M12.5 3.5l-9 9', []],
  tree: ['M2 3h9M5 6.5h9M5 10h9M2 13.5h9', []],
  list: ['M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h12', []],
  file: ['M4 1.8h5l3 3v9.4H4zM9 1.8v3h3', []],
  folder: ['M1.8 13V3.5h4.4l1.4 1.8h6.6V13z', []],
  openFolder: ['M1.8 13V3.5h4.4l1.4 1.8h5.4v2.2M1.8 13l2.4-5.5h10.5L12.6 13z', []],
  eye: ['M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4z', [[8, 8, 1.8]]],
  copy: ['M5.5 5.5h8v9h-8zM3 11H2.5V1.5h8V3', []],
  open: ['M9 1.8H3.5v12.4h9V5.3zM6 10.5l4-4M7 6.5h3v3', []],
  caret: ['M4 6l4 4 4-4', []],
  up: ['M8 13V3.5M4 7l4-4 4 4', []],
  down: ['M8 3v9.5M4 9l4 4 4-4', []],
  search: ['M9.8 9.8 14 14', [[6.5, 6.5, 4.5]]],
  gear: ['M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4', [[8, 8, 3.2]]]
} as const

export type IconName = keyof typeof SHAPES

export function icon(name: IconName): SVGElement {
  const [path, circles] = SHAPES[name]
  const root = svg('svg', {
    viewBox: '0 0 16 16', width: 16, height: 16, class: `icon-${name}`, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
  })
  root.append(svg('path', { d: path }))
  for (const [cx, cy, r] of circles) root.append(svg('circle', { cx, cy, r }))
  return root
}
