import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import * as path from 'path';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import { loadEnv } from './content-root/load-env';

async function bootstrap() {
  // The repo root, three levels above this file in both src/ and dist/.
  loadEnv(path.resolve(__dirname, '../../../.env'));

  const app = configureApp(await NestFactory.create(AppModule));
  const port = process.env.PORT ?? 3001;
  // Loopback only: the API has no authentication, so it must not be reachable from the network.
  await app.listen(port, '127.0.0.1');
  console.log(`Work Diary API listening on http://localhost:${port}`);
}
bootstrap();
