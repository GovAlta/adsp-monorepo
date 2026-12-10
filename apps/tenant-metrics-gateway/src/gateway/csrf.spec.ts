import * as express from 'express';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createCsrfOriginCheck } from './csrf';

describe('csrf', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const GATEWAY = 'https://tenant-metrics.example.gov.ab.ca';

  function createApp() {
    const app = express();
    app.use(createCsrfOriginCheck(loggerMock, `${GATEWAY}/`));
    app.all('/api/ds/query', (_req, res) => res.json({ ok: true }));
    return app;
  }

  it('lets reads through from anywhere', async () => {
    await request(createApp()).get('/api/ds/query').set('Origin', 'https://other.gov.ab.ca').expect(200);
    await request(createApp()).head('/api/ds/query').expect(200);
  });

  it("lets changes through from the gateway's origin, by Origin or by Referer", async () => {
    await request(createApp()).post('/api/ds/query').set('Origin', GATEWAY).expect(200);
    await request(createApp()).delete('/api/ds/query').set('Referer', `${GATEWAY}/d/usage?orgId=1`).expect(200);
  });

  it('refuses changes from a sibling subdomain, an opaque origin, or no origin', async () => {
    for (const origin of ['https://other.gov.ab.ca', 'http://tenant-metrics.example.gov.ab.ca', 'null']) {
      const res = await request(createApp()).post('/api/ds/query').set('Origin', origin).expect(403);
      expect(res.body).toEqual({ errorMessage: 'The request did not come from tenant metrics.' });
    }
    await request(createApp()).put('/api/ds/query').expect(403);
  });

  it('goes by Origin over Referer', async () => {
    await request(createApp())
      .post('/api/ds/query')
      .set('Origin', 'https://other.gov.ab.ca')
      .set('Referer', `${GATEWAY}/d/usage`)
      .expect(403);
  });
});
