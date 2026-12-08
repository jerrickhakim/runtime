import { Injectable } from '@nestjs/common'

export type Todo = { id: number; text: string; done: boolean }

// Kept in memory: they last as long as the server does, so an edit that restarts it starts them again. Nest makes
// one service and injects it where it's asked for.
@Injectable()
export class TodosService {
  private nextId = 1
  private readonly todos: Todo[] = []

  constructor() {
    this.add('Edit src/todos.service.ts and save it')
    this.add('Send a request from Try the API')
  }

  list(): Todo[] {
    return this.todos
  }

  find(id: number): Todo | undefined {
    return this.todos.find((todo) => todo.id === id)
  }

  add(text: string): Todo {
    const todo = { id: this.nextId++, text: text.trim(), done: false }
    this.todos.push(todo)
    return todo
  }

  remove(id: number): Todo | undefined {
    const index = this.todos.findIndex((todo) => todo.id === id)
    return index === -1 ? undefined : this.todos.splice(index, 1)[0]
  }
}
