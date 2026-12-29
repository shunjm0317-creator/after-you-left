/**
 * Memory V3 统一记忆中心 REST 接口 (src/routes/memory-v3.js)
 *
 * 暴露 /api/memory-v3/* 全量接口，服务新版「记忆中心」（3D 记忆星图 + 4 面板同屏控制台）：
 * - GET  /api/memory-v3/snapshot             全量星图快照（卡片/预计算边/热区/L0/蒸馏/作息/健康）
 * - GET  /api/memory-v3/graph/hops           毫秒级 1/2/3 跳邻域查询 (memory_edges_adj)
 * - POST /api/memory-v3/cards                新建记忆卡片（写纯文本 MD + 索引 + 局部构边）
 * - PUT  /api/memory-v3/cards/:id            编辑卡片（支持乐观锁 + 防群提权 + L1/L2 联动）
 * - DELETE /api/memory-v3/cards/:id          软删/硬删（自动写入防复学墓碑）
 * - POST /api/memory-v3/cards/:id/restore    恢复归档/退役卡片
 * - PATCH /api/memory-v3/cards/visibility    批量可见性变更（物理防提权矩阵）
 * - POST /api/memory-v3/hot/:chunkId/promote 当日热区切片转正为 L1 卡片
 * - GET  /api/memory-v3/l0                   读取 L0 公开/私密与主线摘要
 * - PUT  /api/memory-v3/l0/:target           保存 L0 公开/私密/主线摘要（带 Token 上限与敏感词拦截）
 * - POST /api/memory-v3/l0/candidates/decide 审批/拒绝 L0 候选
 * - GET  /api/memory-v3/distill/batches      查看可回滚蒸馏批次与操作明细
 * - POST /api/memory-v3/distill/run          执行 0-LLM Auto-Dream 整理（支持 dryRun）
 * - POST /api/memory-v3/distill/ops/:id/rollback     单条回滚（SHA-256 手改冲突返 409）
 * - POST /api/memory-v3/distill/batches/:id/rollback 整批逆序回滚
 * - POST /api/memory-v3/distill/promotions/:id/decide 审批/拒绝 L2/HOT->L1 晋升建议
 * - GET  /api/memory-v3/ledgers              三大伴侣账本（自述 / 约定 / 纪念日）+ 人物档案
 * - POST /api/memory-v3/ledgers/promise      新增/完成/取消约定
 * - POST /api/memory-v3/ledgers/special-day  新增/删除纪念日
 * - POST /api/memory-v3/ledgers/self-fact    删除自述条
 * - GET  /api/memory-v3/diaries              轻量日记列表
 * - POST /api/memory-v3/diaries              写入/编辑日记 或 触发今日 0-Token 自动日记 / 周结抽经历
 * - GET  /api/memory-v3/circadian            动态作息引擎状态（醒来锚点 / 清醒时长 / 12h 护栏 / 14 天直方图）
 * - POST /api/memory-v3/circadian            更新作息护栏参数 / 手动标记刚醒或入睡
 * - GET  /api/memory-v3/traces               白盒召回诊断环形日志
 * - POST /api/memory-v3/recall/test          现场试查召回（返回三路得分、跳数与白盒淘汰原因）
 * - GET  /api/memory-v3/tombstones           查看防复学墓碑
 * - DELETE /api/memory-v3/tombstones/:id     解除墓碑
 * - POST /api/memory-v3/engine/rebuild-index 100% 从纯文本无损重建 .shadow/index.sqlite
 */

