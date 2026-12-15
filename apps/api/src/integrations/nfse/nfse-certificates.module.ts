import { Module } from '@nestjs/common';
import { SupabaseModule } from '../../supabase/supabase.module';
import { NfseCertificatesController } from './nfse-certificates.controller';
import { NfseCertificatesService } from './nfse-certificates.service';

@Module({
  imports: [SupabaseModule],
  controllers: [NfseCertificatesController],
  providers: [NfseCertificatesService],
})
export class NfseCertificatesModule {}
