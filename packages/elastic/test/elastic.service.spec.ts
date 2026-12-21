import { Logger } from "@nestjs/common";
import { ApiService } from "@multiversx/sdk-nestjs-http";
import { MetricsService } from "@multiversx/sdk-nestjs-monitoring";
import { ElasticService } from "../src/elastic.service";
import { ElasticModuleOptions } from "../src/entities/elastic.module.options";
import { ElasticQuery } from "../src/entities/elastic.query";
import { ElasticSortOrder } from "../src/entities/elastic.sort.order";
import { ElasticPartialResultsError } from "../src/entities/elastic.partial.results.error";

describe('ElasticService', () => {
  describe('getSearchAfterList', () => {
    let post: jest.Mock;
    let elasticService: ElasticService;

    const hit = (id: string, sort: any[]) => ({ _id: id, _source: { name: id }, sort });
    const page = (hits: any[], shards: any = { total: 2, successful: 2, failed: 0 }) => ({ data: { _shards: shards, hits: { hits } } });

    const sortedQuery = () => ElasticQuery.create()
      .withPagination({ from: 50, size: 2 })
      .withSort([{ name: 'timestamp', order: ElasticSortOrder.ascending }, { name: 'identifier', order: ElasticSortOrder.ascending }]);

    beforeEach(() => {
      post = jest.fn();
      const metricsService = { setElasticDuration: jest.fn() } as unknown as MetricsService;
      elasticService = new ElasticService(new ElasticModuleOptions({ url: 'http://elastic' }), { post } as unknown as ApiService, metricsService);
    });

    it('iterates all pages using the sort of the last hit as cursor', async () => {
      post
        .mockResolvedValueOnce(page([hit('a', [1, 'a']), hit('b', [2, 'b'])]))
        .mockResolvedValueOnce(page([hit('c', [3, 'c'])]))
        .mockResolvedValueOnce(page([]));

      const pages: any[][] = [];
      const result = await elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), async items => { pages.push(items); });

      expect(result).toEqual({ partial: false, timedOut: false, maxFailedShards: 0 });
      expect(pages.map(items => items.map(item => item.identifier))).toEqual([['a', 'b'], ['c']]);
      expect(pages[0][0]).toEqual({ identifier: 'a', name: 'a', searchAfter: Buffer.from(JSON.stringify([1, 'a'])).toString('base64') });

      expect(post).toHaveBeenCalledTimes(3);
      const [url, firstBody] = post.mock.calls[0];
      expect(url).toBe('http://elastic/tokens/_search?allow_partial_search_results=false');
      expect(firstBody.from).toBeUndefined();
      expect(firstBody.size).toBe(2);
      expect(firstBody.track_total_hits).toBe(false);
      expect(firstBody.search_after).toBeUndefined();
      expect(post.mock.calls[1][1].search_after).toEqual([2, 'b']);
      expect(post.mock.calls[2][1].search_after).toEqual([3, 'c']);
      expect(post.mock.calls[2][1].from).toBeUndefined();
    });

    it('does not call action when the first page is empty', async () => {
      post.mockResolvedValueOnce(page([]));
      const action = jest.fn();

      await elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action);

      expect(action).not.toHaveBeenCalled();
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('rejects a query without sort', async () => {
      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', ElasticQuery.create(), action)).rejects.toThrow('requires a sort');

      expect(post).not.toHaveBeenCalled();
      expect(action).not.toHaveBeenCalled();
    });

    it('throws on shard failures without passing the partial page to action', async () => {
      post
        .mockResolvedValueOnce(page([hit('a', [1, 'a'])]))
        .mockResolvedValueOnce(page([hit('b', [2, 'b'])], {
          total: 2, successful: 1, failed: 1,
          failures: [{ shard: 0, reason: { type: 'exception', reason: 'Trying to create too many scroll contexts' } }],
        }));
      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action))
        .rejects.toThrow("Elastic search on 'tokens' failed on 1 of 2 shards: Trying to create too many scroll contexts");

      expect(action).toHaveBeenCalledTimes(1);
      expect(action.mock.calls[0][0].map((item: any) => item.identifier)).toEqual(['a']);
    });

    it('passes partial pages to action, warns and reports them with allowPartialResults', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      post
        .mockResolvedValueOnce(page([hit('a', [1, 'a'])], {
          total: 2, successful: 1, failed: 1,
          failures: [{ shard: 0, reason: { type: 'exception', reason: 'Trying to create too many scroll contexts' } }],
        }))
        .mockResolvedValueOnce(page([hit('b', [2, 'b'])]))
        .mockResolvedValueOnce(page([]));

      const pages: any[][] = [];
      const result = await elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), async items => { pages.push(items); }, { allowPartialResults: true });

      expect(result).toEqual({ partial: true, timedOut: false, maxFailedShards: 1 });
      expect(pages.map(items => items.map(item => item.identifier))).toEqual([['a'], ['b']]);
      expect(post.mock.calls[0][0]).toBe('http://elastic/tokens/_search?allow_partial_search_results=true');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain("Elastic search on 'tokens' failed on 1 of 2 shards: Trying to create too many scroll contexts");

      warn.mockRestore();
    });

    it('uses pages of 1000 when the query has no pagination', async () => {
      post.mockResolvedValueOnce(page([]));
      const query = ElasticQuery.create().withSort([{ name: 'identifier', order: ElasticSortOrder.ascending }]);

      await elasticService.getSearchAfterList('tokens', 'identifier', query, jest.fn());

      expect(post.mock.calls[0][1].size).toBe(1000);
    });

    it.each([0, -1, 2.5, NaN])('rejects a page size of %s', async (size) => {
      const query = sortedQuery().withPagination({ from: 0, size });

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', query, jest.fn())).rejects.toThrow(`requires a positive integer page size, got ${size}`);

      expect(post).not.toHaveBeenCalled();
    });

    it('accepts a sort given through withExtra', async () => {
      post.mockResolvedValueOnce(page([]));
      const query = ElasticQuery.create().withExtra({ sort: [{ identifier: { order: 'asc' } }] });

      await elasticService.getSearchAfterList('tokens', 'identifier', query, jest.fn());

      expect(post.mock.calls[0][1].sort).toEqual([{ identifier: { order: 'asc' } }]);
    });

    it('throws on a timed out search by default', async () => {
      post.mockResolvedValueOnce({ data: { timed_out: true, _shards: { total: 2, successful: 2, failed: 0 }, hits: { hits: [hit('a', [1, 'a'])] } } });
      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action)).rejects.toEqual(expect.objectContaining({
        name: 'ElasticPartialResultsError', message: "Elastic search on 'tokens' timed out", collection: 'tokens', failedShards: 0, timedOut: true,
      }));

      expect(action).not.toHaveBeenCalled();
    });

    it('reports a timed out search as partial with allowPartialResults', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      post
        .mockResolvedValueOnce({ data: { timed_out: true, _shards: { total: 2, successful: 2, failed: 0 }, hits: { hits: [hit('a', [1, 'a'])] } } })
        .mockResolvedValueOnce(page([]));
      const action = jest.fn();

      const result = await elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action, { allowPartialResults: true });

      expect(result).toEqual({ partial: true, timedOut: true, maxFailedShards: 0 });
      expect(action).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);

      warn.mockRestore();
    });

    it('waits delayBetweenPages between pages', async () => {
      jest.useFakeTimers();
      try {
        post
          .mockResolvedValueOnce(page([hit('a', [1, 'a'])]))
          .mockResolvedValueOnce(page([]));

        const promise = elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), jest.fn(), { delayBetweenPages: 500 });

        await jest.advanceTimersByTimeAsync(499);
        expect(post).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1);
        await promise;
        expect(post).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('throws when hits have no sort values', async () => {
      post.mockResolvedValueOnce(page([{ _id: 'a', _source: {} }]));

      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action)).rejects.toThrow('returned hits without sort values');

      expect(action).not.toHaveBeenCalled();
    });

    it('propagates errors from the request', async () => {
      post.mockRejectedValueOnce(new Error('search_phase_execution_exception'));
      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action)).rejects.toThrow('search_phase_execution_exception');

      expect(action).not.toHaveBeenCalled();
    });
  });
});

