/**
 * Memory V3 零单字中文分词、OOV 专名补回、同义词扩展与三层稀有度门控 (src/memory-v3/tokenizer.js)
 *
 * 融合精华：
 * - 别抛下我 v3.0：Intl.Segmenter('zh') + 0 单字入 FTS5 + >=3 字拆 2-gram + 连续单字粘合
 * - 小鲸鱼 V2.0.1：3 字 trigram + 9 组高频同义词 + 日期区间整词保护 + 虚词过滤
 * - dsh-fish-memory 1.6.9：OOV 2-4 字专名补回 + 常用词字底规则（一个词不会比它最稀有的字更稀有）+ 闲聊查询门控
 */

const zhSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
  : null;

/** 高频停用词 / 虚词 / 口语水词（绝不作为检索线索） */
export const STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '你', '他', '她', '它', '们', '这', '那', '有', '和', '与', '就',
  '都', '而', '及', '着', '把', '被', '让', '给', '从', '到', '对', '说', '会', '要', '也', '还',
  '又', '很', '太', '最', '更', '不', '没', '没有', '不是', '什么', '怎么', '为什么', '哪里', '哪个',
  '可以', '能够', '应该', '已经', '正在', '一个', '一些', '一下', '一点', '一直', '一起', '一样',
  '然后', '因为', '所以', '但是', '如果', '虽然', '或者', '还是', '就是', '只是', '其实', '反正',
  '哈哈', '哈哈哈', '哈哈哈哈', '嗯嗯', '啊啊', '哦哦', '好的', '好吧', '行吧', '没事', '没啥',
  '知道', '觉得', '感觉', '时候', '东西', '事情', '今天', '明天', '昨天', '刚才', '现在', '以前',
  '以后', '之后', '之前', '自己', '大家', '人家', '这个', '那个', '这样', '那样', '这么', '那么',
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'has', 'have', 'this', 'that', 'with', 'from', 'they', 'been', 'will', 'what', 'when',
]);

/** 极高频常用单字集（用于“词不比它最稀有的字更稀有”字底惩罚） */
const COMMON_CHARS = new Set(Array.from(
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严',
));

/** 小鲸鱼 V2.0.1 高频同义词组 */
const SYNONYM_GROUPS = [
  ['手机号', '号码', '电话', '手机号码'],
  ['名字', '称呼', '外号', '昵称', '叫法'],
  ['声音', '音色', '语音', '声线'],
  ['睡觉', '入睡', '晚安', '熬夜', '作息'],
  ['起床', '醒来', '睡醒', '刚醒'],
  ['照片', '自拍', '拍照', '生图'],
  ['生日', '纪念日', '周年'],
  ['电脑', '本机', '主机', '系统'],
  ['听歌', '音乐', '网易云', '歌单'],
  ['看剧', '追剧', '电影', '番剧', '动漫'],
];

const SYNONYM_MAP = new Map();
for (const grp of SYNONYM_GROUPS) {
  for (const w of grp) {
    SYNONYM_MAP.set(w, grp.filter((x) => x !== w));
  }
}

