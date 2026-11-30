import net from 'node:net'
import tls from 'node:tls'

import type {EndpointConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {err, ok, type Result} from '@/shared/result'

const log = createLogger('smtp')
const SMTP_TIMEOUT_MS = 15_000

export interface SmtpSendRequest {
  endpoint: EndpointConfig
  username: string
  password: string
  envelopeFrom: string
  recipients: string[]
  rawMime: string
}

interface SmtpResponse {
  code: number
  lines: string[]
}

class SmtpLineStream {
  private buffer = ''
  private socket: net.Socket | tls.TLSSocket

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket
  }

  async readResponse(): Promise<SmtpResponse> {
    const lines: string[] = []
    while (true) {
      const line = await this.readLine()
      lines.push(line)
      if (line.length >= 4 && line[3] === ' ') {
        const code = Number.parseInt(line.slice(0, 3), 10)
        return {code, lines}
      }
      if (line.length === 3) {
        const code = Number.parseInt(line, 10)
        return {code, lines}
      }
    }
  }

  private readLine(): Promise<string> {
    const newlineIdx = this.buffer.indexOf('\r\n')
    if (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx)
      this.buffer = this.buffer.slice(newlineIdx + 2)
      return Promise.resolve(line)
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error('SMTP read timed out'))
      }, SMTP_TIMEOUT_MS)

      const onData = (chunk: Buffer | string) => {
        this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        const idx = this.buffer.indexOf('\r\n')
        if (idx !== -1) {
          const line = this.buffer.slice(0, idx)
          this.buffer = this.buffer.slice(idx + 2)
          cleanup()
          resolve(line)
        }
      }

      const onError = (cause: Error) => {
        cleanup()
        reject(cause)
      }

      const onClose = () => {
        cleanup()
        reject(new Error('SMTP connection closed unexpectedly'))
      }

      const cleanup = () => {
        clearTimeout(timer)
        this.socket.off('data', onData)
        this.socket.off('error', onError)
        this.socket.off('close', onClose)
      }

      this.socket.on('data', onData)
      this.socket.on('error', onError)
      this.socket.on('close', onClose)
    })
  }

  write(data: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.write(data, 'utf8', cause => {
        if (cause) {
          reject(cause)
        } else {
          resolve()
        }
      })
    })
  }
}

function openSocket(endpoint: EndpointConfig): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`SMTP connection timeout to ${endpoint.host}:${endpoint.port}`))
    }, SMTP_TIMEOUT_MS)

    if (endpoint.tls) {
      const socket = tls.connect(
        {
          host: endpoint.host,
          port: endpoint.port,
          servername: endpoint.host,
        },
        () => {
          clearTimeout(timer)
          resolve(socket)
        },
      )
      socket.once('error', cause => {
        clearTimeout(timer)
        reject(cause)
      })
      return
    }

    const socket = net.connect({host: endpoint.host, port: endpoint.port}, () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', cause => {
      clearTimeout(timer)
      reject(cause)
    })
  })
}

export function dotStuffMime(rawMime: string): string {
  const normalized = rawMime.replace(/\r?\n/g, '\r\n')
  const stuffed = normalized.replace(/(^|\r\n)\./g, '$1..')
  return stuffed.endsWith('\r\n') ? `${stuffed}.\r\n` : `${stuffed}\r\n.\r\n`
}

export async function sendSmtpMail(req: SmtpSendRequest): Promise<Result<{acceptedRecipients: number}>> {
  if (req.recipients.length === 0) {
    return err('VALIDATION_ERROR', 'At least one recipient is required')
  }

  let socket: net.Socket | tls.TLSSocket | undefined
  try {
    socket = await openSocket(req.endpoint)
    const stream = new SmtpLineStream(socket)

    const greeting = await stream.readResponse()
    if (greeting.code !== 220) {
      return err('SMTP_ERROR', `Unexpected SMTP greeting (${greeting.code})`)
    }

    await stream.write('EHLO workflare.edge\r\n')
    const ehlo = await stream.readResponse()
    if (ehlo.code !== 250) {
      return err('SMTP_ERROR', `EHLO rejected (${ehlo.code})`)
    }

    const authToken = Buffer.from(`\u0000${req.username}\u0000${req.password}`, 'utf8').toString('base64')
    await stream.write(`AUTH PLAIN ${authToken}\r\n`)
    const authRes = await stream.readResponse()
    if (authRes.code !== 235) {
      return err('SMTP_ERROR', `SMTP authentication failed (${authRes.code})`)
    }

    const cleanFrom = req.envelopeFrom.replace(/[<>\r\n]/g, '').trim()
    await stream.write(`MAIL FROM:<${cleanFrom}>\r\n`)
    const mailFromRes = await stream.readResponse()
    if (mailFromRes.code !== 250) {
      return err('SMTP_ERROR', `MAIL FROM rejected (${mailFromRes.code})`)
    }

    for (const rcpt of req.recipients) {
      const cleanRcpt = rcpt.replace(/[<>\r\n]/g, '').trim()
      await stream.write(`RCPT TO:<${cleanRcpt}>\r\n`)
      const rcptRes = await stream.readResponse()
      if (rcptRes.code !== 250 && rcptRes.code !== 251) {
        return err('SMTP_ERROR', `Recipient "${cleanRcpt}" rejected (${rcptRes.code})`)
      }
    }

    await stream.write('DATA\r\n')
    const dataPrompt = await stream.readResponse()
    if (dataPrompt.code !== 354) {
      return err('SMTP_ERROR', `DATA command rejected (${dataPrompt.code})`)
    }

    await stream.write(dotStuffMime(req.rawMime))
    const dataRes = await stream.readResponse()
    if (dataRes.code !== 250) {
      return err('SMTP_ERROR', `Message payload rejected (${dataRes.code})`)
    }

    await stream.write('QUIT\r\n').catch(() => undefined)
    return ok({acceptedRecipients: req.recipients.length})
  } catch (cause) {
    log.error('SMTP delivery failed', {
      host: req.endpoint.host,
      port: req.endpoint.port,
      error: cause,
    })
    return err('SMTP_ERROR', cause instanceof Error ? cause.message : 'SMTP connection failed')
  } finally {
    socket?.destroy()
  }
}
