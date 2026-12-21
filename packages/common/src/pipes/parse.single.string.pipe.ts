import { ArgumentMetadata, Injectable, PipeTransform } from "@nestjs/common";
import { assertSingleStringQueryParam } from "./query.param.utils";

/**
 * Refuses (400) a query param given more than once or as an object. Put it before the array pipes that also accept a
 * repeated param; `ParseArrayPipe` and `ParseRecordPipe` already refuse it.
 */
@Injectable()
export class ParseSingleStringPipe implements PipeTransform<unknown, string | undefined> {
  transform(value: unknown, metadata: ArgumentMetadata): string | undefined {
    assertSingleStringQueryParam(metadata.data, value);
    return value as string | undefined;
  }
}
