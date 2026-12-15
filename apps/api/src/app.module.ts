import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { validateEnv } from './config/env.validation';
import { SupabaseModule } from './supabase/supabase.module';
import { CryptoModule } from './crypto/crypto.module';
import { AuthModule } from './auth/auth.module';
import { QueueModule } from './queue/queue.module';
import { EmailModule } from './channels/email/email.module';
import { WhatsappModule } from './channels/whatsapp/whatsapp.module';
import { ChatModule } from './channels/chat/chat.module';
import { InterModule } from './integrations/inter/inter.module';
import { NfseCertificatesModule } from './integrations/nfse/nfse-certificates.module';
import { FinanceModule } from './finance/finance.module';
import { AutomationsModule } from './automations/automations.module';
import { FilesModule } from './files/files.module';
import { ReadinessService } from './health/readiness.service';
import { VaultModule } from './vault/vault.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    SupabaseModule,
    CryptoModule,
    QueueModule,
    AuthModule,
    FilesModule,
    EmailModule,
    WhatsappModule,
    ChatModule,
    InterModule,
    NfseCertificatesModule,
    FinanceModule,
    AutomationsModule,
    VaultModule,
  ],
  controllers: [AppController],
  providers: [ReadinessService],
})
export class AppModule {}
