import { errorText, sanitizeMessage } from './credentials'
import { msg, route, type Dict } from '../shared/model'

// DSH authenticates the owner and checks the request origin before dispatch.
// Electron removes Origin when forwarding an already admitted local request.
// Use the forwarded Host, since the DSH Fetch adapter uses a synthetic Request URL.
export function panelRoute(dispatch: (op: string, args: Dict) => Promise<unknown>) {
  return {
    path: route,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(req: Request) {
      const send = (status: number, body: Dict) =>
        Response.json(body, {
          status,
          headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        })
      const host = req.headers.get('host') || ''
      if (
        !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host) ||
        req.method !== 'POST' ||
        req.headers.get('x-dsh-crypto') !== '1'
      )
        return send(403, { error: '请从本机 DSH 侧栏打开币圈助手' })
      if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
        return send(415, { error: '请求格式无效' })
      try {
        const raw = await req.arrayBuffer()
        const { op, args = {} } = JSON.parse(new TextDecoder().decode(raw))
        if (typeof op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args))
          return send(400, { error: '请求格式无效' })
        return send(200, { value: await dispatch(op, args) })
      } catch (e) {
        return send(400, { error: e instanceof Error ? sanitizeMessage(msg(e)) : errorText(e) })
      }
    },
  }
}
