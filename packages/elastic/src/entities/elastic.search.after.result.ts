export interface ElasticSearchAfterResult {
  /**
   * True if at least one page was partial (failed shards or search timeout); only possible with `allowPartialResults`.
   * This is the field to check before treating the list as complete.
   */
  partial: boolean;
  /** True if at least one page timed out; such a page can have fewer hits without any failed shard. */
  timedOut: boolean;
  /** The highest number of failed shards seen on a single page (not a sum over pages); 0 for a timeout alone. */
  maxFailedShards: number;
}
