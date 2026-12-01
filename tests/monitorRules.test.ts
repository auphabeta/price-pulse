import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkHardRules,
  classifyHitChange,
  inferFreeShippingFromText,
  isWithinEventDedupWindow,
  normalizeIngestPayload,
  normalizeRegionText,
} from '../server/monitorRules.ts';

test('normalizeRegionText strips administrative suffixes and whitespace', () => {
  assert.equal(normalizeRegionText('浙江省 杭州市'), '浙江杭州');
  assert.equal(normalizeRegionText('北京市'), '北京');
  assert.equal(normalizeRegionText('广西壮族自治区'), '广西');
});

test('inferFreeShippingFromText prioritizes negative phrases over positive ones', () => {
  assert.equal(inferFreeShippingFromText('全新闲置 不包邮 邮费自理'), false);
  assert.equal(inferFreeShippingFromText('运费到付，不包邮哦'), false);
  assert.equal(inferFreeShippingFromText('顺丰包邮 当天发货'), true);
  assert.equal(inferFreeShippingFromText('纯技术远程部署服务'), undefined);
});

test('checkHardRules handles region & freeShippingOnly with Scheme B warnings', () => {
  const task = {
    minPrice: 20,
    maxPrice: 150,
    region: '浙江',
    freeShippingOnly: true,
    excludeKeywords: ['教程', '网盘'],
  };

  // Region match + freeShipping true -> pass with no warnings
  const okRes = checkHardRules(task, {
    title: 'FastGPT 本地部署',
    price: 88,
    region: '浙江杭州',
    freeShipping: true,
  });
  assert.equal(okRes.passed, true);
  assert.equal(okRes.warnings.length, 0);

  // Region mismatch -> filtered
  const badRegion = checkHardRules(task, {
    title: 'FastGPT 本地部署',
    price: 88,
    region: '江苏南京',
    freeShipping: true,
  });
  assert.equal(badRegion.passed, false);
  assert.match(badRegion.reason || '', /不在目标区域/);

  // Missing region & missing freeShipping -> Scheme B passes with warnings
  const unknownFields = checkHardRules(task, {
    title: 'FastGPT 本地部署',
    price: 88,
  });
  assert.equal(unknownFields.passed, true);
  assert.equal(unknownFields.warnings.length, 2);
  assert.ok(unknownFields.warnings.some((w) => w.includes('地区未知')));
  assert.ok(unknownFields.warnings.some((w) => w.includes('包邮状态未知')));

  // Explicit freeShipping: false -> filtered
  const notFree = checkHardRules(task, {
    title: 'FastGPT 本地部署',
    price: 88,
    region: '浙江',
    freeShipping: false,
  });
  assert.equal(notFree.passed, false);
  assert.match(notFree.reason || '', /未包邮/);

  // Exclude keyword & price bounds
  const excluded = checkHardRules(task, {
    title: 'FastGPT 视频教程合集',
    price: 88,
    region: '浙江',
    freeShipping: true,
  });
  assert.equal(excluded.passed, false);
  assert.match(excluded.reason || '', /排除词/);

  const tooLow = checkHardRules(task, {
    title: 'FastGPT 部署',
    price: 9.9,
    region: '浙江',
    freeShipping: true,
  });
  assert.equal(tooLow.passed, false);

  const tooHigh = checkHardRules(task, {
    title: 'FastGPT 部署',
    price: 299,
    region: '浙江',
    freeShipping: true,
  });
  assert.equal(tooHigh.passed, false);
});

test('normalizeIngestPayload handles items array, single item, flat body, and negative shipping', () => {
  // Flat body with alias fields
  const flat = normalizeIngestPayload({
    title: 'Dify 远程安装',
    price: '¥99',
    area: '杭州',
    desc: '顺丰包邮 当天交付',
  });
  assert.equal(flat.length, 1);
  assert.equal(flat[0].price, 99);
  assert.equal(flat[0].region, '杭州');
  assert.equal(flat[0].freeShipping, true);

  // Negative shipping must NOT be parsed as freeShipping: true
  const negShipping = normalizeIngestPayload({
    item: {
      title: '显卡二手',
      price: '1,200元',
      desc: '不包邮，邮费自理',
    },
  });
  assert.equal(negShipping.length, 1);
  assert.equal(negShipping[0].price, 1200);
  assert.equal(negShipping[0].freeShipping, false);

  // Array payload filters out invalid entries
  const arr = normalizeIngestPayload({
    items: [
      { title: '有效商品', price: 50, status: '已下架' },
      { title: '', price: 50 },
      { title: '零元无效', price: 0 },
    ],
  });
  assert.equal(arr.length, 1);
  assert.equal(arr[0].status, 'delisted');
});

