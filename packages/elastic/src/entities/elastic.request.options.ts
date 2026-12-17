import { ApiSettings } from "@multiversx/sdk-nestjs-http";

export interface ElasticCountOptions {
  /** Throw an `ElasticPartialResultsError` when shards failed or the request timed out, instead of returning a partial count. Default `false`. */
  throwOnPartial?: boolean;
  /** Settings of this request only (e.g. `timeout` in milliseconds), passed to `ApiService`. */
  settings?: ApiSettings;
}

export interface ElasticAggregationOptions {
  /**
   * Return the aggregations of the shards that answered instead of throwing when shards fail or the search times out.
   * Default `false`: the request is sent with `allow_partial_search_results=false` and a partial answer throws an `ElasticPartialResultsError`.
   */
  allowPartialResults?: boolean;
  /** Settings of this request only (e.g. `timeout` in milliseconds), passed to `ApiService`. */
  settings?: ApiSettings;
}

export interface ElasticDateHistogramOptions extends ElasticAggregationOptions {
  /** Calendar-aware interval, e.g. `day`, `1M`. Exactly one of `calendarInterval` and `fixedInterval` is required. */
  calendarInterval?: string;
  /** Fixed interval, e.g. `1h`, `30m`. Exactly one of `calendarInterval` and `fixedInterval` is required. */
  fixedInterval?: string;
  /** Time zone of the buckets, e.g. `+02:00` or `Europe/Bucharest`. Default UTC. */
  timeZone?: string;
  /** Buckets with fewer documents are left out. Default `0`: empty buckets inside the range are kept. */
  minDocCount?: number;
}

export interface ElasticDateHistogramBucket {
  /** Start of the bucket, in milliseconds since epoch. */
  key: number;
  keyAsString?: string;
  count: number;
}
