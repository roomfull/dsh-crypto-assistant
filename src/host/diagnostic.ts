import { errorText, sanitizeMessage } from './credentials'
type Diagnosis = {
  status: string
  rawError: string
  reason: string
  code: string
  rpcCode: string
  httpStatus: string
  businessCode: string
}
const verified = new WeakMap<Error, Diagnosis>()
export function transportError(info: Diagnosis) {
  const e = Object.assign(Error('MCP 请求未获确认 · ' + info.reason + '\n' + info.rawError), {
    code: info.code,
  })
  verified.set(e, info)
  return e
}
// Keep the original message and structured reply independent of the derived diagnosis.
function originalError(e: any, known: readonly (string | undefined)[]) {
  if (typeof e?.rawError === 'string') return sanitizeMessage(e.rawError, known, true)
  if (!e || typeof e !== 'object') return errorText(e, known)
  const parts: string[] = []
  if (typeof e.message === 'string') parts.push(sanitizeMessage(e.message, known, true))
  if (e.data !== undefined) parts.push(errorText(e.data, known))
  if (e.response?.data !== undefined && e.response.data !== e.data)
    parts.push(errorText(e.response.data, known))
  if (e.cause !== undefined) parts.push(errorText(e.cause, known))
  if (!parts.length) parts.push(errorText(e, known))
  return parts.join('\n')
}

export function diagnostic(err: unknown, known: readonly (string | undefined)[] = []) {
  const e = err as any
  if (verified.has(e)) return verified.get(e)!
  const rawError = originalError(e, known)
  const payload = e?.data ?? e?.response?.data
  const data = payload?.error ?? payload
  const s = [e?.message || err, data?.message, data?.msg].join(' ')
  const numeric = (x: unknown) => String(x ?? '').match(/^-?\d{1,10}$/)?.[0] || ''
  const outer = numeric(e?.code)
  const rpcCode = /^-32[0-9]{3}$/.test(outer)
    ? outer
    : rawError.match(/\bMCP (?:error|错误)\s*[:=]?\s*(-32\d{3})\b/i)?.[1] || ''
  const httpStatus = numeric(
    e?.status ??
      e?.statusCode ??
      e?.response?.status ??
      payload?.status ??
      data?.status ??
      data?.statusCode ??
      s.match(/HTTP\s+(\d{3})/i)?.[1],
  )
  const embedded = Array.from(
    rawError.matchAll(
      /(?:^|[\s,{])(?:\\?["'])?(?:code|errorCode|businessCode)(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?(-?\d{1,10})\b/gi,
    ),
    (m) => m[1],
  ).find((n) => n !== rpcCode)
  const businessCode =
    [numeric(data?.code), numeric(payload?.code), outer, embedded].find((n) => n && n !== rpcCode) || ''
  const code =
    businessCode ||
    httpStatus ||
    rpcCode ||
    String(e?.code ?? s.match(/(?:错误|确认) ·? ?(-?\d{1,10})\b/)?.[1] ?? '').match(/^-?\d{1,10}$/)?.[0] ||
    ''
  const suffix = code ? ' · ' + code : ''
  function result(status: string, reason: string) {
    return { status, reason: reason + suffix, code, rpcCode, httpStatus, businessCode, rawError }
  }
  if (
    ['429', '418'].includes(httpStatus) ||
    ['-1003', '429', '418'].includes(code) ||
    /too many|rate.limit|频繁|限流/i.test(s)
  )
    return result('限流', '请求受限')
  if (/report generation failed|生成报告失败/i.test(s)) return result('异常', '上游生成报告失败')
  if (code === '451') return result('权限不足', '地区限制')
  if (code === '502' || code === '503' || code === '504') return result('异常', '通信异常')
  if (rpcCode === '-32001' || code === '-32001' || /request timed out|请求超时/.test(s))
    return result('异常', '请求超时')
  if (rpcCode === '-32042' || code === '-32042' || /额外验证/.test(s))
    return result('权限不足', '需本人额外验证')
  if (
    code === '-2015' ||
    /forbidden|not authorized|not permitted|permission|unauthorized|not allowed|not supported for|权限|未授权|access denied/i.test(
      s,
    )
  )
    return result('权限不足', '授权或账户限制')
  if (/region|地区|restricted location/i.test(s)) return result('权限不足', '地区限制')
  if (/invalid symbol|交易对不适用/i.test(s) || code === '-1121') return result('异常', '交易对不适用')
  if (/参数|parameter/i.test(s) || /^-110[0123]$/.test(code) || code === '-32602')
    return result('异常', '参数未通过')
  if (/not support|unsupported|该功能不可用/i.test(s)) return result('异常', '该功能不可用')
  if (code === '-32603') return result('异常', 'MCP 内部错误')
  if (/超时|timeout/i.test(s)) return result('异常', '请求超时')
  if (/通信异常|未获确认|network|fetch failed|connection/i.test(s)) return result('异常', '通信异常')
  if (/结构化/.test(s)) return result('异常', '非结构化结果，无法核实')
  if (/no data|does not exist|not found/i.test(s)) return result('异常', '未找到数据')
  return result('异常', '工具返回错误')
}
export const toolTimeout = (name: string) =>
  ['analysis.us_equity_research_dossier', 'analysis.crypto_macro_overview'].includes(name) ? 240000 : 130000