const CJK_RE = /^[\u4e00-\u9fff\u3400-\u4dbf]+$/;
const DATE_RANGE_RE = /\b\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?(?:[~～-]\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?\b/g;

/** 估算词的通用稀有度（0.0=极常见虚词，1.0=罕见专名/实词） */
export function commonWordRarity(token) {
  const t = String(token || '').trim().toLowerCase();
  if (!t || STOPWORDS.has(t)) return 0.05;
  if (/^[a-z0-9_.-]{3,}$/i.test(t)) return 0.92;
  if (!CJK_RE.test(t)) return 0.65;
  // 遵循「一个词不会比它最稀有的字更稀有」字底规则
  let maxCharRarity = 0.25;
  for (const ch of Array.from(t)) {
    const r = COMMON_CHARS.has(ch) ? 0.28 : 0.96;
    if (r > maxCharRarity) maxCharRarity = r;
  }
  if (t.length >= 3) return Math.min(1.0, maxCharRarity + 0.12);
  return maxCharRarity;
}

/** 是否为纯闲聊水句（避免浪费检索和强行注入无关旧事） */
const PURE_CHITCHAT_RE = /^(?:[嗯啊哦哈嘿呵哇呀哟嘛唉诶哼噢]+|好[的吧呀啊]?|行[吧啊]?|可以|收到|了解|知道了|ok|okay|666|草|笑死|确实|是的|没错|对[啊呀的]?|晚安|早安|早|拜拜|溜了|在吗|干嘛呢?|[\s~～!！?？。.,，、…]+)$/i;

export function isPureChitchat(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (s.length <= 2 && PURE_CHITCHAT_RE.test(s)) return true;
  return PURE_CHITCHAT_RE.test(s);
}

/**
 * 为索引或查询切出干净词项（严格 0 单字进入 FTS5，保留日期整词、OOV 专名、2/3-gram）。
 */
export function tokenizeForIndex(rawText, { maxTokens = 160, includeTrigrams = true } = {}) {
  const text = String(rawText ?? '').trim();
  if (!text) return [];
  const out = new Set();

  // 1. 保护日期/日期区间整体成 token
  const dateMatches = text.match(DATE_RANGE_RE) || [];
  for (const d of dateMatches) {
    out.add(d.toLowerCase());
  }

  // 2. 英文/数字/标识符 token
  const asciiMatches = text.match(/[A-Za-z][A-Za-z0-9_.-]{1,32}|\d{3,16}/g) || [];
  for (const a of asciiMatches) {
    const lw = a.toLowerCase();
    if (!STOPWORDS.has(lw)) out.add(lw);
  }

  // 3. 中文词切分 + OOV 连续单字粘合（2~4 字专名）+ >=3 字词拆 2/3-gram
  if (zhSegmenter) {
    const rawSegs = [];
    for (const seg of zhSegmenter.segment(text)) {
      if (!seg.isWordLike) {
        rawSegs.push(null); // 边界打断
        continue;
      }
      const w = seg.segment.trim();
      if (!w) continue;
      if (CJK_RE.test(w)) rawSegs.push(w);
      else rawSegs.push(null);
    }

    let singleRun = [];
    const flushSingleRun = () => {
      if (singleRun.length >= 2) {
        // 连续单字粘合为 2-gram 与 2~4 字 OOV 专名
        for (let i = 0; i < singleRun.length - 1; i += 1) {
          const bi = singleRun[i] + singleRun[i + 1];
          if (!STOPWORDS.has(bi)) out.add(bi);
        }
        if (singleRun.length >= 2 && singleRun.length <= 4) {
          const joined = singleRun.join('');
          if (!STOPWORDS.has(joined)) out.add(joined);
        }
      }
      singleRun = [];
    };

    for (const w of rawSegs) {
      if (w === null) {
        flushSingleRun();
        continue;
      }
      const chars = Array.from(w);
      if (chars.length === 1) {
        if (STOPWORDS.has(w)) {
          flushSingleRun();
        } else {
          singleRun.push(w);
        }
        continue;
      }
      flushSingleRun();
      if (!STOPWORDS.has(w)) out.add(w);
      if (chars.length >= 3) {
        for (let i = 0; i < chars.length - 1; i += 1) {
          const bi = chars[i] + chars[i + 1];
          if (!STOPWORDS.has(bi)) out.add(bi);
        }
        if (includeTrigrams && chars.length >= 4) {
          for (let i = 0; i < chars.length - 2; i += 1) {
            const tri = chars[i] + chars[i + 1] + chars[i + 2];
            if (!STOPWORDS.has(tri)) out.add(tri);
          }
        }
      }
    }
    flushSingleRun();
  } else {
    // 降级：纯连续中文 2/3-gram
    const runs = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]{2,}/g) || [];
    for (const run of runs) {
      const chars = Array.from(run);
      for (let i = 0; i < chars.length - 1; i += 1) {
        const bi = chars[i] + chars[i + 1];
        if (!STOPWORDS.has(bi)) out.add(bi);
      }
      if (includeTrigrams && chars.length >= 3) {
        for (let i = 0; i < chars.length - 2; i += 1) {
          const tri = chars[i] + chars[i + 1] + chars[i + 2];
          if (!STOPWORDS.has(tri)) out.add(tri);
        }
      }
    }
  }

  return Array.from(out).slice(0, maxTokens);
}

