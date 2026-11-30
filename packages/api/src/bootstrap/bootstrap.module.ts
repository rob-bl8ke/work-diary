import { Module } from '@nestjs/common';
import { EntriesModule } from '../entries/entries.module';
import { BootstrapService } from './bootstrap.service';

@Module({
  imports: [EntriesModule],
  providers: [BootstrapService],
})
export class BootstrapModule {}
