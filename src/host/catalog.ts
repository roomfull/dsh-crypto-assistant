import { createHash } from 'node:crypto'
import Ajv, { type ValidateFunction } from 'ajv'
import { Decimal } from 'decimal.js'
import type { Dict } from '../shared/model'
import { errorText, sanitizeMessage } from './credentials'
import { isVerifiedReadOnlyTool } from './readOnlyCatalog'

export { sanitizeMessage }
export type Tool = { name: string; description?: string; inputSchema: Dict; annotations?: Dict }
export type Entry = Tool & { internal: boolean; readOnly: boolean }

const meta = new Set(['tool_search', 'tool_execute'])

export function stable(x: any): string {
  if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']'
  if (x && typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stable(x[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(x)
}

export const hash = (x: any) => createHash('sha256').update(stable(x)).digest('hex').slice(0, 32)

export class ExchangeError extends Error {
  constructor(
    public code: string,
    description: string,
    public definite = false,
    public rawError = sanitizeMessage(description),
  ) {
    super(
      '币安 MCP 错误 ' +
        code +
        ' · ' +
        sanitizeMessage(description) +
        (rawError === description ? '' : '\n' + rawError),
    )
  }
}

export function rejected(code: string, message: string) {
  if (
    /^-32\d{3}$|^-100[0167]$|^5\d\d$/.test(code) ||
    /unknown (?:execution|status)|execution status unknown|timed? ?out|network|disconnect|internal error|unavailable|超时|结果未知|状态未知|连接中断/i.test(
      message,
    )
  )
    return false
  return (
    !!code ||
    /reject(?:ed)?|denied|invalid parameter|insufficient balance|明确拒绝|已拒绝|参数错误|余额不足/i.test(
      message,
    )
  )
}

export function decode(r: Dict, known: readonly (string | undefined)[] = []) {
  const original = () =>
    r.structuredContent === undefined &&
    r.content?.length === 1 &&
    r.content[0]?.type === 'text' &&
    typeof r.content[0].text === 'string'
      ? sanitizeMessage(r.content[0].text, known, true)
      : errorText(r, known)
  let data = r.structuredContent
  if (data === undefined) {
    const texts = Array.isArray(r.content)
      ? r.content
          .filter((c: Dict) => c?.type === 'text' && typeof c.text === 'string')
          .map((c: Dict) => c.text)
      : []
    const s = texts.join('\n')
    if (!s.trim()) {
      if (r.isError) throw new ExchangeError('', '币安 MCP 返回错误', false, original())
      return {}
    }
    try {
      data = JSON.parse(s)
    } catch {
      if (r.isError)
        throw new ExchangeError('', sanitizeMessage(s, known), rejected('', s), original())
      return { text: s }
    }
  }
  if (
    r.isError ||
    data?.success === false ||
    data?.error ||
    (data?.code != null && !['0', '000000', '200', 'SUCCESS'].includes(String(data.code)))
  ) {
    const fault = data?.error ?? data
    const code = sanitizeMessage(String(fault?.code ?? data?.code ?? ''), known)
    const message = sanitizeMessage(
      String(fault?.message ?? fault?.msg ?? (typeof fault === 'string' ? fault : '未确认操作')),
      known,
    )
    const explicit = data?.success === false || !!data?.error
    throw new ExchangeError(
      code,
      message,
      rejected(code || (explicit ? 'rejected' : ''), message),
      original(),
    )
  }
  return data?.data ?? data?.result ?? data
}

function inspect(t: Tool): Entry {
  const internal = /\.(?:start|keepalive|close)UserDataStream$/i.test(t.name)
  const readOnly = isVerifiedReadOnlyTool(t.name, t.annotations, internal)
  const inputSchema =
    t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
      ? t.inputSchema
      : { type: 'object', properties: {} }
  return { ...t, inputSchema, internal, readOnly }
}

export function safeTree(x: any, depth = 0) {
  if (depth > 64) throw Error('参数嵌套过深')
  if (x && typeof x === 'object')
    for (const [k, v] of Object.entries(x)) {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) throw Error('非法字段')
      safeTree(v, depth + 1)
    }
}

const numericRe = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/

export class NativeToolCatalog {
  readonly entries = new Map<string, Entry>()
  private validators = new Map<string, ValidateFunction | null>()
  private ajv = new Ajv({ strict: false, validateFormats: false, ownProperties: true, addUsedSchema: false })
  constructor(tools: Tool[] = []) {
    for (const t of tools) {
      if (!t || typeof t.name !== 'string' || !t.name.trim() || meta.has(t.name)) continue
      try {
        safeTree(t.inputSchema)
      } catch {
        continue
      }
      this.entries.set(t.name, inspect(t))
    }
  }
  get(name: string) {
    const t = this.entries.get(name)
    if (!t) throw Error('当前授权未提供该工具 · ' + name)
    return t
  }
  prepare(name: string, args: Dict) {
    const t = this.get(name)
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('需要对象参数')
    safeTree(args)
    const props = t.inputSchema?.properties ?? {}
    const params: Dict = {}
    const checkParams: Dict = {}
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined) continue
      const prop = props[k]
      const type = prop?.type
      const types = Array.isArray(type)
        ? type
        : Array.isArray(prop?.anyOf)
          ? prop.anyOf.map((x: Dict) => x?.type).filter(Boolean)
          : type
            ? [type]
            : []
      if (types.includes('boolean') && !types.includes('string') && (v === 'true' || v === 'false')) {
        params[k] = checkParams[k] = v === 'true'
      } else if (
        typeof v === 'boolean' &&
        !types.includes('boolean') &&
        (types.includes('string') || (Array.isArray(prop?.enum) && prop.enum.includes('true')))
      ) {
        params[k] = checkParams[k] = String(v)
      } else if (
        (types.includes('integer') || types.includes('number')) &&
        typeof v === 'string' &&
        numericRe.test(v)
      ) {
        const n = Number(v)
        const intOnly = types.includes('integer') && !types.includes('number')
        const isIntStr = /^-?\d+$/.test(v)
        const lossless =
          Number.isFinite(n) &&
          (intOnly ? isIntStr && Number.isSafeInteger(n) && new Decimal(v).eq(n) : new Decimal(v).eq(String(n)))
        params[k] = lossless ? n : v
        checkParams[k] =
          lossless || (!types.includes('string') && Number.isFinite(n) && (!intOnly || isIntStr)) ? n : v
      } else if (
        typeof v === 'number' &&
        Number.isFinite(v) &&
        types.includes('string') &&
        !types.includes('number') &&
        !types.includes('integer')
      ) {
        params[k] = checkParams[k] = String(v)
      } else {
        params[k] = checkParams[k] = v
      }
    }
    safeTree(params)
    if (!this.validators.has(name)) {
      try {
        this.validators.set(
          name,
          t.inputSchema?.type === 'object' ? this.ajv.compile(t.inputSchema) : null,
        )
      } catch {
        this.validators.set(name, null)
      }
    }
    const validate = this.validators.get(name)
    if (validate && !validate(checkParams))
      throw Error('参数不兼容 · ' + this.ajv.errorsText(validate.errors))
    return params
  }
}

