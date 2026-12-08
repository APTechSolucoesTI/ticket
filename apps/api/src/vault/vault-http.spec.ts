import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { vaultHttp } from './vault-http';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';

describe('vault HTTP boundary', () => {
  let app: INestApplication;
  const id = '8c2f6026-465e-427a-985b-e5bbae147107';
  const disclose = jest.fn().mockResolvedValue({ value: 'conteúdo sintético' });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [VaultController],
      providers: [{ provide: VaultService, useValue: { disclose } }],
    }).compile();
    app = module.createNestApplication();
    app.use('/vault', vaultHttp);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('does not cache responses that return a protected field', async () => {
    const response = await request(app.getHttpServer() as Server)
      .post(`/vault/entries/${id}/reveal`)
      .send({ version: 1, currentPassword: 'teste', field: 'secret' })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(response.body).toEqual({ value: 'conteúdo sintético' });
    expect(disclose).toHaveBeenCalledWith(
      undefined,
      id,
      { version: 1, currentPassword: 'teste', field: 'secret' },
      'reveal',
    );
  });

  it('redacts malformed JSON and validation errors', async () => {
    const client = request(app.getHttpServer() as Server);
    const badJson = await client
      .post(`/vault/entries/${id}/reveal`)
      .type('application/json')
      .send('{"currentPassword":"planted-secret",}')
      .expect(400)
      .expect('Cache-Control', 'private, no-store');
    expect(badJson.text).not.toContain('planted-secret');
    const badField = await client
      .post(`/vault/entries/${id}/reveal`)
      .send({ version: 1, currentPassword: 'teste', field: 'planted-secret' })
      .expect(400)
      .expect('Cache-Control', 'private, no-store');
    expect(badField.text).not.toContain('planted-secret');
  });

  it('requires JSON for credential operations with a request body', async () => {
    await request(app.getHttpServer() as Server)
      .post(`/vault/entries/${id}/reveal`)
      .type('form')
      .send({ version: 1, currentPassword: 'synthetic', field: 'secret' })
      .expect(415)
      .expect('Cache-Control', 'private, no-store');
  });
});
