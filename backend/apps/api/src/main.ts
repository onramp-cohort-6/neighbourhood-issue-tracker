import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createLogger } from '@nit/logging';
import { AppModule } from './app.module.js';
import { API_PREFIX, configureApp } from './app.setup.js';
import { DOCS_PATH, setupOpenApi } from './common/docs/openapi.js';
import { ENV, type Env } from './config/env.js';

const app = await NestFactory.create(AppModule, {
  logger: createLogger(process.env.NODE_ENV),
});
const env = app.get<Env>(ENV);

configureApp(app, env);
if (env.API_DOCS_ENABLED) setupOpenApi(app);

app.enableShutdownHooks();
await app.listen(env.API_PORT);

const base = `http://localhost:${env.API_PORT}`;
const docs = env.API_DOCS_ENABLED ? `docs on ${base}/${DOCS_PATH}` : 'docs hidden';
new Logger('Bootstrap').log(`API on ${base}/${API_PREFIX}, ${docs}`);
