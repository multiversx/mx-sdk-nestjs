import { Logger } from "@nestjs/common";
import { ApiService } from "@multiversx/sdk-nestjs-http";
import { MetricsService } from "@multiversx/sdk-nestjs-monitoring";
import { ElasticService } from "../src/elastic.service";
import { ElasticModuleOptions } from "../src/entities/elastic.module.options";
import { ElasticQuery } from "../src/entities/elastic.query";
import { ElasticSortOrder } from "../src/entities/elastic.sort.order";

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

      expect(result).toEqual({ partial: false, failedShards: 0 });
      expect(pages.map(items => items.map(item => item.identifier))).toEqual([['a', 'b'], ['c']]);
      expect(pages[0][0]).toEqual({ identifier: 'a', name: 'a', searchAfter: Buffer.from(JSON.stringify([1, 'a'])).toString('base64') });

      expect(post).toHaveBeenCalledTimes(3);
      const [url, firstBody] = post.mock.calls[0];
      expect(url).toBe('http://elastic/tokens/_search?allow_partial_search_results=false');
      expect(firstBody.from).toBeUndefined();
      expect(firstBody.size).toBe(2);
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

      expect(result).toEqual({ partial: true, failedShards: 1 });
      expect(pages.map(items => items.map(item => item.identifier))).toEqual([['a'], ['b']]);
      expect(post.mock.calls[0][0]).toBe('http://elastic/tokens/_search?allow_partial_search_results=true');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain("Elastic search on 'tokens' failed on 1 of 2 shards: Trying to create too many scroll contexts");

      warn.mockRestore();
    });

    it('propagates errors from the request', async () => {
      post.mockRejectedValueOnce(new Error('search_phase_execution_exception'));
      const action = jest.fn();

      await expect(elasticService.getSearchAfterList('tokens', 'identifier', sortedQuery(), action)).rejects.toThrow('search_phase_execution_exception');

      expect(action).not.toHaveBeenCalled();
    });
  });
});
