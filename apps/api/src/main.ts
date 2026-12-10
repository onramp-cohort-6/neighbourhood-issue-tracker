import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { API_PREFIX, configureApp } from './app.setup.js';
import { ENV, type Env } from './config/env.js';

const app = await NestFactory.create(AppModule);
const env = app.get<Env>(ENV);

configureApp(app, env);

const openApi = new DocumentBuilder()
  .setTitle('Neighbourhood Issue Tracker API')
  .setDescription('REST API for residents, municipal staff and platform admins.')
  .setVersion('0.1.0')
  .build();
SwaggerModule.setup(`${API_PREFIX}/docs`, app, SwaggerModule.createDocument(app, openApi));

app.enableShutdownHooks();
await app.listen(env.API_PORT);
new Logger('Bootstrap').log(
  `API on http://localhost:${env.API_PORT}/${API_PREFIX} (docs at /${API_PREFIX}/docs)`,
);
