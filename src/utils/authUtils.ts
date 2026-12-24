import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import { config } from '../config/env.js';
import type { PublicUser, UserRow } from '../types/index.js';

// Fields that are safe to send to clients — Prisma 8's `select(...)` form of
// the old Prisma 6 `USER_PUBLIC_SELECT`. passwordHash / reset tokens are
// never selected. Spread into queries: `.select(...USER_PUBLIC_FIELDS)`.
export const USER_PUBLIC_FIELDS = [
  'id',
  'name',
  'email',
  'role',
  'photo',
  'active',
  'createdAt',
  'updatedAt',
] as const;

/**
 * signToken — creates a signed JWT for a user id.
 * The token only carries the id (+ issued-at/expiry added by the library);
 * everything else is fetched fresh from the DB on each protected request.
 */
export const signToken = (id: string): string =>
  jwt.sign({ id }, config.jwtSecret as string, {
    // jwtExpiresIn comes from .env as a plain string ('30d'); jsonwebtoken's
    // types want its template-string `StringValue` type, so assert it here —
    // the value is operator-controlled config, validated at startup.
    expiresIn: config.jwtExpiresIn as SignOptions['expiresIn'],
  });

/**
 * sendToken — sends the standard auth success response: { status, token, data: { user } }.
 * Strips passwordHash defensively even if the caller fetched the full row.
 */
export const sendToken = (
  user: UserRow | PublicUser,
  statusCode: number,
  res: Response,
): void => {
  const token = signToken(user.id);
  // Omitted on purpose, never sent to clients. PublicUser has no passwordHash,
  // so destructure through the full row type.
  const { passwordHash: _passwordHash, ...safeUser } = user as UserRow;
  res
    .status(statusCode)
    .json({ status: 'success', token, data: { user: safeUser } });
};

/**
 * hashPassword — bcrypt-hashes a plain password (cost factor 12).
 * The plain password is never stored anywhere.
 */
export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, 12);

/**
 * correctPassword — compares a candidate password with a stored bcrypt hash.
 * (With Prisma records are plain objects, so it is a standalone function.)
 */
export const correctPassword = (
  candidate: string,
  hash: string,
): Promise<boolean> => bcrypt.compare(candidate, hash);

/**
 * changedPasswordAfter — true if the password was changed AFTER this token was issued.
 * Such tokens must be rejected (the user effectively logged out old sessions).
 */
export const changedPasswordAfter = (
  user: { passwordChangedAt: Date | null | undefined },
  jwtTimestamp: number,
): boolean => {
  if (!user.passwordChangedAt) return false;
  const changedTimestamp = Math.floor(user.passwordChangedAt.getTime() / 1000);
  return jwtTimestamp < changedTimestamp;
};

/**
 * createPasswordResetToken — generates the random token emailed to the user.
 * We store only its SHA-256 hash (so a DB leak can't be used to reset
 * passwords) plus a 10-minute expiry. The plain token is shown exactly once.
 */
export const createPasswordResetToken = (): {
  resetToken: string;
  hashed: string;
  expires: Date;
} => {
  const resetToken = crypto.randomBytes(32).toString('hex');
  const hashed = crypto.createHash('sha256').update(resetToken).digest('hex');
  // 10 minutes (Natours had a bug: 50000000 * 60 * 1000 ms ≈ 95 years)
  const expires = new Date(Date.now() + 10 * 60 * 1000);
  return { resetToken, hashed, expires };
};

/**
 * hashToken — SHA-256 hashes a token the same way createPasswordResetToken did,
 * so resetPassword can look the user up by the token from the URL.
 */
export const hashToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');
