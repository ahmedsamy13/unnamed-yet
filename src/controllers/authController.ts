import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import validator from 'validator';
import type { NextFunction, Request, Response } from 'express';
import prisma from '../config/prisma.js';
import catchAsync from '../utils/catchAsync.js';
import AppError from '../utils/AppError.js';
import sendEmail from '../utils/email.js';
import { config } from '../config/env.js';
import {
  USER_PUBLIC_FIELDS,
  sendToken,
  hashPassword,
  correctPassword,
  changedPasswordAfter,
  createPasswordResetToken,
  hashToken,
} from '../utils/authUtils.js';
import type {
  ForgotPasswordBody,
  JwtPayload,
  LoginBody,
  ResetPasswordBody,
  Role,
  SignupBody,
  UpdatePasswordBody,
} from '../types/index.js';

// jwt.verify is callback-based; promisify turns it into an awaitable call
// typed to return our payload (id + iat). It rejects on invalid/expired
// tokens → errorController maps those to 401.
const verifyToken = promisify(jwt.verify) as unknown as (
  token: string,
  secret: string,
) => Promise<JwtPayload>;

/**
 * validatePasswordPair — shared check for signup / reset / update password:
 * password must be >= 8 chars and match its confirmation.
 *
 * @returns an error message, or null when valid.
 */
const validatePasswordPair = (
  password: string | undefined,
  confirmPassword: string | undefined,
): string | null => {
  if (!password || password.length < 8)
    return 'Password must be at least 8 characters';
  if (password !== confirmPassword) return 'Passwords are not the same!';
  return null;
};

/**
 * signup — POST /users/signup
 * Creates a user (role is ALWAYS "user" here — taking role from the request
 * body would let anyone create an admin). Passwords are hashed, never stored
 * plain, and confirmPassword is only compared, never saved.
 * Responds 201 with a fresh JWT.
 */
export const signup = catchAsync<Record<string, string>, unknown, SignupBody>(
  async (req, res, next) => {
    const { name, email, password, confirmPassword } = req.body;
    if (!name || !email || !password)
      return next(new AppError('Please provide name, email and password', 400));
    if (!validator.isEmail(email))
      return next(new AppError('Please provide a valid email', 400));
    const pwError = validatePasswordPair(password, confirmPassword);
    if (pwError) return next(new AppError(pwError, 400));

    const newUser = await prisma.orm.public.User.select(
      ...USER_PUBLIC_FIELDS,
    ).create({
      name: name.trim(),
      email: email.toLowerCase(),
      passwordHash: await hashPassword(password),
    });
    return sendToken(newUser, 201, res);
  },
);

/**
 * login — POST /users/login
 * Verifies email + password against the stored hash. One generic 401 message
 * for every failure (unknown email, wrong password, disabled account) so the
 * endpoint cannot be used to probe which emails exist.
 * Responds 200 with a JWT.
 */
export const login = catchAsync<Record<string, string>, unknown, LoginBody>(
  async (req, res, next) => {
    const { email, password } = req.body;
    if (!email || !password)
      return next(new AppError('Please provide email and password', 400));

    const user = await prisma.orm.public.User.where({
      email: email.toLowerCase(),
    }).first();
    if (
      !user ||
      !user.active ||
      !(await correctPassword(password, user.passwordHash))
    )
      return next(new AppError('Incorrect email or password', 401));

    return sendToken(user, 200, res);
  },
);

/**
 * protect — route guard middleware: "is there a valid logged-in user?"
 * 1) Reads the Bearer token, 2) verifies its signature/expiry,
 * 3) loads the user fresh from the DB (so deleted/disabled users lose access
 *    immediately), 4) rejects tokens issued before the last password change.
 * On success attaches the user to `req.user` and calls next().
 */
export const protect = catchAsync(async (req, res, next) => {
  let token: string | undefined;
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  )
    token = req.headers.authorization.split(' ')[1];
  if (!token)
    return next(
      new AppError('You are not logged in. Please log in to get access.', 401),
    );

  const decoded = await verifyToken(token, config.jwtSecret as string);

  const freshUser = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
    .whereUnique({ id: decoded.id })
    .first();
  if (!freshUser || !freshUser.active)
    return next(
      new AppError('The user belonging to this token no longer exists.', 401),
    );

  // passwordChangedAt is not in USER_PUBLIC_FIELDS, so re-check it separately.
  const passwordChangedRecord = await prisma.orm.public.User.select(
    'passwordChangedAt',
  )
    .whereUnique({ id: decoded.id })
    .first();
  if (
    changedPasswordAfter(
      { passwordChangedAt: passwordChangedRecord?.passwordChangedAt ?? null },
      decoded.iat,
    )
  )
    return next(
      new AppError('User recently changed password. Please log in again.', 401),
    );

  req.user = freshUser;
  return next();
});

