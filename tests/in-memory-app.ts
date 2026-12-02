import { once } from 'node:events'
import { Readable, Writable } from 'node:stream'
import type { AppServer } from '../server/app.ts'

type RequestOptions = { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }

/** Exercise the production HTTP handler without opening a network listener. */
function dispatch(app: AppServer, path: string, options: RequestOptions) {
  const chunks: Buffer[] = []
  const request = Object.assign(Readable.from(options.body === undefined ? [] : [Buffer.from(JSON.stringify(options.body))]), {
    method: options.method ?? 'GET',
    url: path,
    headers: { ...options.headers, ...(options.token ? { authorization: `Bearer ${options.token}` } : {}) },
    socket: { remoteAddress: '198.51.100.2' },
  })
  const response = Object.assign(new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk)
      done()
    },
  }), {
    statusCode: 200,
    headersSent: false,
    writeHead(status: number) {
      this.statusCode = status
      this.headersSent = true
      return this
    },
  })
  app.server.emit('request', request, response)
  return { response, read: () => Buffer.concat(chunks).toString('utf8') }
}

export async function requestAppText(app: AppServer, path: string, options: RequestOptions = {}): Promise<{ status: number; body: string }> {
  const { response, read } = dispatch(app, path, options)
  await once(response, 'finish')
  return { status: response.statusCode, body: read() }
}

export async function requestApp(app: AppServer, path: string, options: RequestOptions = {}): Promise<{ status: number; body: any }> {
  const { status, body } = await requestAppText(app, path, options)
  return { status, body: JSON.parse(body) }
}

export function openAppEvents(app: AppServer, token: string, revision: number) {
  const { response, read } = dispatch(app, `/api/events?delta=1&slim=1&lazyCup=1&sinceRevision=${revision}`, { token })
  return {
    events: () => read().split('\n\n').slice(0, -1).flatMap(frame => {
      const data = frame.split('\n').find(line => line.startsWith('data: '))
      return data ? [JSON.parse(data.slice(6))] : []
    }),
    close: () => response.destroy(),
  }
}
