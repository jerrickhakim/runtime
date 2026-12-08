import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule)
  // The page: public/index.html, its script and its styles.
  app.useStaticAssets('public')
  const port = Number(process.env.PORT ?? 3000)
  await app.listen(port)
  console.log(`Nest listening on port ${port}`)
}

bootstrap()
