import type { Scalars } from '@prisma/orm-postgres/components/runtime';
import type { Models } from '../prisma/contract.d.js';

/**
 * Full user row as stored/returned by Prisma 8 (`Scalars` = the model without
 * relations; this schema has none). Replaces the old `@prisma/client` `User`.
 */
export type UserRow = Scalars<Models.public_User>;

/** Role enum values ('lead-guide' is the DB value of the `lead_guide` member). */
export type Role = UserRow['role'];

/**
 * The user shape sent to clients — exactly the fields in USER_PUBLIC_FIELDS
 * (authUtils). Derived from the Prisma 8 contract row so it stays correct when
 * the schema changes: everything public except the secret/internal columns.
 */
export type PublicUser = Omit<
  UserRow,
  | 'passwordHash'
  | 'passwordResetToken'
  | 'passwordResetExpires'
  | 'passwordChangedAt'
>;

/**
 * Shared types for the app.
 *
 * Express augmentation: `req.user` is set by `protect` (authController) and
 * `req.requestTime` by the middleware in app.ts. Declaring them here (a module,
 * via `declare global`) makes them visible on every Express request without
 * casts scattered through the controllers.
 */
declare global {
  // Express's own types use a global `Express` namespace — augmenting it is
  // the documented TS pattern, hence this targeted exemption.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: PublicUser;
      requestTime?: string;
    }
  }
}

/** Decoded JWT payload — what signToken puts in and `protect` reads back. */
export interface JwtPayload {
  id: string;
  iat: number;
  exp?: number;
}

/** Valid NODE_ENV values (validateEnv rejects anything else at startup). */
export type NodeEnv = 'development' | 'production' | 'test';

/** Parsed application configuration (see config/env.ts). */
export interface AppConfig {
  env: string;
  port: number;
  databaseUrl: string | undefined;
  jwtSecret: string | undefined;
  jwtExpiresIn: string;
}

// --- Request-body DTOs -----------------------------------------------------
// Fields are optional where the handler validates presence itself and returns
// a friendly 400 (that validation is the point of the typeof check).

export interface SignupBody {
  name?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

export interface LoginBody {
  email?: string;
  password?: string;
}

export interface ForgotPasswordBody {
  email?: string;
}

export interface ResetPasswordBody {
  password?: string;
  confirmPassword?: string;
}

export interface UpdatePasswordBody {
  currentPassword?: string;
  password?: string;
  confirmPassword?: string;
}

export interface UpdateMeBody {
  name?: string;
  photo?: string | null;
  password?: unknown;
  role?: unknown;
}

export interface CreateUserBody {
  name?: string;
  email?: string;
  password?: string;
  role?: Role;
}

export interface UpdateUserBody {
  name?: string;
  email?: string;
  role?: Role;
  photo?: string | null;
  password?: unknown;
  passwordHash?: unknown;
  confirmPassword?: unknown;
}
