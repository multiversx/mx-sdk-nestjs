import Redis from 'ioredis';
import { RedisModule } from '../src/redis.module';
import { RedisModuleOptions } from '../src/options';
import { REDIS_CLIENT_TOKEN } from '../src/entities/common.constants';

describe('RedisModule', () => {
  const clients: Redis[] = [];

  const createClient = async (options: RedisModuleOptions, async: boolean): Promise<Redis> => {
    const module = async
      ? RedisModule.forRootAsync({ useFactory: () => options })
      : RedisModule.forRoot(options);
    const provider: any = module.providers?.find((p: any) => p.provide === REDIS_CLIENT_TOKEN);
    const client: Redis = provider.useValue ?? await provider.useFactory(options);
    clients.push(client);
    return client;
  };

  afterAll(() => clients.forEach(client => client.disconnect()));

  it.each([false, true])('defaults to RESP2 (async: %s)', async (async) => {
    const client = await createClient({ config: { lazyConnect: true } }, async);

    expect(client.options.protocol).toBe(2);
  });

  it.each([false, true])('defaults to RESP2 when protocol is explicitly undefined (async: %s)', async (async) => {
    const client = await createClient({ config: { lazyConnect: true, protocol: undefined } }, async);

    expect(client.options.protocol).toBe(2);
  });

  it.each([false, true])('keeps an explicit protocol (async: %s)', async (async) => {
    const client = await createClient({ config: { lazyConnect: true, protocol: 3 } }, async);

    expect(client.options.protocol).toBe(3);
  });
});
