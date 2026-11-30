import { Module } from '@nestjs/common';
import { EntriesModule } from './entries/entries.module';
import { BootstrapModule } from './bootstrap/bootstrap.module';

@Module({
  imports: [EntriesModule, BootstrapModule],
})
export class AppModule {}
