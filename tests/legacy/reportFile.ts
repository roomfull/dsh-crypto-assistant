import { errorText, sanitizeMessage } from '../../src/host/credentials'
import { parse } from 'csv-parse/sync'
import { XMLParser } from 'fast-xml-parser'
import { unzipSync } from 'fflate'
import { Decimal } from 'decimal.js'
import { createHash } from 'node:crypto'
import type { Dict } from '../../src/shared/model'

export type ReportKind = 'Order' | 'Trade' | 'Transaction'
export type ReportWindow = { startTime: number; endTime: number }
export class ReportError extends Error {}
function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new ReportError(message)
}
const maxFile = 32 * 1024 * 1024
const maxExpanded = 64 * 1024 * 1024
const decode = (buf: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(buf)
function unpack(bytes: Uint8Array) {
  let total = 0,
    count = 0
  return unzipSync(bytes, {
    filter(entry) {
      total += entry.originalSize
      ensure(++count <= 256 && total <= maxExpanded, '压缩包超出解析限制')
      ensure(!entry.name.includes('..') && !/^[\\/]/.test(entry.name), '文件路径异常')
      return /\.csv$|^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(entry.name)
    },
  })
}
const array = (a: any): any[] => (a == null ? [] : Array.isArray(a) ? a : [a])
function sheet(files: Record<string, Uint8Array>, names: string[]) {
  const xml = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    processEntities: false,
    removeNSPrefix: true,
  })
  const read = (file: string) => {
    const src = decode(files[file])
    ensure(!/<!DOCTYPE|<!ENTITY/i.test(src), '工作簿内容不受支持')
    return xml.parse(src)
  }
  const txt = (x: any): string => String(x?.t?.['#text'] ?? x?.t ?? array(x?.r).map(txt).join(''))
  const strings = files['xl/sharedStrings.xml'] ? array(read('xl/sharedStrings.xml').sst.si).map(txt) : []
  return names.map((n) =>
    array(read(n).worksheet.sheetData?.row).map((row) => {
      const values: string[] = []
      for (const c of array(row.c)) {
        const address = String(c['@_r'] || '').match(/^[A-Z]+/)
        const index = address
          ? [...address[0]].reduce((v, l) => v * 26 + l.charCodeAt(0) - 64, 0) - 1
          : values.length
        ensure(index < 512 && c.f == null, '工作表列或公式无效')
        values[index] = String(c['@_t'] === 's' ? (strings[+c.v] ?? '') : c.is ? txt(c.is) : (c.v ?? ''))
      }
      return values
    }),
  )
}
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_()\-./:]/g, '')
function timestamp(value: string, offset: number) {
  if (/^\d{10,16}$/.test(value))
    return value.length === 10 ? +value * 1000 : value.length === 16 ? Math.floor(+value / 1000) : +value
  if (/^\d{5}(\.\d+)?$/.test(value)) return Math.round((+value - 25569) * 86400000) - offset
  const parts = value.match(
    /^(\d{4})[-/](\d\d?)[-/](\d\d?)[ T](\d\d?):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d\d:?\d\d)?$/i,
  )
  if (!parts) return NaN
  const [, year, month, day, hour, minute, second = '00', fraction = '', zone] = parts
  const t = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second, +(fraction + '000').slice(0, 3))
  if (
    new Date(t).getUTCDate() !== +day ||
    +month < 1 ||
    +month > 12 ||
    +hour > 23 ||
    +minute > 59 ||
    +second > 59
  )
    return NaN
  if (!zone) return t - offset
  if (/^z$/i.test(zone)) return t
  const h = +zone.slice(1, 3),
    m = +zone.slice(-2)
  return h > 23 || m > 59 ? NaN : t - (zone[0] === '-' ? -1 : 1) * (h * 60 + m) * 60000
}
export function parseReport(bytes: Uint8Array, kind: ReportKind, market: 'um' | 'cm', range: ReportWindow) {
  try {
    ensure(bytes.length > 0 && bytes.length <= maxFile, '文件为空或超出限制')
    let format = 'CSV',
      tables: string[][][] = []
    const csv = (buf: Uint8Array): string[][] => {
      const s = decode(buf)
      ensure(!/^\s*[<{\[]/.test(s), '下载结果不是报表')
      return parse(s, {
        bom: true,
        trim: true,
        skip_empty_lines: true,
        max_record_size: 256 * 1024,
        delimiter: s.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',',
      })
    }
    if (bytes[0] === 80 && bytes[1] === 75) {
      const files = unpack(bytes)
      const sheets = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      format = sheets.length ? 'XLSX' : 'ZIP/CSV'
      tables = sheets.length
        ? sheet(files, sheets)
        : Object.entries(files)
            .filter(([n]) => /\.csv$/i.test(n))
            .map(([, file]) => csv(file))
    } else tables = [csv(bytes)]
    ensure(tables.length, '没有可解析的工作表')
    let rows = 0,
      duplicates = 0,
      outside = 0,
      invalid = 0,
      marketMismatch = 0
    const seen = new Set<string>()
    for (const table of tables) {
      const header = table[0] || []
      const key = header.map(norm)
      const col = (...options: string[]) => options.map((o) => key.indexOf(o)).find((i) => i >= 0) ?? -1
      const time = col(
        'dateutc',
        'timeutc',
        'date',
        'time',
        'timestamp',
        'createtime',
        'ordertime',
        'tradetime',
        '时间',
        '日期utc',
        '时间utc',
        '下单时间',
        '成交时间',
      )
      const date =
        time >= 0
          ? time
          : key.findIndex((k) =>
              /^(date|time|datetime|createtime|ordertime|tradetime|transactiontime|时间|日期|成交时间|下单时间)utc/.test(
                k || '',
              ),
            )
      const symbol = col('symbol', 'pair', 'contract', 'contracts', '交易对', '合约')
      const orderId = col('orderid', 'orderno', 'ordernumber', '订单编号', '订单号')
      const tradeId = col('tradeid', 'tradeno', 'id', '成交编号', '成交id')
      const type = col('type', 'incometype', 'transactiontype', '类型', '流水类型')
      const qty =
        kind === 'Transaction'
          ? col('income', 'amount', 'change', 'incomeamount', '金额', '收入', '变动')
          : col(
              'orderamount',
              'orderqty',
              'orderquantity',
              'filledqty',
              'tradeqty',
              'executedquantity',
              'executed',
              'amount',
              'quantity',
              'qty',
              'origqty',
              'executedqty',
              'size',
              'filled',
              '数量',
              '成交量',
              '成交数量',
              '委托数量',
            )
      const price = col('price', 'avgprice', 'averageprice', '成交价格', '价格', '均价')
      const state = col('status', 'orderstatus', '状态', '订单状态')
      ensure(
        date >= 0 &&
          qty >= 0 &&
          (kind === 'Transaction'
            ? type >= 0
            : symbol >= 0 &&
              (kind === 'Order'
                ? state >= 0 || (orderId >= 0 && tradeId < 0)
                : tradeId >= 0 ||
                  (price >= 0 && state < 0 && col('fee', 'commission', 'realizedprofit', '手续费') >= 0))),
        '表头与报表类型不符 · ' +
          format +
          ' · ' +
          header.length +
          ' 列 · ' +
          (date < 0
            ? '缺少时间'
            : qty < 0
              ? '缺少数量或金额'
              : kind === 'Transaction'
                ? '缺少流水类型'
                : symbol < 0
                  ? '缺少合约'
                  : '缺少类型识别字段'),
      )
      const zone = header[date].normalize('NFKC').match(/UTC\s*([+-])(\d{1,2})(?::?(\d\d))?/i)
      const offset = zone ? (zone[1] === '-' ? -1 : 1) * (+zone[2] * 60 + Number(zone[3] || 0)) * 60000 : 0
      ensure(!zone || (+zone[2] < 24 && Number(zone[3] || 0) < 60), '报表时区不正确')
      for (const cells of table.slice(1)) {
        if (!cells.some(Boolean)) continue
        rows++
        const ts = timestamp(cells[date] || '', offset)
        const pair = cells[symbol] || ''
        if (
          !Number.isFinite(ts) ||
          !cells[qty] ||
          !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cells[qty]) ||
          !new Decimal(cells[qty]).isFinite() ||
          (kind !== 'Transaction' && !pair) ||
          (kind === 'Transaction' && !cells[type])
        )
          invalid++
        else if (ts < Math.floor(range.startTime / 1000) * 1000 || ts > range.endTime) outside++
        if (pair && (market === 'um' ? /USD_(?:PERP|\d{6})$/.test(pair) : /USDT|USDC/.test(pair)))
          marketMismatch++
        const identity =
          kind === 'Order'
            ? cells[orderId]
            : kind === 'Trade'
              ? cells[tradeId]
              : cells[col('tranid', 'transactionid', '流水编号')]
        const k = createHash('sha256')
          .update(
            JSON.stringify(identity ? [pair, identity, kind === 'Transaction' ? cells[type] : ''] : cells),
          )
          .digest('hex')
        if (seen.has(k)) duplicates++
        seen.add(k)
      }
    }
    return {
      format,
      bytes: bytes.length,
      digest: createHash('sha256').update(bytes).digest('hex'),
      tables: tables.length,
      rows,
      duplicates,
      invalid,
      outside,
      marketMismatch,
      valid: !(invalid || duplicates || outside || marketMismatch),
    }
  } catch (e) {
    throw e instanceof ReportError
      ? e
      : new ReportError('报表编码、压缩或表格格式异常\n' + errorText(e instanceof Error ? e.message : e))
  }
}

// Only the MCP download endpoint can provide a URL. The caller cannot pass a host or
// override TLS. Keep authentication material in the URL in memory, never in a receipt.
function reportTarget(raw: string, previous?: URL) {
  let target: URL
  try {
    target = new URL(raw, previous)
  } catch {
    throw new ReportError('下载地址格式不受支持')
  }
  const host = target.hostname
  ensure(
    target.protocol === 'https:' && !target.port && !target.username && !target.password && !target.hash,
    '下载地址必须为标准 HTTPS',
  )
  if (/^(?:[a-z0-9-]+\.)*binance\.(?:com|vision)$/.test(host)) return target
  // A provider can return a virtual-hosted bucket, a regional S3 endpoint with
  // a bucket in the path, or the older s3-region spelling. Require signed URLs.
  const aws = host.match(
    /^(?:([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.)?s3(?:[.-](?:dualstack\.)?[a-z]{2}(?:-gov)?-[a-z]+-\d+)?\.amazonaws\.com$/,
  )
  const q = target.searchParams
  const v4 =
    q.get('X-Amz-Algorithm') === 'AWS4-HMAC-SHA256' &&
    !!q.get('X-Amz-Credential') &&
    !!q.get('X-Amz-Date') &&
    /^[a-fA-F0-9]{64}$/.test(q.get('X-Amz-Signature') || '')
  const v2 = !!q.get('AWSAccessKeyId') && !!q.get('Signature') && /^\d+$/.test(q.get('Expires') || '')
  const bucket = aws?.[1] || target.pathname.split('/')[1] || ''
  const direct = !previous || /^(?:[a-z0-9-]+\.)*binance\.(?:com|vision)$/.test(previous.hostname)
  if (aws && direct && (v4 || v2) && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) return target
  if (
    direct &&
    /^[a-z0-9-]+\.cloudfront\.net$/.test(host) &&
    q.get('Key-Pair-Id') &&
    q.get('Signature') &&
    (q.get('Expires') || q.get('Policy'))
  )
    return target
  throw new ReportError('下载来源需核实 · ' + sanitizeMessage(raw, [], true) + (aws ? ' · 未识别的存储签名' : ''))
}
export async function fetchReport(raw: string, signal: AbortSignal, request = fetch) {
  let target = reportTarget(raw)
  const combined = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  for (let hop = 0; hop <= 2; hop++) {
    const r = await request(target, {
      signal: combined,
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
    })
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.has('location')) {
      await r.body?.cancel()
      target = reportTarget(r.headers.get('location')!, target)
      continue
    }
    ensure(r.body, '文件下载失败 · HTTP ' + r.status)
    ensure(Number(r.headers.get('content-length')) <= maxFile, '文件过大')
    const reader = r.body.getReader(),
      chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        ensure(size <= maxFile, '文件过大')
        chunks.push(value)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    const bytes = Buffer.concat(chunks)
    if (r.status !== 200)
      throw new ReportError(
        '文件下载失败 · HTTP ' + r.status + '\n' + sanitizeMessage(bytes.toString('utf8'), [], true),
      )
    return bytes
  }
  throw new ReportError('下载跳转过多')
}
