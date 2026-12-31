import { createServer } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import { test } from '@japa/runner'
import VoiceSocketServer, { VOICE_SOCKET_PATH } from '#integrations/voice/voice_socket_server'

test.group('Voice socket server', () => {
  test('a refused connection that resets does not stop the process', async ({
    assert,
    cleanup,
  }) => {
    const http = createServer()
    const sockets = new VoiceSocketServer({
      allowsOrigin: () => false,
      connect: async () => null,
    })
    sockets.attach(http)
    let listeners = 0
    const closed = new Promise<void>((resolve) => {
      http.on('upgrade', (_request, socket) => {
        listeners = socket.listenerCount('error')
        socket.on('close', () => resolve())
      })
    })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    cleanup(() => {
      sockets.close()
      http.close()
    })

    const client = connect((http.address() as AddressInfo).port, '127.0.0.1')
    client.on('error', () => {})
    client.write(
      `GET ${VOICE_SOCKET_PATH} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: https://elsewhere.example\r\n\r\n`
    )
    setTimeout(() => client.resetAndDestroy(), 20)
    await closed

    // Without a listener Node throws the reset as an uncaught exception.
    assert.isAbove(listeners, 0)
  })
})
