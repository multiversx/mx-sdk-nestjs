import { CanActivate, ExecutionContext, Injectable, mixin, Type } from "@nestjs/common";
import { assertSingleStringQueryParam } from "../pipes/query.param.utils";
import { ExecutionContextUtils } from "../utils/execution.context.utils";

/** Guard refusing (400) the given query params when given more than once or as an object; for params read by interceptors. */
export function SingleStringQueryGuard(...names: string[]): Type<CanActivate> {
  @Injectable()
  class SingleStringQueryGuardMixin implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const query = ExecutionContextUtils.getRequest(context)?.query ?? {};
      for (const name of names) {
        assertSingleStringQueryParam(name, query[name]);
      }

      return true;
    }
  }

  return mixin(SingleStringQueryGuardMixin);
}
