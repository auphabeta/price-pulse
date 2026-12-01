import crypto from 'crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  aiProviderConfigs,
  competitorItems,
  listingDrafts,
  priceAlerts,
  pricePoints,
  users,
} from './schema.ts';
import type {
  AiProviderConfigPublic,
  CompetitorItem,
  CopyBreakdown,
  MyListingDraft,
  Platform,
  PriceAlertEvent,
  PricePoint,
  ServiceCategory,
  ServiceTier,
  StoreData,
} from '../types.ts';
import { INITIAL_STORE_DATA } from '../../server/seedData.ts';
import { decryptApiKey, encryptApiKey, maskApiKey } from '../../server/crypto.ts';
import type { ActiveThirdPartyAiConfig } from '../../server/thirdPartyAi.ts';

function evaluatePriceDropAlert(
  item: {
    id: string;
    title: string;
    platform: Platform;
    alertEnabled: boolean;
    alertTargetPrice: number;
    alertDropPercent: number;
  },
  previousPrice: number,
  newPrice: number
): Omit<PriceAlertEvent, 'triggeredAt'> & { triggeredAt: Date } | null {
  if (!item.alertEnabled) return null;

  const dropAmount = previousPrice - newPrice;
  const dropPercent =
    previousPrice > 0 ? Number(((dropAmount / previousPrice) * 100).toFixed(1)) : 0;

  const hitTarget = newPrice <= item.alertTargetPrice;
  const hitDropThreshold = dropAmount > 0 && dropPercent >= item.alertDropPercent;

  if (!hitTarget && !hitDropThreshold) return null;

  const reasons: string[] = [];
  if (hitTarget) {
    reasons.push(`最新报价 ¥${newPrice} 已触达目标提醒价 ¥${item.alertTargetPrice}`);
  }
  if (hitDropThreshold) {
    reasons.push(`单次降幅 ${dropPercent}%（达 ${item.alertDropPercent}% 预警线）`);
  }

  return {
    id: `alert-${crypto.randomUUID().slice(0, 10)}`,
    itemId: item.id,
    itemTitle: item.title,
    platform: item.platform,
    previousPrice,
    newPrice,
    targetPrice: item.alertTargetPrice,
    dropPercent: Math.max(0, dropPercent),
    reason: reasons.join('，'),
    triggeredAt: new Date(),
    read: false,
  };
}

