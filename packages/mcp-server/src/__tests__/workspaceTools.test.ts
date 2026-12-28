import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { TypeClubApiClient } from '../apiClient.js'
import { registerWorkspaceTools } from '../workspaceTools.js'

test('workspace tools validate sharing and use stable checkbox IDs', async t => {
  const server = new McpServer({ name: 'test', version: '1' })
  const client = new Client({ name: 'test', version: '1' })
  const calls: string[] = []
  const api = new TypeClubApiClient('https://example.com', '')
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + new URL(url).pathname)
    if (init.method === 'PATCH') return new Response(null, { status: 204 })
    return Response.json({ content: '- [ ] test\n- [x] test' })
  })
  registerWorkspaceTools(server, api)
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  t.after(() => client.close())
  const tools = await client.listTools()
  assert.equal(tools.tools.length, 14)
  const card = { project_id: 1, article_id: 2, expected: 'review', stage: 'ready' }
  const invalid = await client.callTool({ name: 'move_project_card', arguments: { ...card, stage: 'published' } })
  assert.ok(invalid.isError)
  assert.deepEqual(calls, [])
  const moved = await client.callTool({ name: 'move_project_card', arguments: card })
  assert.ok(!moved.isError)
  assert.deepEqual(calls.splice(0), ['PATCH /api/projects/1/articles/2/stage'])
  const custom = await client.callTool({ name: 'move_project_card', arguments: { ...card, stage: 'abcd1234abcd1234' } })
  assert.ok(!custom.isError)
  assert.deepEqual(calls.splice(0), ['PATCH /api/projects/1/articles/2/stage'])
  const args = { project_id: 1, article_id: 2, confirm: false }
  const rejected = await client.callTool({ name: 'place_project_article', arguments: args })
  assert.ok(rejected.isError)
  assert.deepEqual(calls, [])
  const tasks = await client.callTool({ name: 'list_article_tasks', arguments: { article_id: 2 } })
  const rows = JSON.parse((tasks.content as { text: string }[])[0].text)
  assert.notEqual(rows[0].task_id, rows[1].task_id)
  const update = await client.callTool({ name: 'set_article_task',
    arguments: { article_id: 2, task_id: rows[0].task_id, checked: true } })
  assert.ok(!update.isError)
  assert.deepEqual(calls, ['GET /api/articles/2', 'PATCH /api/articles/2/task-state'])
})
