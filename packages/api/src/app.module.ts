import { Module } from '@nestjs/common';
import { EntriesModule } from './entries/entries.module';
import { BootstrapModule } from './bootstrap/bootstrap.module';
import { AiModule } from './ai/ai.module';

@Module({
  imports: [EntriesModule, BootstrapModule, AiModule],
})
export class AppModule {}
