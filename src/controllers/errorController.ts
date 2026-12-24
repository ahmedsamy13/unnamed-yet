import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler, Response } from 'express';
import AppError from '../utils/AppError.js';

// Prisma error codes: https://www.prisma.io/docs/orm/reference/error-reference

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
 * handlePrismaUnique — translates Prisma P2002 (unique constraint failed,
 * e.g. signing up with an email that already exists) into a friendly 400.
 */
const handlePrismaUnique = (
  err: Prisma.PrismaClientKnownRequestError,
): AppError => {
  const target = err.meta?.target;
  let field = '';
  if (Array.isArray(target)) field = target.join(', ');
  else if (target != null) field = String(target);
  return new AppError(
    field
      ? `Duplicate value for ${field}. Please use another value.`
      : 'Duplicate value. Please use another value.',
    400,
  );
};

/**
 * handlePrismaNotFound — translates Prisma P2025 (record not found, e.g.
 * updating/deleting a non-existent id) into a 404.
 */
const handlePrismaNotFound = (): AppError =>
  new AppError('No record found with that ID', 404);

/**
 * handlePrismaForeignKey — translates Prisma P2003 (foreign-key constraint
 * failed: a referenced record does not exist) into a 400.
 */
const handlePrismaForeignKey = (): AppError =>
  new AppError('Invalid reference: the related record does not exist', 400);

/**
 * handleError — converts known/expected error shapes into operational
 * AppErrors with the right status code. Unknown errors pass through unchanged
 * (in production they become a generic 500 — see sendErrorProd).
 */
const handleError = (err: unknown): HttpError => {
  const error = asHttpError(err);
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return handlePrismaUnique(err);
    if (err.code === 'P2025') return handlePrismaNotFound();
    if (err.code === 'P2003') return handlePrismaForeignKey();
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    // e.g. wrong type / missing required field / invalid enum value
    return new AppError(
      'Invalid input data. Please check the fields you sent.',
      400,
    );
  }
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
