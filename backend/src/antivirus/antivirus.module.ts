import { Global, Module } from '@nestjs/common';
import { ClamAvService } from './clamav.service';

@Global()
@Module({
  providers: [ClamAvService],
  exports: [ClamAvService],
})
export class AntivirusModule {}
