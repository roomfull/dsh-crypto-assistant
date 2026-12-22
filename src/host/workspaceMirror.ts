import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Store } from './store'
import type { Dict } from '../shared/model'

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function safeSegment(s: string): string {
  return String(s || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80)
}

function safeJsonParse(raw: unknown, fallback: Dict = {}): Dict {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Dict
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {}
  }
  return fallback
}

export function sanitizeAccountKey(accountKey: string): string {
  if (!accountKey || accountKey.startsWith('paper:')) return 'paper'
  return 'live:' + sha256Hex(accountKey).slice(0, 8)
}

export function formatPlanRowForMirror(r: any): Dict {
  return {
    planId: String(r.planId ?? r.plan_id ?? ''),
    env: (r.env ?? 'paper') === 'live' ? 'live' : 'paper',
    accountKey: sanitizeAccountKey(String(r.accountKey ?? r.account_key ?? '')),
    sessionId: String(r.sessionId ?? r.session_id ?? ''),
    symbol: String(r.symbol ?? ''),
    side: (r.side ?? 'LONG') === 'SHORT' ? 'SHORT' : 'LONG',
    leverage: Number(r.leverage ?? 1),
    hedgeMode: Boolean(r.hedgeMode ?? r.hedge_mode),
    status: String(r.status ?? ''),
    entryType: (r.entryType ?? r.entry_type) === 'MARKET' ? 'MARKET' : 'LIMIT',
    entryPrice: (r.entryPrice ?? r.entry_price) != null ? Number(r.entryPrice ?? r.entry_price) : null,
    targetQty: String(r.targetQty ?? r.target_qty ?? '0'),
    filledQty: String(r.filledQty ?? r.filled_qty ?? '0'),
    closedQty: String(r.closedQty ?? r.closed_qty ?? '0'),
    avgEntryPrice: Number(r.avgEntryPrice ?? r.avg_entry_price ?? 0),
    avgExitPrice: Number(r.avgExitPrice ?? r.avg_exit_price ?? 0),
    stopLossPrice: Number(r.stopLossPrice ?? r.stop_loss_price ?? 0),
    takeProfitPrice: (r.takeProfitPrice ?? r.take_profit_price) != null ? Number(r.takeProfitPrice ?? r.take_profit_price) : null,
    entryClientId: String(r.entryClientId ?? r.entry_client_id ?? ''),
    entryOrderId: String(r.entryOrderId ?? r.entry_order_id ?? ''),
    slClientId: String(r.slClientId ?? r.sl_client_id ?? ''),
    slOrderId: String(r.slOrderId ?? r.sl_order_id ?? ''),
    slCoveredQty: String(r.slCoveredQty ?? r.sl_covered_qty ?? '0'),
    tpClientId: String(r.tpClientId ?? r.tp_client_id ?? ''),
    tpOrderId: String(r.tpOrderId ?? r.tp_order_id ?? ''),
    tpCoveredQty: String(r.tpCoveredQty ?? r.tp_covered_qty ?? '0'),
    closeClientId: String(r.closeClientId ?? r.close_client_id ?? ''),
    closeOrderId: String(r.closeOrderId ?? r.close_order_id ?? ''),
    unfilledTimeoutSec: Number(r.unfilledTimeoutSec ?? r.unfilled_timeout_sec ?? 1800),
    expiresAt: (r.expiresAt ?? r.expires_at) != null ? Number(r.expiresAt ?? r.expires_at) : null,
    wakeOnFill: Boolean(r.wakeOnFill ?? r.wake_on_fill ?? true),
    strategyId: String(r.strategyId ?? r.strategy_id ?? ''),
    strategyVersion: String(r.strategyVersion ?? r.strategy_version ?? ''),
    strategyHash: String(r.strategyHash ?? r.strategy_hash ?? ''),
    memoryHash: String(r.memoryHash ?? r.memory_hash ?? ''),
    modelId: String(r.modelId ?? r.model_id ?? ''),
    thesis: String(r.thesis ?? ''),
    marketSnapshot: safeJsonParse(r.marketSnapshot ?? r.market_snapshot),
    realizedPnl: Number(r.realizedPnl ?? r.realized_pnl ?? 0),
    feeUsdt: Number(r.feeUsdt ?? r.fee_usdt ?? 0),
    mfeUsdt: Number(r.mfeUsdt ?? r.mfe_usdt ?? 0),
    maeUsdt: Number(r.maeUsdt ?? r.mae_usdt ?? 0),
    closeReason: String(r.closeReason ?? r.close_reason ?? ''),
    closedDay: String(r.closedDay ?? r.closed_day ?? ''),
    closedAt: (r.closedAt ?? r.closed_at) != null ? Number(r.closedAt ?? r.closed_at) : null,
    lastError: String(r.lastError ?? r.last_error ?? ''),
    ...(() => {
      const ep = safeJsonParse(r.execPolicy ?? r.exec_policy)
      return Object.keys(ep).length > 0 ? { execPolicy: ep } : {}
    })(),
    ...(() => {
      const tm = safeJsonParse(r.tcaMetrics ?? r.tca_metrics)
      return Object.keys(tm).length > 0 ? { tcaMetrics: tm } : {}
    })(),
    createdAt: Number(r.createdAt ?? r.created_at ?? 0),
    updatedAt: Number(r.updatedAt ?? r.updated_at ?? 0),
  }
}

