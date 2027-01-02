// OneBot 安全网关扩展工具子模块：网图/生图/合并转发、日程提醒/主动关怀、网易云一起听与群管/QQ空间 (src/onebot-mcp/extended-agent-tools.js)
import { z } from 'zod';

export function registerExtendedMediaTools({ server, cfg, agentApi, agentApiLongPoll, errorText, serializeModelData }) {
  if (cfg.socialV2?.tools?.sendWebImage !== false) {
  server.tool(
    'qq_send_web_image',
    '通过公网 http(s) 图片链接直接把图片发到当前 QQ 会话（先用 web_image_search 搜图，或发送聊天/网页里的公网图片 URL）。桥接内置 SSRF 防护、PNG/JPEG/GIF/WebP 魔数校验与防盗链 fallbackUrl 自动兜底；支持带 throughSeq 一步收尾。如果搜到特别好用的梗图，也可以顺便用 qq_collect_sticker 传 imageUrl 收藏入库。',
    {
      key: z.string().describe('会话 key，格式 qq:group:群号、qq:private:QQ号 或 wechat:group:ID（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      imageUrl: z.string().describe('目标公网 http(s) 图片 URL（可填 web_image_search 返回的 imageUrl）'),
      fallbackUrl: z.string().optional().describe('可选，备用/防盗链兜底图片 URL（推荐填 web_image_search 返回的 thumbUrl）'),
      caption: z.string().optional().describe('可选，随图附带的一句简短配文（不超过 300 字）'),
      replyToMessageId: z.union([z.string(), z.number()]).optional().describe('可选，引用/回复某条消息的 messageId 或 seq'),
      atUserId: z.union([z.string(), z.number()]).optional().describe('可选，顺便 @ 某位群友的 QQ 号'),
      throughSeq: z.number().optional().describe('可选，若发图即完成本轮回复，传入快照 readThroughSeq 一步标已读收尾')
    },
    async ({ key, token, imageUrl, fallbackUrl, caption, replyToMessageId, atUserId, throughSeq }) => {
      try {
        const body = { key, imageUrl };
        if (fallbackUrl) body.fallbackUrl = fallbackUrl;
        if (caption) body.caption = caption;
        if (replyToMessageId !== undefined && replyToMessageId !== null && String(replyToMessageId).trim() !== '') {
          body.replyToMessageId = String(replyToMessageId).trim();
        }
        if (atUserId !== undefined && atUserId !== null && String(atUserId).trim() !== '') {
          body.atUserId = String(atUserId).trim();
        }
        if (throughSeq !== undefined && throughSeq !== null) {
          body.throughSeq = throughSeq;
        }
        const data = await agentApi('/api/socialV2/send-web-image', {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { 'x-agent-token': token },
          timeoutMs: 90000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送网络图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.sendGeneratedImage !== false) {

  function normalizeCodexShape(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '1:1 square';
    if (s.includes('9:16') || s.includes('3:4') || s.includes('vertical') || s.includes('portrait') || s.includes('竖')) {
      return '9:16 vertical';
    }
    if (s.includes('16:9') || s.includes('4:3') || s.includes('landscape') || s.includes('horizontal') || s.includes('横')) {
      return '16:9 landscape';
    }
    return '1:1 square';
  }

  server.tool(
    'qq_codex_generate_image',
    '调用本机 OpenAI Codex 内置生图工具（image_gen，严格只读沙箱）生成高清图片或基于群聊/本地参考图库重绘改图，并在生成完成后直接发送到当前 QQ 会话（一步到位，无需再调 qq_send_generated_image）。若控制台「本地画图参考图库」中存在匹配标签，后端会自动按标签附带对应本地参考图；当群友/管理员明确要求「用 Codex / GPT 画图」或需要参考某条群消息里的图片做二创改图时优先使用本工具。',
    {
      key: z.string().describe('会话 key，格式 qq:group:群号、qq:private:QQ号 或 wechat:group:ID（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      prompt: z.string().min(2).max(3000).describe('详细的画面视觉描述（推荐用清晰的英文或中文描述构图、画风、人物特征与光影；若带了 referenceMessageIds，可用 image 1 / image 2 指代参考图）'),
      shape: z.string().optional().describe('画幅比例，支持 "1:1 square"（默认）、"16:9 landscape"（横屏）、"9:16 vertical"（竖屏/portrait）'),
      referenceMessageIds: z.array(z.union([z.string(), z.number()])).max(3).optional().describe('可选，参考图所在的群消息 messageId 列表（最多 3 条），用于按群友发的设计图/原图进行二创改图'),
      referenceTagIds: z.array(z.string()).max(3).optional().describe('可选，手动指定要附带的本地画图参考图库 ID 列表（最多 3 个）'),
      disableAutoRef: z.boolean().optional().describe('可选，设为 true 可在本次调用临时关闭按标签自动参考本地图库'),
      replyToMessageId: z.union([z.string(), z.number()]).optional().describe('可选，发图时引用/回复某条消息的 messageId'),
      atUserId: z.union([z.string(), z.number()]).optional().describe('可选，发图时顺便 @ 某位群友的 QQ 号'),
    },
    async ({ key, token, prompt, shape, referenceMessageIds, referenceTagIds, disableAutoRef, replyToMessageId, atUserId }) => {
      try {
        const body = {
          key,
          prompt,
          shape: normalizeCodexShape(shape),
          referenceMessageIds: Array.isArray(referenceMessageIds) ? referenceMessageIds.map(String) : [],
        };
        if (Array.isArray(referenceTagIds) && referenceTagIds.length > 0) {
          body.referenceTagIds = referenceTagIds.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 3);
        }
        if (disableAutoRef === true) {
          body.disableAutoRef = true;
        }
        if (replyToMessageId !== undefined && replyToMessageId !== null && String(replyToMessageId).trim() !== '') {
          body.replyToMessageId = String(replyToMessageId).trim();
        }
        if (atUserId !== undefined && atUserId !== null && String(atUserId).trim() !== '') {
          body.atUserId = String(atUserId).trim();
        }
        const data = await agentApiLongPoll('/api/socialV2/codex-generate-image', {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { 'x-agent-token': token },
          timeoutMs: 150000,
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `Codex 生图失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_nai_generate_image',
    '调用本机 NovelAI (Nai2API) 独立生图引擎生成二次元插画并直接发送到当前 QQ 会话（仅限主人私聊可用，自动读取 nai-config.json 中的画风与固定角色外貌，仅需传入英文标签：outfit 服装、expression 表情、pose 动作、scene 场景）。',
    {
      key: z.string().describe('会话 key，格式 qq:private:QQ号 或 qq:group:群号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      outfit: z.string().max(350).optional().describe('服装英文标签，如 white dress, ribbon'),
      expression: z.string().max(250).optional().describe('表情英文标签，如 blush, gentle smile'),
      pose: z.string().max(350).optional().describe('动作姿势英文标签，如 looking at viewer, sitting'),
      scene: z.string().max(350).optional().describe('场景与光影英文标签，如 bedroom, warm sunlight'),
      size: z.string().optional().describe('可选分辨率，如 832x1216 / 1216x832 / 1024x1024'),
    },
    async ({ key, token, outfit, expression, pose, scene, size }) => {
      try {
        const data = await agentApiLongPoll('/api/socialV2/nai-generate-image', {
          method: 'POST',
          body: JSON.stringify({ key, outfit, expression, pose, scene, size }),
          headers: { 'x-agent-token': token },
          timeoutMs: 150000,
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `NAI 生图失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.stickerNote !== false) {
  server.tool(
    'qq_sticker_note',
    '给一个收藏表情记录你自己的理解/备注/标签/用法，供以后选择表情时参考。这是本地记忆，不会修改 QQ 账号的官方备注；适合对没有备注的表情看图后记住含义。',
    {
      key: z.string().describe('会话 key，格式 qq:group:群号、qq:private:QQ号 或 wechat:group:ID（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      note: z.string().optional().describe('你理解的表情含义/适合场景，最多 200 字'),
      tags: z.array(z.string()).optional().describe('可选标签，如 ["嘲讽","笑哭","怼人"]'),
      usage: z.string().optional().describe('可选用法说明，最多 200 字')
    },
    async ({ key, token, stickerId, note, tags, usage }) => {
      try {
        const payload = { key, stickerId: String(stickerId) };
        if (note !== undefined && note !== null) payload.note = String(note);
        if (tags !== undefined && tags !== null) payload.tags = Array.isArray(tags) ? tags.map(String) : [];
        if (usage !== undefined && usage !== null) payload.usage = String(usage);
        const data = await agentApi('/api/socialV2/sticker-note', {
          method: 'POST',
          body: JSON.stringify(payload),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `记录表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.setStickerRemark !== false) {
  server.tool(
    'qq_set_sticker_remark',
    '修改 QQ 账号里收藏表情的官方备注（desc）。这是写操作，会直接影响 QQ 账号的表情备注；仅在管理员明确允许（socialV2.tools.setStickerRemark=true）时可用。一般优先用 qq_sticker_note 记录自己的理解，不要随意改官方备注。',
    {
      key: z.string().describe('会话 key，格式 qq:group:群号、qq:private:QQ号 或 wechat:group:ID（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      remark: z.string().describe('新的表情备注，最多 50 字')
    },
    async ({ key, token, stickerId, remark }) => {
      try {
        const data = await agentApi('/api/socialV2/sticker-remark', {
          method: 'POST',
          body: JSON.stringify({ key, stickerId: String(stickerId), remark: String(remark || '') }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `修改表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// ── 合并转发消息查看工具（二代仿真模式） ────────────────────────────────────
if (cfg.socialV2?.tools?.getForwardMsg !== false) {
  server.tool(
    'qq_get_forward_msg',
    '查看当前会话中出现的合并转发消息/聊天记录内容（只读）。当消息文本里出现 `[转发消息 id=...]`，或 `qq_get_unread_messages` / `qq_get_recent_messages` / `qq_get_message_detail` 返回的某条消息带 `forwardIds` / `hasForward: true` 时调用。只能查看当前会话确实收到过的转发消息 id，不能任意读取。返回内容会包含每条消息的 text、media（图片/表情元数据）与 nestedForwardIds；如果合并转发里有图片，工具会直接把最多 5 张图片以图像内容返回给视觉模型；如果里面有嵌套合并转发，会附带嵌套转发 id 和前几条预览，必要时可继续用本工具查看嵌套 id。',
    {
      key: z.string().describe('会话 key，格式 qq:group:群号、qq:private:QQ号 或 wechat:group:ID（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      id: z.union([z.string(), z.number()]).describe('合并转发消息 id（来自消息里的 [转发消息 id=...] 或 forwardIds 数组；也兼容 forwardId/messageId 别名）')
    },
    async ({ key, token, id }) => {
      try {
        const q = new URLSearchParams({ key, id: String(id) });
        const data = await agentApi(`/api/socialV2/forward-message?${q.toString()}`, {
          headers: { 'x-agent-token': token },
          timeoutMs: 120000
        });
        const content = [{ type: 'text', text: serializeModelData(data) }];
        // 收集所有层级的图片/表情元数据（含嵌套预览），最多返回 5 张。
        const images = [];
        const seen = new Set();
        const collectMedia = (msgs) => {
          if (!Array.isArray(msgs)) return;
          for (const m of msgs) {
            if (!m || typeof m !== 'object') continue;
            for (const media of Array.isArray(m.media) ? m.media : []) {
              if (!media || typeof media !== 'object') continue;
              const keyId = media.url || media.file || media.faceId || '';
              if (!keyId || seen.has(keyId)) continue;
              seen.add(keyId);
              images.push(media);
            }
          }
        };
        collectMedia(data?.messages);
        if (Array.isArray(data?.nestedPreviews)) {
          for (const np of data.nestedPreviews) collectMedia(np?.messages);
        }
        const MAX_IMAGES = 5;
        const imageTexts = [];
        if (images.length) {
          try {
            const mediaRes = await agentApi('/api/socialV2/forward-media', {
              method: 'POST',
              body: JSON.stringify({ key, media: images.slice(0, MAX_IMAGES) }),
              headers: { 'x-agent-token': token },
              timeoutMs: 180000
            });
            const mediaImages = Array.isArray(mediaRes?.images) ? mediaRes.images : [];
            for (const img of mediaImages) {
              if (img?.data && img?.mimeType) {
                content.push({ type: 'image', mimeType: img.mimeType, data: img.data });
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}${img.text ? ' ' + img.text : ''}]`);
              } else {
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}（${img.text || '获取失败'}）]`);
              }
            }
          } catch (error) {
            imageTexts.push(`[转发内图片（批量获取失败：${error?.message ?? error}）]`);
          }
        }
        if (imageTexts.length) {
          content.unshift({ type: 'text', text: `合并转发 ${id} 的图片内容（${imageTexts.length} 项）：\n${imageTexts.join('\n')}` });
        }
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `查看合并转发失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
  }
}

export function registerScheduleNcmAndAdminTools({
  server,
  cfg,
  getConfig,
  agentApi,
  serializeModelData,
  RAW_SELF_KEY_ENV,
  SELF_KEY,
  SELF_KEY_DENIAL,
  canonicalKey,
  resolveBoundKey,
  isOwnerChatSelfKeyForMcp,
  detectDefaultGroupAdminActive,
}) {
if (cfg.socialV2?.tools?.reminders !== false) {
  server.tool(
    'qq_reminder_add',
    '设置跨会话持久化每日闹钟或定时提醒（写入独立文件 state/reminders.json，即使上下文瘦身、重置会话或重启插件都不会丢失）。每天/工作日/单次到点会自动唤醒当前会话发消息提醒对方。',
    {
      key: z.string().describe('当前会话 key，格式 qq:group:群号 或 qq:private:QQ号（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('当前会话令牌'),
      scheduleType: z.enum(['daily', 'weekdays', 'once']).describe('周期类型：daily=每天，weekdays=仅周一至周五，once=指定日期单次'),
      time: z.string().describe('北京时间触发时间，格式 HH:MM（24小时制，如 07:30 或 21:00）'),
      message: z.string().min(1).max(200).describe('到点提醒内容/待办事项（如：叫主人起床、提醒喝水吃药）'),
      date: z.string().optional().describe('仅 scheduleType="once" 可选：YYYY-MM-DD；留空自动顺延今日未过时间或明日'),
      speakVoice: z.boolean().optional().describe('是否期望到点时顺便发一条语音条（仅控制台启用了 TTS 时生效）'),
    },
    async ({ key, token, scheduleType, time, message, date, speakVoice = false }) => {
      try {
        const data = await agentApi('/api/socialV2/reminders/add', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify({ key: resolveBoundKey(key) || canonicalKey(key), scheduleType, time, message, date, speakVoice: Boolean(speakVoice) }),
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `设定持久化闹钟失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );

  server.tool(
    'qq_reminder_list',
    '查询当前 QQ 会话已保存的持久化闹钟与定时提醒列表（包含 id、时间、周期、内容与启用状态）。',
    {
      key: z.string().describe('当前会话 key，格式 qq:group:群号 或 qq:private:QQ号（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('当前会话令牌'),
    },
    async ({ key, token }) => {
      try {
        const q = new URLSearchParams({ key: resolveBoundKey(key) || canonicalKey(key) });
        const data = await agentApi(`/api/socialV2/reminders?${q.toString()}`, {
          headers: { 'x-agent-token': token },
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `查询持久化闹钟失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );

  server.tool(
    'qq_reminder_remove',
    '删除当前 QQ 会话的一条持久化闹钟或定时提醒（按 qq_reminder_list 返回的 id 删除）。',
    {
      key: z.string().describe('当前会话 key，格式 qq:group:群号 或 qq:private:QQ号（原样透传唤醒消息里的会话 key）'),
      token: z.string().describe('当前会话令牌'),
      id: z.string().min(1).describe('要删除的提醒 id（如 rem_a1b2c3d4）'),
    },
    async ({ key, token, id }) => {
      try {
        const data = await agentApi('/api/socialV2/reminders/remove', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify({ key: resolveBoundKey(key) || canonicalKey(key), id: String(id || '').trim() }),
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `删除持久化闹钟失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );
}

if (cfg.socialV2?.enabled !== false) {
  server.tool(
    'qq_schedule_view',
    '【仅主人私聊】查看当前生活日程安排（空白时间默认在家）、此刻穿着与 6 标签文字衣柜列表。严禁在群聊调用或提及。',
    {
      key: z.string().describe('当前主人私聊会话 key，格式 qq:private:QQ号'),
      token: z.string().describe('当前会话令牌'),
      day: z.enum(['today', 'tomorrow', 'yesterday']).optional().describe('查看哪一天的日程，默认 today'),
    },
    async ({ key, token, day = 'today' }) => {
      try {
        const q = new URLSearchParams({ key: resolveBoundKey(key) || canonicalKey(key), day });
        const data = await agentApi(`/api/socialV2/schedule-view?${q.toString()}`, {
          headers: { 'x-agent-token': token },
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `查看生活日程与衣柜失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );

  server.tool(
    'qq_schedule_adjust',
    '【仅主人私聊】新增、修改或删除生活日程事件（纯事件驱动，其余空白时间默认在家）。例如主人私聊说待会出去买衣服、晚上吃饭或临时取消时立即调用；可绑定衣柜里真实存在的衣服名称。',
    {
      key: z.string().describe('当前主人私聊会话 key，格式 qq:private:QQ号'),
      token: z.string().describe('当前会话令牌'),
      action: z.enum(['upsert', 'add', 'update', 'delete']).optional().describe('操作类型：upsert/add/update 新增或修改，delete 删除（传 id）'),
      id: z.string().optional().describe('修改或删除已有日程时传事件 id'),
      date: z.string().optional().describe('可选日期 YYYY-MM-DD 或 today/tomorrow，默认今天'),
      activity: z.string().max(140).optional().describe('日程内容（新增/修改必填，如：逛街陪老公买衣服）'),
      start: z.string().optional().describe('开始时间 HH:MM（不填默认当前时间）'),
      end: z.string().optional().describe('结束时间 HH:MM（不填默认开始后 2 小时）'),
      location: z.string().optional().describe('可选地点（如：市中心商场 / 家里）'),
      isOuting: z.boolean().optional().describe('是否出门（true=出门，false=在家）'),
      outfit: z.string().optional().describe('可选绑定衣柜中已录入的衣服名称（严禁填写衣柜外衣物）'),
      note: z.string().optional().describe('可选备注说明'),
    },
    async ({ key, token, action = 'upsert', id, date, activity, start, end, location, isOuting, outfit, note }) => {
      try {
        const payload = { key: resolveBoundKey(key) || canonicalKey(key), action };
        if (id !== undefined) payload.id = id;
        if (date !== undefined) payload.date = date;
        if (activity !== undefined) payload.activity = activity;
        if (start !== undefined) payload.start = start;
        if (end !== undefined) payload.end = end;
        if (location !== undefined) payload.location = location;
        if (isOuting !== undefined) payload.isOuting = isOuting;
        if (outfit !== undefined) payload.outfit = outfit;
        if (note !== undefined) payload.note = note;
        const data = await agentApi('/api/socialV2/schedule-adjust', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify(payload),
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `调整生活日程失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );

  server.tool(
    'qq_wardrobe_wear',
    '【仅主人私聊】立即更换并持久化锁定「此刻穿着」（必须命中 6 标签文字衣柜中真实录入的衣服，严禁编造“宽松居家服”或衣柜外衣物；传 clear=true 可清空留白）。换装后 NAI / 香蕉生图将默认画此刻穿着的这件。',
    {
      key: z.string().describe('当前主人私聊会话 key，格式 qq:private:QQ号'),
      token: z.string().describe('当前会话令牌'),
      outfit: z.string().optional().describe('要换上的衣柜衣服名称（须已存在于文字衣柜）'),
      itemId: z.string().optional().describe('可选衣物 id'),
      clear: z.boolean().optional().describe('设 true 则清空此刻穿着（留白）'),
      reason: z.string().max(120).optional().describe('可选换装原因'),
    },
    async ({ key, token, outfit, itemId, clear, reason }) => {
      try {
        const payload = { key: resolveBoundKey(key) || canonicalKey(key) };
        if (outfit !== undefined) payload.outfit = outfit;
        if (itemId !== undefined) payload.itemId = itemId;
        if (clear !== undefined) payload.clear = clear;
        if (reason !== undefined) payload.reason = reason;
        const data = await agentApi('/api/socialV2/wardrobe-wear', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify(payload),
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `更换穿着失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );

  server.tool(
    'qq_owner_proactive_control',
    '管理员私聊主动搭话、休眠开关、三档事件催促闹钟与 6 时段作息权重自主控制工具（仅管理员 QQ 私聊可用）。',
    {
      key: z.string().describe('当前管理员私聊会话 key，格式 qq:private:QQ号'),
      token: z.string().describe('当前会话令牌'),
      action: z.enum(['status', 'enter_sleep', 'cancel_sleep', 'create_alarm', 'cancel_alarm', 'adjust_slot']).describe('操作类型：status查看状态 / enter_sleep开启休眠并设早安催醒 / cancel_sleep取消休眠 / create_alarm创建低中高三档催促闹钟 / cancel_alarm结束闹钟 / adjust_slot根据主人作息调整6时段权重'),
      tier: z.enum(['sleep', 'low', 'mid', 'high']).optional().describe('档位：create_alarm 用 low/mid/high；adjust_slot 用 sleep/low/mid/high'),
      title: z.string().max(120).optional().describe('闹钟提醒事项内容（create_alarm / enter_sleep 时填）'),
      delayMin: z.number().min(1).max(1440).optional().describe('几分钟后触发（如十分钟后填 10；高档默认 30 分钟可不填）'),
      targetTime: z.string().max(32).optional().describe('明确北京时间点，如 "08:00" 或 "2026-12-11 08:00"'),
      alarmDelayMin: z.number().min(1).max(1440).optional().describe('enter_sleep 时自定义早安闹钟分钟数（不填默认按设置页小时数）'),
      alarmId: z.string().optional().describe('cancel_alarm 时传入要结束的闹钟 ID'),
      slotIndex: z.number().int().min(0).max(5).optional().describe('adjust_slot 时传入 0~5 对应 6 个时段'),
      name: z.string().max(20).optional().describe('adjust_slot 时可选更新时段名称'),
      reason: z.string().max(100).optional().describe('可选说明原因（写入运行日志）'),
    },
    async ({ key, token, action, tier, title, delayMin, targetTime, alarmDelayMin, alarmId, slotIndex, name, reason }) => {
      try {
        const payload = { key: resolveBoundKey(key) || canonicalKey(key), action };
        if (tier !== undefined) payload.tier = tier;
        if (title !== undefined) payload.title = title;
        if (delayMin !== undefined) payload.delayMin = delayMin;
        if (targetTime !== undefined) payload.targetTime = targetTime;
        if (alarmDelayMin !== undefined) payload.alarmDelayMin = alarmDelayMin;
        if (alarmId !== undefined) payload.alarmId = alarmId;
        if (slotIndex !== undefined) payload.slotIndex = slotIndex;
        if (name !== undefined) payload.name = name;
        if (reason !== undefined) payload.reason = reason;
        const data = await agentApi('/api/socialV2/owner-proactive/agent-control', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify(payload),
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `私聊作息/闹钟控制失败：${error?.message ?? error}` }], isError: true };
      }
    },
  );
}

// ── 网易云音乐「一起听」与歌曲链接高潮试听工具集 ──────────────────────────────
server.tool(
  'ncm_room_join',
  '创建网易云音乐「一起听」房间，或接受主人发来的邀请链接/短链/roomId 加入一起听房间（仅主人私聊或桌面端可用）。',
  {
    input: z.string().optional().describe('可选：一起听邀请链接、163cn.tv 短链、分享文案或 roomId；留空则主动创建新房间并返回邀请链接'),
    key: z.string().optional().describe('可选：当前会话 key'),
    token: z.string().optional().describe('可选：当前会话令牌'),
  },
  async ({ input = '', key = '', token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/ncm/agent/room-join', {
        method: 'POST',
        body: JSON.stringify({ input: String(input || ''), key: key ? (resolveBoundKey(key) || key) : '' }),
        timeoutMs: 30000,
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `网易云一起听进房失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'ncm_room_status',
  '查询当前网易云小号登录态、「一起听」房间实时曲目、当前播放秒数、当前句前后同步歌词以及本机客户端状态（只读）。',
  {
    key: z.string().optional().describe('可选：当前会话 key'),
    token: z.string().optional().describe('可选：当前会话令牌'),
  },
  async ({ key = '', token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/ncm/agent/room-status', {
        method: 'POST',
        body: JSON.stringify({ key: key ? (resolveBoundKey(key) || key) : '' }),
        timeoutMs: 15000,
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询网易云房间状态失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'ncm_queue_control',
  '在网易云「一起听」房间内搜歌（search）、推歌入队（add）、切歌/切下一首（next）或切换播放模式（mode，仅主人私聊或桌面端可用）。',
  {
    action: z.enum(['add', 'next', 'mode', 'search']).describe('操作：search=只读搜歌核对候选版本；add=搜歌或按 songId/链接推歌进房间；next=切歌（不传 query/songId 直接切房间队列下一首，传入则立即插播切到该曲）；mode=切换播放模式'),
    query: z.string().optional().describe('action 为 search / add / next 时可选：搜歌关键词（如“夏夜晚风 伍佰”）或网易云歌曲链接'),
    songId: z.union([z.string(), z.number()]).optional().describe('action 为 add / next / search 时可选：指定网易云纯数字 songId'),
    playMode: z.string().optional().describe('action="mode" 时必填：ORDER_LOOP（兼容 LIST_LOOP）/ SINGLE_LOOP / RANDOM'),
    key: z.string().optional().describe('可选：当前会话 key'),
    token: z.string().optional().describe('可选：当前会话令牌'),
  },
  async ({ action, query = '', songId = '', playMode = '', key = '', token = '' }) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/ncm/agent/queue', {
        method: 'POST',
        body: JSON.stringify({
          action,
          query: String(query || ''),
          songId: songId !== undefined && songId !== null ? String(songId) : '',
          playMode: String(playMode || ''),
          key: key ? (resolveBoundKey(key) || key) : '',
        }),
        timeoutMs: 25000,
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `控制网易云一起听歌单失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'ncm_get_lyrics',
  '读取网易云当前播放歌曲或指定 songId 在某个播放秒数附近的逐字/LRC 歌词窗口（只读）。',
  {
    songId: z.union([z.string(), z.number()]).optional().describe('可选：网易云 songId；留空默认取当前一起听房间正在播放的歌曲'),
    positionSec: z.number().min(0).optional().describe('可选：定位秒数；留空默认取当前房间实时播放进度'),
    key: z.string().optional().describe('可选：当前会话 key'),
    token: z.string().optional().describe('可选：当前会话令牌'),
  },
  async ({ songId, positionSec, key = '', token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const payload = { key: key ? (resolveBoundKey(key) || key) : '' };
      if (songId !== undefined && songId !== null && String(songId).trim() !== '') payload.songId = String(songId).trim();
      if (positionSec !== undefined) payload.positionSec = positionSec;
      const data = await agentApi('/api/ncm/agent/lyrics', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 15000,
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取网易云歌词失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'ncm_analyze_track',
  '解析网易云歌曲（传 songId 或链接）获取完整整首/指定时长音频与歌词，或将收听后的结构化听感卡片按 Song ID 永久缓存（已缓存曲目直接返回卡片+歌词，0 音频消耗）。当返回 audioFilePath 时请调用 read_file(Path=audioFilePath) 原生收听，随后调用 action="save_card" 保存听感卡片。',
  {
    action: z.enum(['prepare', 'save_card']).optional().describe('prepare=解析歌曲/拉取缓存或整首/指定时长收听音频（默认）；save_card=保存收听后的结构化听感卡片'),
    songId: z.union([z.string(), z.number()]).optional().describe('网易云 songId（prepare 时可留空取当前房间歌曲；save_card 时必填）'),
    url: z.string().optional().describe('prepare 时可选：网易云歌曲链接或 163cn.tv 短链'),
    clipSec: z.number().int().min(0).max(1800).optional().describe('prepare 时可选：收听时长秒数（0 表示不设限收听整首，或填 15~1800 秒；不填按控制台设置）'),
    card: z.object({
      name: z.string().optional(),
      artist: z.string().optional(),
      album: z.string().optional(),
      style: z.string().optional().describe('简体中文曲风/流派，如 氛围感 Lo-Fi / 日系抒情流行 / 独立摇滚'),
      mood: z.string().optional().describe('简体中文情绪氛围，如 微凉治愈 · 深夜独处 / 温柔浪漫 / 克制遗憾'),
      vocals: z.string().optional().describe('简体中文人声唱腔、音色与情感细节（纯音乐写主奏乐器质感与层次）'),
      vocal: z.string().optional().describe('vocals 的兼容别名'),
      rhythm: z.string().optional().describe('简体中文节奏律动、鼓点变化与编曲配器走向'),
      highlight: z.string().optional().describe('简体中文副歌/高潮转折与整首歌最抓耳的记忆点（具体描述哪一段最打动人，不要只写前奏）'),
      highlights: z.string().optional().describe('highlight 的兼容别名'),
      lyricsTheme: z.string().optional().describe('简体中文歌词大意、讲述的故事或核心意境（纯音乐可写脑海中的画面与氛围意象）'),
      climaxSec: z.number().int().min(0).max(3600).optional().describe('主副歌/高潮段进入的大致秒数（整数秒，结合带 [mm:ss] 时间戳的歌词与音频填写，例如 01:18 填 78；方便以后重听时精准在高潮卡点陪听）'),
      summary: z.string().optional().describe('简体中文完整听感档案（建议 200~400 字，串联前奏入耳、主歌铺垫、人声/器乐推进、副歌高潮爆发、歌词核心情绪与尾声余韵，方便日后不重听音频也能完整回想起整首歌）'),
    }).optional().describe('action="save_card" 时传入结构化中文听感卡片（请尽量填齐 style/mood/vocals/rhythm/highlight/lyricsTheme/climaxSec/summary）'),
    key: z.string().optional().describe('可选：当前会话 key'),
    token: z.string().optional().describe('可选：当前会话令牌'),
  },
  async ({ action = 'prepare', songId, url = '', clipSec, card, key = '', token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const payload = {
        action,
        key: key ? (resolveBoundKey(key) || key) : '',
      };
      if (songId !== undefined && songId !== null && String(songId).trim() !== '') payload.songId = String(songId).trim();
      if (url) payload.url = String(url);
      if (clipSec !== undefined) payload.clipSec = clipSec;
      if (card) payload.card = card;
      const data = await agentApi('/api/ncm/agent/analyze', {
        method: 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 60000,
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
      });
      const lines = [];
      const audioPath = data?.audioFilePath || data?.audioFile || '';
      if (audioPath && !data?.cached) {
        const resolvedSongId = String(data?.songId || data?.detail?.songId || songId || '');
        const resolvedName = String(data?.detail?.name || '');
        const resolvedArtist = String(data?.detail?.artist || '');
        lines.push(`[网易云收听音轨已就绪] 请调用 read_file(Path=${JSON.stringify(audioPath)}) 原生完整收听，听完后调用 ncm_analyze_track(action="save_card", songId=${JSON.stringify(resolvedSongId)}, card={ name: ${JSON.stringify(resolvedName)}, artist: ${JSON.stringify(resolvedArtist)}, style, mood, vocals, rhythm, highlight, lyricsTheme, climaxSec, summary }) 用简体中文永久保存详细听感档案：summary 请写足 200~400 字（涵盖前奏、主歌铺垫、副歌高潮爆发、歌词意境与尾声余韵），并结合歌词时间戳准确填写 climaxSec（主高潮进入秒数），方便以后重听时无需重听音频也能完整回忆并在高潮处陪听。`);
      }
      lines.push(serializeModelData(data));
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `网易云曲目分析失败：${error?.message ?? error}` }], isError: true };
    }
  },
);


server.tool(
  'qq_group_admin',
  '执行受限 QQ 群管动作（禁言 mute / 解除禁言 unmute / 踢出群聊 kick / 修改群名片 set_card）。仅在管理员于控制台「22 项细粒度动作权限表」中显式开启对应高危开关时物理注册，服务端强制校验当前会话令牌、单群作用域以及主人/机器人自身防误伤保护。',
  {
    token: z.string().describe('当前会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['mute', 'unmute', 'kick', 'set_card']).describe('群管动作：mute=禁言，unmute=解禁，kick=踢人，set_card=改群名片'),
    targetUserId: z.union([z.string(), z.number()]).describe('目标群成员 QQ 号'),
    targetGroupId: z.union([z.string(), z.number()]).optional().describe('目标群号（群聊会话自动锁定当前群可省略；主人私聊会话必填）'),
    durationSec: z.union([z.number(), z.string()]).optional().describe('action="mute" 时禁言时长（秒或 10m/2h/1d，默认 600 秒，最大 30 天）'),
    rejectAddRequest: z.boolean().optional().describe('action="kick" 时是否同时拉黑拒绝再次加群，默认 false'),
    card: z.string().max(60).optional().describe('action="set_card" 时的新群名片（传空串清除群名片）'),
  },
  async ({ token, action, targetUserId, targetGroupId, durationSec, rejectAddRequest, card }) => {
    if (SELF_KEY && SELF_KEY.startsWith('group:')) {
      const boundGid = SELF_KEY.slice(6);
      const reqGid = targetGroupId != null ? String(targetGroupId).replace(/\D/g, '') : '';
      if (reqGid && reqGid !== boundGid) {
        return { content: [{ type: 'text', text: SELF_KEY_DENIAL }], isError: true };
      }
    } else if (RAW_SELF_KEY_ENV) {
      if (!isOwnerChatSelfKeyForMcp()) {
        return { content: [{ type: 'text', text: SELF_KEY_DENIAL }], isError: true };
      }
    }
    if (!detectDefaultGroupAdminActive()) {
      return {
        content: [{ type: 'text', text: '物理关闭拦截：群管动作权限当前处于全部锁死状态，请在控制台「22 项动作权限」开启后再使用' }],
        isError: true,
      };
    }
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/group-admin/agent/execute', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({
          groupId: targetGroupId != null ? String(targetGroupId) : '',
          targetUserId: String(targetUserId ?? ''),
          action,
          ...(durationSec !== undefined ? { durationSec } : {}),
          ...(rejectAddRequest !== undefined ? { rejectAddRequest: Boolean(rejectAddRequest) } : {}),
          ...(card !== undefined ? { card: String(card) } : {}),
        }),
        timeoutMs: 20000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `群管动作执行失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'qq_qzone',
  'QQ 空间（Qzone）说说发布、动态读取与互动单聚合工具（仅当控制台开启 QQ 空间物理热插拔总开关且动作权限矩阵放行 postQzone 时可用；严禁在公开说说中写入任何私聊隐私内容）。',
  {
    action: z.enum(['status', 'list_feeds', 'publish', 'like', 'comment', 'delete']).describe('动作：status=查看空间状态与今日配额，list_feeds=读取空间说说列表，publish=发布图文说说，like=点赞说说，comment=评论说说，delete=删除说说'),
    content: z.string().max(800).optional().describe('publish 说说正文（<=800字）或 comment 评论内容（<=240字）'),
    imagePaths: z.array(z.string().min(1).max(500)).max(9).optional().describe('可选：publish 配图本地路径列表（最多 9 张，仅限 AGY 生图工作室/会话媒体缓存白名单目录）'),
    tid: z.string().max(80).optional().describe('like / comment / delete 目标说说的 tid'),
    targetUin: z.string().max(20).optional().describe('可选：目标空间主人 QQ 号（留空默认为机器人自身空间）'),
    count: z.number().int().min(1).max(20).optional().describe('list_feeds 读取条数（1~20，默认 10）'),
    token: z.string().optional().describe('可选：当前唤醒会话令牌'),
  },
  async ({ action, content, imagePaths, tid, targetUin, count, token = '' }) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/qzone/agent/action', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({
          action,
          ...(content !== undefined ? { content } : {}),
          ...(Array.isArray(imagePaths) ? { imagePaths } : {}),
          ...(tid !== undefined ? { tid } : {}),
          ...(targetUin !== undefined ? { targetUin } : {}),
          ...(count !== undefined ? { count } : {}),
        }),
        timeoutMs: 30000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `QQ 空间操作失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'qq_check_owner_x',
  '【仅主人私聊·默认不要调用】只读翻看主人 X (Twitter) 最近几条公开推文。平时你的眼前通常已有最近推文缓存，普通闲聊严禁没事去刷、绝不要当成定时打卡任务；仅在以下两种极少情况顺手看一眼：① 他明确提到刚发了推文且眼前缓存里还没有这条新的；② 你强烈察觉他情绪突然大起大落却毫无头绪。若返回的是最近缓存说明暂无更新，直接自然聊即可。',
  {
    limit: z.number().int().min(1).max(5).optional().describe('查看条数（1~5，默认 4）'),
    token: z.string().optional().describe('当前会话令牌'),
  },
  async ({ limit = 4, token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/perception/agent/x-check', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({ limit }),
        timeoutMs: 32000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查看主人 X 推文失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'qq_read_x_tweet',
  '【主人私聊与群聊通用】当消息里出现 X / Twitter 推文链接（x.com / twitter.com / fxtwitter.com / status/...）时，只读拉取该推文的正文、作者、引用推文、高赞回复及下载至合规沙盒的配图 localImages（如有图片，紧接着调 read_file 查看图片后再自然聊）。',
  {
    url: z.string().min(8).describe('X / Twitter 推文链接'),
    includeReplies: z.boolean().optional().describe('是否附带前几条高赞回复（默认 true）'),
    token: z.string().optional().describe('当前会话令牌'),
  },
  async ({ url = '', includeReplies = true, token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/perception/agent/x-read', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({ url: String(url || '').trim(), includeReplies }),
        timeoutMs: 35000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `读取 X 推文链接失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'qq_x_watchlist_manage',
  '【仅主人私聊】管理主人想让你留意的 X 博主或话题清单（增/删/查/设为重点 focus 或普通 normal）。仅当主人明确要求添加、取消、调整或查看清单时调用；巡检由后台按作息自动进行，切勿主动打卡检查。',
  {
    action: z.enum(['list', 'add', 'remove', 'set_priority']).describe('操作类型'),
    kind: z.enum(['user', 'topic']).optional().describe('类型：user=博主用户名，topic=话题关键词'),
    target: z.string().optional().describe('目标用户名（如 elonmusk）或话题词'),
    priority: z.enum(['normal', 'focus']).optional().describe('关注等级：normal=普通留意，focus=重点留意（最终分享方式由当下心境决定）'),
    note: z.string().optional().describe('简短备注'),
    token: z.string().optional().describe('当前会话令牌'),
  },
  async ({ action = 'list', kind = 'user', target = '', priority = 'normal', note = '', token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/perception/agent/x-watchlist', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({ action, kind, target, priority, note }),
        timeoutMs: 15000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `管理 X 关注清单失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

server.tool(
  'qq_browse_x',
  '【仅主人私聊】主动只读刷 X (Twitter) 首页推荐流（mode="home"）、按关键词/话题搜索推文（mode="search", query="..."，可选 tab="top"热门或"live"最新），或查看任意指定博主主页（mode="profile", handle="..."）。纯只读零互动；返回推文列表含 url 与配图数，对某条感兴趣想看原图或评论时再调 qq_read_x_tweet(url)。',
  {
    mode: z.enum(['home', 'search', 'profile']).default('home').describe('home=刷 X 首页推荐流，search=按关键词/话题搜索，profile=查看指定博主最近推文'),
    query: z.string().max(80).optional().describe('mode="search" 时的搜索关键词或话题'),
    handle: z.string().max(64).optional().describe('mode="profile" 时的博主用户名（如 openai）'),
    tab: z.enum(['top', 'live']).optional().describe('mode="search" 时排序：top=热门综合（默认），live=最新实时'),
    limit: z.number().int().min(1).max(12).optional().describe('返回条数（1~12，默认 6）'),
    forceRefresh: z.boolean().optional().describe('是否跳过 45 秒短缓存强制重新抓取（默认 false）'),
    token: z.string().optional().describe('当前会话令牌'),
  },
  async ({ mode = 'home', query = '', handle = '', tab = 'top', limit = 6, forceRefresh = false, token = '' } = {}) => {
    try {
      const tok = String(token || '').trim();
      const data = await agentApi('/api/perception/agent/x-browse', {
        method: 'POST',
        ...(tok ? { headers: { 'x-agent-token': tok } } : {}),
        body: JSON.stringify({ mode, query, handle, tab, limit, forceRefresh }),
        timeoutMs: 38000,
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `刷 X / 搜推文失败：${error?.message ?? error}` }], isError: true };
    }
  },
);

}
