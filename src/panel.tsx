import { atom, Button, plugin, read, set, Stack, Text } from 'orca'
import './shared/protocol.ts'

const message = atom('')

async function openGraph() {
  set(message, '')
  try {
    await plugin.request('tab.open', {})
  } catch (error) {
    set(message, error instanceof Error ? error.message : String(error))
  }
}

export default function Launcher() {
  return (
    <Stack gap="md">
      <Button icon="branch" onPress={openGraph}>Open Git Graph</Button>
      {read(message) ? <Text tone="danger">{read(message)}</Text> : null}
      <Text muted size="sm">
        Opens the graph for the focused workspace. You can also use the + menu: Git Graph.
      </Text>
    </Stack>
  )
}
