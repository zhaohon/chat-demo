/** Small, dependency-free mock of a streaming chat endpoint. */
const port = Number(Bun.env.MOCK_PORT || 3001)
const failedPrompts = new Set<string>()

const server = Bun.serve({
  port,
  async fetch(request) {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (new URL(request.url).pathname !== '/api/chat' || request.method !== 'POST') {
      return new Response('Not found', { status: 404, headers })
    }

    let messages: Array<{ role: string; content: string }>
    try {
      const body = await request.json() as { messages?: unknown }
      if (!Array.isArray(body.messages)) throw new Error('Invalid messages')
      messages = body.messages
      if (!messages.every((message) => message && typeof message.role === 'string' && typeof message.content === 'string')) {
        throw new Error('Invalid messages')
      }
    } catch {
      return Response.json({ error: '请求格式错误' }, { status: 400, headers })
    }

    const prompt = [...messages].reverse().find((message) => message.role === 'user')?.content ?? ''
    // One failure per exact prompt, so pressing retry succeeds without changing the message.
    if (prompt.includes('[fail]') && !failedPrompts.has(prompt)) {
      failedPrompts.add(prompt)
      return Response.json({ error: '模拟服务错误，请重试' }, { status: 503, headers })
    }

    const answer = `你提到了“${prompt.replaceAll('[fail]', '').trim() || '你好'}”。\n\n这是一个本地模拟的 AI 回复，用来演示流式输出。你可以继续提问，也可以在生成过程中停止。`
    const chunks = Array.from(answer)
    const encoder = new TextEncoder()
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let index = 0
        const send = () => {
          if (cancelled) return
          if (index >= chunks.length) {
            controller.enqueue(encoder.encode('data: [DONE]\n\n'))
            controller.close()
            return
          }
          const content = chunks.slice(index, index + 3).join('')
          index += 3
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content })}\n\n`))
          timer = setTimeout(send, 70)
        }
        send()
      },
      cancel() {
        cancelled = true
        if (timer) clearTimeout(timer)
      },
    })
    return new Response(stream, {
      headers: { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    })
  },
})

console.log(`Mock SSE server listening on http://localhost:${server.port}`)
