import { uuidv4 } from 'lib0/random'

// LAN previews over HTTP expose getRandomValues but may omit randomUUID.
export function createSuggestionId(): string {
  return crypto.randomUUID?.() ?? uuidv4()
}
