import type { APIRoute } from 'astro';
import { todos } from '../../../lib/todos';

export const PATCH: APIRoute = async ({ params, request }) => {
	const todo = todos.find((todo) => todo.id === Number(params.id));
	if (!todo) return Response.json({ error: 'no such todo' }, { status: 404 });
	const body = await request.json().catch(() => ({}));
	if (typeof body.done === 'boolean') todo.done = body.done;
	if (typeof body.text === 'string' && body.text.trim()) todo.text = body.text.trim();
	return Response.json(todo);
};

export const DELETE: APIRoute = ({ params }) => {
	const index = todos.findIndex((todo) => todo.id === Number(params.id));
	if (index === -1) return Response.json({ error: 'no such todo' }, { status: 404 });
	return Response.json(todos.splice(index, 1)[0]);
};