export function createMemoryV3Routes(ctx) {
  const { sqliteMemory, getMemContactsCached = null, getCfg = null, log = () => {} } = ctx;

  function buildGroupNameMap() {
    const map = {};
    try {
      const contacts = typeof getMemContactsCached === 'function' ? getMemContactsCached() : null;
      const groups = Array.isArray(contacts?.groups) ? contacts.groups : [];
      for (const g of groups) {
        const gid = String(g?.group_id ?? g?.groupId ?? g?.id ?? '').trim();
        const gname = String(g?.group_name ?? g?.groupName ?? g?.name ?? '').trim();
        if (gid && gname) map[gid] = gname;
      }
    } catch {}
    return map;
  }

  function enrichProfilesWithChannelMeta(profiles = []) {
    const groupNames = buildGroupNameMap();
    const ownerQq = String(typeof getCfg === 'function' ? (getCfg()?.ownerQQ || '') : '').trim();
    const uinChannels = new Map();
    for (const p of profiles) {
      const uin = String(p?.uin || p?.user_id || '').trim();
      if (!uin) continue;
      const ch = p.scope === 'owner_private' ? 'private' : 'group';
      if (!uinChannels.has(uin)) uinChannels.set(uin, new Set());
      uinChannels.get(uin).add(ch);
    }
    const enriched = profiles.map((p) => {
      const uin = String(p?.uin || p?.user_id || '').trim();
      const isPrivate = p.scope === 'owner_private';
      const gid = isPrivate ? '' : String(p.groupId || String(p.scope || '').replace(/^group:(?:qq|wechat):/i, '')).trim();
      const channels = Array.from(uinChannels.get(uin) || [isPrivate ? 'private' : 'group']);
      return {
        ...p,
        channel: isPrivate ? 'private' : 'group',
        channels,
        groupName: isPrivate ? '私聊专属' : (groupNames[gid] || (gid ? `群 ${gid}` : '群聊')),
        isOwnerProfile: Boolean(ownerQq && uin === ownerQq),
      };
    });
    return { profiles: enriched, groupNames, ownerQq };
  }

  return async function handleMemoryV3Routes(req, _res, url, { readBody, sendJson }) {
    if (!url.pathname.startsWith('/api/memory-v3')) return false;

    if (req.headers['x-agent-token'] || req.headers['x-agent-call'] !== undefined) {
      sendJson({ ok: false, error: '该管理接口仅控制台可用' }, 403);
      return true;
    }

    if (!sqliteMemory || sqliteMemory.version !== '3.0.0') {
      sendJson({ ok: false, error: 'Memory V3 引擎尚未启用' }, 503);
      return true;
    }

    const p = url.pathname;
    const method = req.method;

    try {
      // 1. 全量星图快照
      if (method === 'GET' && p === '/api/memory-v3/snapshot') {
        const scope = url.searchParams.get('scope') || 'all';
        const snap = sqliteMemory.getStarfieldSnapshot({ scope });
        const timeline = sqliteMemory.getTodayTimeline(scope === 'all' ? 'owner_private' : scope, { maxItems: 24, maxChars: 1800 });
        sendJson({ ...snap, todayTimeline: timeline, timeline });
        return true;
      }

      // 2. 毫秒级 1/2/3 跳图谱邻域
      if (method === 'GET' && p === '/api/memory-v3/graph/hops') {
        const rootId = String(url.searchParams.get('rootId') || '').trim();
        const scope = String(url.searchParams.get('scope') || 'owner_private').trim();
        const depth = Number(url.searchParams.get('depth') || 3);
        sendJson({ ok: true, ...sqliteMemory.getGraphHops({ rootId, scope, depth }) });
        return true;
      }

      // 3. 记忆卡片 CRUD & 批量可见性
      if (method === 'POST' && p === '/api/memory-v3/cards') {
        const body = await readBody();
        const card = sqliteMemory.addFact(body || {});
        if (card?.skipped) {
          sendJson({ ok: false, error: card.reason || '写入被拒绝' }, 400);
          return true;
        }
        sendJson({ ok: true, card });
        return true;
      }

      if (method === 'PATCH' && p === '/api/memory-v3/cards/visibility') {
        const body = await readBody();
        const res = sqliteMemory.updateVisibilityBatch(body?.ids || [], String(body?.visibility || ''), {
          confirmHighRisk: Boolean(body?.confirmHighRisk),
        });
        sendJson(res, res.ok ? 200 : 403);
        return true;
      }

      const cardRestoreMatch = /^\/api\/memory-v3\/cards\/([^/]+)\/restore$/.exec(p);
      if (method === 'POST' && cardRestoreMatch) {
        const id = decodeURIComponent(cardRestoreMatch[1]);
        const card = sqliteMemory.restoreFact(id);
        sendJson({ ok: true, card });
        return true;
      }

      const cardPinMatch = /^\/api\/memory-v3\/cards\/([^/]+)\/pin$/.exec(p);
      if (method === 'POST' && cardPinMatch) {
        const id = decodeURIComponent(cardPinMatch[1]);
        const body = await readBody();
        const res = sqliteMemory.pinFact(id, body?.pinned !== false);
        sendJson(res, res.ok ? 200 : (res.status || 404));
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/self-remember') {
        const body = await readBody();
        const resolvedScope = sqliteMemory.resolveScope(body?.scope || 'owner_private');
        const res = sqliteMemory.commitBotSelfMemory({
          scope: resolvedScope,
          isOwnerPrivate: body?.isOwnerPrivate !== false && resolvedScope === 'owner_private',
          title: body?.title || '',
          summary: body?.summary || body?.content || '',
          pin: Boolean(body?.pin || body?.pinned),
          kind: body?.kind || 'experience',
          recentMessages: Array.isArray(body?.recentMessages) ? body.recentMessages : [],
        });
        sendJson(res, res.ok ? 200 : (res.status || 400));
        return true;
      }

      const cardIdMatch = /^\/api\/memory-v3\/cards\/([^/]+)$/.exec(p);
      if (cardIdMatch) {
        const id = decodeURIComponent(cardIdMatch[1]);
        if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
          const body = await readBody();
          const card = sqliteMemory.updateFact(id, body || {});
          sendJson({ ok: true, card });
          return true;
        }
        if (method === 'DELETE') {
          const hard = url.searchParams.get('hard') === '1';
          const tombstone = url.searchParams.get('tombstone') !== '0';
          const res = sqliteMemory.deleteFact(id, { hard, createTombstone: tombstone });
          sendJson(res, res.ok ? 200 : 404);
          return true;
        }
      }

      // 4. 当日热区转正为 L1
      const hotPromoteMatch = /^\/api\/memory-v3\/hot\/([^/]+)\/promote$/.exec(p);
      if (method === 'POST' && hotPromoteMatch) {
        const chunkId = decodeURIComponent(hotPromoteMatch[1]);
        const body = await readBody();
        const card = sqliteMemory.promoteHotChunkToL1(chunkId, body || {});
        sendJson({ ok: true, card });
        return true;
      }

      // 5. L0 文档与候选审批
      if (method === 'GET' && p === '/api/memory-v3/l0') {
        const snap = sqliteMemory.getStarfieldSnapshot({ scope: 'owner_private' });
        sendJson({ ok: true, docs: snap.l0Data, candidates: snap.l0Candidates });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/l0/candidates/decide') {
        const body = await readBody();
        const res = sqliteMemory.decideL0Candidate(body?.factKey, body?.action, {
          target: body?.target,
          editedValue: body?.editedValue,
        });
        sendJson(res, res.ok ? 200 : (res.status || 400));
        return true;
      }

      const l0TargetMatch = /^\/api\/memory-v3\/l0\/(public|private|activeSummary|active_summary)$/.exec(p);
      if ((method === 'PUT' || method === 'POST') && l0TargetMatch) {
        const body = await readBody();
        const normTarget = l0TargetMatch[1] === 'active_summary' ? 'activeSummary' : l0TargetMatch[1];
        const res = sqliteMemory.saveL0Doc(normTarget, String(body?.content ?? ''));
        sendJson(res, res.ok ? 200 : (res.status || 400));
        return true;
      }

      // 6. Auto-Dream 可回滚蒸馏
      if (method === 'GET' && p === '/api/memory-v3/distill/batches') {
        sendJson({ ok: true, batches: sqliteMemory.listDistillBatches(15) });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/distill/run') {
        const body = await readBody();
        const res = sqliteMemory.runDistillation({
          triggerSource: 'manual',
          scope: body?.scope || null,
          dryRun: Boolean(body?.dryRun),
        });
        log(`[memory-v3] 控制台触发 Auto-Dream 整理: demoted=${res.demotedCount}, retired=${res.retiredCount}, privacy=${res.privacyFixed}, timelines=${res.archivedTimelines}`);
        sendJson({ ok: true, result: res });
        return true;
      }

      const opRbMatch = /^\/api\/memory-v3\/distill\/ops\/([^/]+)\/rollback$/.exec(p);
      if (method === 'POST' && opRbMatch) {
        const body = await readBody();
        const res = sqliteMemory.rollbackDistillOp(decodeURIComponent(opRbMatch[1]), { force: Boolean(body?.force) });
        sendJson(res, res.ok ? 200 : (res.status || 400));
        return true;
      }

      const batchRbMatch = /^\/api\/memory-v3\/distill\/batches\/([^/]+)\/rollback$/.exec(p);
      if (method === 'POST' && batchRbMatch) {
        const body = await readBody();
        const res = sqliteMemory.rollbackDistillBatch(decodeURIComponent(batchRbMatch[1]), { force: Boolean(body?.force) });
        sendJson(res, res.ok ? 200 : 409);
        return true;
      }

      const promoMatch = /^\/api\/memory-v3\/distill\/promotions\/([^/]+)\/decide$/.exec(p);
      if (method === 'POST' && promoMatch) {
        const body = await readBody();
        const res = sqliteMemory.decideDistillPromotion(decodeURIComponent(promoMatch[1]), Boolean(body?.accept));
        sendJson(res, res.ok ? 200 : 400);
        return true;
      }

      // 7. 伴侣三大账本 + L3 人物档案
      if (method === 'GET' && p === '/api/memory-v3/ledgers') {
        const scope = url.searchParams.get('scope') || null;
        const rawProfiles = sqliteMemory.listProfiles({ scope, limit: 200 });
        const { profiles, groupNames, ownerQq } = enrichProfilesWithChannelMeta(rawProfiles);
        sendJson({
          ok: true,
          selfFacts: sqliteMemory.listSelfFacts({ limit: 50 }),
          promises: sqliteMemory.listPromises({ scope, limit: 60 }),
          specialDays: sqliteMemory.listSpecialDays({ scope }),
          profiles,
          groupNames,
          ownerQq,
        });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/ledgers/promise') {
        const body = await readBody();
        const act = String(body?.action || 'add');
        if (act === 'complete') sendJson(sqliteMemory.completePromise(body?.id, body?.note || ''));
        else if (act === 'cancel') sendJson(sqliteMemory.cancelPromise(body?.id));
        else {
          const item = sqliteMemory.addPromise({
            scope: body?.scope || 'owner_private',
            promisor: body?.promisor || 'mutual',
            subject: body?.subject || body?.content || '',
            dueAtMs: body?.dueAtMs || (body?.dueAt ? Date.parse(body.dueAt) : null),
          });
          sendJson(item ? { ok: true, item } : { ok: false, error: '约定内容不能为空' }, item ? 200 : 400);
        }
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/ledgers/special-day') {
        const body = await readBody();
        if (body?.action === 'delete') {
          sendJson(sqliteMemory.removeSpecialDay(body?.id));
        } else {
          const item = sqliteMemory.addSpecialDay({
            scope: body?.scope || 'owner_private',
            title: body?.title || '',
            calendarType: body?.calendarType || body?.calendar || 'solar',
            month: body?.month,
            day: body?.day,
            yearOrigin: body?.yearOrigin || body?.year || null,
            leadDays: body?.leadDays ?? 3,
            note: body?.note || '',
          });
          sendJson({ ok: true, item });
        }
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/ledgers/self-fact') {
        const body = await readBody();
        sendJson(sqliteMemory.deleteSelfFact(body?.id));
        return true;
      }

      if (method === 'GET' && p === '/api/memory-v3/profiles') {
        const scope = url.searchParams.get('scope') || null;
        const rawProfiles = sqliteMemory.listProfiles({ scope, limit: 200 });
        const { profiles, groupNames, ownerQq } = enrichProfilesWithChannelMeta(rawProfiles);
        sendJson({ ok: true, profiles, groupNames, ownerQq });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/profiles') {
        const body = await readBody();
        if (body?.action === 'affection') {
          sendJson(sqliteMemory.setMemberAffection(body?.scope || 'owner_private', body?.uin, body?.score, body?.reason || '控制台调整'));
        } else if (body?.action === 'delete') {
          sendJson(sqliteMemory.deleteProfile(body?.scope || 'owner_private', body?.uin));
        } else {
          const profile = sqliteMemory.upsertProfile(body || {});
          sendJson({ ok: true, profile });
        }
        return true;
      }

      // 8. 轻量日记与周结
      if (method === 'GET' && p === '/api/memory-v3/diaries') {
        sendJson({ ok: true, diaries: sqliteMemory.listDiaries(40) });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/diaries') {
        const body = await readBody();
        if (body?.action === 'auto_today') {
          sendJson(sqliteMemory.synthesizeDailyDiaryIfNeeded({ scope: 'owner_private', mood: body?.mood || '安静' }));
        } else if (body?.action === 'weekly_digest') {
          sendJson(sqliteMemory.runWeeklyExperienceDigest({ scope: 'owner_private' }));
        } else {
          const entry = sqliteMemory.saveDiary(body || {});
          sendJson({ ok: true, entry });
        }
        return true;
      }

      // 9. 动态作息引擎
      if (method === 'GET' && p === '/api/memory-v3/circadian') {
        sendJson({ ok: true, circadian: sqliteMemory.circadian.getStatus() });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/circadian') {
        const body = await readBody();
        const act = String(body?.action || 'config');
        let status;
        if (act === 'wake_now') status = sqliteMemory.circadian.recordWakeNow(Date.now(), 'console_manual_wake');
        else if (act === 'sleep_now') status = sqliteMemory.circadian.recordSleepEnter(Date.now(), 'console_manual_sleep');
        else if (act === 'pending_sleep') status = sqliteMemory.circadian.markPendingSleep(Date.now(), 'console_pending_sleep');
        else if (act === 'recalibrate') status = sqliteMemory.circadian.triggerRecalibrate(body?.reason || '控制台手动重启 2 天自主作息学习', Date.now());
        else status = sqliteMemory.circadian.updateConfig(body || {});
        sendJson({ ok: true, circadian: status });
        return true;
      }

      // 10. 白盒召回诊断与现场试查
      if (method === 'GET' && p === '/api/memory-v3/traces') {
        const scope = url.searchParams.get('scope') || null;
        const limit = Math.min(100, Math.max(5, Number(url.searchParams.get('limit') || 40)));
        sendJson({ ok: true, traces: sqliteMemory.getRecallTraces({ scope, limit }) });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/recall/test') {
        const body = await readBody();
        const res = sqliteMemory.recall(body?.scope || 'owner_private', String(body?.query || ''), {
          bypassCooldown: true,
          recordTrace: true,
          includeSuperseded: Boolean(body?.includeSuperseded),
          budgetTokens: Number(body?.budgetTokens) || 900,
        });
        sendJson({ ok: true, result: res });
        return true;
      }

      // 11. 防复学墓碑
      if (method === 'GET' && p === '/api/memory-v3/tombstones') {
        sendJson({ ok: true, tombstones: sqliteMemory.listTombstones(60) });
        return true;
      }

      const tombMatch = /^\/api\/memory-v3\/tombstones\/([^/]+)$/.exec(p);
      if (method === 'DELETE' && tombMatch) {
        sendJson(sqliteMemory.deleteTombstone(decodeURIComponent(tombMatch[1])));
        return true;
      }

      // 12. 100% 从磁盘纯文本无损重建影子索引 & 重建星图边
      if (method === 'POST' && p === '/api/memory-v3/engine/rebuild-edges') {
        const body = await readBody();
        const stats = sqliteMemory.rebuildGraphEdges({ scope: body?.scope || null });
        sendJson({ ok: true, ...stats });
        return true;
      }

      if (method === 'POST' && p === '/api/memory-v3/engine/rebuild-index') {
        const stats = sqliteMemory.rebuildShadowIndex();
        log(`[memory-v3] 已从纯文本目录 100% 无损重建 .shadow/index.sqlite: cards=${stats.cards}, profiles=${stats.profiles}, edges=${stats.edges?.totalEdges || 0} (${stats.elapsedMs}ms)`);
        sendJson({ ok: true, stats });
        return true;
      }

      sendJson({ ok: false, error: `未知的 Memory V3 接口: ${method} ${p}` }, 404);
      return true;
    } catch (err) {
      sendJson({ ok: false, error: err?.message || String(err) }, err?.status || 500);
      return true;
    }
  };
}
