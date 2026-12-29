const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const UNITS: [string, number][] = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60], ['second', 1]
]

export function formatDate(seconds: number, format: string, now = Date.now()): string {
  if (format === 'Relative') {
    const ago = Math.max(0, Math.floor(now / 1000 - seconds))
    const [unit, size] = UNITS.find(([, size]) => ago >= size) ?? UNITS[UNITS.length - 1]
    const count = Math.floor(ago / size)
    return `${count} ${unit}${count === 1 ? '' : 's'} ago`
  }
  const d = new Date(seconds * 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = format.startsWith('ISO')
    ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
    : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
  return format.endsWith('Only') ? day : `${day} ${two(d.getHours())}:${two(d.getMinutes())}`
}
