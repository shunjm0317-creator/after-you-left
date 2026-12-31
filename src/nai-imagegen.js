/**
 * NovelAI (Nai2API) 生图桥接模块 (src/nai-imagegen.js)
 *
 * 从数据目录读取 nai-config.json（固定质量词、角色外貌、画师串、反向提示词与采样参数），
 * 仅允许 Bot 传入衣服（outfit）、表情（expression）、动作姿势（pose）与可选场景/光影（scene），
 * 通过 Nai2API (/api/web/jobs + /api/jobs/:id) 生成并下载图片到本地临时文件。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { proxyAwareFetch } from './system-proxy.js';

export function resolveNaiConfigPath(dataDir = '') {
  const base = dataDir
    || process.env.HAKIMIPARA_DATA_DIR
    || path.join(os.homedir(), '.gemini', 'after-you-left');
  return path.join(base, 'nai-config.json');
}

export function loadNaiConfig(dataDir = '') {
  const cfgPath = resolveNaiConfigPath(dataDir);
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!raw || raw.enabled === false) return null;
    const token = String(raw.token || '').trim();
    const baseUrl = String(raw.baseUrl || 'https://nai.sta1n.cn').trim().replace(/\/+$/, '');
    if (!token || !baseUrl) return null;
    return {
      cfgPath,
      baseUrl,
      token,
      qualityPrompt: String(raw.qualityPrompt || '').trim(),
      appearancePrompt: String(raw.appearancePrompt || '').trim(),
      negativePrompt: String(raw.negativePrompt || '').trim(),
      artistPrompt: String(raw.artistPrompt || '').trim(),
      model: String(raw.model || 'nai-diffusion-4-5-full').trim(),
      sampler: String(raw.sampler || 'k_dpmpp_2m_sde').trim(),
      steps: Number(raw.steps || 28),
      scale: Number(raw.scale ?? 6),
      cfg: Number(raw.cfg ?? 0),
      size: String(raw.size || '832x1216').trim(),
      noiseSchedule: String(raw.noiseSchedule || 'karras').trim(),
    };
  } catch {
    return null;
  }
}

export function isNaiImageGenConfigured(dataDir = '') {
  return Boolean(loadNaiConfig(dataDir));
}

function cleanTagPart(v, maxLen = 400) {
  return String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^,+|,+$/g, '')
    .trim()
    .slice(0, maxLen);
}

const ALLOWED_SIZES = new Set([
  '832x1216',
  '1216x832',
  '1024x1024',
  '768x1280',
  '1280x768',
  '896x1152',
  '1152x896',
]);

export function formatNaiFetchError(err) {
  const msg = String(err?.message || err || 'unknown error').trim();
  const cause = err?.cause;
  const causeCode = String(cause?.code || '').trim();
  const causeMsg = String(cause?.message || '').trim();
  if (!causeCode && !causeMsg) return msg;
  const detail = causeCode && causeMsg && !causeMsg.includes(causeCode)
    ? `${causeCode}: ${causeMsg}`
    : (causeCode || causeMsg);
  return msg.includes(detail) ? msg : `${msg} (${detail.slice(0, 180)})`;
}

export function isTransientNaiTransportError(err) {
  if (!err || err.status || err.name === 'AbortError') return false;
  const blob = [err.message, err.code, err.cause?.code, err.cause?.message].filter(Boolean).join(' ');
  return /fetch failed|BAD_RECORD_MAC|ERR_SSL|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|EPIPE|socket hang up|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT/i.test(blob);
}

async function fetchJson(url, options = {}, timeoutMs = 20000, { retries = 0, fetchImpl = proxyAwareFetch } = {}) {
  let lastErr = null;
  const maxAttempts = Math.max(1, 1 + (Number(retries) || 0));
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...options, signal: controller.signal });
      const text = await res.text();
      let payload = {};
      try { payload = text ? JSON.parse(text) : {}; } catch { payload = { raw: text }; }
      if (!res.ok) {
        const err = new Error(payload?.error || payload?.message || text.slice(0, 200) || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return payload;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientNaiTransportError(err)) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
        continue;
      }
      if (!err?.status) {
        const wrapped = new Error(formatNaiFetchError(err), { cause: err });
        if (err?.name) wrapped.name = err.name;
        throw wrapped;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function generateImageWithNai({
  outfit = '',
  expression = '',
  pose = '',
  scene = '',
  size = '',
  dataDir = '',
  outputDir = '',
  timeoutMs = 120_000,
  fetchImpl = proxyAwareFetch,
} = {}) {
  const cfg = loadNaiConfig(dataDir);
  if (!cfg) {
    throw new Error('NAI 生图未配置或已禁用（缺少 nai-config.json 或密钥）');
  }

  const outfitClean = cleanTagPart(outfit, 350);
  const exprClean = cleanTagPart(expression, 250);
  const poseClean = cleanTagPart(pose, 350);
  const sceneClean = cleanTagPart(scene, 350);

  const botParts = [outfitClean, exprClean, poseClean, sceneClean].filter(Boolean);
  if (botParts.length === 0) {
    throw new Error('请至少提供衣服（outfit）、表情（expression）、动作（pose）或场景（scene）中的一项');
  }

  const finalTag = [cfg.qualityPrompt, cfg.appearancePrompt, ...botParts]
    .filter(Boolean)
    .join(', ');

  const reqSize = ALLOWED_SIZES.has(String(size || '').trim()) ? String(size).trim() : cfg.size;

  const jobBody = {
    token: cfg.token,
    tag: finalTag,
    model: cfg.model,
    artist: cfg.artistPrompt,
    size: reqSize,
    steps: cfg.steps,
    scale: cfg.scale,
    cfg: cfg.cfg,
    sampler: cfg.sampler,
    negative: cfg.negativePrompt,
    nocache: '1',
    noise_schedule: cfg.noiseSchedule,
  };

  const startedAt = Date.now();
  const headers = {
    'content-type': 'application/json',
    'x-user-token': cfg.token,
  };

  const job = await fetchJson(
    `${cfg.baseUrl}/api/web/jobs`,
    { method: 'POST', headers, body: JSON.stringify(jobBody) },
    25_000,
    { retries: 1, fetchImpl },
  );

  const jobId = String(job?.id || '').trim();
  if (!jobId) {
    throw new Error(`Nai2API 未返回任务 ID: ${JSON.stringify(job).slice(0, 200)}`);
  }

  let imageUrl = '';
  const deadline = startedAt + Math.max(15_000, Number(timeoutMs) || 120_000);
  while (Date.now() < deadline) {
    let statusObj;
    try {
      statusObj = await fetchJson(
        `${cfg.baseUrl}/api/jobs/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers: { 'x-user-token': cfg.token } },
        15_000,
        { retries: 0, fetchImpl },
      );
    } catch (err) {
      if (err?.status && err.status >= 400 && err.status < 500) throw err;
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }

    if (statusObj?.status === 'done' && statusObj?.imageUrl) {
      imageUrl = String(statusObj.imageUrl);
      break;
    }
    if (statusObj?.status === 'failed') {
      throw new Error(statusObj?.error || 'NAI 生图任务失败');
    }
    await new Promise((r) => setTimeout(r, statusObj?.status === 'queued' ? 2000 : 1500));
  }

  if (!imageUrl) {
    throw new Error('NAI 生图超时，未在规定时间内完成');
  }

  const fullImageUrl = /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${cfg.baseUrl}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;

  let imgBuf;
  let ext = '.png';
  for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt += 1) {
    const imgController = new AbortController();
    const imgTimer = setTimeout(() => imgController.abort(), 30_000);
    try {
      const imgRes = await fetchImpl(fullImageUrl, {
        headers: { 'x-user-token': cfg.token },
        signal: imgController.signal,
      });
      if (!imgRes.ok) {
        const dlErr = new Error(`下载生成图片失败: HTTP ${imgRes.status}`);
        dlErr.status = imgRes.status;
        throw dlErr;
      }
      const ct = String(imgRes.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('jpeg') || ct.includes('jpg')) ext = '.jpg';
      else if (ct.includes('webp')) ext = '.webp';
      imgBuf = Buffer.from(await imgRes.arrayBuffer());
      break;
    } catch (dlErr) {
      if (dlAttempt < 3 && isTransientNaiTransportError(dlErr)) {
        await new Promise((r) => setTimeout(r, 700 * dlAttempt));
        continue;
      }
      throw dlErr?.status ? dlErr : new Error(`下载生成图片失败: ${formatNaiFetchError(dlErr)}`, { cause: dlErr });
    } finally {
      clearTimeout(imgTimer);
    }
  }

  if (!imgBuf || imgBuf.length < 1024) {
    throw new Error('下载到的图片内容为空或异常过小');
  }

  const targetDir = outputDir || path.join(os.tmpdir(), 'hakimipara-nai-out');
  fs.mkdirSync(targetDir, { recursive: true });
  const outPath = path.join(targetDir, `nai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  fs.writeFileSync(outPath, imgBuf);

  return {
    outputPath: outPath,
    bytes: imgBuf.length,
    elapsedMs: Date.now() - startedAt,
    jobId,
    size: reqSize,
  };
}