/** 构建用于写入 FTS5 的空格分隔词串 */
export function buildFtsTokenString(rawText, opts = {}) {
  return tokenizeForIndex(rawText, opts).join(' ');
}

/**
 * 构建用于检索的查询词项（带同义词扩展、稀有度排序、上限 16 词 + FTS5 安全 MATCH 表达式）。
 */
export function buildQueryTerms(rawQuery, { maxTerms = 16, expandSynonyms = true } = {}) {
  const base = tokenizeForIndex(rawQuery, { maxTokens: 48, includeTrigrams: true });
  const weighted = new Map();

  for (const tok of base) {
    const r = commonWordRarity(tok);
    const prev = weighted.get(tok) || 0;
    weighted.set(tok, Math.max(prev, r + (tok.length >= 3 ? 0.15 : 0)));
    if (expandSynonyms && SYNONYM_MAP.has(tok)) {
      for (const syn of SYNONYM_MAP.get(tok)) {
        if (!weighted.has(syn)) weighted.set(syn, r * 0.8);
      }
    }
  }

  // 三级退避：先取过常用词门槛 (>=0.40) 的高价值线索；不足时降级保留非停用词
  const sorted = Array.from(weighted.entries()).sort((a, b) => b[1] - a[1]);
  const strong = sorted.filter(([, score]) => score >= 0.40).map(([t]) => t);
  const picked = (strong.length >= 1 ? strong : sorted.map(([t]) => t)).slice(0, maxTerms);

  const ftsMatch = picked
    .map((t) => `"${t.replace(/"/g, '""')}"`)
    .join(' OR ');

  return {
    terms: picked,
    allTerms: base,
    ftsMatch,
    hasStrongCue: strong.length > 0,
  };
}

/** 提取中文实体与专名（用于 4 视图图谱的 entity Hub） */
export function extractEntities(rawText, { extraTags = [] } = {}) {
  const out = new Set();
  for (const tag of (Array.isArray(extraTags) ? extraTags : [])) {
    const clean = String(tag || '').trim().toLowerCase();
    if (clean.length >= 2 && !STOPWORDS.has(clean)) out.add(clean);
  }
  const tokens = tokenizeForIndex(rawText, { maxTokens: 60, includeTrigrams: true });
  for (const t of tokens) {
    if (commonWordRarity(t) >= 0.45 && t.length >= 2) {
      out.add(t);
    }
  }
  return Array.from(out).slice(0, 24);
}

/** 轻量 0-Token 本地特征哈希向量（L2 归一化 Float32Array，128 维，无外网/0费用兜底向量） */
export const LOCAL_EMBED_DIM = 128;

export function computeLocalHashEmbedding(rawText, dim = LOCAL_EMBED_DIM) {
  const vec = new Float32Array(dim);
  const tokens = tokenizeForIndex(rawText, { maxTokens: 120, includeTrigrams: true });
  if (!tokens.length) return vec;
  for (const tok of tokens) {
    const w = 0.5 + commonWordRarity(tok);
    let h1 = 2166136261 >>> 0;
    let h2 = 0x811c9dc5 ^ 0x9e3779b9;
    for (let i = 0; i < tok.length; i += 1) {
      const c = tok.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 16777619) >>> 0;
      h2 ^= (c + i * 31);
      h2 = Math.imul(h2, 2246822519) >>> 0;
    }
    const idx1 = h1 % dim;
    const sign1 = (h1 & 1) ? 1 : -1;
    const idx2 = (h2 >>> 0) % dim;
    const sign2 = (h2 & 2) ? 1 : -1;
    vec[idx1] += sign1 * w;
    vec[idx2] += sign2 * w * 0.5;
  }
  let normSq = 0;
  for (let i = 0; i < dim; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 1e-8) {
    for (let i = 0; i < dim; i += 1) vec[i] /= norm;
  }
  return vec;
}

export function float32ToBlob(vec) {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function blobToFloat32(blob) {
  if (!blob) return null;
  if (blob instanceof Float32Array) return blob;
  const u8 = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  const copy = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  return new Float32Array(copy);
}

export function cosineDot(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}
