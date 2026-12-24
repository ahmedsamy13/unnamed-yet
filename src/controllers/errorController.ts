import type { ErrorRequestHandler, Response } from 'express';
import AppError from '../utils/AppError.js';

/** An Error plus the optional HTTP fields Express/parsers may have attached. */
interface HttpError extends Error {
  statusCode?: number;
  status?: string;
  isOperational?: boolean;
  type?: string;
}

/** Normalize anything thrown/passed to next() into an Error we can inspect. */
const asHttpError = (err: unknown): HttpError =>
  err instanceof Error ? (err as HttpError) : new Error(String(err));

/**
 * errorChain — the error plus everything reachable via `.cause`.
 * Prisma 8 wraps driver (`pg`) errors in structured errors, so the SQLSTATE
 * code of the real failure (e.g. '23505') lives on a `cause`, not the top error.
 */
const errorChain = (err: unknown): HttpError[] => {
  const chain: HttpError[] = [];
  let current: unknown = err;
  let depth = 0;
  while (depth < 6 && current != null) {
    const asError = asHttpError(current);
    chain.push(asError);
    current = (asError as { cause?: unknown }).cause;
    depth += 1;
  }
  return chain;
};

/** Loose view of an error in the chain: optional `code`/`constraint` fields. */
interface CodedError extends HttpError {
  code?: unknown;
  constraint?: unknown;
}

/** First SQLSTATE-style code ('23505', '22P02', …) anywhere in the chain. */
const findPgCode = (err: unknown): string | undefined =>
  (errorChain(err) as CodedError[]).find(
    (entry) =>
      typeof entry.code === 'string' && /^[0-9A-Z]{5}$/.test(entry.code),
  )?.code as string | undefined;

/** First structured Prisma 8 code ('ORM.…', 'RUNTIME.…') in the chain. */
const findStructuredCode = (err: unknown): string | undefined =>
  (errorChain(err) as CodedError[]).find(
    (entry) => typeof entry.code === 'string' && entry.code.includes('.'),
  )?.code as string | undefined;

/**
 * handlePgUnique — translates PostgreSQL 23505 (unique_violation, e.g.
 * signing up with an email that already exists) into a friendly 400.
 * The offending constraint arrives as `users_email_key`; derive the field
 * (`email`) from it for the message.
 */
const handlePgUnique = (err: unknown): AppError => {
  const constraintEntry = (errorChain(err) as CodedError[]).find(
    (entry) => typeof entry.constraint === 'string',
  );
  const field =
    typeof constraintEntry?.constraint === 'string'
      ? constraintEntry.constraint
          .replace(/^users_/, '')
          .replace(/_key$/, '')
          .replace(/_pkey$/, '')
      : '';
  return new AppError(
    field
      ? `Duplicate value for ${field}. Please use another value.`
      : 'Duplicate value. Please use another value.',
    400,
  );
};

/**
 * handleError — converts known/expected error shapes into operational
 * AppErrors with the right status code. Unknown errors pass through unchanged
 * (in production they become a generic 500 — see sendErrorProd).
 *
 * Prisma 8 differences vs the Prisma 6 version of this file: there are no
 * P2002/P2025/P2003 client errors anymore — unique/other constraint failures
 * surface from PostgreSQL with SQLSTATE codes (23505/23503/…) wrapped in
 * structured errors, and a missing row on update/delete now returns `null`
 * from updateFirst/deleteFirst instead of throwing (controllers map that
 * null to a 404 themselves).
 */
const handleError = (err: unknown): HttpError => {
  const error = asHttpError(err);
  const pgCode = findPgCode(err);
  if (pgCode === '23505') return handlePgUnique(err);
  if (pgCode === '23503')
    return new AppError(
      'Invalid reference: the related record does not exist',
      400,
    );
  // 23502 not-null, 22P02 invalid text (bad enum…), 22001 value too long,
  // 23514 check violation — all mean "the client sent invalid data".
  if (['23502', '22P02', '22001', '23514'].includes(pgCode as string))
    return new AppError(
      'Invalid input data. Please check the fields you sent.',
      400,
    );
  if (findStructuredCode(err) === 'ORM.ARGUMENT_INVALID')
    return new AppError(
      'Invalid input data. Please check the fields you sent.',
      400,
    );
  if (
    error.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && 'body' in err)
  ) {
    return new AppError(
      'Invalid JSON body. Use valid JSON with ordinary spaces.',
      400,
    );
  }
  if (error.name === 'JsonWebTokenError')
    return new AppError('Invalid token. Please log in again.', 401);
  if (error.name === 'TokenExpiredError')
    return new AppError('Your token has expired. Please log in again.', 401);
  return error;
};

/**
 * sendErrorDev — development response: full error + stack trace (helps debugging,
 * never use in production where it would leak internals).
 */
const sendErrorDev = (err: HttpError, res: Response): void => {
  res.status(err.statusCode as number).json({
    status: err.status,
    message: err.message,
    error: err,
    stack: err.stack,
  });
};

/**
 * sendErrorProd — production response: operational errors are shown as-is;
 * unexpected errors are logged server-side and hidden behind a generic 500.
 */
const sendErrorProd = (err: HttpError, res: Response): void => {
  if (err.isOperational) {
    res
      .status(err.statusCode as number)
      .json({ status: err.status, message: err.message });
  } else {
    console.error('ERROR', err);
    res
      .status(500)
      .json({ status: 'error', message: 'Something went very wrong' });
  }
};

/**
 * errorController — Express's final error-handling middleware (4 arguments!).
 * Every next(err) in the app lands here: normalize the error, fill in defaults,
 * then respond in dev or prod style.
 */
// `next` must stay (even though unused): Express detects error handlers by arity (4 args)
const errorController: ErrorRequestHandler = (err, req, res, next) => {
  const handled = handleError(err);
  handled.statusCode = handled.statusCode || 500;
  handled.status = handled.status || 'error';

  if (process.env.NODE_ENV === 'development') sendErrorDev(handled, res);
  else sendErrorProd(handled, res);
};

export default errorController;
