import { BadRequestException, forwardRef, Inject, Injectable, Logger } from "@nestjs/common";
import { ApiService, ApiSettings } from "@multiversx/sdk-nestjs-http";
import { MetricsService, ElasticMetricType, PerformanceProfiler } from "@multiversx/sdk-nestjs-monitoring";
import { ElasticQuery } from "./entities/elastic.query";
import { ElasticModuleOptions } from "./entities/elastic.module.options";
import { ElasticSearchAfterOptions } from "./entities/elastic.search.after.options";
import { ElasticSearchAfterResult } from "./entities/elastic.search.after.result";
import { ElasticAggregationOptions, ElasticCardinalityOptions, ElasticCountOptions } from "./entities/elastic.request.options";
import { ElasticPartialResultsError } from "./entities/elastic.partial.results.error";

const SEARCH_AFTER_DEFAULT_PAGE_SIZE = 1000;

@Injectable()
export class ElasticService {
  private readonly logger = new Logger(ElasticService.name);

  constructor(
    private readonly options: ElasticModuleOptions,
    @Inject(forwardRef(() => ApiService))
    private readonly apiService: ApiService,
    @Inject(forwardRef(() => MetricsService))
    private readonly metricsService: MetricsService,
  ) { }

  async getCount(collection: string | string[], elasticQuery: ElasticQuery | undefined = undefined, options?: ElasticCountOptions) {
    const index = this.toIndex(collection);
    const url = `${this.options.url}/${index}/_count`;

    const profiler = new PerformanceProfiler();

    const result: any = await this.post(url, elasticQuery?.toJson(), options?.settings);

    profiler.stop();

    this.metricsService.setElasticDuration(index, ElasticMetricType.count, profiler.duration);

    if (options?.throwOnPartial) {
      this.assertSearchAnswer(index, result.data);
      ElasticPartialResultsError.throwIfPartial(index, result.data);
    }

    const count = result.data.count;

    return count;
  }

  /**
   * Runs `aggregations` without returning hits. Only the query of an `ElasticQuery` is sent: its pagination, sort, fields
   * and `withExtra` (e.g. `runtime_mappings`) are ignored.
   *
   * Unless `allowPartialResults`, a shard failure or a search timeout makes Elasticsearch fail the whole request, and the
   * http error of `ApiService` is thrown. A partial answer received anyway throws an `ElasticPartialResultsError`.
   * With `allowPartialResults`, a partial answer is only logged as a warning.
   */
  async aggregate<TAggregations = Record<string, any>>(
    collection: string | string[],
    aggregations: Record<string, any>,
    elasticQuery?: ElasticQuery | Record<string, any>,
    options?: ElasticAggregationOptions,
  ): Promise<TAggregations> {
    const index = this.toIndex(collection);
    const allowPartialResults = options?.allowPartialResults ?? false;
    const url = `${this.options.url}/${index}/_search?allow_partial_search_results=${allowPartialResults}`;

    const body: Record<string, any> = {
      size: 0,
      track_total_hits: false,
      aggs: aggregations,
    };
    if (elasticQuery) {
      body.query = this.toQueryClause(elasticQuery);
    }

    const profiler = new PerformanceProfiler();

    const result: any = await this.post(url, body, options?.settings);

    profiler.stop();

    this.metricsService.setElasticDuration(index, ElasticMetricType.aggregation, profiler.duration);

    this.assertSearchAnswer(index, result.data);

    const partialError = ElasticPartialResultsError.from(index, result.data);
    if (partialError) {
      if (!allowPartialResults) {
        throw partialError;
      }

      this.logger.warn(`${partialError.message}; continuing with partial results`);
    }

    // no aggregations when no index matches, e.g. a wildcard
    return result.data.aggregations ?? {};
  }

  async getCardinality(collection: string | string[], field: string, elasticQuery?: ElasticQuery | Record<string, any>, options?: ElasticCardinalityOptions): Promise<number> {
    const cardinality: Record<string, any> = { field };
    if (options?.precisionThreshold !== undefined) {
      cardinality.precision_threshold = options.precisionThreshold;
    }

    const aggregations = await this.aggregate<{ result?: { value: number } }>(collection, { result: { cardinality } }, elasticQuery, options);
    return Number(aggregations.result?.value ?? 0);
  }

