export interface ElasticSearchAfterOptions {
  /** Delay in milliseconds between two pages (replaces `delayBetweenScrolls` of `getScrollableList`). */
  delayBetweenPages?: number;
  /** Pass partial pages to `action` instead of throwing when shards fail or the search times out. */
  allowPartialResults?: boolean;
}
