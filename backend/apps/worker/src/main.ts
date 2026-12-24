import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createLogger } from '@nit/logging';
import { WorkerModule } from './worker.module.js';

// No HTTP server: the worker only consumes queues.
const app = await NestFactory.createApplicationContext(WorkerModule, {
  logger: createLogger(process.env.NODE_ENV),
});
app.enableShutdownHooks();
new Logger('Bootstrap').log('Worker started, waiting for jobs');
