import type { APIRoute } from 'astro';
import { add, todos } from '../../../lib/todos';

export const GET: APIRoute = () => Response.json(todos);

export const POST: APIRoute = async ({ request }) => {
	const { text } = await request.json().catch(() => ({}));
	if (typeof text !== 'string' || !text.trim()) return Response.json({ error: 'text is required' }, { status: 400 });
	return Response.json(add(text), { status: 201 });
};
