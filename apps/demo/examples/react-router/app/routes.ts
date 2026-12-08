import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  // Resource routes: a loader or action and no component, so they answer with data.
  route("api/hello", "routes/api.hello.ts"),
  route("api/todos", "routes/api.todos.ts"),
  route("api/todos/:id", "routes/api.todos.$id.ts"),
  route("api/stream", "routes/api.stream.ts"),
] satisfies RouteConfig;
