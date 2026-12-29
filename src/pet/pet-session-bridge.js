/**
 * 桌宠 ↔ 唯一主人会话桥接中枢 (src/pet/pet-session-bridge.js)
 *
 * 核心契约（M2）：
 * 1. 唯一会话权威：所有桌面快聊/语音输入 100% 路由至主桥接 `qq:private:<ownerQQ>`，
 *    经由 `sendWakePromptV2(ownerKey, reason)` 单车道排队，绝不创建第二个独立会话。
 * 2. deliveryTarget 智能通道分流：
 *    - `pet_only`（桌面侧键快聊/语音、后续触碰与看屏）：拦截 OneBot 外发，仅在桌宠播语音与气泡；
 *    - `qq_and_pet`（QQ 主人私聊 / 自驱 / 一起听）：
 *      T0 入站 0ms 触发拟人看屏思考；
 *      T1 混合零延迟情绪对照（显式标签 > 本地词典 + companion-state 二维心情坐标）；
 *      T2 桌宠在线时独家接管 BreezeBlue 语音播放，QQ 侧仅留中文直译；离线无缝回退 QQ 语音。
 * 3. 可插拔 ASR 预留接口：默认直传原生 WAV 音频进唯一主人会话，未来可随时挂接本地/云端转写。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HIDDEN_EMO_TAG_RE = /(?:\[emo\s*[:=]\s*([^\]]{1,24})\]|<emo\s+(?:name|type|value)\s*=\s*["']([^"']{1,24})["']\s*\/?>)/gi;
const READING_VARIANTS = Object.freeze(['squint', 'tilt', 'glance_down', 'nod']);
const DELIVERY_TTL_MS = 180_000;
const AUDIO_TICKET_TTL_MS = 15 * 60_000;
const MAX_AUDIO_TICKETS = 48;
const INBOX_AUDIO_MAX_AGE_MS = 24 * 3600_000;

const EMO_ALIASES = Object.freeze([
  { canonical: 'shy', re: /(?:害羞|脸红|羞涩|羞耻|不好意思|捂脸|心跳|紧张|撒娇|娇羞|shy|blush|embarrass)/i },
  { canonical: 'love', re: /(?:爱心|心动|喜欢|爱你|想你|亲亲|抱抱|贴贴|宠溺|温柔|软糯|甜|love|affection|heart|sweet)/i },
  { canonical: 'excited', re: /(?:星星|兴奋|开心|高兴|期待|雀跃|元气|太棒|哇塞|棒|笑|哈哈|嘻嘻|excited|happy|joy|star)/i },
  { canonical: 'angry', re: /(?:生气|愤怒|哼|气死|不理你|烦死|讨厌|可恶|咬你|瞪|angry|mad|annoy)/i },
  { canonical: 'cry', re: /(?:哭|委屈|呜呜|难过|眼泪|泪|伤心|心疼|失落|低落|cry|sad|tears)/i },
  { canonical: 'dark', re: /(?:黑脸|黑化|冷漠|无语|阴沉|吓人|病娇|暗黑|dark|gloomy|speechless)/i },
  { canonical: 'teasing', re: /(?:调侃|坏笑|逗你|打趣|得意|挑眉|哼哼|傲娇|偷笑|teas|smirk|playful)/i },
  { canonical: 'sleepy', re: /(?:困|睡觉|晚安|打盹|哈欠|累|迷糊|懒|sleep|tired|yawn)/i },
]);

export function stripAndExtractEmotionTag(rawText) {
  const src = String(rawText ?? '');
  if (!src) return { cleanText: '', emotion: '' };
  let captured = '';
  const cleanText = src.replace(HIDDEN_EMO_TAG_RE, (_m, g1, g2) => {
    const val = String(g1 || g2 || '').trim();
    if (val && !captured) captured = val;
    return '';
  }).replace(/[ \t]+\n/g, '\n').trim();
  return { cleanText, emotion: captured };
}

export function normalizeCanonicalEmotion(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (['shy', 'love', 'excited', 'angry', 'cry', 'dark', 'teasing', 'sleepy', 'calm'].includes(s.toLowerCase())) {
    return s.toLowerCase();
  }
  for (const rule of EMO_ALIASES) {
    if (rule.re.test(s)) return rule.canonical;
  }
  return '';
}

export function resolveHybridEmotion({ explicitEmotion = '', text = '', moodState = null } = {}) {
  // 优先级 1：显式情绪标签或 qq_speak emotion/instructions 参数
  const fromExplicit = normalizeCanonicalEmotion(explicitEmotion);
  if (fromExplicit) return { emotion: fromExplicit, source: 'explicit' };

  // 优先级 2：0ms 本地文本情感词典
  const fromText = normalizeCanonicalEmotion(text);
  if (fromText) return { emotion: fromText, source: 'keyword' };

  // 优先级 3：0ms companion-state 二维心情坐标兜底
  const moodKey = String(moodState?.mood?.key || moodState?.moodKey || '').toLowerCase();
  const val = Number(moodState?.valence ?? moodState?.mood?.valence);
  const aro = Number(moodState?.arousal ?? moodState?.mood?.arousal);
  if (moodKey === 'sleepy' || (Number.isFinite(aro) && aro < 30)) return { emotion: 'sleepy', source: 'mood' };
  if (moodKey === 'ecstatic' || moodKey === 'hyper') return { emotion: 'excited', source: 'mood' };
  if (moodKey === 'annoyed') return { emotion: 'angry', source: 'mood' };
  if (moodKey === 'down') return { emotion: 'cry', source: 'mood' };
  if (moodKey === 'gloomy') return { emotion: 'dark', source: 'mood' };
  if (moodKey === 'cozy' || (Number.isFinite(val) && val >= 25)) return { emotion: 'love', source: 'mood' };
  return { emotion: 'calm', source: 'default' };
}

export function createPetSessionBridge({
  ROOT,
  petManager,
  getCompanionState = () => null,
  getOwnerKey = () => '',
  getSocialV2State = () => null,
  isOwnerQqSessionKey = () => false,
  wakeOwnerSession = null,
  getScreenWatch = () => null,
  transientSlots = null,
  log = () => {},
} = {}) {
  const inboxAudioDir = path.join(String(ROOT || ''), 'state', 'media-cache');
  const ownedAudioFiles = [];
  /** @type {Map<string, { filePath: string, mimeType: string, createdAt: number }>} */
  const audioTickets = new Map();
  /** @type {Map<string, { target: 'pet_only'|'qq_and_pet', setAt: number }>} */
  const deliveryTargets = new Map();
  let asrProvider = null;
  let lastReadingIdx = -1;

  function resolveOwnerKey() {
    try {
      return String(getOwnerKey() || '').trim();
    } catch {
      return '';
    }
  }

  function isOwnerKey(key) {
    const k = String(key || '').trim();
    if (!k) return false;
    if (isOwnerQqSessionKey(k)) return true;
    const owner = resolveOwnerKey();
    return Boolean(owner && k.toLowerCase() === owner.toLowerCase());
  }

  function getMoodSnapshot() {
    try {
      return getCompanionState()?.getState?.() || null;
    } catch {
      return null;
    }
  }

  function pruneAudioTickets(now = Date.now()) {
    for (const [id, rec] of [...audioTickets]) {
      if (now - rec.createdAt > AUDIO_TICKET_TTL_MS || !fs.existsSync(rec.filePath)) {
        audioTickets.delete(id);
      }
    }
    while (audioTickets.size > MAX_AUDIO_TICKETS) {
      const oldest = audioTickets.keys().next().value;
      if (oldest) audioTickets.delete(oldest);
      else break;
    }
  }

  function registerAudioFile(filePath, mimeType = 'audio/wav') {
    if (!filePath || !fs.existsSync(filePath)) return '';
    pruneAudioTickets();
    const token = crypto.randomBytes(12).toString('hex');
    audioTickets.set(token, {
      filePath: path.resolve(filePath),
      mimeType,
      createdAt: Date.now(),
    });
    return token;
  }

  function resolveAudioTicket(token) {
    pruneAudioTickets();
    const rec = audioTickets.get(String(token || '').trim());
    if (!rec || !fs.existsSync(rec.filePath)) return null;
    return rec;
  }

  function pruneOldInboxAudio() {
    const now = Date.now();
    while (ownedAudioFiles.length > 0 && (ownedAudioFiles.length > 24 || now - ownedAudioFiles[0].ts > INBOX_AUDIO_MAX_AGE_MS)) {
      const old = ownedAudioFiles.shift();
      try { if (old?.filePath && fs.existsSync(old.filePath)) fs.unlinkSync(old.filePath); } catch {}
    }
  }

  function setTurnDeliveryTarget(key, target) {
    const k = String(key || '').trim();
    if (!k) return;
    if (target === 'pet_only') {
      deliveryTargets.set(k, { target: 'pet_only', setAt: Date.now() });
    } else {
      deliveryTargets.delete(k);
    }
  }

  function getTurnDeliveryTarget(key) {
    const k = String(key || '').trim();
    const rec = deliveryTargets.get(k);
    if (!rec) return 'qq_and_pet';
    if (Date.now() - rec.setAt > DELIVERY_TTL_MS) {
      deliveryTargets.delete(k);
      return 'qq_and_pet';
    }
    return rec.target;
  }

  function isPetOnlyTurn(key) {
    return getTurnDeliveryTarget(key) === 'pet_only';
  }

  function shouldTakeoverOwnerVoice(key) {
    if (!isOwnerKey(key)) return false;
    if (isPetOnlyTurn(key)) return false;
    return Boolean(petManager?.isOnline?.());
  }

  function emitOwnerReading(key) {
    if (!isOwnerKey(key)) return false;
    getScreenWatch()?.noteInteractionWake?.();
    if (!petManager?.isOnline?.()) return false;
    let idx = Math.floor(Math.random() * READING_VARIANTS.length);
    if (idx === lastReadingIdx) idx = (idx + 1) % READING_VARIANTS.length;
    lastReadingIdx = idx;
    const variant = READING_VARIANTS[idx];
    petManager.broadcast('pet_reading', { variant, ts: Date.now() });
    return true;
  }

  function emitPetEmotion({ key = '', explicitEmotion = '', text = '', durationMs = 4500 } = {}) {
    if (key && !isOwnerKey(key)) return null;
    if (!petManager?.isOnline?.()) return null;
    const mood = getMoodSnapshot();
    const resolved = resolveHybridEmotion({ explicitEmotion, text, moodState: mood });
    petManager.broadcast('pet_emotion', {
      emotion: resolved.emotion,
      source: resolved.source,
      durationMs,
      ts: Date.now(),
    });
    return resolved;
  }

  function emitPetBubble({ key = '', text = '', explicitEmotion = '', source = 'qq_mirror' } = {}) {
    if (key && !isOwnerKey(key)) return null;
    const { cleanText, emotion: inlineEmo } = stripAndExtractEmotionTag(text);
    if (!cleanText) return null;
    const resolved = resolveHybridEmotion({
      explicitEmotion: explicitEmotion || inlineEmo,
      text: cleanText,
      moodState: getMoodSnapshot(),
    });
    petManager?.broadcast?.('pet_bubble', {
      text: cleanText.slice(0, 400),
      emotion: resolved.emotion,
      emotionSource: resolved.source,
      source,
      ts: Date.now(),
    });
    return { text: cleanText, emotion: resolved.emotion };
  }

  function emitPetSpeak({ key = '', wavPath = '', text = '', explicitEmotion = '', source = 'qq_takeover' } = {}) {
    if (key && !isOwnerKey(key)) return null;
    getScreenWatch()?.noteInteractionWake?.();
    const { cleanText, emotion: inlineEmo } = stripAndExtractEmotionTag(text);
    const audioToken = wavPath ? registerAudioFile(wavPath, 'audio/wav') : '';
    const resolved = resolveHybridEmotion({
      explicitEmotion: explicitEmotion || inlineEmo,
      text: cleanText,
      moodState: getMoodSnapshot(),
    });
    petManager?.broadcast?.('pet_speak', {
      audioUrl: audioToken ? `/api/pet/audio/${audioToken}` : '',
      text: cleanText.slice(0, 400),
      emotion: resolved.emotion,
      emotionSource: resolved.source,
      source,
      ts: Date.now(),
    });
    return { audioToken, text: cleanText, emotion: resolved.emotion };
  }

  function setAsrProvider(fn) {
    asrProvider = typeof fn === 'function' ? fn : null;
  }

  async function handleOwnerInput({
    text = '',
    audioBase64 = '',
    mimeType = 'audio/wav',
    durationMs = 0,
    source = 'pet_chat_bar',
  } = {}) {
    const ownerKey = resolveOwnerKey();
    if (!ownerKey) {
      return { ok: false, error: '尚未配置 ownerQQ，无法路由至唯一主人私聊会话' };
    }
    const st = getSocialV2State(ownerKey);
    if (!st) {
      return { ok: false, error: `未能获取主人会话状态: ${ownerKey}` };
    }
    if (typeof wakeOwnerSession !== 'function') {
      return { ok: false, error: '主桥接唤醒入口未就绪' };
    }

    const cleanText = String(text || '').trim().slice(0, 2000);
    const cleanAudio = String(audioBase64 || '').trim();

    if (cleanAudio) {
      pruneOldInboxAudio();
      let buf;
      try {
        buf = Buffer.from(cleanAudio, 'base64');
      } catch {
        return { ok: false, error: '无效音频数据' };
      }
      if (!buf || buf.length < 44 || buf.length > 15 * 1024 * 1024) {
        return { ok: false, error: `音频大小异常 (${buf?.length || 0} bytes)` };
      }
      fs.mkdirSync(inboxAudioDir, { recursive: true });
      const ext = /wav/i.test(mimeType) ? '.wav' : (/webm/i.test(mimeType) ? '.webm' : '.wav');
      // 文件名严格对齐 guard-hook.mjs 的 ALLOWED_NATIVE_MEDIA_FILE_RE（state/media-cache/aud_<hex>.<ext>）
      const filePath = path.join(inboxAudioDir, `aud_${crypto.randomBytes(12).toString('hex')}${ext}`);
      fs.writeFileSync(filePath, buf);
      ownedAudioFiles.push({ filePath, ts: Date.now() });

      // 预留可插拔 ASR 钩子；默认直传原生音频保留真实语气与停顿
      let transcript = '';
      if (asrProvider) {
        try {
          transcript = String((await asrProvider({ filePath, mimeType, durationMs })) || '').trim();
        } catch (err) {
          log(`[pet] 可选 ASR 失败，回退原生音频直传: ${err?.message || err}`);
        }
      }

      let voiceScreenFrame = null;
      const screenWatch = getScreenWatch();
      if (screenWatch?.captureFreshFrameForInput) {
        try {
          voiceScreenFrame = await screenWatch.captureFreshFrameForInput(2400);
        } catch {}
      }

      const voicePayload = {
        kind: 'voice',
        audioPath: filePath,
        transcript,
        durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
        source,
        ...(voiceScreenFrame?.filePath ? {
          screenFramePath: voiceScreenFrame.filePath,
          frameCapturedAt: voiceScreenFrame.ts || Date.now(),
          isCollage: Boolean(voiceScreenFrame.isCollage),
          frameCount: Number(voiceScreenFrame.frameCount) || 1,
          blackFrame: Boolean(voiceScreenFrame.blackFrame),
        } : {}),
        at: Date.now(),
      };
      if (transientSlots) {
        transientSlots.set(ownerKey, transientSlots.SLOTS.PET_PENDING_INPUT, voicePayload);
      }
      st._pendingPetInput = voicePayload;
      emitOwnerReading(ownerKey);
      void Promise.resolve(wakeOwnerSession(ownerKey, 'pet_voice')).catch((err) => {
        log(`[pet] 唤醒主人会话处理语音失败: ${err?.message || err}`);
      });
      return { ok: true, kind: 'voice', ownerKey, usedAsr: Boolean(transcript), durationMs };
    }

    if (!cleanText) {
      return { ok: false, error: '输入内容不能为空' };
    }

    const wantScreenPeek = /(?:看.{0,3}屏|看看|屏幕|画面|抖音|视频|在放什么|在看什么|在玩什么|这波|这把|这局|帮我看|帮我瞧|这个)/.test(cleanText);
    let latestFrame = null;
    const screenWatchText = getScreenWatch();
    if (wantScreenPeek && screenWatchText) {
      try {
        latestFrame = await screenWatchText.captureFreshFrameForInput?.(2200)
          || screenWatchText.getLatestCleanFrame?.()
          || null;
      } catch {}
    }
    const textPayload = {
      kind: 'text',
      text: cleanText,
      source,
      ...(latestFrame?.filePath ? {
        screenFramePath: latestFrame.filePath,
        frameCapturedAt: latestFrame.ts || Date.now(),
        isCollage: Boolean(latestFrame.isCollage),
        frameCount: Number(latestFrame.frameCount) || 1,
        blackFrame: Boolean(latestFrame.blackFrame),
      } : {}),
      at: Date.now(),
    };
    if (transientSlots) {
      transientSlots.set(ownerKey, transientSlots.SLOTS.PET_PENDING_INPUT, textPayload);
    }
    st._pendingPetInput = textPayload;
    emitOwnerReading(ownerKey);
    void Promise.resolve(wakeOwnerSession(ownerKey, 'pet_chat')).catch((err) => {
      log(`[pet] 唤醒主人会话处理快聊失败: ${err?.message || err}`);
    });
    return { ok: true, kind: 'text', ownerKey };
  }

  return {
    inboxAudioDir,
    resolveOwnerKey,
    isOwnerKey,
    setTurnDeliveryTarget,
    getTurnDeliveryTarget,
    isPetOnlyTurn,
    shouldTakeoverOwnerVoice,
    registerAudioFile,
    resolveAudioTicket,
    emitOwnerReading,
    emitPetEmotion,
    emitPetBubble,
    emitPetSpeak,
    setAsrProvider,
    handleOwnerInput,
  };
}
