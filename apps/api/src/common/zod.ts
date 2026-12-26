import { applyDecorators, Body, PipeTransform, Query } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z, ZodObject, ZodType } from 'zod';
import { AppError } from './errors';

export class ZodPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Some fields are invalid',
        result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return result.data;
  }
}

function jsonSchema(schema: ZodType) {
  const js = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete js.$schema;
  return js;
}

/** Validates the request body with a shared Zod schema. Pair with @ApiZodBody for OpenAPI. */
export const ZBody = (schema: ZodType) => Body(new ZodPipe(schema));
export const ZQuery = (schema: ZodType) => Query(new ZodPipe(schema));

export const ApiZodBody = (schema: ZodType) => ApiBody({ schema: jsonSchema(schema) as never });

export const ApiZodQuery = (schema: ZodObject) =>
  applyDecorators(...Object.keys(schema.shape).map((name) => ApiQuery({ name, required: false })));
