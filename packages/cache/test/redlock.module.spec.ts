import Redis from 'ioredis';
import { RedlockModule } from '../src/redlock/redlock.module';
import { RedlockConnectionOptions } from '../src/redlock/entities/redlock.connection.options';

describe('RedlockModule', () => {
  const clients: Redis[] = [];

  const lazy = (options: Partial<RedlockConnectionOptions>) =>
    new RedlockConnectionOptions({ ...options, lazyConnect: true } as Partial<RedlockConnectionOptions>);

  const createClients = async (options: RedlockConnectionOptions[], async: boolean): Promise<Redis[]> => {
    const module = async
      ? RedlockModule.forRootAsync({ useFactory: () => options })
      : RedlockModule.forRoot(...options);
    const providers: any[] = module.providers ?? [];

    const created: Redis[] = async
      ? await providers.find(p => p.provide === 'REDIS_CLIENTS').useFactory()
      : providers.filter(p => String(p.provide).startsWith('REDIS_CLIENT_')).map(p => p.useFactory());

    clients.push(...created);
    return created;
  };

  afterAll(() => clients.forEach(client => client.disconnect()));

  it.each([false, true])('defaults to RESP2 and keeps an explicit protocol (async: %s)', async (async) => {
    const [defaultClient, resp3Client] = await createClients([lazy({}), lazy({ protocol: 3 })], async);

    expect(defaultClient.options.protocol).toBe(2);
    expect(resp3Client.options.protocol).toBe(3);
  });
});
