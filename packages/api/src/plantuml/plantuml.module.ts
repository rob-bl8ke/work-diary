import { Module } from '@nestjs/common';
import { PlantUmlController } from './plantuml.controller';
import { PlantUmlService } from './plantuml.service';

@Module({
  controllers: [PlantUmlController],
  providers: [PlantUmlService],
})
export class PlantUmlModule {}