export function formatDecisionRowForMirror(r: any): Dict {
  return {
    seq: Number(r.seq ?? 0),
    env: (r.env ?? 'paper') === 'live' ? 'live' : 'paper',
    accountKey: sanitizeAccountKey(String(r.accountKey ?? r.account_key ?? '')),
    sessionId: String(r.sessionId ?? r.session_id ?? ''),
    symbol: String(r.symbol ?? ''),
    decision: String(r.decision ?? ''),
    strategyId: String(r.strategyId ?? r.strategy_id ?? ''),
    strategyVersion: String(r.strategyVersion ?? r.strategy_version ?? ''),
    strategyHash: String(r.strategyHash ?? r.strategy_hash ?? ''),
    memoryHash: String(r.memoryHash ?? r.memory_hash ?? ''),
    modelId: String(r.modelId ?? r.model_id ?? ''),
    reason: String(r.reason ?? ''),
    planId: String(r.planId ?? r.plan_id ?? ''),
    marketSnapshot: safeJsonParse(r.marketSnapshot ?? r.market_snapshot),
    ts: Number(r.ts ?? 0),
  }
}

export function formatExperimentRowForMirror(r: any): Dict {
  return {
    seq: Number(r.seq ?? 0),
    strategyId: String(r.strategyId ?? r.strategy_id ?? ''),
    baseVersion: String(r.baseVersion ?? r.base_version ?? ''),
    candidateVersion: String(r.candidateVersion ?? r.candidate_version ?? ''),
    strategyHash: String(r.strategyHash ?? r.strategy_hash ?? ''),
    memoryHash: String(r.memoryHash ?? r.memory_hash ?? ''),
    hypothesis: String(r.hypothesis ?? ''),
    inSampleMetrics: safeJsonParse(r.inSampleMetrics ?? r.in_sample_metrics),
    outOfSampleMetrics: safeJsonParse(r.outOfSampleMetrics ?? r.out_of_sample_metrics),
    paperMetrics: safeJsonParse(r.paperMetrics ?? r.paper_metrics),
    verdict: String(r.verdict ?? ''),
    notes: String(r.notes ?? ''),
    modelId: String(r.modelId ?? r.model_id ?? ''),
    ts: Number(r.ts ?? 0),
  }
}

