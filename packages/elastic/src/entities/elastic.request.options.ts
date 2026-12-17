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

export interface ElasticCardinalityOptions extends ElasticAggregationOptions {
  /**
   * Below this many distinct values the count is close to exact; above it, it is an estimate. Elasticsearch defaults
   * to 3000 and caps it at 40000; a higher threshold uses more memory per shard.
   */
  precisionThreshold?: number;
}
