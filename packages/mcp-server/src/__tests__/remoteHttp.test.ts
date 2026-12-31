import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { it } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { startRemoteHttp } from '../remoteHttp.js'

it('authenticates each remote MCP request with its own API key', async (t) => {
  const firstKey = 'tc_pat_' + '1'.repeat(40)
  const secondKey = 'tc_pat_' + '2'.repeat(40)
  const keys = new Map([[firstKey, 'first'], [secondKey, 'second']])
  let legacy = false
  const methods: string[] = []
  const backend = createServer((req, res) => {
    methods.push(req.method!)
    if (legacy && req.method === 'HEAD') return res.writeHead(405).end()
    const token = req.headers.authorization?.slice('Bearer '.length)
    res.writeHead(req.url === '/api/auth/me' && token && keys.has(token) ? 200 : 401).end()
  })
  t.after(() => { backend.close() })
  backend.listen(0, '127.0.0.1')
  await once(backend, 'listening')

  const remote = startRemoteHttp({
    apiUrl: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
    apiKey: '',
    wsUrl: '',
    transport: 'http',
    host: '127.0.0.1',
    port: 0,
    allowedOrigins: [],
  }, (key) => {
    const server = new McpServer({ name: 'type-club-test', version: '1.0.0' })
    server.registerTool('account', { description: 'Read the connected account' }, async () => ({
      content: [{ type: 'text', text: keys.get(key)! }],
    }))
    return server
  })
  t.after(() => { remote.close() })
  await once(remote, 'listening')

  const url = new URL(`http://127.0.0.1:${(remote.address() as AddressInfo).port}/api/mcp`)
  assert.equal((await fetch(url, { method: 'POST' })).status, 401)
  assert.equal((await fetch(url, {
    method: 'POST',
    headers: { Origin: 'https://example.com', Authorization: `Bearer ${firstKey}` },
  })).status, 403)

  const headerClient = new Client({ name: 'header', version: '1.0.0' })
  const urlClient = new Client({ name: 'url', version: '1.0.0' })
  t.after(async () => { await Promise.all([headerClient.close(), urlClient.close()]) })
  const privateUrl = new URL(url)
  privateUrl.searchParams.set('api_key', secondKey)
  await Promise.all([
    headerClient.connect(new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${firstKey}` } },
    })),
    urlClient.connect(new StreamableHTTPClientTransport(privateUrl)),
  ])
  for (const [client, account] of [[headerClient, 'first'], [urlClient, 'second']] as const) {
    assert.deepEqual((await client.callTool({ name: 'account' })).content, [{ type: 'text', text: account }])
  }
  assert.ok(methods.length > 0 && methods.every(method => method === 'HEAD'))
  keys.delete(firstKey)
  await assert.rejects(headerClient.listTools(), { code: 401 })
  assert.equal((await urlClient.listTools()).tools[0].name, 'account')
  legacy = true
  assert.equal((await urlClient.listTools()).tools[0].name, 'account')
  assert.deepEqual(methods.slice(-2), ['HEAD', 'GET'])
  await assert.rejects(headerClient.listTools(), { code: 401 })
})
