import type { Route } from "./+types/api.todos.$id";
import { todos } from "../todos.server";

export function loader({ params }: Route.LoaderArgs) {
  const todo = todos.find((todo) => todo.id === Number(params.id));
  return todo ? Response.json(todo) : Response.json({ error: "no such todo" }, { status: 404 });
}

export async function action({ request, params }: Route.ActionArgs) {
  const index = todos.findIndex((todo) => todo.id === Number(params.id));
  if (index === -1) return Response.json({ error: "no such todo" }, { status: 404 });
  if (request.method === "DELETE") return Response.json(todos.splice(index, 1)[0]);
  if (request.method !== "PATCH") return Response.json({ error: "use PATCH or DELETE" }, { status: 405 });
  const body = await request.json().catch(() => ({}));
  const todo = todos[index];
  if (typeof body.done === "boolean") todo.done = body.done;
  if (typeof body.text === "string" && body.text.trim()) todo.text = body.text.trim();
  return Response.json(todo);
}
