import { Module } from '@nestjs/common';
import { EntriesModule } from '../entries/entries.module';
import { AI_PROVIDER } from './ai-provider';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { configuredProvider } from './providers/configured-provider';

@Module({
  imports: [EntriesModule],
  controllers: [AiController],
  providers: [AiService, { provide: AI_PROVIDER, useFactory: () => configuredProvider() }],
})
export class AiModule {}
