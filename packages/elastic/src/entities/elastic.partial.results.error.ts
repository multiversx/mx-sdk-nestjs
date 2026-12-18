export class ElasticPartialResultsError extends Error {
  constructor(
    readonly collection: string,
    readonly failedShards: number,
    readonly timedOut: boolean,
  ) {
    super(`Elastic results on '${collection}' are partial (failed shards: ${failedShards}, timed out: ${timedOut})`);
    this.name = 'ElasticPartialResultsError';
  }

  /** Throws when a `_search` / `_count` answer (`response.data`) has failed shards or timed out. */
  static throwIfPartial(collection: string, response: { _shards?: { failed?: number }, timed_out?: boolean } | undefined): void {
    const failedShards = response?._shards?.failed ?? 0;
    const timedOut = response?.timed_out === true;
    if (failedShards > 0 || timedOut) {
      throw new ElasticPartialResultsError(collection, failedShards, timedOut);
    }
  }
}
