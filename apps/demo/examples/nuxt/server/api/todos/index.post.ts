export default defineEventHandler(async (event) => {
  const { text } = (await readBody(event).catch(() => null)) ?? {}
  if (typeof text !== 'string' || !text.trim()) throw createError({ statusCode: 400, statusMessage: 'text is required' })
  setResponseStatus(event, 201)
  return addTodo(text)
})
