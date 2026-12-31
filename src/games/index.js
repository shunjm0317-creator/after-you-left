/**
 * 小游戏中心子系统统一装配入口 (src/games/index.js)
 */
import { createGameAiSessionBridge } from './ai-session-bridge.js';
import { createGameManager } from './game-manager.js';
import { createGameMediaStore } from './media-store.js';

export function createGameCenterSystem({
  ROOT,
  STATE_DIR = '',
  getBoundBridgePort = () => 3120,
  getAgyModel = () => 'gemini-4-neon-medium',
  getSemanticAux = () => null,
  getRoleInfo = () => ({ name: '双子星猫', content: '' }),
  getSqliteMemory = () => null,
  getSocialV2 = () => null,
  getContactsCache = () => null,
  getNcmTogether = () => null,
  getBot = () => null,
  fetchImpl = fetch,
  getOwnerQQ = () => '',
  getPetBridge = () => null,
  recordDirectUsage = null,
  resolveSelfAvatarPath = () => '',
  sendToQQ = null,
  log = () => {},
} = {}) {
  let aiBridge = null;

  const mediaStore = createGameMediaStore({
    ROOT,
    getNcmTogether,
    getContactsCache,
    getBot,
    getOwnerQQ,
    fetchImpl,
    log,
  });

  const manager = createGameManager({
    ROOT,
    getBoundBridgePort,
    getRoleInfo,
    getContactsCache,
    getSqliteMemory,
    getOwnerQQ,
    resolveSelfAvatarPath,
    mediaStore,
    sendToQQ,
    onRoomClosed: (code) => aiBridge?.clearRoomMemory?.(code),
    onServiceStopped: () => aiBridge?.shutdownAllSessions?.(),
    log,
  });

  aiBridge = createGameAiSessionBridge({
    ROOT,
    STATE_DIR,
    getConfig: () => manager.getConfig(),
    getAgyModel,
    getSemanticAux,
    getRoleInfo,
    getSqliteMemory,
    getSocialV2,
    getOwnerQQ,
    getPetBridge,
    recordDirectUsage,
    postAgentChatToDeskPark: (code, text) => manager.postAgentChat(code, text),
    onMatchHistoryRecord: (entry) => manager.recordHistory(entry),
    log,
  });

  async function handleInternalPlayerAvatar(body = {}) {
    try {
      if (typeof body?.qq === 'string' && body.qq.trim()) {
        const av = await mediaStore.fetchQqAvatar(body.qq);
        return { ok: true, avatarUrl: av.avatarUrl };
      }
      if (body?.dataUrl || body?.base64) {
        const av = mediaStore.saveUploadedAvatar(body);
        return { ok: true, avatarUrl: av.avatarUrl };
      }
      return { ok: false, error: '请提供 QQ 号或上传图片' };
    } catch (err) {
      return { ok: false, error: err?.message || '头像处理失败' };
    }
  }

  async function handleInternalBgmControl(req = {}) {
    // 严禁唤醒或通知 aiBridge：BGM 完全独立于 AI 会话，0 额外 token 消耗
    const action = String(req?.action || 'sync').trim();
    const isHost = Boolean(req?.isHost);
    const actor = String(req?.actorName || (isHost ? '房主' : '')).trim().slice(0, 12);
    try {
      if (['import', 'select', 'enable', 'rescan'].includes(action)) {
        if (!isHost) {
          return { ok: false, bgm: mediaStore.getPublicBgmState(), error: '只有房主可以管理网易云歌单' };
        }
        if (action === 'import') {
          const imported = await mediaStore.importNcmPlaylist(req?.playlist || '');
          if (!imported.ok) {
            return { ok: false, bgm: mediaStore.getPublicBgmState(), error: imported.error || '导入歌单失败' };
          }
          const playRes = await mediaStore.controlBgm({ action: 'select', index: 0, updatedBy: actor || '房主' });
          return { ok: Boolean(playRes?.ok), bgm: playRes?.bgm || mediaStore.getPublicBgmState(), error: playRes?.error };
        }
        if (action === 'rescan') {
          mediaStore.rescanLocalBgm();
          return { ok: true, bgm: mediaStore.getPublicBgmState() };
        }
        if (action === 'enable') {
          const res = await mediaStore.controlBgm({ enabled: Boolean(req?.enabled), updatedBy: actor || '房主' });
          return { ok: Boolean(res?.ok), bgm: res?.bgm || mediaStore.getPublicBgmState(), error: res?.error };
        }
        if (action === 'select') {
          const res = await mediaStore.controlBgm({ action: 'select', index: Number(req?.index || 0), updatedBy: actor || '房主' });
          return { ok: Boolean(res?.ok), bgm: res?.bgm || mediaStore.getPublicBgmState(), error: res?.error };
        }
      }
      const res = await mediaStore.controlBgm({
        action,
        updatedBy: actor,
        fromPublic: !isHost,
      });
      return { ok: Boolean(res?.ok), bgm: res?.bgm || mediaStore.getPublicBgmState(), error: res?.error };
    } catch (err) {
      return { ok: false, bgm: mediaStore.getPublicBgmState(), error: err?.message || 'BGM 操作失败' };
    }
  }

  return {
    manager,
    aiBridge,
    mediaStore,
    getStatus: (opts = {}) => manager.getStatus({ ...opts, guardTelemetry: aiBridge.getGuardTelemetry() }),
    handleInternalAiTurn: (req) => aiBridge.handleAiTurn(req),
    handleInternalRoomEvent: (ev) => aiBridge.handleRoomEvent(ev),
    handleInternalPlayerAvatar,
    handleInternalBgmControl,
    cancelInternalAiTurn: () => aiBridge.cancelActiveTurn(),
    verifyInternalSecret: (sec) => manager.verifyInternalSecret(sec),
    setBridgePort: (p) => manager.setBridgePort(p),
    shutdown: () => manager.shutdown(),
  };
}
