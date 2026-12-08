import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accountStatusEnum, userRoleEnum } from './enums';

export const users = pgTable(
  'users',
  {
    // Database asli (dibuat di luar repo) memakai uuid, bukan serial.
    id: uuid('id').defaultRandom().primaryKey(),

    name: varchar('name', {
      length: 255,
    }).notNull(),

    email: varchar('email', {
      length: 255,
    }).notNull(),

    passwordHash: varchar('password_hash', {
      length: 255,
    }).notNull(),

    phone: varchar('phone', {
      length: 20,
    }),

    role: userRoleEnum('role').notNull().default('customer'),

    status: accountStatusEnum('status').notNull().default('active'),

    isVerified: boolean('is_verified').notNull().default(false),

    /** Alamat pengiriman default untuk pesanan F&B. */
    address: text('address'),

    /** URL foto profil (Cloudinary). Null = tampilkan inisial nama. */
    avatarUrl: text('avatar_url'),

    /**
     * Dinaikkan saat logout / ganti password. Token membawa versi lama sehingga
     * bisa dicabut tanpa menyimpan daftar token di server.
     */
    tokenVersion: integer('token_version').notNull().default(0),

    createdAt: timestamp('created_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp('updated_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    index('users_role_idx').on(table.role),
    index('users_status_idx').on(table.status),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
