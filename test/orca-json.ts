/**
 * Orca checks everything that crosses between a frame and its worker against a JSON schema, so a
 * property holding `undefined` fails the whole request. mountWorker and a browser do not: they pass
 * or drop it. Tests and the dev harness call this to fail the way Orca does.
 */
export function isJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return Array.from(value).every(isJson)
  if (typeof value !== 'object' || Object.getPrototypeOf(value)?.constructor?.name !== 'Object') return false
  return Object.values(value).every(isJson)
}

export function assertReply(name: string, output: unknown): void {
  if (!isJson(output ?? null)) throw new Error(`${name} answered with a non-JSON value`)
}

export function assertInput(name: string, input: unknown): void {
  if (!isJson(input ?? null)) throw new Error(`${name} was sent a non-JSON value`)
}
