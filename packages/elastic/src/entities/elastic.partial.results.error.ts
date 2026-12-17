/** Thrown when Elasticsearch answered with failed shards or after a timeout, so the result is partial. */
export class ElasticPartialResultsError extends Error {
  constructor(
    readonly collection: string,
    readonly failedShards: number,
    readonly timedOut: boolean,
  ) {
    super(`Elastic results on '${collection}' are partial (failed shards: ${failedShards}, timed out: ${timedOut})`);
    this.name = 'ElasticPartialResultsError';
  }
}
