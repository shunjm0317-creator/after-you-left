/**
 * Memory V3 安全文件系统、脱敏清洗、隐私扫描与 Token 估算底座 (src/memory-v3/fs-safe.js)
 *
 * 工程红线：
 * 1. Windows 原子写盘（同目录 wx + fsync + 8 次 EPERM/EACCES 退避重试，总预算 ~1.2s）；
 * 2. 跨进程文件锁（支持 .stale 过期原子抢占 + token 校验释放）；
 * 3. 思维链与密钥零落盘（剥离 <think>/<thought>/<reasoning> 含未闭合尾块，脱敏 <private> 与 API Key）；
 * 4. CJK 公平 Token 估算（消除 UTF-8 字节 3x 惩罚）；
 * 5. UTF-8 / UTF-16LE / UTF-16BE BOM 安全剥离与行尾保真。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const RETRY_DELAYS_MS = [25, 50, 75, 100, 150, 200, 250, 350];

function sleepSync(ms) {
  if (ms <= 0) return;
  try {
    const arr = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(arr, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* fallback busy wait */ }
  }
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

export function randomTokenHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

/** 剥离 UTF-8 / UTF-16LE / UTF-16BE BOM（专治 Windows PowerShell 5.1 写配置文件带 BOM） */
export function readTextSafe(filePath, fallback = '') {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const buf = fs.readFileSync(filePath);
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return buf.subarray(2).toString('utf16le');
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      const swapped = Buffer.allocUnsafe(buf.length - 2);
      for (let i = 2; i + 1 < buf.length; i += 2) {
        swapped[i - 2] = buf[i + 1];
        swapped[i - 1] = buf[i];
      }
      return swapped.toString('utf16le');
    }
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      return buf.subarray(3).toString('utf8');
    }
    return buf.toString('utf8');
  } catch {
    return fallback;
  }
}

