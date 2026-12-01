import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  CopyBreakdown,
  MonitorIngestItemInput,
  MonitorIngestJobResultSummary,
  MyServiceTier,
  ServiceTier,
} from '../types.ts';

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

export const monitorTasks = pgTable('monitor_tasks', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  naturalPrompt: text('natural_prompt').notNull().default(''),
  keyword: text('keyword').notNull(),
  category: text('category').notNull().default('综合远程排错'),
  minPrice: doublePrecision('min_price'),
  maxPrice: doublePrecision('max_price'),
  region: text('region').notNull().default(''),
  freeShippingOnly: boolean('free_shipping_only').notNull().default(false),
  excludeKeywords: jsonb('exclude_keywords').$type<string[]>().notNull().default([]),
  aiCriteria: text('ai_criteria').notNull().default(''),
  autoImportScore: integer('auto_import_score').notNull().default(0),
  intervalMinutes: integer('interval_minutes').notNull().default(30),
  enabled: boolean('enabled').notNull().default(true),
  criteriaVersion: integer('criteria_version').notNull().default(1),
  lastRunAt: timestamp('last_run_at'),
  lastRunSummary: text('last_run_summary').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const monitorHits = pgTable(
  'monitor_hits',
  {
    id: text('id').primaryKey(),
    userUid: text('user_uid')
      .references(() => users.uid, { onDelete: 'cascade' })
      .notNull(),
    taskId: text('task_id')
      .references(() => monitorTasks.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    platform: text('platform').notNull().default('xianyu'),
    title: text('title').notNull(),
    sellerName: text('seller_name').notNull().default('未知卖家'),
    price: doublePrecision('price').notNull(),
    originalPrice: doublePrecision('original_price'),
    previousPrice: doublePrecision('previous_price'),
    region: text('region').notNull().default(''),
    salesSignal: text('sales_signal').notNull().default(''),
    sourceUrl: text('source_url').notNull().default(''),
    description: text('description').notNull().default(''),
    aiScore: integer('ai_score').notNull().default(0),
    aiVerdict: text('ai_verdict').notNull().default('pending'),
    aiReason: text('ai_reason').notNull().default(''),
    aiTip: text('ai_tip').notNull().default(''),
    status: text('status').notNull().default('new'),
    linkedItemId: text('linked_item_id').references(() => competitorItems.id, {
      onDelete: 'set null',
    }),
    capturedAt: timestamp('captured_at').defaultNow().notNull(),
    firstSeenAt: timestamp('first_seen_at').defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    lastEvent: text('last_event').notNull().default('new'),
    lastEventAt: timestamp('last_event_at').defaultNow().notNull(),
    missCount: integer('miss_count').notNull().default(0),
    criteriaVersion: integer('criteria_version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('monitor_hits_user_task_ext_uidx').on(
      table.userUid,
      table.taskId,
      table.externalId
    ),
  ]
);

export const monitorHitPrices = pgTable(
  'monitor_hit_prices',
  {
    id: text('id').primaryKey(),
    hitId: text('hit_id')
      .references(() => monitorHits.id, { onDelete: 'cascade' })
      .notNull(),
    userUid: text('user_uid')
      .references(() => users.uid, { onDelete: 'cascade' })
      .notNull(),
    price: doublePrecision('price').notNull(),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
    source: text('source').notNull().default('webhook'),
  },
  (table) => [index('monitor_hit_prices_hit_recorded_idx').on(table.hitId, table.recordedAt)]
);

export const monitorIngestJobs = pgTable(
  'monitor_ingest_jobs',
  {
    id: text('id').primaryKey(),
    userUid: text('user_uid')
      .references(() => users.uid, { onDelete: 'cascade' })
      .notNull(),
    taskId: text('task_id')
      .references(() => monitorTasks.id, { onDelete: 'cascade' })
      .notNull(),
    payload: jsonb('payload').$type<MonitorIngestItemInput[]>().notNull().default([]),
    options: jsonb('options')
      .$type<{ runAi: boolean; sendNotifications: boolean; snapshot: boolean; source?: string }>()
      .notNull()
      .default({ runAi: true, sendNotifications: true, snapshot: false }),
    itemCount: integer('item_count').notNull().default(0),
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    result: jsonb('result').$type<MonitorIngestJobResultSummary | null>(),
    error: text('error').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    startedAt: timestamp('started_at'),
    finishedAt: timestamp('finished_at'),
  },
  (table) => [
    index('monitor_ingest_jobs_status_created_idx').on(table.status, table.createdAt),
    index('monitor_ingest_jobs_user_created_idx').on(table.userUid, table.createdAt),
  ]
);

export const monitorAccounts = pgTable('monitor_accounts', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull(),
  encryptedCookie: text('encrypted_cookie').notNull(),
  cookieMasked: text('cookie_masked').notNull().default(''),
  encryptedProxyUrl: text('encrypted_proxy_url').notNull().default(''),
  proxyUrlMasked: text('proxy_url_masked').notNull().default(''),
  status: text('status').notNull().default('unverified'),
  lastCheckedAt: timestamp('last_checked_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notificationChannels = pgTable('notification_channels', {
  id: text('id').primaryKey(),
  userUid: text('user_uid')
    .references(() => users.uid, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  name: text('name').notNull(),
  encryptedTarget: text('encrypted_target').notNull(),
  targetMasked: text('target_masked').notNull().default(''),
  encryptedSecret: text('encrypted_secret').notNull().default(''),
  enabled: boolean('enabled').notNull().default(true),
  notifyOnPriceDrop: boolean('notify_on_price_drop').notNull().default(true),
  notifyOnMonitorHit: boolean('notify_on_monitor_hit').notNull().default(true),
  lastStatus: text('last_status').notNull().default('idle'),
  lastError: text('last_error').notNull().default(''),
  lastSentAt: timestamp('last_sent_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const webhookIngestTokens = pgTable('webhook_ingest_tokens', {
  userUid: text('user_uid')
    .primaryKey()
    .references(() => users.uid, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  tokenPrefix: text('token_prefix').notNull(),
  lastUsedAt: timestamp('last_used_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  competitorItems: many(competitorItems),
  priceAlerts: many(priceAlerts),
  listingDrafts: many(listingDrafts),
  monitorTasks: many(monitorTasks),
  monitorHits: many(monitorHits),
  monitorAccounts: many(monitorAccounts),
  notificationChannels: many(notificationChannels),
  aiProviderConfig: one(aiProviderConfigs, {
    fields: [users.uid],
    references: [aiProviderConfigs.userUid],
  }),
  localAccount: one(localAccounts, {
    fields: [users.uid],
    references: [localAccounts.userUid],
  }),
  webhookIngestToken: one(webhookIngestTokens, {
    fields: [users.uid],
    references: [webhookIngestTokens.userUid],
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

export const monitorTasksRelations = relations(monitorTasks, ({ one, many }) => ({
  user: one(users, {
    fields: [monitorTasks.userUid],
    references: [users.uid],
  }),
  hits: many(monitorHits),
}));

export const monitorHitsRelations = relations(monitorHits, ({ one, many }) => ({
  user: one(users, {
    fields: [monitorHits.userUid],
    references: [users.uid],
  }),
  task: one(monitorTasks, {
    fields: [monitorHits.taskId],
    references: [monitorTasks.id],
  }),
  linkedItem: one(competitorItems, {
    fields: [monitorHits.linkedItemId],
    references: [competitorItems.id],
  }),
  priceHistory: many(monitorHitPrices),
}));

export const monitorHitPricesRelations = relations(monitorHitPrices, ({ one }) => ({
  hit: one(monitorHits, {
    fields: [monitorHitPrices.hitId],
    references: [monitorHits.id],
  }),
  user: one(users, {
    fields: [monitorHitPrices.userUid],
    references: [users.uid],
  }),
}));

export const monitorIngestJobsRelations = relations(monitorIngestJobs, ({ one }) => ({
  user: one(users, {
    fields: [monitorIngestJobs.userUid],
    references: [users.uid],
  }),
  task: one(monitorTasks, {
    fields: [monitorIngestJobs.taskId],
    references: [monitorTasks.id],
  }),
}));

export const monitorAccountsRelations = relations(monitorAccounts, ({ one }) => ({
  user: one(users, {
    fields: [monitorAccounts.userUid],
    references: [users.uid],
  }),
}));

export const notificationChannelsRelations = relations(notificationChannels, ({ one }) => ({
  user: one(users, {
    fields: [notificationChannels.userUid],
    references: [users.uid],
  }),
}));

export const webhookIngestTokensRelations = relations(webhookIngestTokens, ({ one }) => ({
  user: one(users, {
    fields: [webhookIngestTokens.userUid],
    references: [users.uid],
  }),
}));
