import type { FileChange } from '../shared/protocol.ts'

export type TreeNode = { name: string; path: string; children?: TreeNode[]; file?: FileChange }

export function buildTree(files: FileChange[], compact: boolean): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let at = root
    for (let i = 0; i < parts.length - 1; i++) {
      const path = parts.slice(0, i + 1).join('/')
      let next = at.children!.find((node) => node.children && node.path === path)
      if (!next) at.children!.push((next = { name: parts[i], path, children: [] }))
      at = next
    }
    at.children!.push({ name: parts[parts.length - 1], path: file.path, file })
  }
  const finish = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((node) => {
        if (!node.children) return node
        let folder = node
        while (compact && folder.children!.length === 1 && folder.children![0].children) {
          const only = folder.children![0]
          folder = { name: `${folder.name}/${only.name}`, path: only.path, children: only.children }
        }
        return { ...folder, children: finish(folder.children!) }
      })
      .sort((a, b) => Number(!a.children) - Number(!b.children) || (a.name < b.name ? -1 : 1))
  return finish(root.children!)
}
