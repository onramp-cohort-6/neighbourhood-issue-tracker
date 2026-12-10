import { Global, Module } from '@nestjs/common';
import { loadRootEnv } from '@nit/db';
import { ENV, parseEnv } from './env.js';

@Global()
@Module({
  providers: [
    {
      provide: ENV,
      useFactory: () => {
        loadRootEnv();
        return parseEnv();
      },
    },
  ],
  exports: [ENV],
})
export class ConfigModule {}