  /** Sum of a numeric field, computed by Elasticsearch in double precision: not exact above 2^53, e.g. for token amounts. */
  async getSum(collection: string | string[], field: string, elasticQuery?: ElasticQuery | Record<string, any>, options?: ElasticAggregationOptions): Promise<number> {
    const aggregations = await this.aggregate<{ result?: { value: number } }>(collection, { result: { sum: { field } } }, elasticQuery, options);
    return Number(aggregations.result?.value ?? 0);
  }

  /** Counts for several queries in one `_search` (`filters` aggregation); a raw clause `{}` counts every document. */
  async getCounts<TKey extends string>(
    collection: string | string[],
    queries: Record<TKey, ElasticQuery | Record<string, any>>,
    options?: ElasticAggregationOptions,
  ): Promise<Record<TKey, number>> {
    const keys = Object.keys(queries) as TKey[];
    if (keys.length === 0) {
      return {} as Record<TKey, number>;
    }

    const index = this.toIndex(collection);
    const filters: Record<string, any> = {};
    for (const key of keys) {
      filters[key] = this.toQueryClause(queries[key]);
    }

    const aggregations = await this.aggregate<{ counts?: { buckets: Record<string, { doc_count: number } | undefined> } }>(
      index, { counts: { filters: { filters } } }, undefined, options,
    );

    const buckets = aggregations.counts?.buckets ?? {};
    const counts = {} as Record<TKey, number>;
    for (const key of keys) {
      counts[key] = Number(buckets[key]?.doc_count ?? 0);
    }

    return counts;
  }

  /** Refuses a 200 that is not from Elasticsearch, e.g. the html page of a proxy: it would be read as a count of 0. */
  private assertSearchAnswer(index: string, answer: any): void {
    if (!answer?._shards) {
      throw new Error(`The answer to the elastic search on '${index}' is not a search result`);
    }
  }

  private toIndex(collection: string | string[]): string {
    const collections = Array.isArray(collection) ? collection : [collection];

    // an empty index in the url means every index of the cluster
    if (collections.length === 0 || collections.some(name => !name)) {
      throw new Error('At least one elastic collection is required, without empty names');
    }

    return collections.join(',');
  }

  private toQueryClause(query: ElasticQuery | Record<string, any>): Record<string, any> {
    if (query instanceof ElasticQuery) {
      return query.toJson().query;
    }

    // Elasticsearch refuses an empty clause
    return Object.keys(query).length === 0 ? { match_all: {} } : query;
  }

  async getItem(collection: string, key: string, identifier: string) {
    const url = `${this.options.url}/${collection}/_search?q=_id:${identifier}`;

    const profiler = new PerformanceProfiler();

    const result = await this.get(url);

    profiler.stop();
    this.metricsService.setElasticDuration(collection, ElasticMetricType.item, profiler.duration);

    const hits = result.data?.hits?.hits;
    if (hits && hits.length > 0) {
      const document = hits[0];

      return this.formatItem(document, key);
    }

    return undefined;
  }

  private formatItem(document: any, key: string) {
    const { _id, _source, sort } = document;
    const item: any = {};
    item[key] = _id;

    const result = { ...item, ..._source };

    if (sort !== undefined) {
      result.searchAfter = this.encodeCursor(sort);
    }

    return result;
  }

  private async getListResult(url: string, elasticQuery: ElasticQuery, searchAfter?: string | any[]) {
    if (searchAfter) {
      return this.getScrollAfterResult(url, elasticQuery, this.decodeCursor(searchAfter));
    }

    const elasticQueryJson: any = elasticQuery.toJson();

    const result = await this.post(url, elasticQueryJson);
    return result.data.hits.hits;
  }

  private async getScrollAfterResult(url: string, elasticQuery: ElasticQuery, searchAfter: any[]) {
    const elasticQueryJson: any = elasticQuery.toJson();

    // search_after replaces offset pagination; ES rejects from > 0 alongside it
    elasticQueryJson.search_after = searchAfter;
    delete elasticQueryJson.from;

    const queryResult = await this.post(url, elasticQueryJson);
    return queryResult.data.hits.hits;
  }

  private formatDocuments(documents: any[], key: string): any[] {
    return documents.map((document: any) => this.formatItem(document, key));
  }

  private encodeCursor(sort: any[]): string {
    return Buffer.from(JSON.stringify(sort), 'utf8').toString('base64');
  }

  private decodeCursor(searchAfter: string | any[]): any[] {
    if (Array.isArray(searchAfter)) {
      return searchAfter;
    }

    try {
      const decoded = JSON.parse(Buffer.from(searchAfter, 'base64').toString('utf8'));
      if (!Array.isArray(decoded)) {
        throw new Error('Invalid cursor payload');
      }

      return decoded;
    } catch {
      throw new BadRequestException('Invalid searchAfter');
    }
  }