export function formatWakeupRowForMirror(r: any): Dict {
  return {
    id: String(r.id ?? ''),
    messageId: String(r.messageId ?? r.message_id ?? ''),
    env: (r.env ?? 'paper') === 'live' ? 'live' : 'paper',
    priority: String(r.priority ?? 'SIGNAL'),
    summary: String(r.summary ?? ''),
    status: String(r.status ?? 'pending'),
    createdAt: Number(r.createdAt ?? r.created_at ?? 0),
    deliveredAt: (r.deliveredAt ?? r.delivered_at) != null ? Number(r.deliveredAt ?? r.delivered_at) : null,
  }
}

export class WorkspaceMirror {
  private lastPolicySig = ''
  private lastPolicyConfigUpdatedAt = 0

  constructor(
    private readonly store: Store,
    private readonly getWorkspacePath: () => string,
  ) {}

  /**
   * Atomically mirrors sanitized runtime whitelist & execution mode into `<workspacePath>/intel/.runtime_policy.json`
   * so Global Strategist (`cognition/bridge.py previous` / `publish`) can avoid assigning `PRIMARY` to excluded symbols.
   * Never writes UID, balances, positions, or credentials; skips unbound workspaces or directories without `intel/`.
   */
  syncRuntimePolicy(
    cfg: { mode: string; paused: boolean; symbolWhitelist: string[] },
    now = Date.now(),
  ): boolean {
    const root = this.rootDir()
    if (!root) return false
    const intelDir = join(root, 'intel')
    try {
      if (!existsSync(intelDir) || lstatSync(intelDir).isSymbolicLink()) return false
      const destPath = join(intelDir, '.runtime_policy.json')
      if (existsSync(destPath) && lstatSync(destPath).isSymbolicLink()) return false
      const wl = Array.isArray(cfg.symbolWhitelist)
        ? cfg.symbolWhitelist.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
        : []
      const mode = cfg.mode === 'live' || cfg.mode === 'paper' ? cfg.mode : 'manual'
      const paused = Boolean(cfg.paused)
      const sig = JSON.stringify({ root, mode, paused, wl })
      if (sig !== this.lastPolicySig || this.lastPolicyConfigUpdatedAt <= 0) {
        this.lastPolicySig = sig
        this.lastPolicyConfigUpdatedAt = now
      }
      const payload = {
        schemaVersion: 1,
        mode,
        paused,
        rawWhitelistCount: wl.length,
        symbolWhitelist: wl,
        configUpdatedAt: this.lastPolicyConfigUpdatedAt,
        heartbeatAt: now,
      }
      const tmpPath = join(
        intelDir,
        `.tmp-runtime-policy-${process.pid}-${now}-${Math.random().toString(36).slice(2, 8)}`,
      )
      try {
        writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 })
        renameSync(tmpPath, destPath)
        return true
      } catch {
        try {
          if (existsSync(tmpPath)) unlinkSync(tmpPath)
        } catch {}
        return false
      }
    } catch {
      return false
    }
  }

  private rootDir(): string | null {
    const raw = this.getWorkspacePath()?.trim()
    if (!raw) return null
    const dir = resolve(raw)
    if (!existsSync(dir)) return null
    return dir
  }

  hasStrategiesRegistry(): boolean {
    const root = this.rootDir()
    return Boolean(root && existsSync(join(root, 'strategies')))
  }

  private recordsDir(): string | null {
    const root = this.rootDir()
    if (!root) return null
    const dir = join(root, 'records')
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      return dir
    } catch {
      return null
    }
  }

  private resolveStrategyFiles(root: string, id: string, ver: string): string[] {
    // IV-2: Strictly match actual versioned strategy files under strategies/ — never allow .dsh/skills/*/SKILL.md to impersonate a strategy version!
    const candidates = [
      join(root, 'strategies', id, `${ver}.md`),
      join(root, 'strategies', id, `${ver}.rule.json`),
      join(root, 'strategies', `${id}-${ver}.md`),
      join(root, 'strategies', `${id}-${ver}.rule.json`),
    ]
    const chunks: string[] = []
    for (const p of candidates) {
      try {
        if (existsSync(p)) chunks.push(readFileSync(p, 'utf8'))
      } catch {}
    }
    return chunks
  }

  /**
   * Computes full 64-hex SHA-256 content hash for a strategy version.
   * - When `requireRealFile` is true (Live mode, Aligned A3): strictly requires a bound, existing workspace AND
   *   an actual versioned strategy file under `strategies/`, guaranteeing 100% `file:SHA256` attribution.
   * - When `strictIfRegistryExists` is true (Paper mode): verifies the file exists whenever `strategies/` exists in a bound workspace,
   *   while still permitting unbound standalone Paper testing to fall back to `tag:SHA256`.
   */
  computeStrategyHash(
    strategyId: string,
    strategyVersion: string,
    opts: boolean | { strictIfRegistryExists?: boolean; requireRealFile?: boolean } = false,
  ): string {
    const strictIfRegistryExists = typeof opts === 'boolean' ? opts : Boolean(opts.strictIfRegistryExists)
    const requireRealFile = typeof opts === 'object' && Boolean(opts.requireRealFile)
    const id = safeSegment(strategyId) || 'default'
    const ver = safeSegment(strategyVersion) || 'v1'
    const root = this.rootDir()
    if (requireRealFile && !root) {
      throw Error('硬风控拦截：Live 实盘模式必须绑定有效的量化工作区目录（workspacePath），以保证策略文件哈希完整可追溯')
    }
    if (root) {
      const chunks = this.resolveStrategyFiles(root, id, ver)
      if (chunks.length > 0) return 'file:' + sha256Hex(chunks.join('\n---\n'))
      if (requireRealFile || (strictIfRegistryExists && existsSync(join(root, 'strategies')))) {
        throw Error(
          `工作区 strategies/ 目录下未找到策略版本文件 strategies/${id}/${ver}.md（或 .rule.json），请先保存策略版本文件以保证完整哈希可追溯`,
        )
      }
    }
    return 'tag:' + sha256Hex(`${id}@${ver}`)
  }

  computeMemoryHash(): string {
    const root = this.rootDir()
    if (root) {
      for (const rel of ['MEMORY.md', 'memory.yaml', 'memory/MEMORY.md']) {
        const p = join(root, rel)
        try {
          if (existsSync(p)) return 'mem:' + sha256Hex(readFileSync(p, 'utf8'))
        } catch {}
      }
    }
    return 'mem:empty'
  }

  private normalizeForFile(fileName: 'trades.jsonl' | 'decisions.jsonl' | 'experiments.jsonl' | 'wakeups.jsonl', row: Dict): Dict {
    switch (fileName) {
      case 'trades.jsonl':
        return formatPlanRowForMirror(row)
      case 'decisions.jsonl':
        return formatDecisionRowForMirror(row)
      case 'experiments.jsonl':
        return formatExperimentRowForMirror(row)
      case 'wakeups.jsonl':
        return formatWakeupRowForMirror(row)
    }
  }

  appendJsonl(fileName: 'trades.jsonl' | 'decisions.jsonl' | 'experiments.jsonl' | 'wakeups.jsonl', row: Dict) {
    const dir = this.recordsDir()
    if (!dir) return
    try {
      const clean = this.normalizeForFile(fileName, row)
      appendFileSync(join(dir, fileName), JSON.stringify(clean) + '\n', { mode: 0o600 })
    } catch {}
  }

  /**
   * Synchronizes an already-exported closed trade row in `records/trades.jsonl` when late exchange commission events arrive
   * after synchronous closePlan marked the plan CLOSED (Section V #4).
   */
  syncClosedTradeRow(row: Dict) {
    const dir = this.recordsDir()
    if (!dir) return
    try {
      const clean = this.normalizeForFile('trades.jsonl', row)
      const targetId = String(clean.planId || '')
      if (!targetId) return
      const filePath = join(dir, 'trades.jsonl')
      if (!existsSync(filePath)) {
        appendFileSync(filePath, JSON.stringify(clean) + '\n', { mode: 0o600 })
        return
      }
      const rawLines = readFileSync(filePath, 'utf8')
        .split('\n')
        .filter((l) => l.trim().length > 0)
      let replaced = false
      const nextLines = rawLines.map((line) => {
        try {
          const parsed = JSON.parse(line)
          if (String(parsed?.planId || '') === targetId) {
            replaced = true
            return JSON.stringify(clean)
          }
        } catch {}
        return line
      })
      if (!replaced) nextLines.push(JSON.stringify(clean))
      writeFileSync(filePath, nextLines.join('\n') + '\n', { mode: 0o600 })
    } catch {}
  }

  /**
   * Synchronizes an exported wakeup row in `records/wakeups.jsonl` in-place by `id` when `hook_outbox`
   * coalesces pending items or transitions to a terminal status (`delivered` / `dead_letter` / `paused_*`),
   * preserving a strict 1-row-per-outbox-id invariant while keeping offline logs accurate.
   */
  syncWakeupRow(row: Dict) {
    const dir = this.recordsDir()
    if (!dir) return
    try {
      const clean = this.normalizeForFile('wakeups.jsonl', row)
      const targetId = String(clean.id || '')
      if (!targetId) return
      const filePath = join(dir, 'wakeups.jsonl')
      if (!existsSync(filePath)) {
        appendFileSync(filePath, JSON.stringify(clean) + '\n', { mode: 0o600 })
        return
      }
      const rawLines = readFileSync(filePath, 'utf8')
        .split('\n')
        .filter((l) => l.trim().length > 0)
      let replaced = false
      const nextLines = rawLines.map((line) => {
        try {
          const parsed = JSON.parse(line)
          if (String(parsed?.id || '') === targetId) {
            replaced = true
            return JSON.stringify(clean)
          }
        } catch {}
        return line
      })
      if (!replaced) nextLines.push(JSON.stringify(clean))
      writeFileSync(filePath, nextLines.join('\n') + '\n', { mode: 0o600 })
    } catch {}
  }

  rebuildAll() {
    const dir = this.recordsDir()
    if (!dir) return { rebuilt: false, reason: '工作区目录不存在或未绑定' }
    const writeTable = (
      file: 'trades.jsonl' | 'decisions.jsonl' | 'experiments.jsonl' | 'wakeups.jsonl',
      rows: Dict[],
    ) => {
      const body = rows.map((r) => JSON.stringify(this.normalizeForFile(file, r))).join('\n')
      writeFileSync(join(dir, file), body ? body + '\n' : '', { mode: 0o600 })
    }
    try {
      const plans = this.store.db.prepare('SELECT * FROM quant_plans ORDER BY created_at ASC').all() as Dict[]
      const decisions = this.store.db.prepare('SELECT * FROM quant_decisions ORDER BY seq ASC').all() as Dict[]
      const experiments = this.store.db.prepare('SELECT * FROM quant_experiments ORDER BY seq ASC').all() as Dict[]
      let wakeups: Dict[] = []
      try {
        wakeups = this.store.db
          .prepare('SELECT id, message_id, env, priority, summary, status, created_at, delivered_at FROM hook_outbox ORDER BY created_at ASC')
          .all() as Dict[]
      } catch {}
      writeTable('trades.jsonl', plans)
      writeTable('decisions.jsonl', decisions)
      writeTable('experiments.jsonl', experiments)
      writeTable('wakeups.jsonl', wakeups)
      return {
        rebuilt: true,
        counts: {
          trades: plans.length,
          decisions: decisions.length,
          experiments: experiments.length,
          wakeups: wakeups.length,
        },
      }
    } catch (e) {
      return { rebuilt: false, reason: String((e as Error).message || e) }
    }
  }
}
