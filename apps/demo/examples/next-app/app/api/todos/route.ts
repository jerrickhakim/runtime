import { add, todos } from './store'

export function GET() {
  return Response.json(todos)
}

export async function POST(request: Request) {
  const { text } = await request.json().catch(() => ({}))
  if (typeof text !== 'string' || !text.trim()) return Response.json({ error: 'text is required' }, { status: 400 })
  return Response.json(add(text), { status: 201 })
}
