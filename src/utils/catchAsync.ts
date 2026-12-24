import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** An async Express handler — the shape every controller handler has. */
export type AsyncHandler<
  Params = Record<string, string>,
  ResBody = unknown,
  ReqBody = unknown,
  ReqQuery = Record<string, string>,
> = (
  req: Request<Params, ResBody, ReqBody, ReqQuery>,
  res: Response<ResBody>,
  next: NextFunction,
) => Promise<unknown>;

/**
 * catchAsync — wraps an async route handler so rejected promises are forwarded
 * to Express's error handler (`next(err)`) instead of crashing the process.
 *
 * Usage:  export const login = catchAsync(async (req, res, next) => { ... });
 * Without this wrapper, an `await` throwing inside a handler would become an
 * unhandled rejection and the request would hang.
 *
 * The generics mirror Express's own Request<P, ResBody, ReqBody, ReqQuery> so
 * a handler declared as catchAsync<ReqBody>(...) gets a typed `req.body`.
 */
const catchAsync =
  <
    Params = Record<string, string>,
    ResBody = unknown,
    ReqBody = unknown,
    ReqQuery = Record<string, string>,
  >(
    fn: AsyncHandler<Params, ResBody, ReqBody, ReqQuery>,
  ): RequestHandler<Params, ResBody, ReqBody, ReqQuery> =>
  (req, res, next) => {
    fn(req, res, next).catch((err: unknown) => next(err));
  };

export default catchAsync;