  async getList(collection: string, key: string, elasticQuery: ElasticQuery, overrideUrl?: string, searchAfter?: string | any[]): Promise<any[]> {
    const url = `${overrideUrl ?? this.options.url}/${collection}/_search`;

    const profiler = new PerformanceProfiler();

    const documents = await this.getListResult(url, elasticQuery, searchAfter);

    profiler.stop();

    this.metricsService.setElasticDuration(collection, ElasticMetricType.list, profiler.duration);

    return this.formatDocuments(documents, key);
  }

  async getScrollableList(collection: string, key: string, elasticQuery: ElasticQuery, action: (items: any[]) => Promise<void>, options?: { scrollTimeout?: string, delayBetweenScrolls?: number }): Promise<void> {
    const scrollTimeout = options?.scrollTimeout ?? '1m';

    const url = `${this.options.url}/${collection}/_search?scroll=${scrollTimeout}`;

    const profiler = new PerformanceProfiler();

    const result = await this.post(url, elasticQuery.toJson());
    profiler.stop();

    this.metricsService.setElasticDuration(collection, ElasticMetricType.list, profiler.duration);

    const documents = result.data.hits.hits;
    const scrollId = result.data._scroll_id;

    try {
      await action(documents.map((document: any) => this.formatItem(document, key)));

      while (true) {
        const scrollProfiler = new PerformanceProfiler();

        const scrollResult = await this.post(`${this.options.url}/_search/scroll`, {
          scroll: scrollTimeout,
          scroll_id: scrollId,
        });

        scrollProfiler.stop();
        this.metricsService.setElasticDuration(collection, ElasticMetricType.list, scrollProfiler.duration);

        const scrollDocuments = scrollResult.data.hits.hits;
        if (scrollDocuments.length === 0) {
          break;
        }

        await action(scrollDocuments.map((document: any) => this.formatItem(document, key)));

        if (options?.delayBetweenScrolls) {
          await new Promise(resolve => setTimeout(resolve, options.delayBetweenScrolls));
        }
      }
    } finally {
      await this.delete(`${this.options.url}/_search/scroll`, {
        scroll_id: scrollId,
      });
    }
  }

  /**
   * Iterates over all documents matching the query using search_after, calling `action` for each page.
   * Replacement for `getScrollableList` that keeps no scroll context open on the cluster.
   *
   * Requirements on the query:
   * - a sort that is unique per document: end it with a tiebreaker keyword field such as `identifier`,
   *   otherwise documents with equal sort values can be skipped;
   * - sort fields present on every document (or with an explicit `missing`) and numeric values within ±2^53:
   *   larger values, and the Long.MAX/MIN placeholders Elasticsearch uses for missing values, lose precision in JSON
   *   and corrupt the cursor;
   * - the sort must be an array, as built by `withSort`;
   * - the page size comes from `withPagination` (`from` is ignored); without it, pages of 1000 are used
   *   (note that `new ElasticPagination()` defaults to 25).
   *
   * The iteration is not a snapshot: documents written or re-sorted while it runs can be skipped or returned twice.
   *
   * By default it throws if any shard fails or the search times out, so `action` never receives a partial page: the
   * http error of `ApiService`, or an `ElasticPartialResultsError` for a partial answer received anyway.
   * With `allowPartialResults`, partial pages are passed to `action`, logged as warnings and reported in the result:
   * check `partial`, not `maxFailedShards` (a timeout alone leaves it at 0).
   * A partial result can miss documents anywhere in the order (the cursor moves past the failed shard's documents),
   * so it should not replace a complete cached list.
   */
  async getSearchAfterList(
    collection: string,
    key: string,
    elasticQuery: ElasticQuery,
    action: (items: any[]) => Promise<void>,
    options?: ElasticSearchAfterOptions,
  ): Promise<ElasticSearchAfterResult> {
    const baseQueryJson: any = elasticQuery.toJson();
    delete baseQueryJson.from;
    baseQueryJson.size ??= SEARCH_AFTER_DEFAULT_PAGE_SIZE;
    baseQueryJson.track_total_hits = false;

    if (!Array.isArray(baseQueryJson.sort) || baseQueryJson.sort.length === 0) {
      throw new Error('getSearchAfterList requires a sort on the elastic query');
    }

    if (!Number.isInteger(baseQueryJson.size) || baseQueryJson.size <= 0) {
      throw new Error(`getSearchAfterList requires a positive integer page size, got ${baseQueryJson.size}`);
    }

    const allowPartialResults = options?.allowPartialResults ?? false;
    const url = `${this.options.url}/${collection}/_search?allow_partial_search_results=${allowPartialResults}`;

    let searchAfter: any[] | undefined;
    let maxFailedShards = 0;
    let partial = false;
    let timedOutAny = false;

    while (true) {
      const elasticQueryJson: any = { ...baseQueryJson };
      if (searchAfter) {
        elasticQueryJson.search_after = searchAfter;
      }

      const profiler = new PerformanceProfiler();
      const result = await this.post(url, elasticQueryJson);
      profiler.stop();

      this.metricsService.setElasticDuration(collection, ElasticMetricType.list, profiler.duration);

      const partialError = ElasticPartialResultsError.from(collection, result.data);
      if (partialError) {
        if (!allowPartialResults) {
          throw partialError;
        }

        this.logger.warn(`${partialError.message}; continuing with partial results`);
        partial = true;
        timedOutAny ||= partialError.timedOut;
        maxFailedShards = Math.max(maxFailedShards, partialError.failedShards);
      }

      const documents = result.data.hits.hits;
      if (documents.length === 0) {
        break;
      }

      const nextSearchAfter = documents[documents.length - 1].sort;
      if (!nextSearchAfter) {
        throw new Error(`Elastic search on '${collection}' returned hits without sort values`);
      }

      await action(this.formatDocuments(documents, key));

      searchAfter = nextSearchAfter;

      if (options?.delayBetweenPages) {
        await new Promise(resolve => setTimeout(resolve, options.delayBetweenPages));
      }
    }

    return { partial, timedOut: timedOutAny, maxFailedShards };
  }

