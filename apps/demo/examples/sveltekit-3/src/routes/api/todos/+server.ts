import { json } from '@sveltejs/kit';
import { add, todos } from '#lib/server/todos.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(todos);

export const POST: RequestHandler = async ({ request }) => {
	const { text } = await request.json().catch(() => ({}));
	if (typeof text !== 'string' || !text.trim()) return json({ error: 'text is required' }, { status: 400 });
	return json(add(text), { status: 201 });
};
