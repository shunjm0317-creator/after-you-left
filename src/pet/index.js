/**
 * 原生 Live2D 桌宠子系统统一装配入口 (src/pet/index.js)
 * 收拢 petManager / petSessionBridge / petTactileEngine / petScreenWatch 的初始化与互联，
 * 让主桥接 src/bridge.js 保持精简并在行数预算内。
 */
import { createPetManager } from './pet-manager.js';
import { createPetSessionBridge } from './pet-session-bridge.js';
import { createPetTactileEngine } from './pet-tactile.js';
import { createPetScreenWatch } from './pet-screen-watch.js';

export function createDesktopPetSystem({
  ROOT,
  CODE_ROOT,
  getConsoleToken = () => '',
  getCompanionState = () => null,
  getAffectionScore = () => 40,
  getAutonomyV3 = () => null,
  getNcmTogether = () => null,
  getSemanticAux = () => null,
  getPerceptionHub = () => null,
  getOwnerKey = () => '',
  getSocialV2State = () => null,
  isOwnerQqSessionKey = () => false,
  wakeOwnerSession = null,
  transientSlots = null,
  log = () => {},
} = {}) {
  const petManager = createPetManager({
    ROOT,
    CODE_ROOT,
    getConsoleToken,
    isPerceptionHubRunning: () => Boolean(getPerceptionHub?.()?.getSnapshot?.()?.pc?.running),
    log,
  });

  let petScreenWatch = null;

  const petSessionBridge = createPetSessionBridge({
    ROOT,
    petManager,
    getCompanionState,
    getOwnerKey,
    getSocialV2State,
    isOwnerQqSessionKey,
    wakeOwnerSession,
    getScreenWatch: () => petScreenWatch,
    transientSlots,
    log,
  });
  petManager.setSessionBridge?.(petSessionBridge);
  petManager.sessionBridge = petSessionBridge;

  const petTactileEngine = createPetTactileEngine({
    ROOT,
    petManager,
    petSessionBridge,
    getCompanionState,
    getAutonomyV3,
    getAffectionScore,
    getOwnerKey,
    getSocialV2State,
    wakeOwnerSession,
    getScreenWatch: () => petScreenWatch,
    log,
  });
  petManager.setTactileEngine?.(petTactileEngine);
  petManager.tactileEngine = petTactileEngine;

  petScreenWatch = createPetScreenWatch({
    ROOT,
    petManager,
    petSessionBridge,
    getCompanionState,
    getAutonomyV3,
    getNcmTogether,
    getSemanticAux,
    getPerceptionHub,
    getOwnerKey,
    getSocialV2State,
    wakeOwnerSession,
    log,
  });
  petManager.setScreenWatch?.(petScreenWatch);
  petManager.screenWatch = petScreenWatch;

  return {
    petManager,
    petSessionBridge,
    petTactileEngine,
    petScreenWatch,
  };
}
