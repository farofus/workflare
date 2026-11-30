import net from 'node:net'

import PostalMime from 'postal-mime'
import {describe, expect, it} from 'vitest'

import {buildMimeMessage, computeThreadId, extractTextSnippet} from '@/worker/protocols/mime'
import {dotStuffMime, sendSmtpMail} from '@/worker/protocols/smtp'

describe('MIME builder & SMTP client', () => {
  it('builds valid RFC 5322 multipart messages with UTF-8 headers and attachments', async () => {
    const built = buildMimeMessage({
      from: {email: 'jose@domain.com', displayName: 'José Peleteiro'},
      to: ['alice@domain.com'],
      cc: ['team@domain.com'],
      subject: 'Relatório de Configuração — Workflare',
      textBody: 'Olá Alice,\nSegue em anexo.',
      htmlBody: '<p>Olá <strong>Alice</strong>, segue em anexo.</p>',
      inReplyTo: '<parent-1@domain.com>',
      references: ['<root-1@domain.com>', '<parent-1@domain.com>'],
      attachments: [
        {
          filename: 'notas.txt',
          mimeType: 'text/plain',
          base64Content: Buffer.from('conteudo do anexo', 'utf8').toString('base64'),
        },
      ],
    })

    expect(built.messageId).toMatch(/^<.+@domain\.com>$/)
    const parsed = await PostalMime.parse(built.raw)
    expect(parsed.subject).toBe('Relatório de Configuração — Workflare')
    expect(parsed.from?.name).toBe('José Peleteiro')
    expect(parsed.from?.address).toBe('jose@domain.com')
    expect(parsed.text).toContain('Segue em anexo.')
    expect(parsed.html).toContain('<strong>Alice</strong>')
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]?.filename).toBe('notas.txt')
  })

  it('computes deterministic thread IDs and dot-stuffs leading periods for SMTP DATA', () => {
    expect(computeThreadId('<m2@d>', '<m1@d>', ['<root@d>', '<m1@d>'], 'Re: Launch')).toBe('<root@d>')
    expect(computeThreadId('<m1@d>', undefined, [], 'Fwd: Re: Migadu Setup')).toBe('subj:migadu setup')
    expect(extractTextSnippet(undefined, '<style>body{}</style><p>Hello   <b>world</b></p>')).toBe('Hello world')

    const stuffed = dotStuffMime('Header: 1\r\n\r\n.leading dot\r\nnormal line\r\n')
    expect(stuffed).toContain('\r\n..leading dot\r\n')
    expect(stuffed.endsWith('\r\n.\r\n')).toBe(true)
  })

  it('delivers mail over AUTH PLAIN against a mock SMTP server', async () => {
    let receivedData = ''
    let receivedAuth = ''

    const server = net.createServer(socket => {
      socket.on('error', () => undefined)
      socket.write('220 mock.smtp ESMTP\r\n')
      let inData = false
      let buf = ''

      socket.on('data', chunk => {
        buf += chunk.toString('utf8')
        if (inData) {
          if (buf.includes('\r\n.\r\n')) {
            receivedData = buf.split('\r\n.\r\n')[0] ?? ''
            buf = ''
            inData = false
            socket.write('250 2.0.0 Queued\r\n')
          }
          return
        }

        while (buf.includes('\r\n')) {
          const idx = buf.indexOf('\r\n')
          const line = buf.slice(0, idx)
          buf = buf.slice(idx + 2)

          if (line.startsWith('EHLO')) {
            socket.write('250-mock.smtp\r\n250 AUTH PLAIN LOGIN\r\n')
          } else if (line.startsWith('AUTH PLAIN ')) {
            receivedAuth = line.slice('AUTH PLAIN '.length)
            socket.write('235 2.7.0 Authentication successful\r\n')
          } else if (line.startsWith('MAIL FROM:')) {
            socket.write('250 2.1.0 Ok\r\n')
          } else if (line.startsWith('RCPT TO:')) {
            socket.write('250 2.1.5 Ok\r\n')
          } else if (line === 'DATA') {
            inData = true
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
          } else if (line === 'QUIT') {
            socket.write('221 Bye\r\n')
            socket.end()
          }
        }
      })
    })

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    try {
      const built = buildMimeMessage({
        from: {email: 'alice@workflare.test', displayName: 'Alice'},
        to: ['bob@workflare.test'],
        cc: [],
        subject: 'SMTP Test',
        textBody: '.dot line\nHello Bob!',
      })

      const res = await sendSmtpMail({
        endpoint: {host: '127.0.0.1', port, tls: false},
        username: 'alice@workflare.test',
        password: 'pw-123',
        envelopeFrom: 'alice@workflare.test',
        recipients: ['bob@workflare.test'],
        rawMime: built.raw,
      })

      expect(res.ok).toBe(true)
      expect(Buffer.from(receivedAuth, 'base64').toString('utf8')).toBe('\u0000alice@workflare.test\u0000pw-123')
      expect(receivedData).toContain('Subject: SMTP Test')
    } finally {
      server.close()
    }
  })
})
