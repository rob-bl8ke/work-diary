import { Module } from '@nestjs/common';
import { EntriesModule } from './entries/entries.module';
import { BootstrapModule } from './bootstrap/bootstrap.module';
import { AiModule } from './ai/ai.module';
import { PlantUmlModule } from './plantuml/plantuml.module';

@Module({
  imports: [EntriesModule, BootstrapModule, AiModule, PlantUmlModule],
})
export class AppModule {}
