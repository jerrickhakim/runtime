import { Readable } from 'node:stream'
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, Res } from '@nestjs/common'
import type { Response } from 'express'
import { TodosService, type Todo } from './todos.service'

@Controller('api')
export class TodosController {
  // Injected by type: emitDecoratorMetadata records TodosService as this parameter's type.
  constructor(private readonly todos: TodosService) {}

  @Get('hello')
  hello(@Query('name') name?: string) {
    return { message: `Hello, ${name ?? 'world'}!` }
  }

  @Get('todos')
  list(): Todo[] {
    return this.todos.list()
  }

  @Post('todos')
  @HttpCode(201)
  add(@Body() body: Partial<Todo>): Todo {
    if (typeof body?.text !== 'string' || !body.text.trim()) throw new BadRequestException('text is required')
    return this.todos.add(body.text)
  }

  @Patch('todos/:id')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: Partial<Todo>): Todo {
    const todo = this.todos.find(id)
    if (!todo) throw new NotFoundException('no such todo')
    if (typeof body?.done === 'boolean') todo.done = body.done
    if (typeof body?.text === 'string' && body.text.trim()) todo.text = body.text.trim()
    return todo
  }

  @Delete('todos/:id')
  remove(@Param('id', ParseIntPipe) id: number): Todo {
    const todo = this.todos.remove(id)
    if (!todo) throw new NotFoundException('no such todo')
    return todo
  }

  // Five lines, half a second apart, each with the time the server wrote it, so the page can tell whether they
  // arrive one by one or all at the end. @Res() hands the response over to Express.
  @Get('stream')
  stream(@Res() res: Response) {
    let sent = 0
    const source = new Readable({
      read() {
        if (sent === 5) return this.push(null)
        setTimeout(() => {
          sent += 1
          this.push(`${JSON.stringify({ chunk: sent, writtenAt: Date.now() })}\n`)
        }, 500)
      },
    })
    res.type('application/x-ndjson')
    res.set('Cache-Control', 'no-store')
    res.flushHeaders()
    res.on('close', () => source.destroy())
    source.pipe(res)
  }
}
