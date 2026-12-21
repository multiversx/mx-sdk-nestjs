/** The part of a `_search` / `_count` answer (`response.data`) that tells whether it is complete. */
interface ElasticShardsResponse {
  _shards?: { total?: number, failed?: number, failures?: { reason?: { type?: string, reason?: string } }[] };
  /** Only in `_search` answers. */
  timed_out?: boolean;
}

export class ElasticPartialResultsError extends Error {
  constructor(
    message: string,
    readonly collection: string,
    readonly failedShards: number,
    readonly timedOut: boolean,
  ) {
    super(message);
    this.name = 'ElasticPartialResultsError';
  }

  /** The error describing a `_search` / `_count` answer (`response.data`) with failed shards or timed out; `undefined` for a complete one. */
  static from(collection: string, response: ElasticShardsResponse | undefined): ElasticPartialResultsError | undefined {
    const shards = response?._shards;
    const failedShards = shards?.failed ?? 0;
    const timedOut = response?.timed_out === true;
    if (failedShards > 0) {
      const reason = shards?.failures?.[0]?.reason;
      const message = `Elastic search on '${collection}' failed on ${failedShards} of ${shards?.total ?? 'unknown'} shards: ${reason?.reason ?? reason?.type ?? 'unknown'}`;
      return new ElasticPartialResultsError(message, collection, failedShards, timedOut);
    }

    return timedOut ? new ElasticPartialResultsError(`Elastic search on '${collection}' timed out`, collection, 0, true) : undefined;
  }

  /** Throws when a `_search` / `_count` answer (`response.data`) has failed shards or timed out. */
  static throwIfPartial(collection: string, response: ElasticShardsResponse | undefined): void {
    const error = ElasticPartialResultsError.from(collection, response);
    if (error) {
      throw error;
    }
  }
}
