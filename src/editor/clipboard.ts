/**
 * Writes to the system clipboard. Orca denies every permission in a plugin frame, so
 * `navigator.clipboard.writeText` is always refused there. A `copy` command run from a click needs
 * no permission, so it goes first. Call this straight from the click.
 */
export async function writeClipboard(
  text: string,
  page: Pick<Document, 'addEventListener' | 'removeEventListener' | 'execCommand'> = document,
  clipboard: Pick<Clipboard, 'writeText'> | undefined = navigator.clipboard
): Promise<boolean> {
  let taken = false
  const take = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.clipboardData.setData('text/plain', text)
    event.preventDefault()
    taken = true
  }
  page.addEventListener('copy', take)
  try {
    if (page.execCommand('copy') && taken) return true
  } catch {
    // Refused: try the other way.
  } finally {
    page.removeEventListener('copy', take)
  }
  try {
    await clipboard!.writeText(text)
    return true
  } catch {
    return false
  }
}
