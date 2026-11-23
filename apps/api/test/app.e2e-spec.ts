import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

// Runs against the real Postgres from docker-compose (or the CI service).
describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    // Same body-parser setup as main.ts (owned by @thallesp/nestjs-better-auth).
    app = moduleFixture.createNestApplication({ bodyParser: false });
    await app.init();
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('/health/ready (GET) reports the database as up', () => {
    return request(app.getHttpServer())
      .get('/health/ready')
      .expect(200)
      .expect({ status: 'ok', checks: { database: 'up' } });
  });

  it('echoes a request id header', async () => {
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('x-request-id', 'test-req-1')
      .expect(200);
    expect(res.headers['x-request-id']).toBe('test-req-1');
  });

  afterEach(async () => {
    await app.close();
  });
});