test('classifyHitChange covers full lifecycle transition table', () => {
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const fiveMinAgo = new Date(now - 5 * 60 * 1000).toISOString();

  // 1. Brand new item
  const newRes = classifyHitChange(null, { price: 100 }, { nowMs: now });
  assert.equal(newRes.event, 'new');
  assert.equal(newRes.recordPrice, true);
  assert.equal(newRes.shouldReevaluateAi, true);
  assert.equal(newRes.shouldNotifyDrop, false);

  // 2. Unchanged item with same criteriaVersion -> skip AI & no price record
  const unchanged = classifyHitChange(
    {
      price: 100,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 100 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(unchanged.event, 'none');
  assert.equal(unchanged.recordPrice, false);
  assert.equal(unchanged.shouldReevaluateAi, false);

  // 3. Unchanged item after criteriaVersion bump -> re-evaluate AI
  const criteriaBumped = classifyHitChange(
    {
      price: 100,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 100 },
    { taskCriteriaVersion: 2, nowMs: now }
  );
  assert.equal(criteriaBumped.event, 'none');
  assert.equal(criteriaBumped.shouldReevaluateAi, true);

  // 4. Significant drop on recommended non-ignored item -> notify drop, skip AI
  const bigDrop = classifyHitChange(
    {
      price: 100,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 85 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(bigDrop.event, 'price_down');
  assert.equal(bigDrop.recordPrice, true);
  assert.equal(bigDrop.shouldNotifyDrop, true);
  assert.equal(bigDrop.shouldReevaluateAi, false);
  assert.equal(bigDrop.previousPrice, 100);
  assert.equal(bigDrop.priceDropAmount, 15);
  assert.equal(bigDrop.priceDropPercent, 15);

  // 5. Tiny drop (< ¥1) -> record price_down but do NOT notify
  const tinyDrop = classifyHitChange(
    {
      price: 100,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 99.5 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(tinyDrop.event, 'price_down');
  assert.equal(tinyDrop.recordPrice, true);
  assert.equal(tinyDrop.shouldNotifyDrop, false);

  // 6. Drop within 30-min dedup window -> suppressed notification
  assert.equal(isWithinEventDedupWindow('price_down', fiveMinAgo, 'price_down', now), true);
  const dedupedDrop = classifyHitChange(
    {
      price: 100,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'price_down',
      lastEventAt: fiveMinAgo,
      criteriaVersion: 1,
    },
    { price: 80 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(dedupedDrop.event, 'price_down');
  assert.equal(dedupedDrop.shouldNotifyDrop, false);

  // 7. Previously filtered item dropping in price -> must re-evaluate AI, do not notify drop yet
  const filteredDrop = classifyHitChange(
    {
      price: 200,
      aiVerdict: 'filtered',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 120 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(filteredDrop.event, 'price_down');
  assert.equal(filteredDrop.shouldReevaluateAi, true);
  assert.equal(filteredDrop.shouldNotifyDrop, false);

  // 8. Price up -> record price_up, no notification
  const priceUp = classifyHitChange(
    {
      price: 90,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'price_down',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 95 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(priceUp.event, 'price_up');
  assert.equal(priceUp.recordPrice, true);
  assert.equal(priceUp.shouldNotifyDrop, false);

  // 9. Explicit delisted -> delisted + notifyDelisted for recommended non-ignored
  const delisted = classifyHitChange(
    {
      price: 90,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'new',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 90, status: 'delisted' },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(delisted.event, 'delisted');
  assert.equal(delisted.shouldNotifyDelisted, true);

  // 10. Previously delisted, seen again -> relisted
  const relisted = classifyHitChange(
    {
      price: 90,
      aiVerdict: 'recommended',
      status: 'new',
      lastEvent: 'delisted',
      lastEventAt: oneHourAgo,
      criteriaVersion: 1,
    },
    { price: 90 },
    { taskCriteriaVersion: 1, nowMs: now }
  );
  assert.equal(relisted.event, 'relisted');
  assert.equal(relisted.recordPrice, false);
});
