// A stand-in for Anthropic's Messages API, for /<owner>/<repo>/claude without a key: Claude Code in the runtime
// sends `x-api-key: sk-ant-mock`, and lib/outbound.ts answers here instead of asking api.anthropic.com, so its
// agent loop and tools run with nothing spent (experiments/claude-code/desktop.mjs's --mock, on the demo's server).
// The conversation with tools reads package.json, writes a note, tries Bash (which fails: there's no shell yet), then
// says it's done; any other request (a title, a quota check) gets a short text answer.
export const MOCK_KEY = 'sk-ant-mock'

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }
type Body = { model?: string; stream?: boolean; tools?: { name: string }[]; messages?: { role: string }[] }

const steps = [
  { name: 'Read', input: { file_path: '/project/package.json' } },
  { name: 'Write', input: { file_path: '/project/CLAUDE_WAS_HERE.md', content: '# Hello from Claude Code\n\nWritten by Claude Code 2.1.100, running in your browser on the runtime.\n' } },
  { name: 'Bash', input: { command: 'ls', description: 'List files' } },
]

export async function mockMessages(url: URL, body: Uint8Array | null): Promise<Response> {
  const parsed: Body = body?.byteLength ? JSON.parse(new TextDecoder().decode(body)) : {}
  if (url.pathname.includes('count_tokens')) return Response.json({ input_tokens: 10 })
  if (!url.pathname.startsWith('/v1/messages')) {
    return Response.json({ type: 'error', error: { type: 'not_found_error', message: url.pathname } }, { status: 404 })
  }
  const main = parsed.tools?.some((tool) => tool.name === 'Write')
  if (!main) return reply(parsed, { type: 'text', text: 'ok' })
  const step = steps[(parsed.messages ?? []).filter((message) => message.role === 'assistant').length]
  return reply(parsed, step ? { type: 'tool_use', id: `toolu_mock_${Date.now()}`, ...step }
    : { type: 'text', text: 'All done. This was the scripted demo model: add an API key to talk to Claude.' })
}

function reply(body: Body, block: Block): Response {
  const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn'
  const message = { id: `msg_mock_${Date.now()}`, type: 'message', role: 'assistant', model: body.model, content: [] as Block[],
    stop_reason: null as string | null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }
  if (!body.stream) return Response.json({ ...message, content: [block], stop_reason: stop })
  const delta = block.type === 'tool_use'
    ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
    : { type: 'text_delta', text: block.text }
  const start = block.type === 'tool_use' ? { ...block, input: {} } : { type: 'text', text: '' }
  const events: [string, object][] = [
    ['message_start', { message }], ['content_block_start', { index: 0, content_block: start }],
    ['content_block_delta', { index: 0, delta }], ['content_block_stop', { index: 0 }],
    ['message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }],
    ['message_stop', {}],
  ]
  const text = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`).join('')
  return new Response(text, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'request-id': 'req_mock' } })
}
