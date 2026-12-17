import { LocalMemo } from '../src/local-memo/local.memo';

describe('LocalMemo', () => {
  afterEach(() => jest.useRealTimers());

  it('keeps the loaded value for its ttl, then loads again', async () => {
    jest.useFakeTimers({ now: 0 });
    const memo = new LocalMemo<number>(5);
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    expect(await memo.get(load)).toBe(1);
    jest.setSystemTime(4_999);
    expect(await memo.get(load)).toBe(1);
    jest.setSystemTime(5_000);
    expect(await memo.get(load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the value as is, without a JSON round-trip', async () => {
    const value = { at: new Date(0), map: new Map([['a', 1]]) };
    const memo = new LocalMemo<typeof value>(5);

    const first = await memo.get(async () => value);
    const second = await memo.get(async () => ({ at: new Date(1), map: new Map() }));

    expect(first).toBe(value);
    expect(second).toBe(value);
  });

  it('shares one load between concurrent calls', async () => {
    const memo = new LocalMemo<number>(5);
    let resolve!: (value: number) => void;
    const load = jest.fn(() => new Promise<number>(r => { resolve = r; }));

    const calls = Promise.all([memo.get(load), memo.get(load), memo.get(load)]);
    resolve(7);

    await expect(calls).resolves.toEqual([7, 7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not keep an undefined result or a failure', async () => {
    const memo = new LocalMemo<number>(5);
    const load = jest.fn().mockResolvedValue(undefined);

    await memo.get(load);
    await memo.get(load);
    expect(load).toHaveBeenCalledTimes(2);

    await expect(memo.get(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    await expect(memo.get(() => Promise.resolve(3))).resolves.toBe(3);
  });

  it('loads again after clear', async () => {
    const memo = new LocalMemo<number>(60);
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    expect(await memo.get(load)).toBe(1);
    memo.clear();
    expect(await memo.get(load)).toBe(2);
  });

  it('does not keep the result of a load started before clear', async () => {
    const memo = new LocalMemo<string>(60);
    let resolveOld!: (value: string) => void;
    const oldLoad = memo.get(() => new Promise<string>(resolve => { resolveOld = resolve; }));

    memo.clear();
    const newLoad = memo.get(async () => 'new');
    resolveOld('old');

    await expect(oldLoad).resolves.toBe('old');
    await expect(newLoad).resolves.toBe('new');
    await expect(memo.get(async () => 'other')).resolves.toBe('new');
  });

  it('does not keep a load that throws synchronously', async () => {
    const memo = new LocalMemo<number>(60);

    await expect(memo.get(() => { throw new Error('sync'); })).rejects.toThrow('sync');
    await expect(memo.get(async () => 4)).resolves.toBe(4);
  });
});