type Discovery = {
  listTools: (cursor?: string) => Promise<{ tools: Tool[]; nextCursor?: string }>
  search: (args: Dict) => Promise<Dict>
}

export async function discoverTools(remote: Discovery) {
  const seen = new Set<string>(),
    direct: Tool[] = [],
    expanded: Tool[] = []
  async function pages(target: Tool[], read: (cursor?: string) => Promise<Dict>) {
    let cursor: string | undefined
    seen.clear()
    do {
      const page = await read(cursor)
      if (!Array.isArray(page.tools)) throw Error('目录分页不完整')
      target.push(...page.tools)
      cursor = page.nextCursor
      if (target.length > 50000 || (cursor && (typeof cursor !== 'string' || seen.has(cursor))))
        throw Error('目录分页异常')
      if (cursor) seen.add(cursor)
    } while (cursor)
  }
  await pages(direct, remote.listTools)
  const useMeta = [...meta].every((n) => direct.some((t) => t.name === n))
  if (useMeta) await pages(expanded, (cursor) => remote.search(cursor ? { cursor } : {}))
  if (!direct.length || (useMeta && !expanded.length)) throw Error('未取得业务工具')
  const indexed = new Map(expanded.map((t) => [t.name, t]))
  const unique = direct.filter((t) => {
    const full = indexed.get(t.name)
    if (!full) return true
    if (t.annotations) full.annotations = { ...full.annotations, ...t.annotations }
    return false
  })
  return { tools: [...unique, ...expanded], useMeta }
}
