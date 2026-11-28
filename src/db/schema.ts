import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { CopyBreakdown, MyServiceTier, ServiceTier } from '../types.ts';

export const users = pgTable('users', {
  uid: text('uid').primaryKey(),
  email: text('email').notNull(),
  seeded: boolean('seeded').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const competitorItems = pgTable('competitor_items', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  isSeed: boolean('is_seed').notNull().default(false),
  platform: text('platform').notNull(),
  title: text('title').notNull(),
  sellerName: text('seller_name').notNull(),
  category: text('category').notNull(),
  sourceUrl: text('source_url').notNull().default(''),
  currentPrice: doublePrecision('current_price').notNull(),
  originalPrice: doublePrecision('original_price'),
  salesSignal: text('sales_signal'),
  serviceTiers: jsonb('service_tiers').$type<ServiceTier[]>().notNull().default([]),
  description: text('description').notNull().default(''),
  alertEnabled: boolean('alert_enabled').notNull().default(true),
  alertTargetPrice: doublePrecision('alert_target_price').notNull(),
  alertDropPercent: doublePrecision('alert_drop_percent').notNull().default(15),
  copyBreakdown: jsonb('copy_breakdown').$type<CopyBreakdown | null>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const pricePoints = pgTable('price_points', {
  id: text('id').primaryKey(),
  itemId: text('item_id')
    .references(() => competitorItems.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  price: doublePrecision('price').notNull(),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  note: text('note'),
  source: text('source').notNull().default('manual'),
});

export const priceAlerts = pgTable('price_alerts', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  itemId: text('item_id')
    .references(() => competitorItems.id, { onDelete: 'cascade' })
    .notNull(),
  isSeed: boolean('is_seed').notNull().default(false),
  itemTitle: text('item_title').notNull(),
  platform: text('platform').notNull(),
  previousPrice: doublePrecision('previous_price').notNull(),
  newPrice: doublePrecision('new_price').notNull(),
  targetPrice: doublePrecision('target_price').notNull(),
  dropPercent: doublePrecision('drop_percent').notNull(),
  reason: text('reason').notNull(),
  triggeredAt: timestamp('triggered_at').defaultNow().notNull(),
  read: boolean('read').notNull().default(false),
});

export const listingDrafts = pgTable('listing_drafts', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  isSeed: boolean('is_seed').notNull().default(false),
  platform: text('platform').notNull(),
  titleOptions: jsonb('title_options').$type<string[]>().notNull().default([]),
  selectedTitle: text('selected_title').notNull(),
  description: text('description').notNull(),
  preOrderNotice: text('pre_order_notice').notNull().default(''),
  autoReplyScript: text('auto_reply_script').notNull().default(''),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  tiers: jsonb('tiers').$type<MyServiceTier[]>().notNull().default([]),
  referencedItemIds: jsonb('referenced_item_ids').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiProviderConfigs = pgTable('ai_provider_configs', {
  userUid: text('user_uid')
    .primaryKey()
    .references(() => users.uid, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  providerName: text('provider_name').notNull().default(''),
  baseUrl: text('base_url').notNull().default(''),
  model: text('model').notNull().default(''),
  encryptedApiKey: text('encrypted_api_key').notNull().default(''),
  apiKeyMasked: text('api_key_masked').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const localAccounts = pgTable('local_accounts', {
  username: text('username').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  competitorItems: many(competitorItems),
  priceAlerts: many(priceAlerts),
  listingDrafts: many(listingDrafts),
  aiProviderConfig: one(aiProviderConfigs, {
    fields: [users.uid],
    references: [aiProviderConfigs.userUid],
  }),
  localAccount: one(localAccounts, {
    fields: [users.uid],
    references: [localAccounts.userUid],
  }),
}));

export const competitorItemsRelations = relations(competitorItems, ({ one, many }) => ({
  user: one(users, {
    fields: [competitorItems.userUid],
    references: [users.uid],
  }),
  pricePoints: many(pricePoints),
  priceAlerts: many(priceAlerts),
}));

export const pricePointsRelations = relations(pricePoints, ({ one }) => ({
  item: one(competitorItems, {
    fields: [pricePoints.itemId],
    references: [competitorItems.id],
  }),
}));

export const priceAlertsRelations = relations(priceAlerts, ({ one }) => ({
  item: one(competitorItems, {
    fields: [priceAlerts.itemId],
    references: [competitorItems.id],
  }),
  user: one(users, {
    fields: [priceAlerts.userUid],
    references: [users.uid],
  }),
}));

export const listingDraftsRelations = relations(listingDrafts, ({ one }) => ({
  user: one(users, {
    fields: [listingDrafts.userUid],
    references: [users.uid],
  }),
}));

export const aiProviderConfigsRelations = relations(aiProviderConfigs, ({ one }) => ({
  user: one(users, {
    fields: [aiProviderConfigs.userUid],
    references: [users.uid],
  }),
}));

export const localAccountsRelations = relations(localAccounts, ({ one }) => ({
  user: one(users, {
    fields: [localAccounts.userUid],
    references: [users.uid],
  }),
}));
