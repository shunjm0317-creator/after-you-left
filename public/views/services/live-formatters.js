(function initView_services_live_formatters(globalScope) {
  const __run = function (AYL) {
function shouldExpandLiveThinking() {
  const el = document.getElementById('liveExpandThinking');
  return el ? Boolean(el.checked) : true;
}

function shouldTranslateLiveThinking() {
  const el = document.getElementById('liveTranslateThinking');
  return el ? Boolean(el.checked) : true;
}

function stripLiveThinkingIdentifiers(text) {
  return String(text || '')
    .replace(/\bhttps?:\S+/gi, ' ')
    .replace(/\b(?:qq|wechat|bili|douyin|group|private|conv|session)[-_:]\S+/gi, ' ')
    .replace(/\b[A-Za-z0-9]*_[A-Za-z0-9_]+\b/g, ' ')
    .replace(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, ' ');
}

function looksLikeEnglishThinking(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  const prose = stripLiveThinkingIdentifiers(s);
  const proseLatinCount = (prose.match(/[A-Za-z]/g) || []).length;
  const cjkCount = (prose.match(/[\u4e00-\u9fff]/g) || []).length;
  if (proseLatinCount < 10) return false;
  const hasEnglishPhrase = /\b[A-Za-z]{2,}(?:'[A-Za-z]+)?\s+[A-Za-z]{1,}(?:'[A-Za-z]+)?\s+[A-Za-z]{2,}\b/.test(prose);
  const hasEnglishReasoningKw = /\b(?:the|and|for|with|that|this|from|user|let's|lets|should|need|will|check|reply|send|message|because|since|about|want|wants|asking|asked|thinking|response)\b/i.test(prose);
  if (hasEnglishPhrase || hasEnglishReasoningKw) return true;
  if (cjkCount >= 8 && cjkCount * 2 >= proseLatinCount) return false;
  return true;
}

const THINKING_TRANSLATE_DEBOUNCE_MS = 1400;
const thinkingTranslateTimers = new WeakMap();
let nextThinkingTranslateSeq = 0;

function updateThinkingTitleBadge(preEl, stateTag = '') {
  const details = preEl?.closest?.('details.live-block-thinking');
  const titleEl = details?.querySelector?.('.live-thinking-title');
  if (!titleEl) return;
  const isStreaming = Boolean(details?.classList?.contains('is-thinking'));
  const base = isStreaming ? '🧠 正在思考中…' : '💭 思考过程';
  titleEl.textContent = stateTag ? `${base} · ${stateTag}` : base;
}

function applyThinkingBlockDisplay(preEl, previewEl) {
  if (!preEl) return;
  const orig = preEl.dataset?.origText ?? preEl.textContent ?? '';
  const zh = preEl.dataset?.zhText ?? '';
  const useZh = shouldTranslateLiveThinking() && Boolean(zh);
  const shown = useZh ? zh : orig;
  preEl.textContent = shown;
  if (previewEl) {
    previewEl.textContent = summarizeLiveThinkingTail(shown);
  }
  updateThinkingTitleBadge(preEl, useZh ? '已中译' : '');
}

function requestThinkingBlockTranslate(preEl, previewEl, { immediate = false, retryCount = 0 } = {}) {
  if (!preEl || !shouldTranslateLiveThinking()) return;
  const orig = String(preEl.dataset?.origText ?? preEl.textContent ?? '');
  if (!looksLikeEnglishThinking(orig)) return;
  if (preEl.dataset?.zhOrigSnapshot === orig && preEl.dataset?.zhText) {
    applyThinkingBlockDisplay(preEl, previewEl);
    return;
  }
  const prevTimer = thinkingTranslateTimers.get(preEl);
  if (prevTimer) {
    clearTimeout(prevTimer);
    thinkingTranslateTimers.delete(preEl);
  }
  const run = async () => {
    thinkingTranslateTimers.delete(preEl);
    if (!shouldTranslateLiveThinking()) return;
    const latestOrig = String(preEl.dataset?.origText ?? preEl.textContent ?? '');
    if (!looksLikeEnglishThinking(latestOrig)) return;
    const seq = ++nextThinkingTranslateSeq;
    preEl.dataset.trSeq = String(seq);
    if (!preEl.dataset?.zhText) updateThinkingTitleBadge(preEl, '翻译中…');
    try {
      const r = await api('/api/live/translate', 'POST', { text: latestOrig });
      if (preEl.dataset.trSeq !== String(seq)) return;
      if (r?.ok && r.translated && r.text) {
        preEl.dataset.zhText = r.text;
        preEl.dataset.zhOrigSnapshot = latestOrig;
        applyThinkingBlockDisplay(preEl, previewEl);
      } else {
        updateThinkingTitleBadge(preEl, preEl.dataset?.zhText ? '已中译' : '');
        if (retryCount < 1) {
          const rt = setTimeout(() => {
            requestThinkingBlockTranslate(preEl, previewEl, { immediate: true, retryCount: retryCount + 1 });
          }, 1500);
          thinkingTranslateTimers.set(preEl, rt);
        }
      }
    } catch {
      if (preEl.dataset.trSeq === String(seq)) {
        updateThinkingTitleBadge(preEl, preEl.dataset?.zhText ? '已中译' : '');
        if (retryCount < 1) {
          const rt = setTimeout(() => {
            requestThinkingBlockTranslate(preEl, previewEl, { immediate: true, retryCount: retryCount + 1 });
          }, 1500);
          thinkingTranslateTimers.set(preEl, rt);
        }
      }
    }
  };
  if (immediate || (!preEl.dataset?.zhText && !preEl.dataset?.trSeq && orig.length >= 48)) {
    void run();
    return;
  }
  const timer = setTimeout(() => { void run(); }, THINKING_TRANSLATE_DEBOUNCE_MS);
  thinkingTranslateTimers.set(preEl, timer);
}

function summarizeLiveThinkingTail(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : raw;
  return last.length > 48 ? last.slice(0, 48) + '…' : last;
}

function normalizeLiveToolName(raw) {
  const s = String(raw || '')
    .trim()
    .replace(/^mcp_(?:[a-z0-9-]+_)?/, '')
    .replace(/^(?:qq-cat-runtime|after-you-left_onebot|agy-hakimipara_onebot|onebot)_/i, '')
    .replace(/^[^:]+:/, '')
    .toLowerCase();
  const tail = /(?:^|[_:])((?:qq|bili|douyin|web|desktop)_[a-z0-9_]+)$/i.exec(s);
  return tail ? tail[1].toLowerCase() : s;
}

const LIVE_TOOL_LABELS = Object.freeze({
  qq_get_recent_messages: '📖 读取群聊记录',
  qq_get_unread_messages: '📬 读取未读消息',
  qq_get_prompt: '🪪 加载角色与设定',
  qq_get_message_images: '🖼️ 查看图片',
  qq_get_message_video: '🎬 查看视频',
  qq_get_message_audio: '🎧 听取语音',
  qq_get_forward_msg: '📑 展开合并转发',
  qq_search_history: '🔎 检索历史消息',
  qq_get_history_context: '🕒 回溯上下文',
  qq_send_burst: '💬 发送回复',
  qq_send_message: '💬 发送消息',
  qq_send_group_message: '💬 发送群消息',
  qq_send_private_message: '💬 发送私聊消息',
  qq_reply: '💬 引用回复',
  qq_speak: '🔊 发送语音',
  qq_send_sticker: '🖼️ 发送表情包',
  qq_send_self_image: '📸 发送自拍图',
  qq_send_generated_image: '🎨 发送生成图',
  qq_send_web_image: '🖼️ 发送网络图',
  qq_codex_generate_image: '🎨 绘制图片',
  qq_list_stickers: '🗂️ 查看可用表情',
  qq_collect_sticker: '⭐ 收藏群友表情',
  qq_send_poke: '👉 拍一拍',
  qq_react_emoji: '✨ 回应表情',
  qq_mark_read: '✅ 标记已读',
  qq_set_wake_config: '🌙 调整潜水状态',
  qq_wait_for_messages: '👂 沉睡前观察',
  qq_social_state: '📊 查看会话状态',
  qq_memory_append: '📝 写入记忆',
  qq_memory_query: '🧠 回忆检索',
  qq_shared_memory_list: '🔗 读取共享记忆',
  qq_shared_memory_add: '🔗 写入共享记忆',
  qq_slang_query: '🗣️ 查询群黑话',
  qq_slang_submit: '📚 提交新黑话',
  qq_schedule_view: '🗓️ 查看今日日程',
  qq_schedule_adjust: '🗓️ 调整今日安排',
  qq_reminder_add: '⏰ 添加提醒',
  qq_reminder_list: '⏰ 查看提醒',
  qq_reminder_remove: '⏰ 移除提醒',
  qq_check_owner_x: '🐦 查看主人 X',
  qq_read_x_tweet: '🐦 精读 X 推文',
  qq_browse_x: '🐦 刷 X / 搜推文',
  qq_x_watchlist_manage: '🐦 管理 X 关注清单',
  web_search: '🌐 联网求真搜索',
  web_fetch: '🌐 读取网页内容',
  bili_send_dm: '📺 发送B站私信',
  bili_reply_comment: '📺 回复B站评论',
  douyin_comment_video: '🎵 评论抖音视频',
  douyin_reply_dm: '🎵 回复抖音私信',
  invoke_subagent: '🤖 调度子代理',
});

function isImageSubagentCall(toolName, rawArgs) {
  const norm = normalizeLiveToolName(toolName);
  if (norm !== 'invoke_subagent') return false;
  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  const tn = String(args?.TypeName || args?.typeName || args?.type_name || '').trim().toLowerCase();
  return tn === 'image-generator';
}

function translateLiveToolName(raw, rawArgs = null) {
  if (isImageSubagentCall(raw, rawArgs)) return '🎨 派发画图子代理';
  const norm = normalizeLiveToolName(raw);
  return LIVE_TOOL_LABELS[norm] || String(raw || 'tool');
}

const LIVE_TRIGGER_TAG_LABELS = Object.freeze({
  '管理员插话': '管理员插话',
  '后台提醒': '后台提醒',
  '定时提醒': '闹钟提醒',
  '外部通道': '外部通道',
  bili: 'B站消息',
  atmention: '被 @',
  namemention: '叫名字',
  keyword: '关键词',
  poke: '拍一拍',
  private: '私聊',
  probability: '随机接话',
  anymessage: '消息触发',
  message: '消息触发',
  proactive: '主动冒泡',
  fact_check: '事实核验',
  group_increase: '新人入群',
  alarm: '闹钟提醒',
  ncm: '网易云联动',
  replycheck: '回复检查',
  timeout: '潜水到期',
  bootstrap: '首次引导',
});

function stripLegacyLivePromptBoilerplate(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  const adminMatch = /【管理员控制台指令】\s*\n([\s\S]*?)(?:\n\n（以上为管理员|$)/.exec(s);
  if (adminMatch && adminMatch[1]?.trim()) {
    return `[管理员插话] ${adminMatch[1].trim().replace(/\s*\n+\s*/g, ' ')}`;
  }
  const notifyMatch = /【后台控制端提醒】[^\n]*\n([\s\S]*?)(?:\n\n这是后台给你的引导|$)/.exec(s);
  if (notifyMatch && notifyMatch[1]?.trim()) {
    return `[后台提醒] ${notifyMatch[1].trim().replace(/\s*\n+\s*/g, ' ')}`;
  }
  const v1Current = /【当前消息】([^\n]+)/.exec(s);
  if (v1Current && v1Current[1]?.trim()) {
    return `[message] ${v1Current[1].trim()}`;
  }
  // 若旧历史记录里包含【此刻状态】最近一条来自 xxx：yyy，优先提取该句真实消息，彻底告别截取角色卡前缀
  const statusLastMsg = /【此刻状态】[^\n]*?最近一条来自\s+([^\n；]+?)(?:（[^）]*前）)?：([^\n；]+)/.exec(s);
  if (statusLastMsg && statusLastMsg[2]?.trim()) {
    return `${statusLastMsg[1].trim()}：${statusLastMsg[2].trim()}`;
  }
  s = s
    .replace(/^【(?:群聊黑话参考|群黑话词典|黑话词典)[^】]*】[\s\S]*?(?:\n\n|$)/, '')
    .replace(/^【当前时间】[^\n]*\n*/, '')
    .replace(/^【当前角色】[^\n]*\n(?:【角色卡\s*——[\s\S]*?(?:【角色卡结束】\s*|$))?/, '')
    .replace(/^【当前角色设定】\s*\n[\s\S]*?(?:\n\n(?=【)|$)/, '')
    .replace(/^（继续保持角色「[^」]*」[^）]*）\s*/, '')
    .replace(/^(?:【跨端共享记忆[^】]*】[\s\S]*?\n\n)+/, '')
    .replace(/^(?:【你的身份】[^\n]*\n+)+/, '')
    .replace(/^(?:【会话身份与令牌】[^\n]*\n+)+/, '')
    .replace(/^(?:【目标会话】[^\n]*\n+(?:（会话身份令牌[^\n]*）\n+)?)+/, '')
    .replace(/^(?:【会话令牌】[^\n]*\n+)+/, '')
    .replace(/^(?:【前情对话接力[^】]*】[\s\S]*?\n\n)+/, '')
    .trim();
  return s;
}

function formatLivePromptPreview(raw) {
  let s = String(raw || '').trim();
  if (!s) return { badge: '', text: '' };
  s = s.replace(/^\[reserved2\]\s*/i, '');
  s = stripLegacyLivePromptBoilerplate(s) || String(raw || '').trim();

  let badge = '';
  const tagMatch = /^\[([A-Za-z_]+|管理员插话|后台提醒|定时提醒|外部通道)\]\s*/.exec(s);
  if (tagMatch) {
    const key = tagMatch[1];
    const mapped = LIVE_TRIGGER_TAG_LABELS[key] || LIVE_TRIGGER_TAG_LABELS[key.toLowerCase()];
    if (mapped) {
      badge = mapped;
      s = s.slice(tagMatch[0].length).trim();
    }
  }

  if (!badge) {
    if (/^管理员插话/.test(s) || s.includes('[管理员插话')) {
      badge = '管理员插话';
      s = s.replace(/^管理员插话[：:]\s*/, '');
    } else if (/^(?:atMention|被\s*@|直接\s*@)/i.test(s) || /@提及/.test(s)) {
      badge = '被 @';
    } else if (/^(?:fact_check|基米求真)/i.test(s) || s.includes('【唤醒 · 基米求真')) {
      badge = '事实核验';
    } else if (/^(?:proactive|主动冒泡)/i.test(s) || s.includes('【主动机会】')) {
      badge = '主动冒泡';
    } else if (/^(?:probability|随机)/i.test(s)) {
      badge = '随机接话';
    } else if (/^(?:private|私聊[：:])/i.test(s)) {
      badge = '私聊';
    } else if (/^\[?拍一拍\]?/.test(s) || /^poke\b/i.test(s)) {
      badge = '拍一拍';
    } else if (/^\[?新人入群\]?/.test(s)) {
      badge = '新人入群';
    } else if (/^(?:bootstrap|首次)/i.test(s) || s.includes('【引导唤醒】')) {
      badge = '首次引导';
    } else {
      badge = '消息触发';
    }
  }
  s = s.replace(/^(?:触发[：:]\s*)+/, '').trim();
  return { badge, text: s };
}


function extractLiveSpokenEntries(toolName, rawArgs) {
  const name = normalizeLiveToolName(toolName);
  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  if (!args || typeof args !== 'object') args = {};
  if (
    name === 'qq_send_burst'
    || name === 'qq_send_message'
    || name === 'qq_send_group_message'
    || name === 'qq_send_private_message'
    || name === 'qq_reply'
    || name === 'bili_send_dm'
    || name === 'bili_reply_comment'
    || name === 'douyin_comment_video'
    || name === 'douyin_reply_dm'
  ) {
    const out = [];
    let msgList = args.messages;
    if (typeof msgList === 'string') {
      const trimmed = msgList.trim();
      if (trimmed.startsWith('[')) {
        try { msgList = JSON.parse(trimmed); } catch {}
      }
      if (typeof msgList === 'string' && trimmed) {
        out.push(trimmed);
      }
    }
    if (Array.isArray(msgList)) {
      for (const item of msgList) {
        if (typeof item === 'string') {
          const t = item.trim();
          if (t) out.push(t);
        } else if (item && typeof item === 'object') {
          const t = String(item.text || item.message || item.content || '').trim();
          if (t) out.push(t);
        }
      }
    }
    if (!out.length) {
      const single = String(args.text || args.message || args.content || args.reply || '').trim();
      if (single) out.push(single);
    }
    const stickerTag = String(args.stickerId || '').trim();
    if (stickerTag) {
      out.push(`🖼️ 附带表情：${stickerTag}`);
    }
    return out.length ? out : ['（发送文字回复）'];
  }
  if (name === 'qq_speak') {
    const text = String(args.text || '').trim();
    return [text ? `🔊 语音：${text}` : '🔊 发送语音条'];
  }
  if (name === 'qq_send_sticker') {
    const tag = String(args.stickerId || args.id || args.keyword || args.name || args.emotion || '').trim();
    return [`🖼️ 发送表情：${tag || '表情包'}`];
  }
  if (
    name === 'qq_send_self_image'
    || name === 'qq_send_generated_image'
    || name === 'qq_send_web_image'
    || name === 'qq_codex_generate_image'
  ) {
    const desc = String(args.caption || args.text || args.prompt || args.query || args.scene || '').trim();
    return [desc ? `🎨 发送图片：${desc}` : '🎨 发送图片'];
  }
  if (name === 'qq_send_poke') {
    return ['👉 戳了戳对方'];
  }
  if (name === 'qq_react_emoji') {
    return ['✨ 贴了表情回应'];
  }
  return [];
}

function extractLiveSpokenEntry(toolName, rawArgs) {
  const entries = extractLiveSpokenEntries(toolName, rawArgs);
  return entries.length ? entries.join('\n') : null;
}


function liveFormatClock(ts) {
  const d = ts ? new Date(ts) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function liveFormatJson(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string') {
    try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
  }
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function liveSummarizeArgs(toolName, args) {
  if (args === undefined || args === null || args === '') return '';
  try {
    const s = typeof summarizeToolArgs === 'function' ? summarizeToolArgs(toolName, args) : '';
    if (s) return s.length > 90 ? s.slice(0, 90) + '…' : s;
  } catch {}
  const raw = typeof args === 'string' ? args : (() => { try { return JSON.stringify(args); } catch { return String(args); } })();
  return raw.length > 90 ? raw.slice(0, 90) + '…' : raw;
}


function formatUsageSummary(usage) {
  if (!usage || typeof usage !== 'object') return [];
  const inTok = usage.input_tokens ?? usage.inputTokens ?? usage.prompt_tokens;
  const outTok = usage.output_tokens ?? usage.outputTokens ?? usage.completion_tokens;
  const cacheTok = usage.cache_read_tokens ?? usage.cacheReadTokens;
  const thinkTok = usage.thinking_tokens ?? usage.thinkingTokens ?? usage.reasoning_tokens;
  const totalTok = usage.total_tokens ?? usage.totalTokens;
  const parts = [];
  if (Number.isFinite(Number(inTok))) parts.push(`输入 ${usageNum(inTok)}`);
  if (Number.isFinite(Number(outTok))) parts.push(`输出 ${usageNum(outTok)}`);
  if (Number.isFinite(Number(cacheTok)) && Number(cacheTok) > 0) parts.push(`缓存 ${usageNum(cacheTok)}`);
  if (Number.isFinite(Number(thinkTok)) && Number(thinkTok) > 0) parts.push(`思考 ${usageNum(thinkTok)}`);
  if (!parts.length && Number.isFinite(Number(totalTok))) parts.push(`总计 ${usageNum(totalTok)}`);
  return parts;
}

  const __pub = { thinkingTranslateTimers, shouldExpandLiveThinking, shouldTranslateLiveThinking, stripLiveThinkingIdentifiers, looksLikeEnglishThinking, updateThinkingTitleBadge, applyThinkingBlockDisplay, requestThinkingBlockTranslate, summarizeLiveThinkingTail, normalizeLiveToolName, isImageSubagentCall, translateLiveToolName, stripLegacyLivePromptBoilerplate, formatLivePromptPreview, extractLiveSpokenEntries, extractLiveSpokenEntry, liveFormatClock, liveFormatJson, liveSummarizeArgs, formatUsageSummary };

  if (AYL) {
    AYL.exportGlobal(__pub, 'services/live-formatters');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/live-formatters', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
