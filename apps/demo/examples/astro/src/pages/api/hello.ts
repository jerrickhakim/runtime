import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ url }) => Response.json({ message: `Hello, ${url.searchParams.get('name') ?? 'world'}!` });