/**
 * restrictTo — authorization guard factory: "does this user's role allow it?"
 * Usage in routes:  restrictTo('admin', 'lead-guide')
 * Must run AFTER protect (it trusts req.user.role). Rejects with 403.
 */
export const restrictTo =
  (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role))
      return next(
        new AppError('You do not have permission to perform this action.', 403),
      );
    return next();
  };

/**
 * forgotPassword — POST /users/forgotPassword
 * Generates a random reset token, stores only its hash + 10-min expiry, and
 * emails the plain token (inside a reset URL) to the user. If sending fails,
 * the stored token is cleared so no half-valid reset link remains usable.
 */
export const forgotPassword = catchAsync<
  Record<string, string>,
  unknown,
  ForgotPasswordBody
>(async (req, res, next) => {
  const user = await prisma.orm.public.User.where({
    email: (req.body.email || '').toLowerCase(),
  }).first();
  if (!user)
    return next(new AppError('There is no user with that email address.', 404));

  const { resetToken, hashed, expires } = createPasswordResetToken();
  await prisma.orm.public.User.where({ id: user.id }).updateFirst({
    passwordResetToken: hashed,
    passwordResetExpires: expires,
  });

  const resetUrl = `${req.protocol}://${req.get('host')}/api/v1/users/resetPassword/${resetToken}`;
  const message = `Forgot your password? Submit a PATCH request with your new password and confirmPassword to: ${resetUrl}.\nIf you didn't forget your password, please ignore this email!`;

  try {
    await sendEmail({
      email: user.email,
      subject: 'Your password reset token (valid for 10 minutes)',
      message,
    });
    return res
      .status(200)
      .json({ status: 'success', message: 'Token sent to your email' });
  } catch (err) {
    console.error('EMAIL ERROR:', err);
    await prisma.orm.public.User.where({ id: user.id }).updateFirst({
      passwordResetToken: null,
      passwordResetExpires: null,
    });
    return next(
      new AppError(
        'There was an error sending the email. Try again later.',
        500,
      ),
    );
  }
});

/**
 * resetPassword — PATCH /users/resetPassword/:token
 * Hashes the URL token and finds a user whose stored hash matches and has not
 * expired. Sets the new (hashed) password, clears the token (single-use), and
 * stamps passwordChangedAt so all previously issued JWTs stop working.
 * Responds 200 with a fresh JWT.
 */
export const resetPassword = catchAsync<
  { token: string },
  unknown,
  ResetPasswordBody
>(async (req, res, next) => {
  const pwError = validatePasswordPair(
    req.body.password,
    req.body.confirmPassword,
  );
  if (pwError) return next(new AppError(pwError, 400));

  const user = await prisma.orm.public.User.where({
    passwordResetToken: hashToken(req.params.token),
  })
    .where((u) => u.passwordResetExpires.gt(new Date()))
    .first();
  if (!user) return next(new AppError('Token is invalid or has expired', 400));

  const updated = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
    .where({ id: user.id })
    .updateFirst({
      passwordHash: await hashPassword(req.body.password as string),
      passwordResetToken: null,
      passwordResetExpires: null,
      passwordChangedAt: new Date(),
    });
  if (!updated)
    return next(new AppError('Token is invalid or has expired', 400));
  return sendToken(updated, 200, res);
});

/**
 * updatePassword — PATCH /users/updatePassword  (Bearer token required)
 * For logged-in users who know their current password: verifies it, stores
 * the new hash, stamps passwordChangedAt (invalidating other sessions), and
 * returns a fresh JWT for this session.
 */
export const updatePassword = catchAsync<
  Record<string, string>,
  unknown,
  UpdatePasswordBody
>(async (req, res, next) => {
  // req.user is set by `protect`, which runs before this handler.
  const user = await prisma.orm.public.User.where({
    id: req.user!.id,
  }).first();
  if (!user)
    return next(
      new AppError('The user belonging to this token no longer exists.', 401),
    );
  if (
    !(await correctPassword(req.body.currentPassword ?? '', user.passwordHash))
  )
    return next(new AppError('Your current password is wrong.', 401));
  const pwError = validatePasswordPair(
    req.body.password,
    req.body.confirmPassword,
  );
  if (pwError) return next(new AppError(pwError, 400));

  const updated = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
    .where({ id: user.id })
    .updateFirst({
      passwordHash: await hashPassword(req.body.password as string),
      passwordChangedAt: new Date(),
    });
  if (!updated)
    return next(
      new AppError('The user belonging to this token no longer exists.', 401),
    );
  return sendToken(updated, 200, res);
});
