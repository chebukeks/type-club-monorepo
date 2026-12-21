export function isMarkdownFile(name: string): boolean {
  return /\.(md|markdown)$/i.test(name)
}

// webkitRelativePath includes the selected directory itself.
export function isProjectDocument(path: string): boolean {
  return isMarkdownFile(path) && path.split(/[\\/]/).every(part =>
    part !== '' && !part.startsWith('.') && part.toLowerCase() !== 'node_modules')
}
