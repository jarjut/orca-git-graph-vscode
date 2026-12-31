import { assert, test } from 'orca/testing'
import { writeClipboard } from '../src/editor/clipboard.ts'

/** A page whose `copy` command raises the event, as a browser does from a click. */
function page(allowed: boolean) {
  const listeners = new Set<(event: any) => void>()
  const held = { text: '', listeners }
  return {
    held,
    document: {
      addEventListener: (_: string, listener: any) => void listeners.add(listener),
      removeEventListener: (_: string, listener: any) => void listeners.delete(listener),
      execCommand: () => {
        if (!allowed) return false
        for (const listener of listeners) listener({ clipboardData: { setData: (_: string, text: string) => (held.text = text) }, preventDefault: () => {} })
        return true
      }
    } as any
  }
}
const refused = { writeText: async () => Promise.reject(new Error('NotAllowedError')) }

test('the copy command is enough where the clipboard API is refused', async () => {
  const { document, held } = page(true)
  assert.equal(await writeClipboard('abc', document, refused), true)
  assert.equal(held.text, 'abc')
  assert.equal(held.listeners.size, 0)
})

test('the clipboard API is the second way, and failure of both is reported', async () => {
  const written: string[] = []
  const { document, held } = page(false)
  assert.equal(await writeClipboard('abc', document, { writeText: async (text) => void written.push(text) }), true)
  assert.deepEqual(written, ['abc'])
  assert.equal(await writeClipboard('abc', document, refused), false)
  assert.equal(await writeClipboard('abc', document, undefined), false)
  assert.equal(held.listeners.size, 0)
})