/** Windows 安全原子写盘：同目录 wx 临时文件 + fsync + 8 次退避重命名 */
export function atomicWriteFileSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp`);
  const payload = String(content ?? '');
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o600);
    fs.writeFileSync(fd, payload, 'utf8');
    try { fs.fsyncSync(fd); } catch {}
    fs.closeSync(fd);
    fd = null;

    let lastErr = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = err?.code;
        if (code === 'EPERM' || code === 'EACCES') {
          try { if (fs.existsSync(targetPath)) fs.chmodSync(targetPath, 0o666); } catch {}
        }
        if ((code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') && attempt < RETRY_DELAYS_MS.length) {
          sleepSync(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
  }
}

/** 跨进程文件锁（支持过期 .stale 原子抢占与 token 校验释放） */
export function acquireFileLock(lockPath, ttlMs = 30_000) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const token = randomTokenHex(8);
  const payload = JSON.stringify({ pid: process.pid, token, createdAt: Date.now() });

  const tryCreate = () => {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, payload, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  };

  for (let i = 0; i < 4; i += 1) {
    try {
      tryCreate();
      return {
        token,
        release() {
          try {
            if (!fs.existsSync(lockPath)) return;
            const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
            if (cur?.token === token) fs.unlinkSync(lockPath);
          } catch {}
        },
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      let stale = false;
      try {
        const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        const age = Date.now() - (Number(cur?.createdAt) || 0);
        if (age > ttlMs) {
          stale = true;
        } else if (cur?.pid && cur.pid !== process.pid) {
          try { process.kill(cur.pid, 0); } catch { stale = true; }
        }
      } catch {
        stale = true;
      }
      if (stale) {
        const stalePath = `${lockPath}.stale.${token}`;
        try {
          fs.renameSync(lockPath, stalePath);
          try { fs.unlinkSync(stalePath); } catch {}
          continue;
        } catch {}
      }
      sleepSync(60);
    }
  }
  return null;
}

/** 物理 scope 转换为 Windows 安全目录名 */
export function scopeToSlug(scope) {
  const s = String(scope || 'owner_private').trim();
  if (!s || s === 'owner_private') return 'owner_private';
  return s
    .replace(/:/g, '__')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .slice(0, 96) || 'unknown_scope';
}

/** 规范化外部会话 key 为物理隔离 scope */
export function normalizePhysicalScope(rawScope, { ownerQq = '', ownerWechatId = '' } = {}) {
  const s = String(rawScope || '').trim();
  if (!s) return 'owner_private';
  if (s === 'owner_private' || s === 'owner' || s === 'global_self' || s === 'public_memes') return s;

  const ownerQqStr = String(ownerQq || '').trim();
  const ownerWxStr = String(ownerWechatId || '').trim();

  const privQq = /^(?:qq:)?private:(\d{4,20})$/i.exec(s);
  if (privQq) {
    if (ownerQqStr && privQq[1] === ownerQqStr) return 'owner_private';
    return `guest:qq:${privQq[1]}`;
  }
  const privWx = /^wechat:private:(.+)$/i.exec(s);
  if (privWx) {
    if (ownerWxStr && privWx[1] === ownerWxStr) return 'owner_private';
    return `guest:wechat:${privWx[1]}`;
  }
  const privPlat = /^(bili|douyin|qzone):private:(.+)$/i.exec(s);
  if (privPlat) {
    return `guest:${privPlat[1].toLowerCase()}:${privPlat[2]}`;
  }
  const grpQq = /^(?:qq:)?group:(\d{4,20})$/i.exec(s);
  if (grpQq) return `group:qq:${grpQq[1]}`;
  const grpPlat = /^group:(qq|wechat|bili|douyin):(.+)$/i.exec(s);
  if (grpPlat) return `group:${grpPlat[1].toLowerCase()}:${grpPlat[2]}`;
  const grpWx = /^wechat:group:(.+)$/i.exec(s);
  if (grpWx) return `group:wechat:${grpWx[1]}`;
  if (/^(?:guest|public_ro):/i.test(s)) return s;
  return s;
}

/**
 * 思维链与密钥零落盘清洗：
 * - 剥离 <think>/<thought>/<reasoning>/<reasoning_content>（含未闭合尾块）
 * - 替换 <private>...</private> 为 [REDACTED_PRIVATE]
 * - 脱敏 sk- / AIza / ghp_ / Bearer / brz_ / PEM 密钥
 * - 剥离 Bidi 双向控制字符（防伪造 Prompt 注入）
 */
const THINK_BLOCK_RE = /<(think|thought|reasoning|reasoning_content)\b[^>]*>[\s\S]*?<\/\1>/gi;
const THINK_UNCLOSED_RE = /<(think|thought|reasoning|reasoning_content)\b[^>]*>[\s\S]*$/gi;
const PRIVATE_BLOCK_RE = /<private\b[^>]*>[\s\S]*?<\/private>/gi;
const PRIVATE_UNCLOSED_RE = /<private\b[^>]*>[\s\S]*$/gi;
const SECRET_PATTERNS = [
  /\bsk-(?:proj-|ant-|live-)?[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{25,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bbrz_[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
];
const BIDI_CTRL_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g;

export function sanitizeForDisk(rawText) {
  let text = String(rawText ?? '');
  text = text.replace(THINK_BLOCK_RE, '');
  text = text.replace(THINK_UNCLOSED_RE, '');
  text = text.replace(PRIVATE_BLOCK_RE, '[REDACTED_PRIVATE]');
  text = text.replace(PRIVATE_UNCLOSED_RE, '[REDACTED_PRIVATE]');
  for (const re of SECRET_PATTERNS) {
    text = text.replace(re, '[REDACTED_SECRET]');
  }
  text = text.replace(BIDI_CTRL_RE, '');
  return text.trim();
}

/** 压平单行文本（防止通过换行符伪造系统区块标题） */
export function oneLine(rawText, maxChars = 400) {
  return sanitizeForDisk(rawText)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

/** 隐私与高危敏感内容自动扫描 */
export function detectPrivacyFlag(rawText) {
  const text = String(rawText ?? '');
  const reasons = [];
  let category = null;

  if (/(?:password|passwd|密码|验证码|秘钥|密钥|api[_\s-]?key|token|REDACTED_SECRET|身份证|护照号|\b\d{17}[\dXx]\b)/i.test(text)) {
    category = 'credential';
    reasons.push('命中凭据/证件敏感词');
  } else if (/(?:银行卡|卡号|支付宝|微信收款|工资|月薪|存款|欠款|转账\s*\d+|余额\s*\d+)/i.test(text)) {
    category = 'financial';
    reasons.push('命中财务敏感词');
  } else if (/(?:家庭住址|具体地址|门牌号|小区\d+栋|单元\d+室|手机号\s*1[3-9]\d{9}|\b1[3-9]\d{9}\b)/i.test(text)) {
    category = 'address';
    reasons.push('命中住址或手机号');
  } else if (/(?:REDACTED_PRIVATE|私密|别告诉别人|只跟你说|保密)/i.test(text)) {
    category = 'intimate';
    reasons.push('命中私密约定标记');
  }

  const labels = {
    credential: '凭据/证件',
    financial: '财务隐私',
    address: '住址/联系方式',
    intimate: '私密内容',
  };

  return {
    sensitive: Boolean(category),
    category,
    label: category ? labels[category] : null,
    reasons,
    auto_detected: Boolean(category),
  };
}

/** CJK 公平 Token 估算（源自 dsh-soul 3.0，消除中文 UTF-8 3x 字节惩罚） */
export function estTokens(rawText) {
  const s = String(rawText ?? '');
  if (!s) return 0;
  let cjk = 0;
  let rest = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0x3400 && code <= 0x4dbf)
      || (code >= 0x3040 && code <= 0x30ff)
      || (code >= 0xf900 && code <= 0xfaff)
    ) {
      cjk += 1;
    } else {
      rest += 1;
    }
  }
  const asciiWords = (s.match(/[A-Za-z0-9_]+/g) || []).length;
  const nonWordRest = Math.max(0, rest - asciiWords * 4);
  return Math.max(1, Math.ceil(cjk * 1.15 + asciiWords * 1.3 + nonWordRest * 0.35));
}

export function toBeijingDateParts(tsMs = Date.now()) {
  const d = new Date(Number(tsMs) + 8 * 3600_000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return {
    yyyy,
    mm,
    dd,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayOfWeek: d.getUTCDay(),
    dateStr: `${yyyy}-${mm}-${dd}`,
    monthStr: `${yyyy}-${mm}`,
    timeStr: `${hh}:${mi}`,
    fullStr: `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`,
  };
}

/** 按完整句/分句边界优雅截断，杜绝半截断词或半截人名 */
export function clipAtSentenceBoundary(rawText, maxLen = 200) {
  const s = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  const hard = Math.max(12, Number(maxLen) || 200);
  const head = s.slice(0, hard);
  // 优先找强句末标点（保留该标点，形成完整句）
  const minStrong = Math.floor(hard * 0.45);
  for (let i = head.length - 1; i >= minStrong; i -= 1) {
    if ('。！？!?;；'.includes(head[i])) {
      return head.slice(0, i + 1).trim();
    }
  }
  // 其次找分句/空格边界
  const minSoft = Math.floor(hard * 0.55);
  for (let i = head.length - 1; i >= minSoft; i -= 1) {
    if ('，,、 '.includes(head[i])) {
      const cut = head.slice(0, i).replace(/[，,、\s]+$/, '').trim();
      if (cut.length >= minSoft * 0.7) return `${cut}…`;
    }
  }
  return `${head.slice(0, hard - 1).trim()}…`;
}

/**
 * 群聊软沙箱安全判定（双红线拦截）：
 * 1. 硬隐私红线：账号/密码/Token/手机号/身份证/住址/财务信息；
 * 2. 亲密称呼与私密互动红线：老公/老婆/爸爸/调情/撒娇/表白/真名/暗号等绝不外泄进群聊或空间。
 */
const SOFT_SANDBOX_INTIMATE_RE = /(?:老公|老婆|爸爸|妈咪|亲亲|抱抱|么么|撒娇|调情|挑逗|勾引|表白|暧昧|我爱你|爱死你|叫老公|叫爸爸|私密|暗号|短裙|罩杯|身材|内衣|睡衣|脱衣|上床|开房|全名|真实姓名|真名)/i;

export function isSafeForGroupSoftSandbox(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return false;
  if (detectPrivacyFlag(text).sensitive) return false;
  if (SOFT_SANDBOX_INTIMATE_RE.test(text)) return false;
  return true;
}

/** 将记忆文本中遗留的默认自称「哈基米」动态对齐为当前激活角色名（精准跳过第三方群友/其他 bot 昵称） */
export function alignSelfRoleName(rawText, roleName = '') {
  const text = String(rawText ?? '');
  const cleanRole = String(roleName || '').trim();
  if (!text || !cleanRole || cleanRole === '哈基米' || !text.includes('哈基米')) return text;
  return text.replace(/(?<!的)哈基米(?!\s*[（(]\s*(?:bot|概率bot)|爱吃鱼|控制台|桥接|插件)/gi, cleanRole);
}

/** 返回北京时间的 ISO 周编号，如 2026-W51 */
export function toBeijingIsoWeek(tsMs = Date.now()) {
  const d = new Date(Number(tsMs) + 8 * 3600_000);
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}
