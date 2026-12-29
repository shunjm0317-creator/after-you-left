/**
 * L1 令牌隔离与敏感文本脱敏器 (src/kernel/token-redactor.js)
 *
 * 零运行时向上依赖，位于 L1 最底层，用于彻底斩断
 * `BootstrapFsAndLockManager <-> ConfigAndTokenGuard` 底层 2 工厂循环依赖。
 */
import { SENSITIVE_RE } from '../sensitive.js';

export const TOKEN_FRAGMENT_WIDTH = 12;
const MAX_KNOWN_AGENT_TOKENS = 512;

export class ProtectedTokenSet extends Set {
  constructor() {
    super();
    this._fragments = new Set();
  }

  _rebuildFragments() {
    this._fragments.clear();
    for (const token of this) {
      const s = String(token ?? '');
      if (s.length < TOKEN_FRAGMENT_WIDTH) continue;
      for (let i = 0; i <= s.length - TOKEN_FRAGMENT_WIDTH; i += 1) {
        this._fragments.add(s.slice(i, i + TOKEN_FRAGMENT_WIDTH));
      }
    }
  }

  add(token) {
    const s = String(token ?? '');
    if (!s || super.has(s)) return this;
    super.add(s);
    if (s.length >= TOKEN_FRAGMENT_WIDTH) {
      for (let i = 0; i <= s.length - TOKEN_FRAGMENT_WIDTH; i += 1) {
        this._fragments.add(s.slice(i, i + TOKEN_FRAGMENT_WIDTH));
      }
    }
    return this;
  }

  delete(token) {
    const ok = super.delete(String(token ?? ''));
    if (ok) this._rebuildFragments();
    return ok;
  }

  clear() {
    super.clear();
    this._fragments.clear();
  }

  matches(text) {
    if (this._fragments.size === 0) return false;
    const value = String(text ?? '');
    if (value.length < TOKEN_FRAGMENT_WIDTH) return false;
    for (let i = 0; i <= value.length - TOKEN_FRAGMENT_WIDTH; i += 1) {
      if (this._fragments.has(value.slice(i, i + TOKEN_FRAGMENT_WIDTH))) return true;
    }
    return false;
  }
}

export function createTokenRedactor() {
  const KNOWN_AGENT_TOKENS = new ProtectedTokenSet();
  const CONVERSATION_TOKENS = new Map();
  const EXTRA_PROTECTED_TOKENS = new ProtectedTokenSet();

  function rememberAgentToken(key, token) {
    const tk = String(token ?? '');
    if (!tk) return;
    const prev = CONVERSATION_TOKENS.get(key);
    if (prev && prev[0] === tk) return;
    const next = prev ? [tk, prev[0]] : [tk];
    if (prev && prev[1]) KNOWN_AGENT_TOKENS.delete(prev[1]);
    CONVERSATION_TOKENS.set(key, next);
    KNOWN_AGENT_TOKENS.add(tk);
    if (KNOWN_AGENT_TOKENS.size > MAX_KNOWN_AGENT_TOKENS) {
      const live = new Set([...CONVERSATION_TOKENS.values()].map((pair) => pair[0]));
      for (const old of [...KNOWN_AGENT_TOKENS]) {
        if (KNOWN_AGENT_TOKENS.size <= MAX_KNOWN_AGENT_TOKENS) break;
        if (!live.has(old)) KNOWN_AGENT_TOKENS.delete(old);
      }
    }
  }

  function forgetAgentToken(key) {
    const prev = CONVERSATION_TOKENS.get(key);
    if (!prev) return;
    for (const tk of prev) KNOWN_AGENT_TOKENS.delete(tk);
    CONVERSATION_TOKENS.delete(key);
  }

  function rememberProtectedCredential(token) {
    const tk = String(token ?? '').trim();
    if (tk && tk.length >= TOKEN_FRAGMENT_WIDTH) EXTRA_PROTECTED_TOKENS.add(tk);
  }

  function hasKnownTokenFragment(text) {
    const value = String(text ?? '');
    if (value.length < TOKEN_FRAGMENT_WIDTH) return false;
    return KNOWN_AGENT_TOKENS.matches(value) || EXTRA_PROTECTED_TOKENS.matches(value);
  }

  function redactKnownTokensOnly(text) {
    let raw = String(text ?? '');
    for (const setRef of [KNOWN_AGENT_TOKENS, EXTRA_PROTECTED_TOKENS]) {
      for (const token of setRef) {
        if (token && raw.includes(token)) raw = raw.split(token).join('***');
      }
    }
    return hasKnownTokenFragment(raw) ? '***' : raw;
  }

  function redactSensitiveText(text) {
    let raw = String(text ?? '');
    try {
      const flags = SENSITIVE_RE.flags.includes('g') ? SENSITIVE_RE.flags : SENSITIVE_RE.flags + 'g';
      raw = raw.replace(new RegExp(SENSITIVE_RE.source, flags), '***');
    } catch {}
    for (const setRef of [KNOWN_AGENT_TOKENS, EXTRA_PROTECTED_TOKENS]) {
      for (const token of setRef) {
        if (token && raw.includes(token)) raw = raw.split(token).join('***');
      }
    }
    return hasKnownTokenFragment(raw) ? '***' : raw;
  }

  return Object.freeze({
    KNOWN_AGENT_TOKENS,
    CONVERSATION_TOKENS,
    EXTRA_PROTECTED_TOKENS,
    rememberAgentToken,
    forgetAgentToken,
    rememberProtectedCredential,
    hasKnownTokenFragment,
    redactKnownTokensOnly,
    redactSensitiveText,
  });
}
