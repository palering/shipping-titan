/**
 * Worker 主循环的步进逻辑（与环境无关，便于单元测试）。
 */
import type { SimCore } from '@/simulation/core';

/** 每个真实步进推进的游戏分钟（1 倍速）。1x 为慢节奏（1 游戏天 ≈ 9 秒），经营操作主力档位为 2x/4x */
export const MIN_PER_STEP = 8;
/** 真实步长（毫秒） */
export const STEP_MS = 50;

/**
 * 推进一个真实步长。
 *
 * 返回 true 表示本步发生了必须立即同步到 UI 的状态跃迁
 * （典型情形：阻断事件触发自动暂停）。调用方应据此强制发送快照——
 * 否则暂停之后循环不再推进游戏时间，普通快照又被节流，
 * UI 将永远收不到「已暂停 + 阻断事件」的状态，表现为假死。
 */
export function advanceOnce(core: SimCore): boolean {
  if (core.state.paused) return false;
  core.tick(MIN_PER_STEP * core.state.speed);
  return core.state.paused;
}
