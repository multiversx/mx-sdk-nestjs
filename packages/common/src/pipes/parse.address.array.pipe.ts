import { ArgumentMetadata, BadRequestException, PipeTransform } from "@nestjs/common";
import { AddressUtils } from "../utils/address.utils";
import { splitQueryParam } from "./parse.single.string.pipe";

export class ParseAddressArrayPipe implements PipeTransform<string | undefined, Promise<string[] | undefined>> {
  transform(value: string | undefined, metadata: ArgumentMetadata): Promise<string[] | undefined> {
    return new Promise(resolve => {
      if (value === undefined || value === '') {
        return resolve(undefined);
      }

      const addresses = splitQueryParam(metadata.data, value);

      for (const address of addresses) {
        if (!AddressUtils.isAddressValid(address)) {
          throw new BadRequestException(`Validation failed for argument '${metadata.data}'. Address '${address}' is not valid`);
        }
      }

      return resolve(addresses);
    });
  }
}
