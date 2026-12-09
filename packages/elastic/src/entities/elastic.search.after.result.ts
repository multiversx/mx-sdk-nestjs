export interface ElasticSearchAfterResult {
  /** True if at least one page was partial (failed shards or search timeout); only possible with `allowPartialResults`. */
  partial: boolean;
  /** The highest number of failed shards seen on a single page (not a sum over pages). */
  failedShards: number;
}
