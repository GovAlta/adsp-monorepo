import { GoAError, GoAErrorExtra } from '@abgov/adsp-service-sdk';
import * as HttpStatusCodes from 'http-status-codes';

export class ConflictError extends GoAError {
  constructor(message?: string, extra?: GoAErrorExtra) {
    super(message, { statusCode: HttpStatusCodes.CONFLICT, ...extra });

    Object.setPrototypeOf(this, ConflictError.prototype);
  }
}
