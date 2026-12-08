export default defineEventHandler((event) => {
  const index = todos.findIndex((todo) => todo.id === Number(getRouterParam(event, 'id')))
  if (index === -1) throw createError({ statusCode: 404, statusMessage: 'no such todo' })
  return todos.splice(index, 1)[0]
})