function mapItemRow(
  row: typeof competitorItems.$inferSelect,
  points: Array<typeof pricePoints.$inferSelect>
): CompetitorItem {
  return {
    id: row.id,
    platform: row.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    title: row.title,
    sellerName: row.sellerName,
    category: row.category as ServiceCategory,
    sourceUrl: row.sourceUrl,
    currentPrice: row.currentPrice,
    originalPrice: row.originalPrice ?? undefined,
    salesSignal: row.salesSignal ?? undefined,
    serviceTiers: Array.isArray(row.serviceTiers) ? row.serviceTiers : [],
    description: row.description,
    priceHistory: points.map((p) => ({
      id: p.id,
      price: p.price,
      recordedAt: p.recordedAt.toISOString(),
      note: p.note ?? undefined,
      source: (p.source as PricePoint['source']) || 'manual',
    })),
    alertConfig: {
      enabled: row.alertEnabled,
      targetPrice: row.alertTargetPrice,
      dropPercentThreshold: row.alertDropPercent,
    },
    copyBreakdown: row.copyBreakdown ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapAlertRow(row: typeof priceAlerts.$inferSelect): PriceAlertEvent {
  return {
    id: row.id,
    itemId: row.itemId,
    itemTitle: row.itemTitle,
    platform: row.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    previousPrice: row.previousPrice,
    newPrice: row.newPrice,
    targetPrice: row.targetPrice,
    dropPercent: row.dropPercent,
    reason: row.reason,
    triggeredAt: row.triggeredAt.toISOString(),
    read: row.read,
  };
}

function mapDraftRow(row: typeof listingDrafts.$inferSelect): MyListingDraft {
  return {
    id: row.id,
    platform: row.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    titleOptions: Array.isArray(row.titleOptions) ? row.titleOptions : [],
    selectedTitle: row.selectedTitle,
    description: row.description,
    preOrderNotice: row.preOrderNotice,
    autoReplyScript: row.autoReplyScript,
    tags: Array.isArray(row.tags) ? row.tags : [],
    tiers: Array.isArray(row.tiers) ? row.tiers : [],
    referencedItemIds: Array.isArray(row.referencedItemIds) ? row.referencedItemIds : [],
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('用户数据同步失败，请稍后重试。', { cause: error });
  }
}

async function seedUserIfNeeded(uid: string): Promise<void> {
  const [userRow] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (!userRow || userRow.seeded) return;

  const prefix = uid.slice(0, 8);
  const idMap = new Map<string, string>();

  await db.transaction(async (tx) => {
    const [freshUser] = await tx.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (!freshUser || freshUser.seeded) return;

    for (const item of INITIAL_STORE_DATA.items) {
      const newId = `${item.id}-${prefix}`;
      idMap.set(item.id, newId);
      await tx.insert(competitorItems).values({
        id: newId,
        userUid: uid,
        isSeed: true,
        platform: item.platform,
        title: item.title,
        sellerName: item.sellerName,
        category: item.category,
        sourceUrl: item.sourceUrl,
        currentPrice: item.currentPrice,
        originalPrice: item.originalPrice ?? null,
        salesSignal: item.salesSignal ?? null,
        serviceTiers: item.serviceTiers,
        description: item.description,
        alertEnabled: item.alertConfig.enabled,
        alertTargetPrice: item.alertConfig.targetPrice,
        alertDropPercent: item.alertConfig.dropPercentThreshold,
        copyBreakdown: item.copyBreakdown ?? null,
        createdAt: new Date(item.createdAt),
        updatedAt: new Date(item.updatedAt),
      });

      if (item.priceHistory.length > 0) {
        await tx.insert(pricePoints).values(
          item.priceHistory.map((pt) => ({
            id: `${pt.id}-${prefix}`,
            itemId: newId,
            userUid: uid,
            price: pt.price,
            recordedAt: new Date(pt.recordedAt),
            note: pt.note ?? null,
            source: 'seed',
          }))
        );
      }
    }

    for (const alert of INITIAL_STORE_DATA.alerts) {
      const mappedItemId = idMap.get(alert.itemId);
      if (!mappedItemId) continue;
      await tx.insert(priceAlerts).values({
        id: `${alert.id}-${prefix}`,
        userUid: uid,
        itemId: mappedItemId,
        isSeed: true,
        itemTitle: alert.itemTitle,
        platform: alert.platform,
        previousPrice: alert.previousPrice,
        newPrice: alert.newPrice,
        targetPrice: alert.targetPrice,
        dropPercent: alert.dropPercent,
        reason: alert.reason,
        triggeredAt: new Date(alert.triggeredAt),
        read: alert.read,
      });
    }

    for (const draft of INITIAL_STORE_DATA.drafts) {
      await tx.insert(listingDrafts).values({
        id: `${draft.id}-${prefix}`,
        userUid: uid,
        isSeed: true,
        platform: draft.platform,
        titleOptions: draft.titleOptions,
        selectedTitle: draft.selectedTitle,
        description: draft.description,
        preOrderNotice: draft.preOrderNotice,
        autoReplyScript: draft.autoReplyScript,
        tags: draft.tags,
        tiers: draft.tiers,
        referencedItemIds: draft.referencedItemIds
          .map((rid) => idMap.get(rid))
          .filter((x): x is string => Boolean(x)),
        updatedAt: new Date(draft.updatedAt),
      });
    }

    await tx.update(users).set({ seeded: true }).where(eq(users.uid, uid));
  });
}

export async function getUserStore(uid: string): Promise<StoreData> {
  try {
    await seedUserIfNeeded(uid);

    const [itemRows, pointRows, alertRows, draftRows] = await Promise.all([
      db
        .select()
        .from(competitorItems)
        .where(eq(competitorItems.userUid, uid))
        .orderBy(desc(competitorItems.updatedAt)),
      db
        .select()
        .from(pricePoints)
        .where(eq(pricePoints.userUid, uid))
        .orderBy(asc(pricePoints.recordedAt)),
      db
        .select()
        .from(priceAlerts)
        .where(eq(priceAlerts.userUid, uid))
        .orderBy(desc(priceAlerts.triggeredAt)),
      db
        .select()
        .from(listingDrafts)
        .where(eq(listingDrafts.userUid, uid))
        .orderBy(desc(listingDrafts.updatedAt)),
    ]);

    const pointsByItem = new Map<string, Array<typeof pricePoints.$inferSelect>>();
    for (const p of pointRows) {
      const list = pointsByItem.get(p.itemId) || [];
      list.push(p);
      pointsByItem.set(p.itemId, list);
    }

    return {
      items: itemRows.map((row) => mapItemRow(row, pointsByItem.get(row.id) || [])),
      alerts: alertRows.map(mapAlertRow),
      drafts: draftRows.map(mapDraftRow),
    };
  } catch (error) {
    console.error('Database query failed in getUserStore:', error);
    throw new Error('读取云端监控数据失败，请稍后重试。', { cause: error });
  }
}

export async function getUserItemById(uid: string, itemId: string): Promise<CompetitorItem | null> {
  try {
    const [row] = await db
      .select()
      .from(competitorItems)
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .limit(1);
    if (!row) return null;

    const pts = await db
      .select()
      .from(pricePoints)
      .where(and(eq(pricePoints.itemId, itemId), eq(pricePoints.userUid, uid)))
      .orderBy(asc(pricePoints.recordedAt));

    return mapItemRow(row, pts);
  } catch (error) {
    console.error('Database query failed in getUserItemById:', error);
    throw new Error('读取商品详情失败，请稍后重试。', { cause: error });
  }
}

export async function createUserItem(
  uid: string,
  payload: {
    platform: Platform;
    title: string;
    sellerName: string;
    category: ServiceCategory;
    sourceUrl: string;
    currentPrice: number;
    originalPrice?: number;
    salesSignal?: string;
    serviceTiers: ServiceTier[];
    description: string;
    alertConfig: { enabled: boolean; targetPrice: number; dropPercentThreshold: number };
    copyBreakdown?: Omit<CopyBreakdown, 'analyzedAt'>;
    source?: 'manual' | 'ai_capture' | 'monitor';
    initialNote?: string;
    initialPriceHistory?: Array<{
      price: number;
      recordedAt: string | Date;
      source?: 'manual' | 'ai_capture' | 'seed' | 'monitor';
      note?: string;
    }>;
  }
): Promise<{ item: CompetitorItem; triggeredAlert: PriceAlertEvent | null }> {
  try {
    const now = new Date();
    const itemId = `item-${crypto.randomUUID().slice(0, 10)}`;
    const pointId = `ph-${crypto.randomUUID().slice(0, 10)}`;

    const targetPrice =
      Number.isFinite(payload.alertConfig.targetPrice) && payload.alertConfig.targetPrice > 0
        ? payload.alertConfig.targetPrice
        : Math.max(10, Math.round(payload.currentPrice * 0.85));

    const dropPct =
      Number.isFinite(payload.alertConfig.dropPercentThreshold) &&
      payload.alertConfig.dropPercentThreshold > 0
        ? payload.alertConfig.dropPercentThreshold
        : 15;

    const fullBreakdown: CopyBreakdown | null = payload.copyBreakdown
      ? { ...payload.copyBreakdown, analyzedAt: now.toISOString() }
      : null;

    const [insertedItem] = await db
      .insert(competitorItems)
      .values({
        id: itemId,
        userUid: uid,
        isSeed: false,
        platform: payload.platform,
        title: payload.title,
        sellerName: payload.sellerName,
        category: payload.category,
        sourceUrl: payload.sourceUrl,
        currentPrice: payload.currentPrice,
        originalPrice: payload.originalPrice ?? null,
        salesSignal: payload.salesSignal ?? null,
        serviceTiers: payload.serviceTiers,
        description: payload.description,
        alertEnabled: payload.alertConfig.enabled,
        alertTargetPrice: targetPrice,
        alertDropPercent: dropPct,
        copyBreakdown: fullBreakdown,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const pointSource =
      payload.source === 'monitor'
        ? 'monitor'
        : payload.source === 'ai_capture'
          ? 'ai_capture'
          : 'manual';

    const historySeed =
      Array.isArray(payload.initialPriceHistory) && payload.initialPriceHistory.length > 0
        ? payload.initialPriceHistory.map((pt, idx, arr) => ({
            id: `ph-${crypto.randomUUID().slice(0, 10)}`,
            itemId,
            userUid: uid,
            price: pt.price,
            recordedAt: new Date(pt.recordedAt),
            note:
              pt.note ||
              (idx === arr.length - 1 ? payload.initialNote || '导入价格雷达' : '盯盘历史价格'),
            source: pt.source || 'monitor',
          }))
        : [
            {
              id: pointId,
              itemId,
              userUid: uid,
              price: payload.currentPrice,
              recordedAt: now,
              note: payload.initialNote || '首次收录报价',
              source: pointSource,
            },
          ];

    const insertedPoints = await db.insert(pricePoints).values(historySeed).returning();

    let triggeredAlert: PriceAlertEvent | null = null;
    if (insertedItem.alertEnabled && insertedItem.currentPrice <= insertedItem.alertTargetPrice) {
      const candidate = evaluatePriceDropAlert(
        {
          id: insertedItem.id,
          title: insertedItem.title,
          platform: insertedItem.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
          alertEnabled: insertedItem.alertEnabled,
          alertTargetPrice: insertedItem.alertTargetPrice,
          alertDropPercent: insertedItem.alertDropPercent,
        },
        insertedItem.originalPrice ?? insertedItem.currentPrice,
        insertedItem.currentPrice
      );
      if (candidate) {
        const [savedAlert] = await db
          .insert(priceAlerts)
          .values({
            ...candidate,
            userUid: uid,
            isSeed: false,
          })
          .returning();
        triggeredAlert = mapAlertRow(savedAlert);
      }
    }

    return {
      item: mapItemRow(insertedItem, insertedPoints),
      triggeredAlert,
    };
  } catch (error) {
    console.error('Database query failed in createUserItem:', error);
    throw new Error('保存竞品监控失败，请稍后重试。', { cause: error });
  }
}

export async function updateUserItem(
  uid: string,
  itemId: string,
  patch: Partial<CompetitorItem>
): Promise<CompetitorItem | null> {
  try {
    const [existing] = await db
      .select()
      .from(competitorItems)
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .limit(1);
    if (!existing) return null;

    const [updated] = await db
      .update(competitorItems)
      .set({
        title: patch.title !== undefined ? String(patch.title).trim() : existing.title,
        sellerName:
          patch.sellerName !== undefined ? String(patch.sellerName).trim() : existing.sellerName,
        platform:
          patch.platform === 'xiaohongshu' || patch.platform === 'xianyu'
            ? patch.platform
            : existing.platform,
        category: patch.category || existing.category,
        sourceUrl:
          patch.sourceUrl !== undefined ? String(patch.sourceUrl).trim() : existing.sourceUrl,
        salesSignal:
          patch.salesSignal !== undefined
            ? String(patch.salesSignal).trim() || null
            : existing.salesSignal,
        description:
          patch.description !== undefined ? String(patch.description) : existing.description,
        serviceTiers: Array.isArray(patch.serviceTiers)
          ? patch.serviceTiers
          : existing.serviceTiers,
        alertEnabled:
          patch.alertConfig?.enabled !== undefined
            ? Boolean(patch.alertConfig.enabled)
            : existing.alertEnabled,
        alertTargetPrice:
          patch.alertConfig?.targetPrice !== undefined &&
          Number.isFinite(Number(patch.alertConfig.targetPrice))
            ? Number(patch.alertConfig.targetPrice)
            : existing.alertTargetPrice,
        alertDropPercent:
          patch.alertConfig?.dropPercentThreshold !== undefined &&
          Number.isFinite(Number(patch.alertConfig.dropPercentThreshold))
            ? Number(patch.alertConfig.dropPercentThreshold)
            : existing.alertDropPercent,
        copyBreakdown:
          patch.copyBreakdown !== undefined ? patch.copyBreakdown : existing.copyBreakdown,
        updatedAt: new Date(),
      })
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .returning();

    const pts = await db
      .select()
      .from(pricePoints)
      .where(and(eq(pricePoints.itemId, itemId), eq(pricePoints.userUid, uid)))
      .orderBy(asc(pricePoints.recordedAt));

    return mapItemRow(updated, pts);
  } catch (error) {
    console.error('Database query failed in updateUserItem:', error);
    throw new Error('更新商品配置失败，请稍后重试。', { cause: error });
  }
}

export async function deleteUserItem(uid: string, itemId: string): Promise<boolean> {
  try {
    const deleted = await db
      .delete(competitorItems)
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .returning({ id: competitorItems.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database query failed in deleteUserItem:', error);
    throw new Error('删除监控商品失败，请稍后重试。', { cause: error });
  }
}

export async function addUserPriceSnapshot(
  uid: string,
  itemId: string,
  newPrice: number,
  note: string | undefined,
  source: PricePoint['source']
): Promise<{ item: CompetitorItem; triggeredAlert: PriceAlertEvent | null } | null> {
  try {
    const [existing] = await db
      .select()
      .from(competitorItems)
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .limit(1);
    if (!existing) return null;

    const now = new Date();
    const previousPrice = existing.currentPrice;

    await db.insert(pricePoints).values({
      id: `ph-${crypto.randomUUID().slice(0, 10)}`,
      itemId,
      userUid: uid,
      price: newPrice,
      recordedAt: now,
      note: note?.trim() || null,
      source,
    });

    const [updatedItem] = await db
      .update(competitorItems)
      .set({
        currentPrice: newPrice,
        updatedAt: now,
      })
      .where(and(eq(competitorItems.id, itemId), eq(competitorItems.userUid, uid)))
      .returning();

    let triggeredAlert: PriceAlertEvent | null = null;
    const candidate = evaluatePriceDropAlert(
      {
        id: updatedItem.id,
        title: updatedItem.title,
        platform: updatedItem.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
        alertEnabled: updatedItem.alertEnabled,
        alertTargetPrice: updatedItem.alertTargetPrice,
        alertDropPercent: updatedItem.alertDropPercent,
      },
      previousPrice,
      newPrice
    );

    if (candidate) {
      const [savedAlert] = await db
        .insert(priceAlerts)
        .values({
          ...candidate,
          userUid: uid,
          isSeed: false,
        })
        .returning();
      triggeredAlert = mapAlertRow(savedAlert);
    }

    const pts = await db
      .select()
      .from(pricePoints)
      .where(and(eq(pricePoints.itemId, itemId), eq(pricePoints.userUid, uid)))
      .orderBy(asc(pricePoints.recordedAt));

    return {
      item: mapItemRow(updatedItem, pts),
      triggeredAlert,
    };
  } catch (error) {
    console.error('Database query failed in addUserPriceSnapshot:', error);
    throw new Error('记录报价快照失败，请稍后重试。', { cause: error });
  }
}

export async function markAllUserAlertsRead(uid: string): Promise<PriceAlertEvent[]> {
  try {
    await db
      .update(priceAlerts)
      .set({ read: true })
      .where(eq(priceAlerts.userUid, uid));

    const rows = await db
      .select()
      .from(priceAlerts)
      .where(eq(priceAlerts.userUid, uid))
      .orderBy(desc(priceAlerts.triggeredAt));
    return rows.map(mapAlertRow);
  } catch (error) {
    console.error('Database query failed in markAllUserAlertsRead:', error);
    throw new Error('标记提醒已读失败，请稍后重试。', { cause: error });
  }
}

export async function markUserAlertRead(
  uid: string,
  alertId: string
): Promise<PriceAlertEvent | null> {
  try {
    const [updated] = await db
      .update(priceAlerts)
      .set({ read: true })
      .where(and(eq(priceAlerts.id, alertId), eq(priceAlerts.userUid, uid)))
      .returning();
    return updated ? mapAlertRow(updated) : null;
  } catch (error) {
    console.error('Database query failed in markUserAlertRead:', error);
    throw new Error('更新提醒状态失败，请稍后重试。', { cause: error });
  }
}

export async function deleteUserAlert(uid: string, alertId: string): Promise<void> {
  try {
    await db
      .delete(priceAlerts)
      .where(and(eq(priceAlerts.id, alertId), eq(priceAlerts.userUid, uid)));
  } catch (error) {
    console.error('Database query failed in deleteUserAlert:', error);
    throw new Error('删除提醒记录失败，请稍后重试。', { cause: error });
  }
}

export async function upsertUserDraft(
  uid: string,
  draft: Omit<MyListingDraft, 'updatedAt'>
): Promise<MyListingDraft> {
  try {
    const now = new Date();
    const id = draft.id || `draft-${crypto.randomUUID().slice(0, 10)}`;

    const [saved] = await db
      .insert(listingDrafts)
      .values({
        id,
        userUid: uid,
        isSeed: false,
        platform: draft.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
        titleOptions: draft.titleOptions || [],
        selectedTitle: draft.selectedTitle,
        description: draft.description,
        preOrderNotice: draft.preOrderNotice || '',
        autoReplyScript: draft.autoReplyScript || '',
        tags: draft.tags || [],
        tiers: draft.tiers || [],
        referencedItemIds: draft.referencedItemIds || [],
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: listingDrafts.id,
        set: {
          platform: draft.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
          titleOptions: draft.titleOptions || [],
          selectedTitle: draft.selectedTitle,
          description: draft.description,
          preOrderNotice: draft.preOrderNotice || '',
          autoReplyScript: draft.autoReplyScript || '',
          tags: draft.tags || [],
          tiers: draft.tiers || [],
          referencedItemIds: draft.referencedItemIds || [],
          updatedAt: now,
        },
      })
      .returning();

    return mapDraftRow(saved);
  } catch (error) {
    console.error('Database query failed in upsertUserDraft:', error);
    throw new Error('保存上架草稿失败，请稍后重试。', { cause: error });
  }
}

export async function deleteUserDraft(uid: string, draftId: string): Promise<void> {
  try {
    await db
      .delete(listingDrafts)
      .where(and(eq(listingDrafts.id, draftId), eq(listingDrafts.userUid, uid)));
  } catch (error) {
    console.error('Database query failed in deleteUserDraft:', error);
    throw new Error('删除草稿失败，请稍后重试。', { cause: error });
  }
}

export async function clearUserSeedData(
  uid: string
): Promise<{ store: StoreData; removedItems: number }> {
  try {
    const removed = await db
      .delete(competitorItems)
      .where(and(eq(competitorItems.userUid, uid), eq(competitorItems.isSeed, true)))
      .returning({ id: competitorItems.id });

    await db
      .delete(priceAlerts)
      .where(and(eq(priceAlerts.userUid, uid), eq(priceAlerts.isSeed, true)));

    await db
      .delete(listingDrafts)
      .where(and(eq(listingDrafts.userUid, uid), eq(listingDrafts.isSeed, true)));

    await db.update(users).set({ seeded: true }).where(eq(users.uid, uid));

    const store = await getUserStore(uid);
    return { store, removedItems: removed.length };
  } catch (error) {
    console.error('Database query failed in clearUserSeedData:', error);
    throw new Error('清空示例数据失败，请稍后重试。', { cause: error });
  }
}

export async function importUserStore(uid: string, incoming: StoreData): Promise<StoreData> {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(competitorItems).where(eq(competitorItems.userUid, uid));
      await tx.delete(priceAlerts).where(eq(priceAlerts.userUid, uid));
      await tx.delete(listingDrafts).where(eq(listingDrafts.userUid, uid));

      const idMap = new Map<string, string>();
      for (const item of incoming.items) {
        const newId = `item-${crypto.randomUUID().slice(0, 10)}`;
        idMap.set(item.id, newId);

        await tx.insert(competitorItems).values({
          id: newId,
          userUid: uid,
          isSeed: false,
          platform: item.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
          title: item.title,
          sellerName: item.sellerName || '未标注卖家',
          category: item.category || '综合远程排错',
          sourceUrl: item.sourceUrl || '',
          currentPrice: Number(item.currentPrice) || 50,
          originalPrice: item.originalPrice ?? null,
          salesSignal: item.salesSignal ?? null,
          serviceTiers: Array.isArray(item.serviceTiers) ? item.serviceTiers : [],
          description: item.description || '',
          alertEnabled: item.alertConfig?.enabled !== false,
          alertTargetPrice: Number(item.alertConfig?.targetPrice) || 45,
          alertDropPercent: Number(item.alertConfig?.dropPercentThreshold) || 15,
          copyBreakdown: item.copyBreakdown ?? null,
          createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
          updatedAt: item.updatedAt ? new Date(item.updatedAt) : new Date(),
        });

        const history = Array.isArray(item.priceHistory) ? item.priceHistory : [];
        if (history.length > 0) {
          await tx.insert(pricePoints).values(
            history.map((pt) => ({
              id: `ph-${crypto.randomUUID().slice(0, 10)}`,
              itemId: newId,
              userUid: uid,
              price: Number(pt.price) || Number(item.currentPrice) || 50,
              recordedAt: pt.recordedAt ? new Date(pt.recordedAt) : new Date(),
              note: pt.note ?? null,
              source: pt.source || 'manual',
            }))
          );
        }
      }

      for (const alert of incoming.alerts || []) {
        const mappedItemId = idMap.get(alert.itemId);
        if (!mappedItemId) continue;
        await tx.insert(priceAlerts).values({
          id: `alert-${crypto.randomUUID().slice(0, 10)}`,
          userUid: uid,
          itemId: mappedItemId,
          isSeed: false,
          itemTitle: alert.itemTitle,
          platform: alert.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
          previousPrice: Number(alert.previousPrice) || 0,
          newPrice: Number(alert.newPrice) || 0,
          targetPrice: Number(alert.targetPrice) || 0,
          dropPercent: Number(alert.dropPercent) || 0,
          reason: alert.reason || '',
          triggeredAt: alert.triggeredAt ? new Date(alert.triggeredAt) : new Date(),
          read: Boolean(alert.read),
        });
      }

      for (const draft of incoming.drafts || []) {
        await tx.insert(listingDrafts).values({
          id: `draft-${crypto.randomUUID().slice(0, 10)}`,
          userUid: uid,
          isSeed: false,
          platform: draft.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
          titleOptions: Array.isArray(draft.titleOptions) ? draft.titleOptions : [],
          selectedTitle: draft.selectedTitle || '未命名草稿',
          description: draft.description || '',
          preOrderNotice: draft.preOrderNotice || '',
          autoReplyScript: draft.autoReplyScript || '',
          tags: Array.isArray(draft.tags) ? draft.tags : [],
          tiers: Array.isArray(draft.tiers) ? draft.tiers : [],
          referencedItemIds: (draft.referencedItemIds || [])
            .map((rid) => idMap.get(rid))
            .filter((x): x is string => Boolean(x)),
          updatedAt: draft.updatedAt ? new Date(draft.updatedAt) : new Date(),
        });
      }

      await tx.update(users).set({ seeded: true }).where(eq(users.uid, uid));
    });

    return await getUserStore(uid);
  } catch (error) {
    console.error('Database query failed in importUserStore:', error);
    throw new Error('导入备份数据到云端数据库失败，请稍后重试。', { cause: error });
  }
}

function mapAiConfigPublic(
  row: typeof aiProviderConfigs.$inferSelect | undefined
): AiProviderConfigPublic {
  if (!row) {
    return {
      enabled: false,
      providerName: '',
      baseUrl: '',
      model: '',
      hasApiKey: false,
      apiKeyMasked: '',
      updatedAt: null,
    };
  }
  return {
    enabled: row.enabled,
    providerName: row.providerName,
    baseUrl: row.baseUrl,
    model: row.model,
    hasApiKey: Boolean(row.encryptedApiKey),
    apiKeyMasked: row.apiKeyMasked,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUserAiConfig(uid: string): Promise<AiProviderConfigPublic> {
  try {
    const [row] = await db
      .select()
      .from(aiProviderConfigs)
      .where(eq(aiProviderConfigs.userUid, uid))
      .limit(1);
    return mapAiConfigPublic(row);
  } catch (error) {
    console.error('Database query failed in getUserAiConfig:', error);
    throw new Error('读取第三方 AI 配置失败，请稍后重试。', { cause: error });
  }
}

export async function getUserAiEncryptedKey(uid: string): Promise<string> {
  const [row] = await db
    .select({ encryptedApiKey: aiProviderConfigs.encryptedApiKey })
    .from(aiProviderConfigs)
    .where(eq(aiProviderConfigs.userUid, uid))
    .limit(1);
  if (!row?.encryptedApiKey) return '';
  return decryptApiKey(row.encryptedApiKey);
}

export async function getActiveThirdPartyAiConfig(
  uid: string
): Promise<ActiveThirdPartyAiConfig | null> {
  const [row] = await db
    .select()
    .from(aiProviderConfigs)
    .where(eq(aiProviderConfigs.userUid, uid))
    .limit(1);

  if (!row || !row.enabled) return null;
  if (!row.baseUrl.trim() || !row.model.trim() || !row.encryptedApiKey.trim()) {
    throw new Error('已启用第三方 AI，但接口地址、模型名称或加密密钥不完整，请在「AI 接入配置」中补全或关闭开关。');
  }

  const apiKey = decryptApiKey(row.encryptedApiKey);
  return {
    providerName: row.providerName || '第三方 AI',
    baseUrl: row.baseUrl,
    model: row.model,
    apiKey,
  };
}

export async function upsertUserAiConfig(
  uid: string,
  input: {
    enabled: boolean;
    providerName: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
    clearApiKey?: boolean;
  }
): Promise<AiProviderConfigPublic> {
  try {
    const [existing] = await db
      .select()
      .from(aiProviderConfigs)
      .where(eq(aiProviderConfigs.userUid, uid))
      .limit(1);

    let nextEncryptedKey = existing?.encryptedApiKey || '';
    let nextMaskedKey = existing?.apiKeyMasked || '';

    if (input.clearApiKey) {
      nextEncryptedKey = '';
      nextMaskedKey = '';
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      nextEncryptedKey = encryptApiKey(input.apiKey.trim());
      nextMaskedKey = maskApiKey(input.apiKey.trim());
    }

    if (input.enabled && (!input.baseUrl.trim() || !input.model.trim() || !nextEncryptedKey)) {
      throw new Error('启用第三方 AI 前，必须配置有效的接口地址、模型名称与 API Key。');
    }

    const now = new Date();
    const values = {
      userUid: uid,
      enabled: input.enabled,
      providerName: input.providerName.trim().slice(0, 64),
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim().slice(0, 128),
      encryptedApiKey: nextEncryptedKey,
      apiKeyMasked: nextMaskedKey,
      updatedAt: now,
    };

    if (existing) {
      await db
        .update(aiProviderConfigs)
        .set({
          enabled: values.enabled,
          providerName: values.providerName,
          baseUrl: values.baseUrl,
          model: values.model,
          encryptedApiKey: values.encryptedApiKey,
          apiKeyMasked: values.apiKeyMasked,
          updatedAt: now,
        })
        .where(eq(aiProviderConfigs.userUid, uid));
    } else {
      await db.insert(aiProviderConfigs).values(values);
    }

    return mapAiConfigPublic(values);
  } catch (error) {
    if (error instanceof Error && !('code' in error)) {
      throw error;
    }
    console.error('Database query failed in upsertUserAiConfig:', error);
    throw new Error('保存第三方 AI 配置失败，请稍后重试。', { cause: error });
  }
}

export async function deleteUserAiConfig(uid: string): Promise<AiProviderConfigPublic> {
  try {
    await db.delete(aiProviderConfigs).where(eq(aiProviderConfigs.userUid, uid));
    return mapAiConfigPublic(undefined);
  } catch (error) {
    console.error('Database query failed in deleteUserAiConfig:', error);
    throw new Error('清除第三方 AI 配置失败，请稍后重试。', { cause: error });
  }
}