describe('ElasticService counts and aggregations', () => {
  let post: jest.Mock;
  let setElasticDuration: jest.Mock;
  let elasticService: ElasticService;

  const shardsOk = { total: 2, successful: 2, failed: 0 };

  beforeEach(() => {
    post = jest.fn();
    setElasticDuration = jest.fn();
    const metricsService = { setElasticDuration } as unknown as MetricsService;
    elasticService = new ElasticService(new ElasticModuleOptions({ url: 'http://elastic' }), { post } as unknown as ApiService, metricsService);
  });

  describe('getCount', () => {
    it('returns a partial count as before when throwOnPartial is not set', async () => {
      post.mockResolvedValue({ data: { count: 7, _shards: { total: 2, successful: 1, failed: 1 } } });

      await expect(elasticService.getCount('tokens')).resolves.toBe(7);
      expect(post).toHaveBeenCalledWith('http://elastic/tokens/_count', undefined);
    });

    it('throws on failed shards when throwOnPartial is set', async () => {
      post.mockResolvedValue({ data: { count: 7, _shards: { total: 2, successful: 1, failed: 1 } } });

      const promise = elasticService.getCount('tokens', undefined, { throwOnPartial: true });

      await expect(promise).rejects.toBeInstanceOf(ElasticPartialResultsError);
      await expect(promise).rejects.toThrow("Elastic search on 'tokens' failed on 1 of 2 shards: unknown");
    });

    it('returns a complete count when throwOnPartial is set', async () => {
      post.mockResolvedValue({ data: { count: 7, _shards: shardsOk } });

      await expect(elasticService.getCount('tokens', undefined, { throwOnPartial: true })).resolves.toBe(7);
    });

    it('joins several collections and passes the request settings', async () => {
      post.mockResolvedValue({ data: { count: 3, _shards: shardsOk } });
      const query = ElasticQuery.create();

      await elasticService.getCount(['blocks', 'transactions'], query, { settings: { timeout: 5000 } });

      expect(post).toHaveBeenCalledWith('http://elastic/blocks,transactions/_count', query.toJson(), { timeout: 5000 });
      expect(setElasticDuration).toHaveBeenCalledWith('blocks,transactions', 'count', expect.any(Number));
    });
  });

  it('refuses an empty collection list instead of querying every index', async () => {
    await expect(elasticService.getCount([])).rejects.toThrow('At least one elastic collection is required');
    await expect(elasticService.getSum([], 'feeNum')).rejects.toThrow('At least one elastic collection is required');
    await expect(elasticService.getSum(['blocks', ''], 'feeNum')).rejects.toThrow('At least one elastic collection is required');
    await expect(elasticService.getSum('', 'feeNum')).rejects.toThrow('At least one elastic collection is required');
    expect(post).not.toHaveBeenCalled();
  });

  describe('post', () => {
    it('passes the settings to ApiService only when given', async () => {
      post.mockResolvedValue({ data: {} });

      await elasticService.post('http://elastic/x', { a: 1 });
      await elasticService.post('http://elastic/x', { a: 1 }, { timeout: 100 });

      expect(post.mock.calls[0]).toEqual(['http://elastic/x', { a: 1 }]);
      expect(post.mock.calls[1]).toEqual(['http://elastic/x', { a: 1 }, { timeout: 100 }]);
    });
  });

  describe('aggregate', () => {
    it('posts the aggregations and the query without hits and returns the aggregations', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk, aggregations: { total: { value: 5 } } } });
      const query = ElasticQuery.create().withMustMatchCondition('status', 'success');

      const result = await elasticService.aggregate(['a', 'b'], { total: { sum: { field: 'feeNum' } } }, query, { settings: { timeout: 10 } });

      expect(result).toEqual({ total: { value: 5 } });
      expect(post).toHaveBeenCalledWith(
        'http://elastic/a,b/_search?allow_partial_search_results=false',
        { size: 0, track_total_hits: false, aggs: { total: { sum: { field: 'feeNum' } } }, query: query.toJson().query },
        { timeout: 10 },
      );
      expect(setElasticDuration).toHaveBeenCalledWith('a,b', 'aggregation', expect.any(Number));
    });

    it('passes on the http error of a request failed by Elasticsearch, with its status', async () => {
      const httpError = { status: 503, response: { error: { type: 'search_phase_execution_exception' } } };
      post.mockRejectedValue(httpError);

      await expect(elasticService.aggregate('a', {})).rejects.toBe(httpError);
    });

    it('throws on a partial answer received despite allow_partial_search_results=false', async () => {
      post.mockResolvedValue({ data: { timed_out: true, _shards: shardsOk, aggregations: {} } });

      await expect(elasticService.aggregate('a', {})).rejects.toBeInstanceOf(ElasticPartialResultsError);
    });

    it('returns partial results with a warning when allowed', async () => {
      post.mockResolvedValue({ data: { _shards: { total: 2, successful: 1, failed: 1 }, aggregations: { x: { value: 1 } } } });

      const warn = jest.spyOn((elasticService as any).logger, 'warn').mockImplementation(() => { });

      await expect(elasticService.aggregate('a', {}, undefined, { allowPartialResults: true })).resolves.toEqual({ x: { value: 1 } });
      expect(warn).toHaveBeenCalledWith("Elastic search on 'a' failed on 1 of 2 shards: unknown; continuing with partial results");
      expect(post.mock.calls[0][0]).toBe('http://elastic/a/_search?allow_partial_search_results=true');
    });

    it('accepts a raw query clause', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk, aggregations: { result: { value: 7 } } } });
      const raw = { bool: { filter: [{ terms: { token: ['A', 'B'] } }] } };

      await expect(elasticService.getSum('history', 'balance', raw)).resolves.toBe(7);

      expect(post.mock.calls[0][1].query).toBe(raw);
    });

    it('sends an empty raw query clause as match_all', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk, aggregations: { result: { value: 7 } } } });

      await elasticService.getSum('history', 'balance', {});

      expect(post.mock.calls[0][1].query).toEqual({ match_all: {} });
    });

    it('refuses an answer that is not from Elasticsearch instead of reading it as 0', async () => {
      post.mockResolvedValue({ data: '<html>login</html>' });
      const message = "The answer to the elastic search on 'a' is not a search result";

      await expect(elasticService.getSum('a', 'feeNum')).rejects.toThrow(message);
      await expect(elasticService.getSum('a', 'feeNum', undefined, { allowPartialResults: true })).rejects.toThrow(message);
      await expect(elasticService.getCounts('a', { x: {} })).rejects.toThrow(message);
      await expect(elasticService.getCount('a', undefined, { throwOnPartial: true })).rejects.toThrow(message);
    });

    it('returns an empty object when there are no aggregations', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk } });

      await expect(elasticService.aggregate('a', {})).resolves.toEqual({});
    });
  });

  describe('aggregation helpers', () => {
    it('getCardinality and getSum read the value', async () => {
      post
        .mockResolvedValueOnce({ data: { _shards: shardsOk, aggregations: { result: { value: 42 } } } })
        .mockResolvedValueOnce({ data: { _shards: shardsOk, aggregations: { result: { value: 1.5 } } } });

      await expect(elasticService.getCardinality('accounts', 'address')).resolves.toBe(42);
      await expect(elasticService.getSum('transactions', 'feeNum')).resolves.toBe(1.5);

      expect(post.mock.calls[0][1].aggs).toEqual({ result: { cardinality: { field: 'address' } } });
      expect(post.mock.calls[1][1].aggs).toEqual({ result: { sum: { field: 'feeNum' } } });
    });

    it('getCounts counts several queries in one request, keyed', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk, aggregations: { counts: { buckets: { all: { doc_count: 10 }, recent: { doc_count: 3 }, any: { doc_count: 10 } } } } } });
      const all = ElasticQuery.create();
      const recent = { range: { timestamp: { gte: 100 } } };

      const counts = await elasticService.getCounts('transactions', { all, recent, any: {} });

      expect(counts).toEqual({ all: 10, recent: 3, any: 10 });
      expect(post.mock.calls[0][1].aggs).toEqual({ counts: { filters: { filters: { all: all.toJson().query, recent, any: { match_all: {} } } } } });
      expect(post.mock.calls[0][1].query).toBeUndefined();
    });

    it('getCardinality passes the precision threshold when given', async () => {
      post.mockResolvedValue({ data: { _shards: shardsOk, aggregations: { result: { value: 5 } } } });

      await elasticService.getCardinality('accounts', 'address', undefined, { precisionThreshold: 40000 });

      expect(post.mock.calls[0][1].aggs).toEqual({ result: { cardinality: { field: 'address', precision_threshold: 40000 } } });
    });

    it('getCounts returns an empty record without a request for no queries', async () => {
      await expect(elasticService.getCounts('transactions', {})).resolves.toEqual({});
      expect(post).not.toHaveBeenCalled();
    });

    it('the helpers return 0 when the answer has no aggregations (no matching index)', async () => {
      post.mockResolvedValue({ data: { _shards: { total: 0, successful: 0, failed: 0 } } });

      await expect(elasticService.getCounts('none-*', { all: {}, recent: {} })).resolves.toEqual({ all: 0, recent: 0 });
      await expect(elasticService.getSum('none-*', 'feeNum')).resolves.toBe(0);
      await expect(elasticService.getCardinality('none-*', 'address')).resolves.toBe(0);
    });
  });
});

describe('ElasticPartialResultsError.throwIfPartial', () => {
  it('throws on failed shards or a timeout, not on a complete answer', () => {
    expect(() => ElasticPartialResultsError.throwIfPartial('a,b', { _shards: { failed: 0 }, timed_out: false })).not.toThrow();
    expect(() => ElasticPartialResultsError.throwIfPartial('a,b', undefined)).not.toThrow();
    expect(() => ElasticPartialResultsError.throwIfPartial('a,b', { _shards: { failed: 2 } })).toThrow("Elastic search on 'a,b' failed on 2 of unknown shards: unknown");
    expect(() => ElasticPartialResultsError.throwIfPartial('a', { timed_out: true })).toThrow(ElasticPartialResultsError);
  });
});
