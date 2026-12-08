export type Todo = { id: number; text: string; done: boolean };

// Kept in memory: they last as long as the server does. src/lib/server can only be imported by the server's code.
let nextId = 1;
export const todos: Todo[] = [];

export function add(text: string): Todo {
	const todo = { id: nextId++, text: text.trim(), done: false };
	todos.push(todo);
	return todo;
}

add('Edit src/routes/+page.svelte and save it');
add('Send a request from Try the API');
