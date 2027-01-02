(function initView_services_overview_activity(globalScope) {
  const __run = function (AYL) {
function formatObsMs(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '—';
      return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 1 : 2)}s` : `${Math.round(n)}ms`;
    }

    function formatObsUptime(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      if (h > 0) return `${h}h ${m}m ${r}s`;
      if (m > 0) return `${m}m ${r}s`;
      return `${r}s`;
    }


    const OV_PRESET_LABELS = Object.freeze({
      eco: '极简省流',
      balanced: '日常均衡',
      lively: '活跃群聊',
      full: '完整模式',
      custom: '自定义配置',
    });

    function matchesOvCustomPreset(c, customPreset) {
      if (!c || !customPreset || typeof customPreset !== 'object' || !customPreset.socialV2) return false;
      const w = c.wake || {};
      const pa = c.proactive || {};
      const stk = c.sticker || {};
      const cpV2 = customPreset.socialV2 || {};
      const cpW = cpV2.wake || {};
      const cpPa = cpV2.proactive || {};
      const cpStk = cpV2.sticker || {};
      if (Math.abs(Number(w.recommendedProbability ?? 0.05) - Number(cpW.recommendedProbability ?? 0.05)) > 0.001) return false;
      if (Number(w.maxWakePerHour ?? 12) !== Number(cpW.maxWakePerHour ?? 12)) return false;
      if ((w.preSleepWaitEnabled === true) !== (cpW.preSleepWaitEnabled === true)) return false;
      if ((pa.enabled === true) !== (cpPa.enabled === true)) return false;
      if ((pa.ownerPrivateEnabled === true) !== (cpPa.ownerPrivateEnabled === true)) return false;
      if (Math.abs(Number(stk.sendProbability ?? 1) - Number(cpStk.sendProbability ?? 1)) > 0.001) return false;
      if ((w.participationHintEnabled !== false) !== (cpW.participationHintEnabled !== false)) return false;
      if ((w.proactiveHintEnabled !== false) !== (cpW.proactiveHintEnabled !== false)) return false;
      return true;
    }

    function detectOverviewPresetLabel(c) {
      if (c && typeof c === 'object') {
        if (c.activePreset === '') {
          __ovSelectedPresetId = '';
          return '手动微调';
        }
        const saved = String(c.activePreset || '').trim();
        if (saved.startsWith('custom:')) {
          const targetId = saved.slice(7);
          const list = Array.isArray(c.customPresets) ? c.customPresets : [];
          const found = list.find((p) => p && p.id === targetId);
          if (found) {
            __ovSelectedPresetId = '';
            return found.name || '自定义预设';
          }
        }
        const explicitValid = ['eco', 'balanced', 'lively', 'full'].includes(saved)
          || (saved === 'custom' && Boolean(c.customPreset));
        if (explicitValid && OV_PRESET_LABELS[saved]) {
          __ovSelectedPresetId = saved;
          return OV_PRESET_LABELS[saved];
        }
        if (Array.isArray(c.customPresets) && c.customPresets.length > 0) {
          const hitNamed = c.customPresets.find((p) => matchesOvCustomPreset(c, p));
          if (hitNamed) return hitNamed.name || '自定义预设';
        }
      }
      if (__ovSelectedPresetId && OV_PRESET_LABELS[__ovSelectedPresetId]) {
        return OV_PRESET_LABELS[__ovSelectedPresetId];
      }
      if (!c || typeof c !== 'object') return '默认配置';
      if (matchesOvCustomPreset(c, c.customPreset)) return c.customPreset?.name || '自定义配置';
      const w = c.wake || {};
      const pa = c.proactive || {};
      const curProb = Number(w.recommendedProbability ?? 0.05);
      if (curProb <= 0.001) return '极简省流';
      if (w.preSleepWaitEnabled === true || (pa.enabled === true && curProb >= 0.075)) return '完整模式';
      if (pa.enabled === true || curProb >= 0.045) return '活跃群聊';
      return '日常均衡';
    }


    function formatOvRelativeTime(ts) {
      const n = Number(ts);
      if (!Number.isFinite(n) || n <= 0) return '';
      const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
      if (diffSec < 60) return '刚刚有消息';
      if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前有消息`;
      if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前有消息`;
      return `${Math.floor(diffSec / 86400)}天前有消息`;
    }


    function formatOvLiveClock(ts) {
      const n = Number(ts);
      if (!Number.isFinite(n) || n <= 0) return '—';
      try {
        return new Date(n).toLocaleTimeString('zh-CN', { hour12: false });
      } catch {
        return '—';
      }
    }

    function formatOvRelativeClock(ts) {
      const n = Number(ts);
      if (!Number.isFinite(n) || n <= 0) return '—';
      const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
      if (diffSec < 60) return `刚刚 · ${formatOvLiveClock(n)}`;
      if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前 · ${formatOvLiveClock(n)}`;
      return formatOvLiveClock(n);
    }

    function summarizeOvLiveSessionName(key, sessionNames) {
      const k = String(key || '').trim();
      if (k === 'slang:learner') return '黑话学习';
      const mapped = sessionNames && typeof sessionNames === 'object' ? sessionNames[k] : '';
      if (mapped) return String(mapped);
      return (k || '未知会话').replace(/^(qq|wechat):(group|private):/, '');
    }

    const OV_LIVE_TOOL_LABELS = Object.freeze({
      qq_send_message: '发送消息',
      qq_send_group_message: '发送消息',
      qq_send_private_message: '发送私聊',
      qq_reply: '引用回复',
      qq_send_burst: '分段连发',
      qq_mark_read: '标记已读',
      qq_send_sticker: '表情包',
      qq_list_stickers: '挑选表情',
      qq_get_sticker_image: '查看表情',
      qq_collect_sticker: '收藏表情',
      qq_get_unread_messages: '查看未读',
      qq_get_recent_messages: '查看消息',
      qq_get_message_detail: '查看详情',
      qq_get_message_images: '看图',
      qq_get_message_video: '看视频',
      qq_get_message_audio: '听语音',
      qq_get_forward_msg: '看转发',
      qq_speak: '发送语音',
      qq_send_poke: '拍一拍',
      qq_react_emoji: '贴表情',
      qq_memory_append: '写入记忆',
      qq_memory_query: '回忆记忆',
      qq_memory_remove: '清理记忆',
      qq_shared_memory_list: '查看共享记忆',
      qq_shared_memory_add: '写入共享记忆',
      qq_search_history: '查历史',
      qq_get_history_context: '翻聊天记录',
      qq_send_self_image: '发自拍',
      qq_send_generated_image: '生成图片',
      qq_send_web_image: '搜图发送',
      qq_codex_generate_image: '绘图',
      qq_set_wake_config: '调整潜水',
      qq_social_state: '查看群态',
      qq_get_active_members: '查看活跃群友',
      qq_get_group_members: '查看群成员',
      qq_slang_query: '查黑话',
      qq_slang_submit: '记录黑话',
      bili_read_video: '看B站视频',
      bili_search_videos: '搜B站',
      bili_reply_comment: 'B站回复',
      bili_send_dm: 'B站私信',
      douyin_open: '看抖音',
      qq_check_owner_x: '看主人 X',
      qq_read_x_tweet: '读 X 推文',
      qq_browse_x: '刷 X / 搜推文',
      qq_x_watchlist_manage: '管 X 关注',
      douyin_open_video: '刷抖音',
      douyin_observe: '看抖音画面',
      douyin_comment_video: '抖音评论',
    });

    const OV_LIVE_REPLY_TOOLS = new Set([
      'qq_send_message',
      'qq_send_group_message',
      'qq_send_private_message',
      'qq_reply',
      'qq_send_burst',
      'qq_send_sticker',
      'qq_speak',
      'qq_send_poke',
      'qq_react_emoji',
      'qq_send_self_image',
      'qq_send_generated_image',
      'qq_send_web_image',
    ]);

    function normalizeOvLiveToolName(toolName) {
      const raw = String(toolName || '').trim();
      if (!raw) return '';
      const idx = raw.lastIndexOf('__');
      return idx >= 0 ? raw.slice(idx + 2) : raw;
    }

    function translateOvLiveTool(toolName) {
      const base = normalizeOvLiveToolName(toolName);
      if (!base) return '调用工具';
      if (OV_LIVE_TOOL_LABELS[base]) return OV_LIVE_TOOL_LABELS[base];
      if (base.startsWith('bili_')) return 'B站互动';
      if (base.startsWith('douyin_')) return '刷抖音';
      if (base.includes('memory')) return '读写记忆';
      if (base.includes('history')) return '查历史';
      if (base.includes('sticker')) return '表情包';
      if (base.includes('image')) return '处理图片';
      return '调用工具';
    }

    function isOvReplyTool(toolName) {
      return OV_LIVE_REPLY_TOOLS.has(normalizeOvLiveToolName(toolName));
    }

    function cleanOvLiveSnippet(raw, maxLen = 140) {
      let text = String(raw ?? '');
      if (!text) return '';
      text = text
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/<think>[\s\S]*$/gi, ' ')
        .replace(/<cat-(?:silent|meta|thought|debug)(?:\s[^>]*)?>[\s\S]*?<\/cat-(?:silent|meta|thought|debug)>/gi, ' ')
        .replace(/<\/?cat-[a-z0-9_-]+(?:\s[^>]*)?>/gi, ' ')
        .replace(/<cat-[a-z0-9_-]+(?:\s[^>]*)?$/gi, ' ')
        .replace(/\s*\|\|\s*/g, ' ');
      text = text
        .replace(/\[CQ:image(?:,[^\]]*)?\]/gi, '[图片]')
        .replace(/\[CQ:(?:m?face|bface|sface)(?:,[^\]]*)?\]/gi, '[表情]')
        .replace(/\[CQ:record(?:,[^\]]*)?\]/gi, '[语音]')
        .replace(/\[CQ:video(?:,[^\]]*)?\]/gi, '[视频]')
        .replace(/\[CQ:at(?:,[^\]]*)?\]/gi, '@某人')
        .replace(/\[CQ:[^\]]*\]/gi, '');
      for (let i = 0; i < 3; i += 1) {
        const next = text.replace(/\{[^{}]*"[^"]+"\s*:[^{}]*\}/g, ' ');
        if (next === text) break;
        text = next;
      }
      text = text
        .replace(/[a-zA-Z0-9_]+"\s*:\s*(?:"[^"]*"|true|false|null|\d+|\[|\{)?[)\]\},\s]*/g, ' ')
        .replace(/"[^"\r\n]{1,40}"\s*:\s*(?:"[^"\r\n]*"|true|false|null|\d+)?[)\]\},\s]*/g, ' ')
        .replace(/\\[nrt]/g, ' ');
      text = text
        .replace(/```[a-zA-Z0-9_-]*/g, ' ')
        .replace(/[`*_~]+/g, '')
        .replace(/^[ \t]*[#>]+/gm, ' ');
      text = text.replace(/\s+/g, ' ').trim();
      if (!text) return '';
      if (/^[\s,\[\]{}()"':;.\-_/\\]+$/.test(text) || /[,\]\)}]{3,}/.test(text)) return '';
      const stripped = text.replace(/[\s,\[\]{}()"':;.\-_/\\0-9a-zA-Z]+/g, '');
      if (!stripped && (/":/.test(text) || /[\]\)}]+\s*$/.test(text))) return '';
      const chars = Array.from(text);
      if (chars.length <= maxLen) return text;
      return `${chars.slice(0, maxLen).join('').trim()}…`;
    }

    function extractOvToolReplyText(args) {
      let obj = args;
      if (typeof obj === 'string') {
        try { obj = JSON.parse(obj); } catch { return ''; }
      }
      if (!obj || typeof obj !== 'object') return '';
      if (typeof obj.text === 'string' && obj.text.trim()) return cleanOvLiveSnippet(obj.text);
      if (typeof obj.message === 'string' && obj.message.trim()) return cleanOvLiveSnippet(obj.message);
      if (Array.isArray(obj.messages) && obj.messages.length) {
        const first = obj.messages.find((m) => typeof m === 'string' && m.trim());
        if (first) return cleanOvLiveSnippet(first);
      }
      if (typeof obj.content === 'string' && obj.content.trim()) return cleanOvLiveSnippet(obj.content);
      return '';
    }

    function isOvDivingReceipt(text) {
      if (!text) return true;
      return /^(?:已标记已读|标记已读|已进入?潜水|选择潜水|继续潜水|保持潜水|保持沉默|不回复|本轮潜水|潜水|silent|ok|done)[。！!.\s]*$/i.test(text);
    }

    function resolveActivityCategory(it) {
      if (it.state === 'error') return 'error';
      if (it.state === 'running') return it.toolCount > 0 ? 'tool' : 'reply';
      if (it.stateLabel === '潜水') return 'silent';
      if (it.didReply || it.stateLabel === '已回复') return 'reply';
      if (it.toolCount > 0) return 'tool';
      return 'reply';
    }

    function resolveActivityTone(it) {
      if (it.state === 'error') return 'red';
      if (it.state === 'running') return it.toolCount > 0 ? 'purple' : 'blue';
      if (it.stateLabel === '潜水') return 'amber';
      if (it.stateLabel === '已回复' || it.stateLabel === '已完成') return 'green';
      if (it.toolCount > 0) return 'purple';
      return 'neutral';
    }



    function aggregateOverviewLiveTurns(r) {
      const sessionNames = r.sessionNames || {};
      const byTurn = new Map();
      const history = Array.isArray(r.history) ? r.history : [];
      for (const ev of history) {
        if (!ev || typeof ev !== 'object' || ev.type === 'model_changed') continue;
        const sessionKey = String(ev.key || ev.sessionId || '').trim();
        if (!sessionKey) continue;
        const turnKey = ev.turnId ? String(ev.turnId) : `${sessionKey}:turn`;
        let item = byTurn.get(turnKey);
        if (!item) {
          item = {
            turnKey,
            sessionKey,
            model: ev.model ? String(ev.model) : '',
            ts: Number(ev.ts) || 0,
            state: 'running',
            stateLabel: '思考中',
            didReply: false,
            toolCount: 0,
            replyPreview: '',
            replyText: '',
            displayLine: '正在思考…',
          };
          byTurn.set(turnKey, item);
        }
        if (ev.model) item.model = String(ev.model);
        const ts = Number(ev.ts) || 0;
        if (ts > item.ts) item.ts = ts;
        const type = String(ev.type || '');
        if (type === 'turn_start' || type === 'init' || type === 'thinking_delta') {
          item.state = 'running';
          item.stateLabel = '思考中';
          if (!item.replyText && !item.replyPreview) item.displayLine = '正在思考…';
        } else if (type === 'text_delta') {
          const delta = String(ev.delta ?? '');
          if (delta) {
            item.state = 'running';
            item.stateLabel = '回复中';
            item.replyText = (item.replyText + delta).slice(-180);
            const cleaned = cleanOvLiveSnippet(item.replyText);
            if (cleaned) item.replyPreview = cleaned;
            item.displayLine = cleaned || '正在组织回复…';
          }
        } else if (type === 'tool_call') {
          item.state = 'running';
          item.toolCount += 1;
          const evTool = ev.toolName || ev.tool;
          const toolLabel = translateOvLiveTool(evTool);
          item.stateLabel = toolLabel;
          if (isOvReplyTool(evTool)) {
            item.didReply = true;
            const argText = extractOvToolReplyText(ev.args);
            if (argText) item.replyPreview = argText;
          }
          item.displayLine = `正在${toolLabel}…`;
        } else if (type === 'tool_result') {
          const evTool = ev.toolName || ev.tool;
          const toolLabel = translateOvLiveTool(evTool);
          if (ev.isError) item.displayLine = `${toolLabel}出错`;
          else if (item.state === 'running') {
            item.stateLabel = '思考中';
            item.displayLine = item.replyPreview ? item.replyPreview : '正在思考…';
          }
        } else if (type === 'turn_end') {
          item.state = 'done';
          if (ev.status === 'ABORTED') {
            item.stateLabel = '已中止';
            item.displayLine = '本轮已中止';
          } else {
            const respClean = cleanOvLiveSnippet(ev.response);
            const candidate = item.replyPreview || cleanOvLiveSnippet(item.replyText) || respClean;
            if (item.didReply || (candidate && !isOvDivingReceipt(candidate))) {
              item.stateLabel = item.sessionKey === 'slang:learner' ? '已完成' : '已回复';
              item.displayLine = candidate && !isOvDivingReceipt(candidate)
                ? candidate
                : (item.sessionKey === 'slang:learner' ? '已完成黑话学习' : '已完成本轮回复');
            } else {
              item.stateLabel = item.sessionKey === 'slang:learner' ? '已完成' : '潜水';
              item.displayLine = item.sessionKey === 'slang:learner' ? '已完成黑话学习' : '本轮选择潜水';
            }
          }
        } else if (type === 'turn_error') {
          item.state = 'error';
          item.stateLabel = '出错';
          item.displayLine = cleanOvLiveSnippet(ev.error, 140) || '回合执行出错';
        } else if (type === 'turn_aborted') {
          item.state = 'error';
          item.stateLabel = '已中止';
          item.displayLine = '回合已被中止';
        }
      }
      const sessions = Array.isArray(r.status?.sessions) ? r.status.sessions : [];
      const runningKeys = new Set();
      for (const s of sessions) {
        if (!s || !s.running) continue;
        const sk = String(s.key || s.sessionId || '').trim();
        if (!sk) continue;
        runningKeys.add(sk);
        const hasTurn = Array.from(byTurn.values()).some((it) => it.sessionKey === sk && it.state === 'running');
        if (!hasTurn) {
          const toolLabel = s.currentTool ? translateOvLiveTool(s.currentTool) : '';
          byTurn.set(`status:${sk}`, {
            turnKey: `status:${sk}`,
            sessionKey: sk,
            model: s.model ? String(s.model) : '',
            ts: Number(s.updatedAt) || Date.now(),
            state: 'running',
            stateLabel: toolLabel || '思考中',
            didReply: false,
            toolCount: toolLabel ? 1 : 0,
            replyPreview: '',
            replyText: '',
            displayLine: toolLabel ? `正在${toolLabel}…` : '正在思考…',
          });
        }
      }
      for (const it of byTurn.values()) {
        if (it.state === 'running' && !runningKeys.has(it.sessionKey)) {
          it.state = 'done';
          const candidate = it.replyPreview || cleanOvLiveSnippet(it.replyText);
          if (it.didReply || (candidate && !isOvDivingReceipt(candidate))) {
            it.stateLabel = it.sessionKey === 'slang:learner' ? '已完成' : '已回复';
            it.displayLine = candidate && !isOvDivingReceipt(candidate)
              ? candidate
              : (it.sessionKey === 'slang:learner' ? '已完成黑话学习' : '已完成本轮回复');
          } else {
            it.stateLabel = it.sessionKey === 'slang:learner' ? '已完成' : '潜水';
            it.displayLine = it.sessionKey === 'slang:learner' ? '已完成黑话学习' : '本轮选择潜水';
          }
        }
      }
      const sorted = Array.from(byTurn.values()).sort((a, b) => (b.ts - a.ts));
      const activeCount = Number.isFinite(Number(r.status?.activeTurns))
        ? Number(r.status.activeTurns)
        : runningKeys.size;
      return { sorted, sessionNames, activeCount };
    }

    const __ovAvatarCache = new Map();
    const __ovAvatarInFlight = new Map();

    function parseOvAvatarSpec(sessionKey) {
      const raw = String(sessionKey || '').trim();
      const pm = /^(?:qq:)?private:(\d{5,12})$/.exec(raw);
      if (pm) return { kind: 'uid', id: pm[1], cacheKey: `u:${pm[1]}` };
      const gm = /^(?:qq:)?group:(\d{5,12})$/.exec(raw);
      if (gm) return { kind: 'gid', id: gm[1], cacheKey: `g:${gm[1]}` };
      return null;
    }

    function fetchOvAvatarDataUri(spec) {
      if (!spec) return Promise.resolve('');
      if (__ovAvatarCache.has(spec.cacheKey)) return Promise.resolve(__ovAvatarCache.get(spec.cacheKey));
      if (__ovAvatarInFlight.has(spec.cacheKey)) return __ovAvatarInFlight.get(spec.cacheKey);
      const apiFn = typeof globalScope.api === 'function' ? globalScope.api : null;
      if (!apiFn) return Promise.resolve('');
      const qs = spec.kind === 'gid'
        ? `gid=${encodeURIComponent(spec.id)}&format=json`
        : `uid=${encodeURIComponent(spec.id)}&format=json`;
      const p = apiFn(`/api/memory-v2/avatar?${qs}`)
        .then((res) => {
          const val = (res && res.ok && typeof res.dataUri === 'string' && res.dataUri.startsWith('data:image/'))
            ? res.dataUri
            : '';
          __ovAvatarCache.set(spec.cacheKey, val);
          return val;
        })
        .catch(() => {
          __ovAvatarCache.set(spec.cacheKey, '');
          return '';
        })
        .finally(() => {
          __ovAvatarInFlight.delete(spec.cacheKey);
        });
      __ovAvatarInFlight.set(spec.cacheKey, p);
      return p;
    }

    function renderOverviewActivityAvatarHtml(sessionKey, name, tone, safeEscFn) {
      const escFn = typeof safeEscFn === 'function' ? safeEscFn : (v) => String(v ?? '');
      const mono = Array.from(name || '猫').slice(0, 2).join('');
      const spec = parseOvAvatarSpec(sessionKey);
      if (!spec) {
        return `<span class="ts-act-avatar is-${tone}" aria-hidden="true">${escFn(mono)}</span>`;
      }
      const cached = __ovAvatarCache.get(spec.cacheKey);
      if (cached) {
        return `<span class="ts-act-avatar is-${tone} has-img" aria-hidden="true"><img src="${cached}" alt="" loading="lazy"></span>`;
      }
      return `<span class="ts-act-avatar is-${tone}" data-ov-av-kind="${spec.kind}" data-ov-av-id="${escFn(spec.id)}" data-ov-av-key="${escFn(spec.cacheKey)}" aria-hidden="true">${escFn(mono)}</span>`;
    }

    function hydrateOverviewActivityAvatars(containerEl) {
      if (!containerEl) return;
      const slots = containerEl.querySelectorAll('.ts-act-avatar[data-ov-av-key]');
      if (!slots.length) return;
      const byKey = new Map();
      slots.forEach((slot) => {
        const cacheKey = slot.getAttribute('data-ov-av-key') || '';
        const kind = slot.getAttribute('data-ov-av-kind') || '';
        const id = slot.getAttribute('data-ov-av-id') || '';
        if (!cacheKey || !kind || !id) return;
        if (!byKey.has(cacheKey)) byKey.set(cacheKey, { spec: { kind, id, cacheKey }, els: [] });
        byKey.get(cacheKey).els.push(slot);
      });
      byKey.forEach(({ spec, els }) => {
        void fetchOvAvatarDataUri(spec).then((dataUri) => {
          if (!dataUri) return;
          els.forEach((el) => {
            if (!el.isConnected) return;
            const img = document.createElement('img');
            img.src = dataUri;
            img.alt = '';
            img.loading = 'lazy';
            el.replaceChildren(img);
            el.classList.add('has-img');
            el.removeAttribute('data-ov-av-key');
          });
        });
      });
    }

  const __pub = { OV_PRESET_LABELS, formatObsMs, formatObsUptime, formatOvRelativeTime, matchesOvCustomPreset, detectOverviewPresetLabel, formatOvLiveClock, formatOvRelativeClock, summarizeOvLiveSessionName, normalizeOvLiveToolName, translateOvLiveTool, isOvReplyTool, cleanOvLiveSnippet, extractOvToolReplyText, isOvDivingReceipt, resolveActivityCategory, resolveActivityTone, aggregateOverviewLiveTurns, renderOverviewActivityAvatarHtml, hydrateOverviewActivityAvatars };

  if (AYL) {
    AYL.exportGlobal(__pub, 'services/overview-activity');
  } else if (globalScope) {
    Object.assign(globalScope, __pub);
  }
  return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/overview-activity', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
