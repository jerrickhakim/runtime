import { todos } from '../store'

type Context = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Context) {
  const id = Number((await params).id)
  const todo = todos.find((todo) => todo.id === id)
  if (!todo) return Response.json({ error: 'no such todo' }, { status: 404 })
  const body = await request.json().catch(() => ({}))
  if (typeof body.done === 'boolean') todo.done = body.done
  if (typeof body.text === 'string' && body.text.trim()) todo.text = body.text.trim()
  return Response.json(todo)
}

export async function DELETE(_request: Request, { params }: Context) {
  const id = Number((await params).id)
  const index = todos.findIndex((todo) => todo.id === id)
  if (index === -1) return Response.json({ error: 'no such todo' }, { status: 404 })
  return Response.json(todos.splice(index, 1)[0])
}
