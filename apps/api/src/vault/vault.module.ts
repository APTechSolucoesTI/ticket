import { Module } from '@nestjs/common';
import { VaultController } from './vault.controller';
import { VaultCryptography } from './vault-cryptography';
import { VaultReauthentication } from './vault-reauthentication';
import { VaultStore } from './vault-store';
import { VaultService } from './vault.service';
import { VaultViewSessions } from './vault-view-sessions';

@Module({
  controllers: [VaultController],
  providers: [
    VaultStore,
    VaultReauthentication,
    VaultViewSessions,
    VaultService,
    {
      provide: VaultCryptography,
      useFactory: () =>
        new VaultCryptography(
          process.env.VAULT_ACTIVE_KEY_ID,
          process.env.VAULT_KEYS_JSON,
        ),
    },
  ],
})
export class VaultModule {}
