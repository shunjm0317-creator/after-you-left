/**
 * L1 显式服务端口容器 (src/kernel/service-container.js)
 *
 * 替代 globalThis.__AYL_PET_* 隐式单例与 250 键扁平 ctx 透传：
 * - 按显式端口名注册和解析服务
 * - 默认禁止未声明覆盖，避免隐式变量踩踏
 */

export function createServiceContainer() {
  const services = new Map();

  function register(name, instance, { allowOverride = false } = {}) {
    const key = String(name || '').trim();
    if (!key) throw new TypeError('ServiceContainer.register requires a non-empty name');
    if (services.has(key) && !allowOverride) {
      throw new Error(`Service already registered: ${key}`);
    }
    services.set(key, instance);
    return instance;
  }

  function get(name) {
    const key = String(name || '').trim();
    if (!services.has(key)) {
      throw new Error(`Service not found: ${key}`);
    }
    return services.get(key);
  }

  function optional(name, fallback = null) {
    const key = String(name || '').trim();
    return services.has(key) ? services.get(key) : fallback;
  }

  function has(name) {
    return services.has(String(name || '').trim());
  }

  function list() {
    return [...services.keys()];
  }

  return Object.freeze({
    register,
    get,
    optional,
    has,
    list,
  });
}
