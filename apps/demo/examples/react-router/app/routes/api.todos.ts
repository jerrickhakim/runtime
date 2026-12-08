import type { Route } from "./+types/api.todos";
import { add, todos } from "../todos.server";

export function loader() {
  return Response.json(todos);
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return Response.json({ error: "use POST" }, { status: 405 });
  const { text } = await request.json().catch(() => ({}));
  if (typeof text !== "string" || !text.trim()) return Response.json({ error: "text is required" }, { status: 400 });
  return Response.json(add(text), { status: 201 });
}