  async getCustomValue(collection: string, identifier: string, attribute: string): Promise<any> {
    const customValuePrefix = this.options.customValuePrefix;
    if (!customValuePrefix) {
      throw new Error('Custom value prefix not defined in the elastic service options');
    }

    const url = `${this.options.url}/${collection}/_search?q=_id:${encodeURIComponent(identifier)}`;

    const profiler = new PerformanceProfiler();
    const fullAttribute = customValuePrefix + '_' + attribute;

    const payload = {
      _source: fullAttribute,
    };

    const result = await this.post(url, payload);

    profiler.stop();
    this.metricsService.setElasticDuration(collection, ElasticMetricType.item, profiler.duration);

    const hits = result.data?.hits?.hits;
    if (hits && hits.length > 0) {
      const document = hits[0];

      return document._source[fullAttribute];
    }

    return null;
  }

  async setCustomValues<T>(collection: string, identifier: string, dict: Record<string, T>): Promise<void> {
    const customValuePrefix = this.options.customValuePrefix;
    if (!customValuePrefix) {
      throw new Error('Custom value prefix not defined in the elastic service options');
    }

    const url = `${this.options.url}/${collection}/_update/${identifier}`;

    const profiler = new PerformanceProfiler();

    const doc: Record<string, T> = {};
    for (const [key, value] of Object.entries(dict)) {
      doc[customValuePrefix + '_' + key] = value;
    }

    const payload = { doc };

    await this.post(url, payload);

    profiler.stop();
    this.metricsService.setElasticDuration(collection, ElasticMetricType.item, profiler.duration);
  }

  async setCustomValue<T>(collection: string, identifier: string, attribute: string, value: T): Promise<void> {
    const customValuePrefix = this.options.customValuePrefix;
    if (!customValuePrefix) {
      throw new Error('Custom value prefix not defined in the elastic service options');
    }

    const url = `${this.options.url}/${collection}/_update/${identifier}`;

    const profiler = new PerformanceProfiler();
    const fullAttribute = customValuePrefix + '_' + attribute;

    const payload = {
      doc: {
        [fullAttribute]: value,
      },
    };

    await this.post(url, payload);

    profiler.stop();
    this.metricsService.setElasticDuration(collection, ElasticMetricType.item, profiler.duration);
  }

  public async get(url: string) {
    return await this.apiService.get(url);
  }

  public async post(url: string, body: any, settings?: ApiSettings) {
    if (settings) {
      return await this.apiService.post(url, body, settings);
    }

    return await this.apiService.post(url, body);
  }

  public async delete(url: string, body: any) {
    return await this.apiService.delete(url, body);
  }
}
