import { DecoratorUtils, splitQueryParam } from "@multiversx/sdk-nestjs-common";
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Observable } from "rxjs";
import { map } from 'rxjs/operators';
import { DisableFieldsInterceptorOnControllerOptions, DisableFieldsInterceptorOptions } from "./entities";

@Injectable()
export class FieldsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const contextType: string = context.getType();

    if (!["http", "https"].includes(contextType)) {
      return next.handle();
    }

    const disableFieldsInterceptorMethodMetadata = DecoratorUtils.getMethodDecorator(DisableFieldsInterceptorOptions, context.getHandler());
    if (disableFieldsInterceptorMethodMetadata) {
      return next.handle();
    }

    const disableFieldsInterceptorClassMetadata = DecoratorUtils.getClassDecorator(DisableFieldsInterceptorOnControllerOptions, context.getClass());
    if (disableFieldsInterceptorClassMetadata) {
      return next.handle();
    }

    // parsed before the handler runs, so that an invalid param is refused without side effects
    const fieldsArgument = context.getArgByIndex(0).query.fields;
    const fields = fieldsArgument ? splitQueryParam('fields', fieldsArgument) : undefined;

    return next
      .handle()
      .pipe(
        map((resultRef) => {
          if (typeof resultRef !== 'object') {
            return resultRef;
          }

          const result = JSON.parse(JSON.stringify(resultRef));
          if (fields) {
            if (Array.isArray(result)) {
              for (const item of result) {
                this.transformItem(item, fields);
              }
            } else {
              this.transformItem(result, fields);
            }
          }
          return result;
        })
      );
  }

  private transformItem(item: any, fields: string[]) {
    for (const key of Object.keys(item)) {
      if (!fields.includes(key)) {
        delete item[key];
      }
    }
  }
}
