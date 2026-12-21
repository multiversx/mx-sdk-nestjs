import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Observable } from "rxjs";
import { ComplexityExceededException, ApplyComplexityOptions, DecoratorUtils, ComplexityUtils, splitQueryParam } from "@multiversx/sdk-nestjs-common";

@Injectable()
export class ComplexityInterceptor implements NestInterceptor {
  constructor(private readonly complexityThreshold: number = 10000) { }

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const contextType: string = context.getType();

    if (!["http", "https"].includes(contextType)) {
      return next.handle();
    }

    const complexityMetadata = DecoratorUtils.getMethodDecorator<ApplyComplexityOptions>(ApplyComplexityOptions, context.getHandler());
    if (!complexityMetadata) {
      return next.handle();
    }

    this.handleHttpRequest(complexityMetadata.target, context);

    return next.handle();
  }

  private handleHttpRequest(target: any, context: ExecutionContext) {
    const query = context.switchToHttp().getRequest().query;

    // copied: a repeated param is the array of the request itself, and fields are added below
    const fields: string[] = query.fields ? [...splitQueryParam('fields', query.fields)] : [];

    for (const [field, value] of Object.entries(query)) {
      if (value === "true") {
        // special case for REST "resolvers" like "withScResults" or "withOperations".
        fields.push(field);
      }
    }

    const complexityTree = ComplexityUtils.updateComplexityTree(undefined, target, fields, query.size ?? 25);

    const complexity = complexityTree.getComplexity();
    if (complexity > this.complexityThreshold) {
      throw new ComplexityExceededException(complexity, this.complexityThreshold);
    }

    context.switchToHttp().getRequest().res.set('X-Request-Complexity', complexity);
  }
}
