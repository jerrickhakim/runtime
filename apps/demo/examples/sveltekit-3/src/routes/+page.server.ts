import { todos } from '#lib/server/todos.ts';
import type { PageServerLoad } from './$types';

// The list as the server has it, so the page comes rendered with it.
export const load: PageServerLoad = () => ({ todos: structuredClone(todos) });
