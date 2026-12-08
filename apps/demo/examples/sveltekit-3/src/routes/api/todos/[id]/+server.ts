import { json } from '@sveltejs/kit';
import { todos } from '#lib/server/todos.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request }) => {
	const todo = todos.find((todo) => todo.id === Number(params.id));
	if (!todo) return json({ error: 'no such todo' }, { status: 404 });
	const body = await request.json().catch(() => ({}));
	if (typeof body.done === 'boolean') todo.done = body.done;
	if (typeof body.text === 'string' && body.text.trim()) todo.text = body.text.trim();
	return json(todo);
};

export const DELETE: RequestHandler = ({ params }) => {
	const index = todos.findIndex((todo) => todo.id === Number(params.id));
	if (index === -1) return json({ error: 'no such todo' }, { status: 404 });
	return json(todos.splice(index, 1)[0]);
};
