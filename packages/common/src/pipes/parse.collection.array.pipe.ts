
import { ArgumentMetadata, BadRequestException, PipeTransform } from "@nestjs/common";
import { TokenUtils } from "../utils/token.utils";
import { splitQueryParam } from "./parse.single.string.pipe";

export class ParseCollectionArrayPipe implements PipeTransform<string | string[] | undefined, Promise<string | string[] | undefined>> {

  transform(value: string | string[] | undefined, metadata: ArgumentMetadata): Promise<string | string[] | undefined> {
    return new Promise((resolve) => {
      if (value === undefined || value === '') {
        return resolve(undefined);
      }

      const values = splitQueryParam(metadata.data, value);

      for (const value of values) {
        if (!TokenUtils.isCollection(value)) {
          throw new BadRequestException(`Validation failed for '${metadata.data}'. Value ${value} does not represent a valid collection identifier`);
        }
      }

      return resolve(values);
    });
  }
}
