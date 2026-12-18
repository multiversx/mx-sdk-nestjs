import { ArgumentMetadata, CanActivate, ExecutionContext, Injectable, mixin, PipeTransform, Type } from "@nestjs/common";
import { assertSingleStringQueryParam } from "./query.param.utils";

/** Refuses (400) a query param given more than once or as an object. Put it before the pipes that split the value. */
@Injectable()
export class ParseSingleStringPipe implements PipeTransform<unknown, string | undefined> {
  transform(value: unknown, metadata: ArgumentMetadata): string | undefined {
    assertSingleStringQueryParam(metadata.data, value);
    return value as string | undefined;
  }
}

/** Guard refusing (400) the given query params when given more than once or as an object; for params read by interceptors. */
export function SingleStringQueryGuard(...names: string[]): Type<CanActivate> {
  @Injectable()
  class SingleStringQueryGuardMixin implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const query = context.switchToHttp().getRequest<{ query?: Record<string, unknown> }>().query ?? {};
      for (const name of names) {
        assertSingleStringQueryParam(name, query[name]);
      }

      return true;
    }
  }

  return mixin(SingleStringQueryGuardMixin);
}
