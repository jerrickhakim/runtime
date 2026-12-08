export default defineEventHandler(async (event) => {
  const todo = todos.find((todo) => todo.id === Number(getRouterParam(event, 'id')))
  if (!todo) throw createError({ statusCode: 404, statusMessage: 'no such todo' })
  const body = (await readBody(event).catch(() => null)) ?? {}
  if (typeof body.done === 'boolean') todo.done = body.done
  if (typeof body.text === 'string' && body.text.trim()) todo.text = body.text.trim()
  return todo
})
