import { Module } from '@nestjs/common';
import { SupabaseModule } from '../../supabase/supabase.module';
import { NfseCertificatesController } from './nfse-certificates.controller';
import { NfseCertificatesService } from './nfse-certificates.service';
import { MeasurementNfseController } from './measurement-nfse.controller';

@Module({
  imports: [SupabaseModule],
  controllers: [NfseCertificatesController, MeasurementNfseController],
  providers: [NfseCertificatesService],
})
export class NfseCertificatesModule {}
