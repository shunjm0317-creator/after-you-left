/**
 * 跨层纯文本与名称清洗共享基础库 (src/shared/text-utils.js)
 *
 * L0 Shared Primitives：零业务状态、零磁盘 I/O、零向上依赖。
 */

function readProtoVarint(buf, offset) {
  let val = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift < 28) {
    const b = buf[pos++];
    val |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { val, next: pos };
    shift += 7;
  }
  return null;
}

function extractNtqqProtobufCardName(buf) {
  const candidates = buf[0] === 0x0a ? [1, 0] : [0];
  for (const start of candidates) {
    const outer = readProtoVarint(buf, start);
    if (!outer || outer.val <= 0 || outer.next >= buf.length) continue;
    if (buf[outer.next] !== 0x12) continue;
    const inner = readProtoVarint(buf, outer.next + 1);
    if (!inner || inner.val <= 0) continue;
    const end = inner.next + inner.val;
    if (end > buf.length || outer.next + outer.val < end) continue;
    const decoded = buf.subarray(inner.next, end).toString('utf8');
    if (decoded && !decoded.includes('\uFFFD')) return decoded;
  }
  return '';
}

/** 清洗 QQ/微信昵称中的 NTQQ Protobuf 残片、不可见控制字符并截断长度 */
export function sanitizeDisplayName(raw = '', maxLen = 40) {
  let str = String(raw ?? '');
  if (/[\u0000-\u001F]/.test(str)) {
    const extracted = extractNtqqProtobufCardName(Buffer.from(str, 'utf8'));
    if (extracted) str = extracted;
  }
  return str
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFFD]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** 纯正则判定一段群聊/消息文本是否在直接向 AI 提问、点名或催回复 */
export function isDirectedAtAi(textContent) {
  const lower = String(textContent ?? '').toLowerCase();
  const aiMention = /gemini|claude|chatgpt|gpt|哈基米|小猫|猫猫|\bai\b|人工智障|机器人|模型/.test(lower);
  const challenge = /强|弱|行不行|能不能|会不会|是不是|一半|水平|垃圾|废物|白嫖|菜|不如|厉害|赢|输|比.*强|比.*弱/.test(lower);
  const question = /[?？吗呢吧]|怎么|为什么|哪|谁/.test(lower);
  if (aiMention && (question || challenge)) return true;
  if (/(你|您).{0,10}(吗|呢|？|\?|怎么|是不是|能不能|行不行|有没有|有|没有|比|不如|强|弱|一半|厉害|垃圾|菜|赢|输)/.test(lower)) return true;
  if (/^(你|您)(是不是|行不行|能不能|会不会|觉得|有|没有)/.test(lower)) return true;
  if (/(你|您)是[^？?。！!]{0,14}(还是|或者|吗|么|？|\?)/.test(lower)) return true;
  if (/怎么不说话|人呢|回我|说话啊|理我|别装死|在不在|装死|说话/.test(lower)) return true;
  return false;
}
