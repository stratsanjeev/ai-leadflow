import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { ZodSchema } from 'zod';
import { AppError } from './errors.js';

type Target = 'body' | 'params' | 'query';

interface ValidateSchemas {
  body?: ZodSchema;
  params?: ZodSchema;
  query?: ZodSchema;
}

/**
 * Zod validation middleware. Validates the supplied parts of the request and
 * replaces them with the parsed (coerced/defaulted) values so downstream
 * handlers receive typed, trusted input. Responds 400 with issue details on
 * failure. Calls `next()` on success.
 */
export function validate(schemas: ValidateSchemas): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      for (const target of ['body', 'params', 'query'] as Target[]) {
        const schema = schemas[target];
        if (!schema) continue;

        const result = schema.safeParse(req[target]);
        if (!result.success) {
          const issues = result.error.issues.map((i) => ({
            path: i.path.join('.') || target,
            message: i.message,
          }));
          throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', issues);
        }

        if (target === 'body') req.body = result.data;
        else if (target === 'params') req.params = result.data as typeof req.params;
        else req.query = result.data as typeof req.query;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export type { ZodSchema };