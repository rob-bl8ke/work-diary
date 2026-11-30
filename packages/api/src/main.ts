import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = process.env.PORT ?? 3001;
  // Loopback only: the API has no authentication, so it must not be reachable from the network.
  await app.listen(port, '127.0.0.1');
  console.log(`Work Diary API listening on http://localhost:${port}`);
}
bootstrap();
