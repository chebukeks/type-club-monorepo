import http from 'node:http'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { ServerConfig } from './config.js'

export function startRemoteHttp(config: ServerConfig, createServer: (apiKey: string) => McpServer) {
  const httpServer = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname !== '/api/mcp' && url.pathname !== '/api/mcp/') {
        res.writeHead(404).end()
        return
      }

      const origin = req.headers.origin
      if (origin && !config.allowedOrigins.includes(origin)) {
        res.writeHead(403).end()
        return
      }

      const token = req.headers.authorization === undefined
        ? url.searchParams.get('api_key')
        : req.headers.authorization.match(/^Bearer (\S+)$/i)?.[1]
      if (!token || !/^tc_pat_[a-f0-9]{40}$/.test(token)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end()
        return
      }

      const verify = (method: 'HEAD' | 'GET') => fetch(`${config.apiUrl}/api/auth/me`, {
        method, headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      let verification = await verify('HEAD')
      // Older self-hosted backends only implement GET.
      if (verification.status === 405) verification = await verify('GET')
      await verification.body?.cancel()
      if (!verification.ok) {
        if (verification.status === 401 || verification.status === 403) {
          res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end()
        } else {
          res.writeHead(502).end()
        }
        return
      }

      const server = createServer(token)
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })
      res.once('close', () => { void server.close() })
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    }
  })

  httpServer.listen(config.port, config.host, () => {
    console.error(`[type-club-mcp] HTTP server listening on ${config.host}:${config.port}`)
  })
  return httpServer
}
