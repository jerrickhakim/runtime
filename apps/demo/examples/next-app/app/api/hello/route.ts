export function GET(request: Request) {
  const name = new URL(request.url).searchParams.get('name') ?? 'world'
  return Response.json({ message: `Hello, ${name}!` })
}
