/**
 * 控制台与桥接 HTTP 子路由统一聚合出口 (src/routes/index.js)
 *
 * Phase 4 已收口为 L6 四域 HTTP 网关（console-admin / agent-v2 / memory-and-autonomy / channels-and-companion），
 * 保留 `createBridgeRouter(ctx)` 既有调用签名并透出 `.domains` / `.classifyDomain` / `.getDomainStats`。
 */
import {
  HTTP_DOMAINS,
  classifyHttpDomain,
  createFourDomainGateway,
} from '../http/four-domain-gateway.js';

export { HTTP_DOMAINS, classifyHttpDomain, createFourDomainGateway };

/**
 * 组合四域 HTTP 网关分发器；命中任一子路由则返回 `true`，未命中返回 `false` 交由主处理器处理。
 * @param {object} ctx
 */
export function createBridgeRouter(ctx) {
  return createFourDomainGateway(ctx);
}
