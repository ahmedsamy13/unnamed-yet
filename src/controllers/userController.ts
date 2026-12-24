import validator from 'validator';
import prisma from '../config/prisma.js';
import catchAsync from '../utils/catchAsync.js';
import AppError from '../utils/AppError.js';
import { USER_PUBLIC_FIELDS, hashPassword } from '../utils/authUtils.js';
import type {
  CreateUserBody,
  Role,
  UpdateMeBody,
  UpdateUserBody,
} from '../types/index.js';

// --- Self-service ("me"): the logged-in user acting on their own account ---

/**
 * getMe — GET /users/me
 * Returns the current user. `protect` already loaded it into req.user, so no
 * database query is needed here.
 */
export const getMe = catchAsync(async (req, res) => {
  res.status(200).json({ status: 'success', data: { user: req.user } });
});

/**
 * updateMe — PATCH /users/updateMe
 * Updates only name/photo. Password changes must go through /updatePassword
 * and role changes are admin-only — both are rejected here so a user cannot
 * escalate their own privileges.
 */
export const updateMe = catchAsync<
  Record<string, string>,
  unknown,
  UpdateMeBody
>(async (req, res, next) => {
  if (req.body.password || req.body.role)
    return next(
      new AppError(
        'This route is not for updating password or role. Use /updatePassword or an admin.',
        400,
      ),
    );
  const data: { name?: string; photo?: string | null } = {};
  if (req.body.name) data.name = req.body.name.trim();
  if (req.body.photo !== undefined) data.photo = req.body.photo;
  if (Object.keys(data).length === 0)
    return next(new AppError('Nothing to update', 400));

  // req.user is set by `protect`, which runs before this handler.
  // updateFirst returns null when no row matched (Prisma 8 has no P2025 throw).
  const user = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
    .where({ id: req.user!.id })
    .updateFirst(data);
  if (!user) return next(new AppError('No record found with that ID', 404));
  return res.status(200).json({ status: 'success', data: { user } });
});

/**
 * deleteMe — DELETE /users/deleteMe
 * Soft delete: sets active=false instead of deleting the row, because other
 * real projects will reference this user. login/protect reject inactive
 * users, so the account is effectively closed while data is preserved.
 */
export const deleteMe = catchAsync(async (req, res, next) => {
  const deleted = await prisma.orm.public.User.where({
    id: req.user!.id,
  }).updateFirst({ active: false });
  if (!deleted) return next(new AppError('No record found with that ID', 404));
  return res.status(204).json({ status: 'success', data: null });
});

// --- Admin only (enforced in userRoutes via protect + restrictTo('admin')) ---

/**
 * getAllUsers — GET /users  (admin)
 * Lists every user with public fields only (never passwordHash).
 */
export const getAllUsers = catchAsync(async (req, res) => {
  const users = await prisma.orm.public.User.select(
    ...USER_PUBLIC_FIELDS,
  ).all();
  return res
    .status(200)
    .json({ status: 'success', results: users.length, data: { users } });
});

/**
 * createUser — POST /users  (admin)
 * Creates a user with an explicit role. This is the safe counterpart to public
 * signup: only an existing admin can reach it, so setting `role` here is fine.
 */
export const createUser = catchAsync<
  Record<string, string>,
  unknown,
  CreateUserBody
>(async (req, res, next) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password)
    return next(new AppError('Please provide name, email and password', 400));
  if (!validator.isEmail(email))
    return next(new AppError('Please provide a valid email', 400));
  if (password.length < 8)
    return next(new AppError('Password must be at least 8 characters', 400));

  const user = await prisma.orm.public.User.select(
    ...USER_PUBLIC_FIELDS,
  ).create({
    name: name.trim(),
    email: email.toLowerCase(),
    passwordHash: await hashPassword(password),
    ...(role && { role }),
  });
  return res.status(201).json({ status: 'success', data: { user } });
});

/**
 * getUser — GET /users/:id  (admin)
 * Returns one user by id, or a 404 AppError if there is none.
 */
export const getUser = catchAsync<{ id: string }>(async (req, res, next) => {
  const user = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
    .whereUnique({ id: req.params.id })
    .first();
  if (!user) return next(new AppError('No user found with that ID', 404));
  return res.status(200).json({ status: 'success', data: { user } });
});

/**
 * updateUser — PATCH /users/:id  (admin)
 * Updates name/email/role/photo. Password fields are stripped first —
 * passwords only ever change via resetPassword/updatePassword.
 */
export const updateUser = catchAsync<{ id: string }, unknown, UpdateUserBody>(
  async (req, res, next) => {
    // Stripped on purpose: passwords only change via resetPassword/updatePassword.
    const {
      password: _password,
      passwordHash: _passwordHash,
      confirmPassword: _confirmPassword,
      name,
      email,
      role,
      photo,
    } = req.body;
    // Build the update explicitly: Prisma 8 rejects `undefined` values, and
    // only these four fields are admin-writable (the Prisma 6 version passed
    // the rest of the body through unchecked).
    const data: {
      name?: string;
      email?: string;
      role?: Role;
      photo?: string | null;
    } = {};
    if (name !== undefined) data.name = name;
    if (email !== undefined) data.email = email.toLowerCase();
    if (role !== undefined) data.role = role;
    if (photo !== undefined) data.photo = photo;

    const user = await prisma.orm.public.User.select(...USER_PUBLIC_FIELDS)
      .where({ id: req.params.id })
      .updateFirst(data);
    if (!user) return next(new AppError('No record found with that ID', 404));
    return res.status(200).json({ status: 'success', data: { user } });
  },
);

/**
 * deleteUser — DELETE /users/:id  (admin)
 * Hard-deletes the row. (deleteFirst returns null for a missing id, which
 * we turn into the same 404 the old P2025 mapping produced.)
 */
export const deleteUser = catchAsync<{ id: string }>(async (req, res, next) => {
  const deleted = await prisma.orm.public.User.where({
    id: req.params.id,
  }).deleteFirst();
  if (!deleted) return next(new AppError('No record found with that ID', 404));
  return res.status(204).json({ status: 'success', data: null });
});
