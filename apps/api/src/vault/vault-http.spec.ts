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
  const viewToken = 'v'.repeat(43);
  const authorization = 'Bearer synthetic-session';
  const open = jest
    .fn()
    .mockResolvedValue({ entry: { id }, viewToken, expiresIn: 300 });
  const close = jest.fn().mockResolvedValue(undefined);
  const disclose = jest.fn().mockResolvedValue({ value: 'conteúdo sintético' });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [VaultController],
      providers: [
        { provide: VaultService, useValue: { open, close, disclose } },
      ],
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
      .set('Authorization', authorization)
      .send({ version: 1, viewToken, field: 'secret' })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(response.body).toEqual({ value: 'conteúdo sintético' });
    expect(disclose).toHaveBeenCalledWith(
      undefined,
      id,
      { version: 1, viewToken, field: 'secret' },
      'reveal',
      authorization,
    );
  });

  it('opens and closes a no-store view through POST without an ungated details route', async () => {
    const client = request(app.getHttpServer() as Server);
    await client.get(`/vault/entries/${id}`).expect(404);
    const response = await client
      .post(`/vault/entries/${id}/open`)
      .set('Authorization', authorization)
      .send({ version: 1, currentPassword: 'teste' })
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(response.body).toEqual({ entry: { id }, viewToken, expiresIn: 300 });
    expect(open).toHaveBeenCalledWith(
      undefined,
      id,
      { version: 1, currentPassword: 'teste' },
      authorization,
    );
    await client
      .post(`/vault/entries/${id}/close`)
      .set('Authorization', authorization)
      .send({ viewToken })
      .expect(204)
      .expect('Cache-Control', 'private, no-store');
    expect(close).toHaveBeenCalledWith(undefined, id, viewToken, authorization);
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
      .send({ version: 1, viewToken, field: 'planted-secret' })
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
