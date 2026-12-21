import {createRequire as nodeRequireFactory} from 'node:module';const require=nodeRequireFactory(import.meta.url);

// src/shared/requestLimits.ts
function detectLimit(e, fallback = 6e4, now = Date.now()) {
  if (e?.localLimit) return;
  const raw = String(e?.rawError ?? e?.msg ?? e?.message ?? "");
  const status = [
    e?.httpStatus,
    e?.status,
    e?.statusCode,
    e?.response?.status,
    e?.code,
    e?.businessCode,
    raw.match(/(?:HTTP\s+|["']?(?:status|statusCode|httpStatus|code)["']?\s*[:=]\s*["']?)(418|429)\b/i)?.[1]
  ].map(Number).find((n) => n === 418 || n === 429);
  const weight = [e?.code, e?.businessCode].some((c) => Number(c) === -1003) || /(?:^|[^\d])-1003\b|too many requests|too much request weight/i.test(raw);
  if (!status && !weight) return;
  const ban = Number(raw.match(/banned until\s+(\d{10,16})/i)?.[1]);
  const banMs = ban < 1e11 ? ban * 1e3 : ban;
  const headers = e?.headers ?? e?.response?.headers;
  const retry = headers?.get?.("retry-after") ?? headers?.["retry-after"] ?? headers?.["Retry-After"] ?? e?.retryAfter ?? e?.delay ?? raw.match(/retry[-_ ]?after["']?\s*[:=]\s*["']?(\d+)/i)?.[1];
  const seconds = Number(retry);
  const end = Number.isFinite(seconds) ? seconds > 1e12 ? seconds : now + seconds * 1e3 : Date.parse(String(retry));
  const specified = Math.max(
    banMs > now && banMs < 864e13 ? banMs + 2e3 : 0,
    Number.isFinite(end) && end > now && end < 864e13 ? end : 0
  );
  return {
    status: status ?? 429,
    until: specified || now + (status === 418 ? 3e5 : fallback),
    ...weight && { code: -1003 },
    ...status && { http: status }
  };
}
function limitedError(limit) {
  return Object.assign(
    Error(
      (limit.status === 418 ? "\u5E01\u5B89 IP \u5C01\u7981" : "\u884C\u60C5\u8BF7\u6C42\u53D7\u9650") + "\uFF0C\u6682\u505C\u81F3 " + new Date(limit.until).toLocaleString("zh-CN")
    ),
    limit,
    { localLimit: true }
  );
}
function scope(url) {
  const u = new URL(url);
  return u.hostname === "fapi.binance.com" ? "um" : u.pathname.startsWith("/api/v3/") ? "spot" : u.hostname;
}
async function responseFailure(res) {
  const raw = await res.text().catch(() => "");
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
  }
  return Object.assign(Error("\u884C\u60C5\u6E90 HTTP " + res.status), {
    status: res.status,
    headers: res.headers,
    code: payload?.code,
    msg: payload?.msg ?? raw,
    retryAfter: payload?.retryAfter
  });
}
var RequestLimits = class {
  constructor(store) {
    this.store = store;
    for (const [key2, value] of Object.entries(
      store?.get("requestCooldowns", {}) ?? {}
    )) {
      if (value.until > Date.now()) this.blocks.set(key2, value);
    }
  }
  blocks = /* @__PURE__ */ new Map();
  funding = { small: [], large: [] };
  counts = {};
  endpoints = {};
  count(key2, endpoint) {
    this.counts[key2] = (this.counts[key2] ?? 0) + 1;
    if (endpoint) this.endpoints[endpoint] = (this.endpoints[endpoint] ?? 0) + 1;
  }
  flush() {
    if (!Object.keys(this.counts).length) return;
    const top = Object.entries(this.endpoints).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const record = { ts: Date.now(), ...this.counts, top };
    this.counts = {};
    this.endpoints = {};
    try {
      this.store?.failure(record, "request-stats.jsonl");
    } catch {
    }
    return record;
  }
  active(key2, now = Date.now()) {
    const block = this.blocks.get(key2);
    if (block && block.until > now) return block;
  }
  block(key2, limit) {
    if (limit.http) this.count("http" + limit.http);
    if (limit.code === -1003) this.count("binance-1003");
    if ((this.blocks.get(key2)?.until ?? 0) >= limit.until) return;
    this.blocks.set(key2, limit);
    try {
      this.store?.set("requestCooldowns", Object.fromEntries(this.blocks));
    } catch {
    }
  }
  before(url, source2 = "market") {
    const now = Date.now(), u = new URL(url);
    let block = this.active(scope(url), now);
    if (!block && /\/fapi\/v1\/funding(Rate|Info)$/.test(u.pathname)) {
      const large = u.pathname.endsWith("Rate") && Number(u.searchParams.get("limit")) > 200;
      const times = large ? this.funding.large : this.funding.small;
      while (times.length && times[0] <= now - 3e5) times.shift();
      if (times.length >= (large ? 100 : 500)) block = { status: 429, until: times[0] + 3e5 };
      else times.push(now);
    }
    if (block) {
      this.count("blocked");
      throw limitedError(block);
    }
    this.count(source2, u.pathname.startsWith("/data/") ? "archive" : u.pathname);
  }
  limited(url, limit) {
    this.block(scope(url), limit);
  }
};

// src/research/worker.ts
import { parentPort, workerData } from "node:worker_threads";

// src/shared/model.ts
var periods = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800
};
var market = (m) => {
  if (m === "spot" || m === "um") return m;
  throw Error("\u8BF7\u9009\u62E9\u73B0\u8D27\u6216 U \u672C\u4F4D\u6C38\u7EED");
};
function symbol(s) {
  const v = String(s || "").trim().toUpperCase();
  if (!/^[\p{Script=Han}A-Z0-9_]{2,48}$/u.test(v)) throw Error("\u8BF7\u8F93\u5165\u5B8C\u6574\u4EA4\u6613\u5BF9\uFF0C\u4F8B\u5982 BTCUSDT");
  return v;
}
function period(s) {
  if (!Object.hasOwn(periods, String(s))) throw Error("\u5468\u671F\u65E0\u6548");
  return s;
}

// src/research/ledger.ts
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import { join as join2 } from "node:path";

// node_modules/decimal.js/decimal.mjs
var EXP_LIMIT = 9e15;
var MAX_DIGITS = 1e9;
var NUMERALS = "0123456789abcdef";
var LN10 = "2.3025850929940456840179914546843642076011014886287729760333279009675726096773524802359972050895982983419677840422862486334095254650828067566662873690987816894829072083255546808437998948262331985283935053089653777326288461633662222876982198867465436674744042432743651550489343149393914796194044002221051017141748003688084012647080685567743216228355220114804663715659121373450747856947683463616792101806445070648000277502684916746550586856935673420670581136429224554405758925724208241314695689016758940256776311356919292033376587141660230105703089634572075440370847469940168269282808481184289314848524948644871927809676271275775397027668605952496716674183485704422507197965004714951050492214776567636938662976979522110718264549734772662425709429322582798502585509785265383207606726317164309505995087807523710333101197857547331541421808427543863591778117054309827482385045648019095610299291824318237525357709750539565187697510374970888692180205189339507238539205144634197265287286965110862571492198849978748873771345686209167058";
var PI = "3.1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679821480865132823066470938446095505822317253594081284811174502841027019385211055596446229489549303819644288109756659334461284756482337867831652712019091456485669234603486104543266482133936072602491412737245870066063155881748815209209628292540917153643678925903600113305305488204665213841469519415116094330572703657595919530921861173819326117931051185480744623799627495673518857527248912279381830119491298336733624406566430860213949463952247371907021798609437027705392171762931767523846748184676694051320005681271452635608277857713427577896091736371787214684409012249534301465495853710507922796892589235420199561121290219608640344181598136297747713099605187072113499999983729780499510597317328160963185950244594553469083026425223082533446850352619311881710100031378387528865875332083814206171776691473035982534904287554687311595628638823537875937519577818577805321712268066130019278766111959092164201989380952572010654858632789";
var DEFAULTS = {
  // These values must be integers within the stated ranges (inclusive).
  // Most of these values can be changed at run-time using the `Decimal.config` method.
  // The maximum number of significant digits of the result of a calculation or base conversion.
  // E.g. `Decimal.config({ precision: 20 });`
  precision: 20,
  // 1 to MAX_DIGITS
  // The rounding mode used when rounding to `precision`.
  //
  // ROUND_UP         0 Away from zero.
  // ROUND_DOWN       1 Towards zero.
  // ROUND_CEIL       2 Towards +Infinity.
  // ROUND_FLOOR      3 Towards -Infinity.
  // ROUND_HALF_UP    4 Towards nearest neighbour. If equidistant, up.
  // ROUND_HALF_DOWN  5 Towards nearest neighbour. If equidistant, down.
  // ROUND_HALF_EVEN  6 Towards nearest neighbour. If equidistant, towards even neighbour.
  // ROUND_HALF_CEIL  7 Towards nearest neighbour. If equidistant, towards +Infinity.
  // ROUND_HALF_FLOOR 8 Towards nearest neighbour. If equidistant, towards -Infinity.
  //
  // E.g.
  // `Decimal.rounding = 4;`
  // `Decimal.rounding = Decimal.ROUND_HALF_UP;`
  rounding: 4,
  // 0 to 8
  // The modulo mode used when calculating the modulus: a mod n.
  // The quotient (q = a / n) is calculated according to the corresponding rounding mode.
  // The remainder (r) is calculated as: r = a - n * q.
  //
  // UP         0 The remainder is positive if the dividend is negative, else is negative.
  // DOWN       1 The remainder has the same sign as the dividend (JavaScript %).
  // FLOOR      3 The remainder has the same sign as the divisor (Python %).
  // HALF_EVEN  6 The IEEE 754 remainder function.
  // EUCLID     9 Euclidian division. q = sign(n) * floor(a / abs(n)). Always positive.
  //
  // Truncated division (1), floored division (3), the IEEE 754 remainder (6), and Euclidian
  // division (9) are commonly used for the modulus operation. The other rounding modes can also
  // be used, but they may not give useful results.
  modulo: 1,
  // 0 to 9
  // The exponent value at and beneath which `toString` returns exponential notation.
  // JavaScript numbers: -7
  toExpNeg: -7,
  // 0 to -EXP_LIMIT
  // The exponent value at and above which `toString` returns exponential notation.
  // JavaScript numbers: 21
  toExpPos: 21,
  // 0 to EXP_LIMIT
  // The minimum exponent value, beneath which underflow to zero occurs.
  // JavaScript numbers: -324  (5e-324)
  minE: -EXP_LIMIT,
  // -1 to -EXP_LIMIT
  // The maximum exponent value, above which overflow to Infinity occurs.
  // JavaScript numbers: 308  (1.7976931348623157e+308)
  maxE: EXP_LIMIT,
  // 1 to EXP_LIMIT
  // Whether to use cryptographically-secure random number generation, if available.
  crypto: false
  // true/false
};
var inexact;
var quadrant;
var external = true;
var decimalError = "[DecimalError] ";
var invalidArgument = decimalError + "Invalid argument: ";
var precisionLimitExceeded = decimalError + "Precision limit exceeded";
var cryptoUnavailable = decimalError + "crypto unavailable";
var tag = "[object Decimal]";
var mathfloor = Math.floor;
var mathpow = Math.pow;
var isBinary = /^0b([01]+(\.[01]*)?|\.[01]+)(p[+-]?\d+)?$/i;
var isHex = /^0x([0-9a-f]+(\.[0-9a-f]*)?|\.[0-9a-f]+)(p[+-]?\d+)?$/i;
var isOctal = /^0o([0-7]+(\.[0-7]*)?|\.[0-7]+)(p[+-]?\d+)?$/i;
var isDecimal = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;
var BASE = 1e7;
var LOG_BASE = 7;
var MAX_SAFE_INTEGER = 9007199254740991;
var LN10_PRECISION = LN10.length - 1;
var PI_PRECISION = PI.length - 1;
var P = { toStringTag: tag };
P.absoluteValue = P.abs = function() {
  var x = new this.constructor(this);
  if (x.s < 0) x.s = 1;
  return finalise(x);
};
P.ceil = function() {
  return finalise(new this.constructor(this), this.e + 1, 2);
};
P.clampedTo = P.clamp = function(min2, max3) {
  var k, x = this, Ctor = x.constructor;
  min2 = new Ctor(min2);
  max3 = new Ctor(max3);
  if (!min2.s || !max3.s) return new Ctor(NaN);
  if (min2.gt(max3)) throw Error(invalidArgument + max3);
  k = x.cmp(min2);
  return k < 0 ? min2 : x.cmp(max3) > 0 ? max3 : new Ctor(x);
};
P.comparedTo = P.cmp = function(y) {
  var i, j, xdL, ydL, x = this, xd = x.d, yd = (y = new x.constructor(y)).d, xs = x.s, ys = y.s;
  if (!xd || !yd) {
    return !xs || !ys ? NaN : xs !== ys ? xs : xd === yd ? 0 : !xd ^ xs < 0 ? 1 : -1;
  }
  if (!xd[0] || !yd[0]) return xd[0] ? xs : yd[0] ? -ys : 0;
  if (xs !== ys) return xs;
  if (x.e !== y.e) return x.e > y.e ^ xs < 0 ? 1 : -1;
  xdL = xd.length;
  ydL = yd.length;
  for (i = 0, j = xdL < ydL ? xdL : ydL; i < j; ++i) {
    if (xd[i] !== yd[i]) return xd[i] > yd[i] ^ xs < 0 ? 1 : -1;
  }
  return xdL === ydL ? 0 : xdL > ydL ^ xs < 0 ? 1 : -1;
};
P.cosine = P.cos = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (!x.d) return new Ctor(NaN);
  if (!x.d[0]) return new Ctor(1);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x.e, x.sd()) + LOG_BASE;
  Ctor.rounding = 1;
  x = cosine(Ctor, toLessThanHalfPi(Ctor, x));
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant == 2 || quadrant == 3 ? x.neg() : x, pr, rm, true);
};
P.cubeRoot = P.cbrt = function() {
  var e, m, n, r, rep, s, sd, t, t3, t3plusx, x = this, Ctor = x.constructor;
  if (!x.isFinite() || x.isZero()) return new Ctor(x);
  external = false;
  s = x.s * mathpow(x.s * x, 1 / 3);
  if (!s || Math.abs(s) == 1 / 0) {
    n = digitsToString(x.d);
    e = x.e;
    if (s = (e - n.length + 1) % 3) n += s == 1 || s == -2 ? "0" : "00";
    s = mathpow(n, 1 / 3);
    e = mathfloor((e + 1) / 3) - (e % 3 == (e < 0 ? -1 : 2));
    if (s == 1 / 0) {
      n = "5e" + e;
    } else {
      n = s.toExponential();
      n = n.slice(0, n.indexOf("e") + 1) + e;
    }
    r = new Ctor(n);
    r.s = x.s;
  } else {
    r = new Ctor(s.toString());
  }
  sd = (e = Ctor.precision) + 3;
  for (; ; ) {
    t = r;
    t3 = t.times(t).times(t);
    t3plusx = t3.plus(x);
    r = divide(t3plusx.plus(x).times(t), t3plusx.plus(t3), sd + 2, 1);
    if (digitsToString(t.d).slice(0, sd) === (n = digitsToString(r.d)).slice(0, sd)) {
      n = n.slice(sd - 3, sd + 1);
      if (n == "9999" || !rep && n == "4999") {
        if (!rep) {
          finalise(t, e + 1, 0);
          if (t.times(t).times(t).eq(x)) {
            r = t;
            break;
          }
        }
        sd += 4;
        rep = 1;
      } else {
        if (!+n || !+n.slice(1) && n.charAt(0) == "5") {
          finalise(r, e + 1, 1);
          m = !r.times(r).times(r).eq(x);
        }
        break;
      }
    }
  }
  external = true;
  return finalise(r, e, Ctor.rounding, m);
};
P.decimalPlaces = P.dp = function() {
  var w2, d = this.d, n = NaN;
  if (d) {
    w2 = d.length - 1;
    n = (w2 - mathfloor(this.e / LOG_BASE)) * LOG_BASE;
    w2 = d[w2];
    if (w2) for (; w2 % 10 == 0; w2 /= 10) n--;
    if (n < 0) n = 0;
  }
  return n;
};
P.dividedBy = P.div = function(y) {
  return divide(this, new this.constructor(y));
};
P.dividedToIntegerBy = P.divToInt = function(y) {
  var x = this, Ctor = x.constructor;
  return finalise(divide(x, new Ctor(y), 0, 1, 1), Ctor.precision, Ctor.rounding);
};
P.equals = P.eq = function(y) {
  return this.cmp(y) === 0;
};
P.floor = function() {
  return finalise(new this.constructor(this), this.e + 1, 3);
};
P.greaterThan = P.gt = function(y) {
  return this.cmp(y) > 0;
};
P.greaterThanOrEqualTo = P.gte = function(y) {
  var k = this.cmp(y);
  return k == 1 || k === 0;
};
P.hyperbolicCosine = P.cosh = function() {
  var k, n, pr, rm, len, x = this, Ctor = x.constructor, one = new Ctor(1);
  if (!x.isFinite()) return new Ctor(x.s ? 1 / 0 : NaN);
  if (x.isZero()) return one;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x.e, x.sd()) + 4;
  Ctor.rounding = 1;
  len = x.d.length;
  if (len < 32) {
    k = Math.ceil(len / 3);
    n = (1 / tinyPow(4, k)).toString();
  } else {
    k = 16;
    n = "2.3283064365386962890625e-10";
  }
  x = taylorSeries(Ctor, 1, x.times(n), new Ctor(1), true);
  var cosh2_x, i = k, d8 = new Ctor(8);
  for (; i--; ) {
    cosh2_x = x.times(x);
    x = one.minus(cosh2_x.times(d8.minus(cosh2_x.times(d8))));
  }
  return finalise(x, Ctor.precision = pr, Ctor.rounding = rm, true);
};
P.hyperbolicSine = P.sinh = function() {
  var k, pr, rm, len, x = this, Ctor = x.constructor;
  if (!x.isFinite() || x.isZero()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x.e, x.sd()) + 4;
  Ctor.rounding = 1;
  len = x.d.length;
  if (len < 3) {
    x = taylorSeries(Ctor, 2, x, x, true);
  } else {
    k = 1.4 * Math.sqrt(len);
    k = k > 16 ? 16 : k | 0;
    x = x.times(1 / tinyPow(5, k));
    x = taylorSeries(Ctor, 2, x, x, true);
    var sinh2_x, d5 = new Ctor(5), d16 = new Ctor(16), d20 = new Ctor(20);
    for (; k--; ) {
      sinh2_x = x.times(x);
      x = x.times(d5.plus(sinh2_x.times(d16.times(sinh2_x).plus(d20))));
    }
  }
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(x, pr, rm, true);
};
P.hyperbolicTangent = P.tanh = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (!x.isFinite()) return new Ctor(x.s);
  if (x.isZero()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 7;
  Ctor.rounding = 1;
  return divide(x.sinh(), x.cosh(), Ctor.precision = pr, Ctor.rounding = rm);
};
P.inverseCosine = P.acos = function() {
  var x = this, Ctor = x.constructor, k = x.abs().cmp(1), pr = Ctor.precision, rm = Ctor.rounding;
  if (k !== -1) {
    return k === 0 ? x.isNeg() ? getPi(Ctor, pr, rm) : new Ctor(0) : new Ctor(NaN);
  }
  if (x.isZero()) return getPi(Ctor, pr + 4, rm).times(0.5);
  Ctor.precision = pr + 6;
  Ctor.rounding = 1;
  x = new Ctor(1).minus(x).div(x.plus(1)).sqrt().atan();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x.times(2);
};
P.inverseHyperbolicCosine = P.acosh = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (x.lte(1)) return new Ctor(x.eq(1) ? 0 : NaN);
  if (!x.isFinite()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(Math.abs(x.e), x.sd()) + 4;
  Ctor.rounding = 1;
  external = false;
  x = x.times(x).minus(1).sqrt().plus(x);
  external = true;
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x.ln();
};
P.inverseHyperbolicSine = P.asinh = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (!x.isFinite() || x.isZero()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 2 * Math.max(Math.abs(x.e), x.sd()) + 6;
  Ctor.rounding = 1;
  external = false;
  x = x.times(x).plus(1).sqrt().plus(x);
  external = true;
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x.ln();
};
P.inverseHyperbolicTangent = P.atanh = function() {
  var pr, rm, wpr, xsd, x = this, Ctor = x.constructor;
  if (!x.isFinite()) return new Ctor(NaN);
  if (x.e >= 0) return new Ctor(x.abs().eq(1) ? x.s / 0 : x.isZero() ? x : NaN);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  xsd = x.sd();
  if (Math.max(xsd, pr) < 2 * -x.e - 1) return finalise(new Ctor(x), pr, rm, true);
  Ctor.precision = wpr = xsd - x.e;
  x = divide(x.plus(1), new Ctor(1).minus(x), wpr + pr, 1);
  Ctor.precision = pr + 4;
  Ctor.rounding = 1;
  x = x.ln();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x.times(0.5);
};
P.inverseSine = P.asin = function() {
  var halfPi, k, pr, rm, x = this, Ctor = x.constructor;
  if (x.isZero()) return new Ctor(x);
  k = x.abs().cmp(1);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (k !== -1) {
    if (k === 0) {
      halfPi = getPi(Ctor, pr + 4, rm).times(0.5);
      halfPi.s = x.s;
      return halfPi;
    }
    return new Ctor(NaN);
  }
  Ctor.precision = pr + 6;
  Ctor.rounding = 1;
  x = x.div(new Ctor(1).minus(x.times(x)).sqrt().plus(1)).atan();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x.times(2);
};
P.inverseTangent = P.atan = function() {
  var i, j, k, n, px, t, r, wpr, x2, x = this, Ctor = x.constructor, pr = Ctor.precision, rm = Ctor.rounding;
  if (!x.isFinite()) {
    if (!x.s) return new Ctor(NaN);
    if (pr + 4 <= PI_PRECISION) {
      r = getPi(Ctor, pr + 4, rm).times(0.5);
      r.s = x.s;
      return r;
    }
  } else if (x.isZero()) {
    return new Ctor(x);
  } else if (x.abs().eq(1) && pr + 4 <= PI_PRECISION) {
    r = getPi(Ctor, pr + 4, rm).times(0.25);
    r.s = x.s;
    return r;
  }
  Ctor.precision = wpr = pr + 10;
  Ctor.rounding = 1;
  k = Math.min(28, wpr / LOG_BASE + 2 | 0);
  for (i = k; i; --i) x = x.div(x.times(x).plus(1).sqrt().plus(1));
  external = false;
  j = Math.ceil(wpr / LOG_BASE);
  n = 1;
  x2 = x.times(x);
  r = new Ctor(x);
  px = x;
  for (; i !== -1; ) {
    px = px.times(x2);
    t = r.minus(px.div(n += 2));
    px = px.times(x2);
    r = t.plus(px.div(n += 2));
    if (r.d[j] !== void 0) for (i = j; r.d[i] === t.d[i] && i--; ) ;
  }
  if (k) r = r.times(2 << k - 1);
  external = true;
  return finalise(r, Ctor.precision = pr, Ctor.rounding = rm, true);
};
P.isFinite = function() {
  return !!this.d;
};
P.isInteger = P.isInt = function() {
  return !!this.d && mathfloor(this.e / LOG_BASE) > this.d.length - 2;
};
P.isNaN = function() {
  return !this.s;
};
P.isNegative = P.isNeg = function() {
  return this.s < 0;
};
P.isPositive = P.isPos = function() {
  return this.s > 0;
};
P.isZero = function() {
  return !!this.d && this.d[0] === 0;
};
P.lessThan = P.lt = function(y) {
  return this.cmp(y) < 0;
};
P.lessThanOrEqualTo = P.lte = function(y) {
  return this.cmp(y) < 1;
};
P.logarithm = P.log = function(base) {
  var isBase10, d, denominator, k, inf, num, sd, r, arg = this, Ctor = arg.constructor, pr = Ctor.precision, rm = Ctor.rounding, guard = 5;
  if (base == null) {
    base = new Ctor(10);
    isBase10 = true;
  } else {
    base = new Ctor(base);
    d = base.d;
    if (base.s < 0 || !d || !d[0] || base.eq(1)) return new Ctor(NaN);
    isBase10 = base.eq(10);
  }
  d = arg.d;
  if (arg.s < 0 || !d || !d[0] || arg.eq(1)) {
    return new Ctor(d && !d[0] ? -1 / 0 : arg.s != 1 ? NaN : d ? 0 : 1 / 0);
  }
  if (isBase10) {
    if (d.length > 1) {
      inf = true;
    } else {
      for (k = d[0]; k % 10 === 0; ) k /= 10;
      inf = k !== 1;
    }
  }
  external = false;
  sd = pr + guard;
  num = naturalLogarithm(arg, sd);
  denominator = isBase10 ? getLn10(Ctor, sd + 10) : naturalLogarithm(base, sd);
  r = divide(num, denominator, sd, 1);
  if (checkRoundingDigits(r.d, k = pr, rm)) {
    do {
      sd += 10;
      num = naturalLogarithm(arg, sd);
      denominator = isBase10 ? getLn10(Ctor, sd + 10) : naturalLogarithm(base, sd);
      r = divide(num, denominator, sd, 1);
      if (!inf) {
        if (+digitsToString(r.d).slice(k + 1, k + 15) + 1 == 1e14) {
          r = finalise(r, pr + 1, 0);
        }
        break;
      }
    } while (checkRoundingDigits(r.d, k += 10, rm));
  }
  external = true;
  return finalise(r, pr, rm);
};
P.minus = P.sub = function(y) {
  var d, e, i, j, k, len, pr, rm, xd, xe, xLTy, yd, x = this, Ctor = x.constructor;
  y = new Ctor(y);
  if (!x.d || !y.d) {
    if (!x.s || !y.s) y = new Ctor(NaN);
    else if (x.d) y.s = -y.s;
    else y = new Ctor(y.d || x.s !== y.s ? x : NaN);
    return y;
  }
  if (x.s != y.s) {
    y.s = -y.s;
    return x.plus(y);
  }
  xd = x.d;
  yd = y.d;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (!xd[0] || !yd[0]) {
    if (yd[0]) y.s = -y.s;
    else if (xd[0]) y = new Ctor(x);
    else return new Ctor(rm === 3 ? -0 : 0);
    return external ? finalise(y, pr, rm) : y;
  }
  e = mathfloor(y.e / LOG_BASE);
  xe = mathfloor(x.e / LOG_BASE);
  xd = xd.slice();
  k = xe - e;
  if (k) {
    xLTy = k < 0;
    if (xLTy) {
      d = xd;
      k = -k;
      len = yd.length;
    } else {
      d = yd;
      e = xe;
      len = xd.length;
    }
    i = Math.max(Math.ceil(pr / LOG_BASE), len) + 2;
    if (k > i) {
      k = i;
      d.length = 1;
    }
    d.reverse();
    for (i = k; i--; ) d.push(0);
    d.reverse();
  } else {
    i = xd.length;
    len = yd.length;
    xLTy = i < len;
    if (xLTy) len = i;
    for (i = 0; i < len; i++) {
      if (xd[i] != yd[i]) {
        xLTy = xd[i] < yd[i];
        break;
      }
    }
    k = 0;
  }
  if (xLTy) {
    d = xd;
    xd = yd;
    yd = d;
    y.s = -y.s;
  }
  len = xd.length;
  for (i = yd.length - len; i > 0; --i) xd[len++] = 0;
  for (i = yd.length; i > k; ) {
    if (xd[--i] < yd[i]) {
      for (j = i; j && xd[--j] === 0; ) xd[j] = BASE - 1;
      --xd[j];
      xd[i] += BASE;
    }
    xd[i] -= yd[i];
  }
  for (; xd[--len] === 0; ) xd.pop();
  for (; xd[0] === 0; xd.shift()) --e;
  if (!xd[0]) return new Ctor(rm === 3 ? -0 : 0);
  y.d = xd;
  y.e = getBase10Exponent(xd, e);
  return external ? finalise(y, pr, rm) : y;
};
P.modulo = P.mod = function(y) {
  var q, x = this, Ctor = x.constructor;
  y = new Ctor(y);
  if (!x.d || !y.s || y.d && !y.d[0]) return new Ctor(NaN);
  if (!y.d || x.d && !x.d[0]) {
    return finalise(new Ctor(x), Ctor.precision, Ctor.rounding);
  }
  external = false;
  if (Ctor.modulo == 9) {
    q = divide(x, y.abs(), 0, 3, 1);
    q.s *= y.s;
  } else {
    q = divide(x, y, 0, Ctor.modulo, 1);
  }
  q = q.times(y);
  external = true;
  return x.minus(q);
};
P.naturalExponential = P.exp = function() {
  return naturalExponential(this);
};
P.naturalLogarithm = P.ln = function() {
  return naturalLogarithm(this);
};
P.negated = P.neg = function() {
  var x = new this.constructor(this);
  x.s = -x.s;
  return finalise(x);
};
P.plus = P.add = function(y) {
  var carry, d, e, i, k, len, pr, rm, xd, yd, x = this, Ctor = x.constructor;
  y = new Ctor(y);
  if (!x.d || !y.d) {
    if (!x.s || !y.s) y = new Ctor(NaN);
    else if (!x.d) y = new Ctor(y.d || x.s === y.s ? x : NaN);
    return y;
  }
  if (x.s != y.s) {
    y.s = -y.s;
    return x.minus(y);
  }
  xd = x.d;
  yd = y.d;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (!xd[0] || !yd[0]) {
    if (!yd[0]) y = new Ctor(x);
    return external ? finalise(y, pr, rm) : y;
  }
  k = mathfloor(x.e / LOG_BASE);
  e = mathfloor(y.e / LOG_BASE);
  xd = xd.slice();
  i = k - e;
  if (i) {
    if (i < 0) {
      d = xd;
      i = -i;
      len = yd.length;
    } else {
      d = yd;
      e = k;
      len = xd.length;
    }
    k = Math.ceil(pr / LOG_BASE);
    len = k > len ? k + 1 : len + 1;
    if (i > len) {
      i = len;
      d.length = 1;
    }
    d.reverse();
    for (; i--; ) d.push(0);
    d.reverse();
  }
  len = xd.length;
  i = yd.length;
  if (len - i < 0) {
    i = len;
    d = yd;
    yd = xd;
    xd = d;
  }
  for (carry = 0; i; ) {
    carry = (xd[--i] = xd[i] + yd[i] + carry) / BASE | 0;
    xd[i] %= BASE;
  }
  if (carry) {
    xd.unshift(carry);
    ++e;
  }
  for (len = xd.length; xd[--len] == 0; ) xd.pop();
  y.d = xd;
  y.e = getBase10Exponent(xd, e);
  return external ? finalise(y, pr, rm) : y;
};
P.precision = P.sd = function(z) {
  var k, x = this;
  if (z !== void 0 && z !== !!z && z !== 1 && z !== 0) throw Error(invalidArgument + z);
  if (x.d) {
    k = getPrecision(x.d);
    if (z && x.e + 1 > k) k = x.e + 1;
  } else {
    k = NaN;
  }
  return k;
};
P.round = function() {
  var x = this, Ctor = x.constructor;
  return finalise(new Ctor(x), x.e + 1, Ctor.rounding);
};
P.sine = P.sin = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (!x.isFinite()) return new Ctor(NaN);
  if (x.isZero()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x.e, x.sd()) + LOG_BASE;
  Ctor.rounding = 1;
  x = sine(Ctor, toLessThanHalfPi(Ctor, x));
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant > 2 ? x.neg() : x, pr, rm, true);
};
P.squareRoot = P.sqrt = function() {
  var m, n, sd, r, rep, t, x = this, d = x.d, e = x.e, s = x.s, Ctor = x.constructor;
  if (s !== 1 || !d || !d[0]) {
    return new Ctor(!s || s < 0 && (!d || d[0]) ? NaN : d ? x : 1 / 0);
  }
  external = false;
  s = Math.sqrt(+x);
  if (s == 0 || s == 1 / 0) {
    n = digitsToString(d);
    if ((n.length + e) % 2 == 0) n += "0";
    s = Math.sqrt(n);
    e = mathfloor((e + 1) / 2) - (e < 0 || e % 2);
    if (s == 1 / 0) {
      n = "5e" + e;
    } else {
      n = s.toExponential();
      n = n.slice(0, n.indexOf("e") + 1) + e;
    }
    r = new Ctor(n);
  } else {
    r = new Ctor(s.toString());
  }
  sd = (e = Ctor.precision) + 3;
  for (; ; ) {
    t = r;
    r = t.plus(divide(x, t, sd + 2, 1)).times(0.5);
    if (digitsToString(t.d).slice(0, sd) === (n = digitsToString(r.d)).slice(0, sd)) {
      n = n.slice(sd - 3, sd + 1);
      if (n == "9999" || !rep && n == "4999") {
        if (!rep) {
          finalise(t, e + 1, 0);
          if (t.times(t).eq(x)) {
            r = t;
            break;
          }
        }
        sd += 4;
        rep = 1;
      } else {
        if (!+n || !+n.slice(1) && n.charAt(0) == "5") {
          finalise(r, e + 1, 1);
          m = !r.times(r).eq(x);
        }
        break;
      }
    }
  }
  external = true;
  return finalise(r, e, Ctor.rounding, m);
};
P.tangent = P.tan = function() {
  var pr, rm, x = this, Ctor = x.constructor;
  if (!x.isFinite()) return new Ctor(NaN);
  if (x.isZero()) return new Ctor(x);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 10;
  Ctor.rounding = 1;
  x = x.sin();
  x.s = 1;
  x = divide(x, new Ctor(1).minus(x.times(x)).sqrt(), pr + 10, 0);
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant == 2 || quadrant == 4 ? x.neg() : x, pr, rm, true);
};
P.times = P.mul = function(y) {
  var carry, e, i, k, r, rL, t, xdL, ydL, x = this, Ctor = x.constructor, xd = x.d, yd = (y = new Ctor(y)).d;
  y.s *= x.s;
  if (!xd || !xd[0] || !yd || !yd[0]) {
    return new Ctor(!y.s || xd && !xd[0] && !yd || yd && !yd[0] && !xd ? NaN : !xd || !yd ? y.s / 0 : y.s * 0);
  }
  e = mathfloor(x.e / LOG_BASE) + mathfloor(y.e / LOG_BASE);
  xdL = xd.length;
  ydL = yd.length;
  if (xdL < ydL) {
    r = xd;
    xd = yd;
    yd = r;
    rL = xdL;
    xdL = ydL;
    ydL = rL;
  }
  r = [];
  rL = xdL + ydL;
  for (i = rL; i--; ) r.push(0);
  for (i = ydL; --i >= 0; ) {
    carry = 0;
    for (k = xdL + i; k > i; ) {
      t = r[k] + yd[i] * xd[k - i - 1] + carry;
      r[k--] = t % BASE | 0;
      carry = t / BASE | 0;
    }
    r[k] = (r[k] + carry) % BASE | 0;
  }
  for (; !r[--rL]; ) r.pop();
  if (carry) ++e;
  else r.shift();
  y.d = r;
  y.e = getBase10Exponent(r, e);
  return external ? finalise(y, Ctor.precision, Ctor.rounding) : y;
};
P.toBinary = function(sd, rm) {
  return toStringBinary(this, 2, sd, rm);
};
P.toDecimalPlaces = P.toDP = function(dp, rm) {
  var x = this, Ctor = x.constructor;
  x = new Ctor(x);
  if (dp === void 0) return x;
  checkInt32(dp, 0, MAX_DIGITS);
  if (rm === void 0) rm = Ctor.rounding;
  else checkInt32(rm, 0, 8);
  return finalise(x, dp + x.e + 1, rm);
};
P.toExponential = function(dp, rm) {
  var str, x = this, Ctor = x.constructor;
  if (dp === void 0) {
    str = finiteToString(x, true);
  } else {
    checkInt32(dp, 0, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    x = finalise(new Ctor(x), dp + 1, rm);
    str = finiteToString(x, true, dp + 1);
  }
  return x.isNeg() && !x.isZero() ? "-" + str : str;
};
P.toFixed = function(dp, rm) {
  var str, y, x = this, Ctor = x.constructor;
  if (dp === void 0) {
    str = finiteToString(x);
  } else {
    checkInt32(dp, 0, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    y = finalise(new Ctor(x), dp + x.e + 1, rm);
    str = finiteToString(y, false, dp + y.e + 1);
  }
  return x.isNeg() && !x.isZero() ? "-" + str : str;
};
P.toFraction = function(maxD) {
  var d, d0, d1, d2, e, k, n, n0, n1, pr, q, r, x = this, xd = x.d, Ctor = x.constructor;
  if (!xd) return new Ctor(x);
  n1 = d0 = new Ctor(1);
  d1 = n0 = new Ctor(0);
  d = new Ctor(d1);
  e = d.e = getPrecision(xd) - x.e - 1;
  k = e % LOG_BASE;
  d.d[0] = mathpow(10, k < 0 ? LOG_BASE + k : k);
  if (maxD == null) {
    maxD = e > 0 ? d : n1;
  } else {
    n = new Ctor(maxD);
    if (!n.isInt() || n.lt(n1)) throw Error(invalidArgument + n);
    maxD = n.gt(d) ? e > 0 ? d : n1 : n;
  }
  external = false;
  n = new Ctor(digitsToString(xd));
  pr = Ctor.precision;
  Ctor.precision = e = xd.length * LOG_BASE * 2;
  for (; ; ) {
    q = divide(n, d, 0, 1, 1);
    d2 = d0.plus(q.times(d1));
    if (d2.cmp(maxD) == 1) break;
    d0 = d1;
    d1 = d2;
    d2 = n1;
    n1 = n0.plus(q.times(d2));
    n0 = d2;
    d2 = d;
    d = n.minus(q.times(d2));
    n = d2;
  }
  d2 = divide(maxD.minus(d0), d1, 0, 1, 1);
  n0 = n0.plus(d2.times(n1));
  d0 = d0.plus(d2.times(d1));
  n0.s = n1.s = x.s;
  r = divide(n1, d1, e, 1).minus(x).abs().cmp(divide(n0, d0, e, 1).minus(x).abs()) < 1 ? [n1, d1] : [n0, d0];
  Ctor.precision = pr;
  external = true;
  return r;
};
P.toHexadecimal = P.toHex = function(sd, rm) {
  return toStringBinary(this, 16, sd, rm);
};
P.toNearest = function(y, rm) {
  var x = this, Ctor = x.constructor;
  x = new Ctor(x);
  if (y == null) {
    if (!x.d) return x;
    y = new Ctor(1);
    rm = Ctor.rounding;
  } else {
    y = new Ctor(y);
    if (rm === void 0) {
      rm = Ctor.rounding;
    } else {
      checkInt32(rm, 0, 8);
    }
    if (!x.d) return y.s ? x : y;
    if (!y.d) {
      if (y.s) y.s = x.s;
      return y;
    }
  }
  if (y.d[0]) {
    external = false;
    x = divide(x, y, 0, rm, 1).times(y);
    external = true;
    finalise(x);
  } else {
    y.s = x.s;
    x = y;
  }
  return x;
};
P.toNumber = function() {
  return +this;
};
P.toOctal = function(sd, rm) {
  return toStringBinary(this, 8, sd, rm);
};
P.toPower = P.pow = function(y) {
  var e, k, pr, r, rm, s, x = this, Ctor = x.constructor, yn = +(y = new Ctor(y));
  if (!x.d || !y.d || !x.d[0] || !y.d[0]) return new Ctor(mathpow(+x, yn));
  x = new Ctor(x);
  if (x.eq(1)) return x;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (y.eq(1)) return finalise(x, pr, rm);
  e = mathfloor(y.e / LOG_BASE);
  if (e >= y.d.length - 1 && (k = yn < 0 ? -yn : yn) <= MAX_SAFE_INTEGER) {
    r = intPow(Ctor, x, k, pr);
    return y.s < 0 ? new Ctor(1).div(r) : finalise(r, pr, rm);
  }
  s = x.s;
  if (s < 0) {
    if (e < y.d.length - 1) return new Ctor(NaN);
    if ((y.d[e] & 1) == 0) s = 1;
    if (x.e == 0 && x.d[0] == 1 && x.d.length == 1) {
      x.s = s;
      return x;
    }
  }
  k = mathpow(+x, yn);
  e = k == 0 || !isFinite(k) ? mathfloor(yn * (Math.log("0." + digitsToString(x.d)) / Math.LN10 + x.e + 1)) : new Ctor(k + "").e;
  if (e > Ctor.maxE + 1 || e < Ctor.minE - 1) return new Ctor(e > 0 ? s / 0 : 0);
  external = false;
  Ctor.rounding = x.s = 1;
  k = Math.min(12, (e + "").length);
  r = naturalExponential(y.times(naturalLogarithm(x, pr + k)), pr);
  if (r.d) {
    r = finalise(r, pr + 5, 1);
    if (checkRoundingDigits(r.d, pr, rm)) {
      e = pr + 10;
      r = finalise(naturalExponential(y.times(naturalLogarithm(x, e + k)), e), e + 5, 1);
      if (+digitsToString(r.d).slice(pr + 1, pr + 15) + 1 == 1e14) {
        r = finalise(r, pr + 1, 0);
      }
    }
  }
  r.s = s;
  external = true;
  Ctor.rounding = rm;
  return finalise(r, pr, rm);
};
P.toPrecision = function(sd, rm) {
  var str, x = this, Ctor = x.constructor;
  if (sd === void 0) {
    str = finiteToString(x, x.e <= Ctor.toExpNeg || x.e >= Ctor.toExpPos);
  } else {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    x = finalise(new Ctor(x), sd, rm);
    str = finiteToString(x, sd <= x.e || x.e <= Ctor.toExpNeg, sd);
  }
  return x.isNeg() && !x.isZero() ? "-" + str : str;
};
P.toSignificantDigits = P.toSD = function(sd, rm) {
  var x = this, Ctor = x.constructor;
  if (sd === void 0) {
    sd = Ctor.precision;
    rm = Ctor.rounding;
  } else {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
  }
  return finalise(new Ctor(x), sd, rm);
};
P.toString = function() {
  var x = this, Ctor = x.constructor, str = finiteToString(x, x.e <= Ctor.toExpNeg || x.e >= Ctor.toExpPos);
  return x.isNeg() && !x.isZero() ? "-" + str : str;
};
P.truncated = P.trunc = function() {
  return finalise(new this.constructor(this), this.e + 1, 1);
};
P.valueOf = P.toJSON = function() {
  var x = this, Ctor = x.constructor, str = finiteToString(x, x.e <= Ctor.toExpNeg || x.e >= Ctor.toExpPos);
  return x.isNeg() ? "-" + str : str;
};
function digitsToString(d) {
  var i, k, ws, indexOfLastWord = d.length - 1, str = "", w2 = d[0];
  if (indexOfLastWord > 0) {
    str += w2;
    for (i = 1; i < indexOfLastWord; i++) {
      ws = d[i] + "";
      k = LOG_BASE - ws.length;
      if (k) str += getZeroString(k);
      str += ws;
    }
    w2 = d[i];
    ws = w2 + "";
    k = LOG_BASE - ws.length;
    if (k) str += getZeroString(k);
  } else if (w2 === 0) {
    return "0";
  }
  for (; w2 % 10 === 0; ) w2 /= 10;
  return str + w2;
}
function checkInt32(i, min2, max3) {
  if (i !== ~~i || i < min2 || i > max3) {
    throw Error(invalidArgument + i);
  }
}
function checkRoundingDigits(d, i, rm, repeating) {
  var di, k, r, rd;
  for (k = d[0]; k >= 10; k /= 10) --i;
  if (--i < 0) {
    i += LOG_BASE;
    di = 0;
  } else {
    di = Math.ceil((i + 1) / LOG_BASE);
    i %= LOG_BASE;
  }
  k = mathpow(10, LOG_BASE - i);
  rd = d[di] % k | 0;
  if (repeating == null) {
    if (i < 3) {
      if (i == 0) rd = rd / 100 | 0;
      else if (i == 1) rd = rd / 10 | 0;
      r = rm < 4 && rd == 99999 || rm > 3 && rd == 49999 || rd == 5e4 || rd == 0;
    } else {
      r = (rm < 4 && rd + 1 == k || rm > 3 && rd + 1 == k / 2) && (d[di + 1] / k / 100 | 0) == mathpow(10, i - 2) - 1 || (rd == k / 2 || rd == 0) && (d[di + 1] / k / 100 | 0) == 0;
    }
  } else {
    if (i < 4) {
      if (i == 0) rd = rd / 1e3 | 0;
      else if (i == 1) rd = rd / 100 | 0;
      else if (i == 2) rd = rd / 10 | 0;
      r = (repeating || rm < 4) && rd == 9999 || !repeating && rm > 3 && rd == 4999;
    } else {
      r = ((repeating || rm < 4) && rd + 1 == k || !repeating && rm > 3 && rd + 1 == k / 2) && (d[di + 1] / k / 1e3 | 0) == mathpow(10, i - 3) - 1;
    }
  }
  return r;
}
function convertBase(str, baseIn, baseOut) {
  var j, arr = [0], arrL, i = 0, strL = str.length;
  for (; i < strL; ) {
    for (arrL = arr.length; arrL--; ) arr[arrL] *= baseIn;
    arr[0] += NUMERALS.indexOf(str.charAt(i++));
    for (j = 0; j < arr.length; j++) {
      if (arr[j] > baseOut - 1) {
        if (arr[j + 1] === void 0) arr[j + 1] = 0;
        arr[j + 1] += arr[j] / baseOut | 0;
        arr[j] %= baseOut;
      }
    }
  }
  return arr.reverse();
}
function cosine(Ctor, x) {
  var k, len, y;
  if (x.isZero()) return x;
  len = x.d.length;
  if (len < 32) {
    k = Math.ceil(len / 3);
    y = (1 / tinyPow(4, k)).toString();
  } else {
    k = 16;
    y = "2.3283064365386962890625e-10";
  }
  Ctor.precision += k;
  x = taylorSeries(Ctor, 1, x.times(y), new Ctor(1));
  for (var i = k; i--; ) {
    var cos2x = x.times(x);
    x = cos2x.times(cos2x).minus(cos2x).times(8).plus(1);
  }
  Ctor.precision -= k;
  return x;
}
var divide = /* @__PURE__ */ (function() {
  function multiplyInteger(x, k, base) {
    var temp, carry = 0, i = x.length;
    for (x = x.slice(); i--; ) {
      temp = x[i] * k + carry;
      x[i] = temp % base | 0;
      carry = temp / base | 0;
    }
    if (carry) x.unshift(carry);
    return x;
  }
  function compare(a, b, aL, bL) {
    var i, r;
    if (aL != bL) {
      r = aL > bL ? 1 : -1;
    } else {
      for (i = r = 0; i < aL; i++) {
        if (a[i] != b[i]) {
          r = a[i] > b[i] ? 1 : -1;
          break;
        }
      }
    }
    return r;
  }
  function subtract(a, b, aL, base) {
    var i = 0;
    for (; aL--; ) {
      a[aL] -= i;
      i = a[aL] < b[aL] ? 1 : 0;
      a[aL] = i * base + a[aL] - b[aL];
    }
    for (; !a[0] && a.length > 1; ) a.shift();
  }
  return function(x, y, pr, rm, dp, base) {
    var cmp, e, i, k, logBase, more, prod, prodL, q, qd, rem, remL, rem0, sd, t, xi, xL, yd0, yL, yz, Ctor = x.constructor, sign2 = x.s == y.s ? 1 : -1, xd = x.d, yd = y.d;
    if (!xd || !xd[0] || !yd || !yd[0]) {
      return new Ctor(
        // Return NaN if either NaN, or both Infinity or 0.
        !x.s || !y.s || (xd ? yd && xd[0] == yd[0] : !yd) ? NaN : (
          // Return ±0 if x is 0 or y is ±Infinity, or return ±Infinity as y is 0.
          xd && xd[0] == 0 || !yd ? sign2 * 0 : sign2 / 0
        )
      );
    }
    if (base) {
      logBase = 1;
      e = x.e - y.e;
    } else {
      base = BASE;
      logBase = LOG_BASE;
      e = mathfloor(x.e / logBase) - mathfloor(y.e / logBase);
    }
    yL = yd.length;
    xL = xd.length;
    q = new Ctor(sign2);
    qd = q.d = [];
    for (i = 0; yd[i] == (xd[i] || 0); i++) ;
    if (yd[i] > (xd[i] || 0)) e--;
    if (pr == null) {
      sd = pr = Ctor.precision;
      rm = Ctor.rounding;
    } else if (dp) {
      sd = pr + (x.e - y.e) + 1;
    } else {
      sd = pr;
    }
    if (sd < 0) {
      qd.push(1);
      more = true;
    } else {
      sd = sd / logBase + 2 | 0;
      i = 0;
      if (yL == 1) {
        k = 0;
        yd = yd[0];
        sd++;
        for (; (i < xL || k) && sd--; i++) {
          t = k * base + (xd[i] || 0);
          qd[i] = t / yd | 0;
          k = t % yd | 0;
        }
        more = k || i < xL;
      } else {
        k = base / (yd[0] + 1) | 0;
        if (k > 1) {
          yd = multiplyInteger(yd, k, base);
          xd = multiplyInteger(xd, k, base);
          yL = yd.length;
          xL = xd.length;
        }
        xi = yL;
        rem = xd.slice(0, yL);
        remL = rem.length;
        for (; remL < yL; ) rem[remL++] = 0;
        yz = yd.slice();
        yz.unshift(0);
        yd0 = yd[0];
        if (yd[1] >= base / 2) ++yd0;
        do {
          k = 0;
          cmp = compare(yd, rem, yL, remL);
          if (cmp < 0) {
            rem0 = rem[0];
            if (yL != remL) rem0 = rem0 * base + (rem[1] || 0);
            k = rem0 / yd0 | 0;
            if (k > 1) {
              if (k >= base) k = base - 1;
              prod = multiplyInteger(yd, k, base);
              prodL = prod.length;
              remL = rem.length;
              cmp = compare(prod, rem, prodL, remL);
              if (cmp == 1) {
                k--;
                subtract(prod, yL < prodL ? yz : yd, prodL, base);
              }
            } else {
              if (k == 0) cmp = k = 1;
              prod = yd.slice();
            }
            prodL = prod.length;
            if (prodL < remL) prod.unshift(0);
            subtract(rem, prod, remL, base);
            if (cmp == -1) {
              remL = rem.length;
              cmp = compare(yd, rem, yL, remL);
              if (cmp < 1) {
                k++;
                subtract(rem, yL < remL ? yz : yd, remL, base);
              }
            }
            remL = rem.length;
          } else if (cmp === 0) {
            k++;
            rem = [0];
          }
          qd[i++] = k;
          if (cmp && rem[0]) {
            rem[remL++] = xd[xi] || 0;
          } else {
            rem = [xd[xi]];
            remL = 1;
          }
        } while ((xi++ < xL || rem[0] !== void 0) && sd--);
        more = rem[0] !== void 0;
      }
      if (!qd[0]) qd.shift();
    }
    if (logBase == 1) {
      q.e = e;
      inexact = more;
    } else {
      for (i = 1, k = qd[0]; k >= 10; k /= 10) i++;
      q.e = i + e * logBase - 1;
      finalise(q, dp ? pr + q.e + 1 : pr, rm, more);
    }
    return q;
  };
})();
function finalise(x, sd, rm, isTruncated) {
  var digits, i, j, k, rd, roundUp, w2, xd, xdi, Ctor = x.constructor;
  out: if (sd != null) {
    xd = x.d;
    if (!xd) return x;
    for (digits = 1, k = xd[0]; k >= 10; k /= 10) digits++;
    i = sd - digits;
    if (i < 0) {
      i += LOG_BASE;
      j = sd;
      w2 = xd[xdi = 0];
      rd = w2 / mathpow(10, digits - j - 1) % 10 | 0;
    } else {
      xdi = Math.ceil((i + 1) / LOG_BASE);
      k = xd.length;
      if (xdi >= k) {
        if (isTruncated) {
          for (; k++ <= xdi; ) xd.push(0);
          w2 = rd = 0;
          digits = 1;
          i %= LOG_BASE;
          j = i - LOG_BASE + 1;
        } else {
          break out;
        }
      } else {
        w2 = k = xd[xdi];
        for (digits = 1; k >= 10; k /= 10) digits++;
        i %= LOG_BASE;
        j = i - LOG_BASE + digits;
        rd = j < 0 ? 0 : w2 / mathpow(10, digits - j - 1) % 10 | 0;
      }
    }
    isTruncated = isTruncated || sd < 0 || xd[xdi + 1] !== void 0 || (j < 0 ? w2 : w2 % mathpow(10, digits - j - 1));
    roundUp = rm < 4 ? (rd || isTruncated) && (rm == 0 || rm == (x.s < 0 ? 3 : 2)) : rd > 5 || rd == 5 && (rm == 4 || isTruncated || rm == 6 && // Check whether the digit to the left of the rounding digit is odd.
    (i > 0 ? j > 0 ? w2 / mathpow(10, digits - j) : 0 : xd[xdi - 1]) % 10 & 1 || rm == (x.s < 0 ? 8 : 7));
    if (sd < 1 || !xd[0]) {
      xd.length = 0;
      if (roundUp) {
        sd -= x.e + 1;
        xd[0] = mathpow(10, (LOG_BASE - sd % LOG_BASE) % LOG_BASE);
        x.e = -sd || 0;
      } else {
        xd[0] = x.e = 0;
      }
      return x;
    }
    if (i == 0) {
      xd.length = xdi;
      k = 1;
      xdi--;
    } else {
      xd.length = xdi + 1;
      k = mathpow(10, LOG_BASE - i);
      xd[xdi] = j > 0 ? (w2 / mathpow(10, digits - j) % mathpow(10, j) | 0) * k : 0;
    }
    if (roundUp) {
      for (; ; ) {
        if (xdi == 0) {
          for (i = 1, j = xd[0]; j >= 10; j /= 10) i++;
          j = xd[0] += k;
          for (k = 1; j >= 10; j /= 10) k++;
          if (i != k) {
            x.e++;
            if (xd[0] == BASE) xd[0] = 1;
          }
          break;
        } else {
          xd[xdi] += k;
          if (xd[xdi] != BASE) break;
          xd[xdi--] = 0;
          k = 1;
        }
      }
    }
    for (i = xd.length; xd[--i] === 0; ) xd.pop();
  }
  if (external) {
    if (x.e > Ctor.maxE) {
      x.d = null;
      x.e = NaN;
    } else if (x.e < Ctor.minE) {
      x.e = 0;
      x.d = [0];
    }
  }
  return x;
}
function finiteToString(x, isExp, sd) {
  if (!x.isFinite()) return nonFiniteToString(x);
  var k, e = x.e, str = digitsToString(x.d), len = str.length;
  if (isExp) {
    if (sd && (k = sd - len) > 0) {
      str = str.charAt(0) + "." + str.slice(1) + getZeroString(k);
    } else if (len > 1) {
      str = str.charAt(0) + "." + str.slice(1);
    }
    str = str + (x.e < 0 ? "e" : "e+") + x.e;
  } else if (e < 0) {
    str = "0." + getZeroString(-e - 1) + str;
    if (sd && (k = sd - len) > 0) str += getZeroString(k);
  } else if (e >= len) {
    str += getZeroString(e + 1 - len);
    if (sd && (k = sd - e - 1) > 0) str = str + "." + getZeroString(k);
  } else {
    if ((k = e + 1) < len) str = str.slice(0, k) + "." + str.slice(k);
    if (sd && (k = sd - len) > 0) {
      if (e + 1 === len) str += ".";
      str += getZeroString(k);
    }
  }
  return str;
}
function getBase10Exponent(digits, e) {
  var w2 = digits[0];
  for (e *= LOG_BASE; w2 >= 10; w2 /= 10) e++;
  return e;
}
function getLn10(Ctor, sd, pr) {
  if (sd > LN10_PRECISION) {
    external = true;
    if (pr) Ctor.precision = pr;
    throw Error(precisionLimitExceeded);
  }
  return finalise(new Ctor(LN10), sd, 1, true);
}
function getPi(Ctor, sd, rm) {
  if (sd > PI_PRECISION) throw Error(precisionLimitExceeded);
  return finalise(new Ctor(PI), sd, rm, true);
}
function getPrecision(digits) {
  var w2 = digits.length - 1, len = w2 * LOG_BASE + 1;
  w2 = digits[w2];
  if (w2) {
    for (; w2 % 10 == 0; w2 /= 10) len--;
    for (w2 = digits[0]; w2 >= 10; w2 /= 10) len++;
  }
  return len;
}
function getZeroString(k) {
  var zs = "";
  for (; k--; ) zs += "0";
  return zs;
}
function intPow(Ctor, x, n, pr) {
  var isTruncated, r = new Ctor(1), k = Math.ceil(pr / LOG_BASE + 4);
  external = false;
  for (; ; ) {
    if (n % 2) {
      r = r.times(x);
      if (truncate(r.d, k)) isTruncated = true;
    }
    n = mathfloor(n / 2);
    if (n === 0) {
      n = r.d.length - 1;
      if (isTruncated && r.d[n] === 0) ++r.d[n];
      break;
    }
    x = x.times(x);
    truncate(x.d, k);
  }
  external = true;
  return r;
}
function isOdd(n) {
  return n.d[n.d.length - 1] & 1;
}
function maxOrMin(Ctor, args, n) {
  var k, y, x = new Ctor(args[0]), i = 0;
  for (; ++i < args.length; ) {
    y = new Ctor(args[i]);
    if (!y.s) {
      x = y;
      break;
    }
    k = x.cmp(y);
    if (k === n || k === 0 && x.s === n) {
      x = y;
    }
  }
  return x;
}
function naturalExponential(x, sd) {
  var denominator, guard, j, pow2, sum2, t, wpr, rep = 0, i = 0, k = 0, Ctor = x.constructor, rm = Ctor.rounding, pr = Ctor.precision;
  if (!x.d || !x.d[0] || x.e > 17) {
    return new Ctor(x.d ? !x.d[0] ? 1 : x.s < 0 ? 0 : 1 / 0 : x.s ? x.s < 0 ? 0 : x : 0 / 0);
  }
  if (sd == null) {
    external = false;
    wpr = pr;
  } else {
    wpr = sd;
  }
  t = new Ctor(0.03125);
  while (x.e > -2) {
    x = x.times(t);
    k += 5;
  }
  guard = Math.log(mathpow(2, k)) / Math.LN10 * 2 + 5 | 0;
  wpr += guard;
  denominator = pow2 = sum2 = new Ctor(1);
  Ctor.precision = wpr;
  for (; ; ) {
    pow2 = finalise(pow2.times(x), wpr, 1);
    denominator = denominator.times(++i);
    t = sum2.plus(divide(pow2, denominator, wpr, 1));
    if (digitsToString(t.d).slice(0, wpr) === digitsToString(sum2.d).slice(0, wpr)) {
      j = k;
      while (j--) sum2 = finalise(sum2.times(sum2), wpr, 1);
      if (sd == null) {
        if (rep < 3 && checkRoundingDigits(sum2.d, wpr - guard, rm, rep)) {
          Ctor.precision = wpr += 10;
          denominator = pow2 = t = new Ctor(1);
          i = 0;
          rep++;
        } else {
          return finalise(sum2, Ctor.precision = pr, rm, external = true);
        }
      } else {
        Ctor.precision = pr;
        return sum2;
      }
    }
    sum2 = t;
  }
}
function naturalLogarithm(y, sd) {
  var c, c0, denominator, e, numerator, rep, sum2, t, wpr, x1, x2, n = 1, guard = 10, x = y, xd = x.d, Ctor = x.constructor, rm = Ctor.rounding, pr = Ctor.precision;
  if (x.s < 0 || !xd || !xd[0] || !x.e && xd[0] == 1 && xd.length == 1) {
    return new Ctor(xd && !xd[0] ? -1 / 0 : x.s != 1 ? NaN : xd ? 0 : x);
  }
  if (sd == null) {
    external = false;
    wpr = pr;
  } else {
    wpr = sd;
  }
  Ctor.precision = wpr += guard;
  c = digitsToString(xd);
  c0 = c.charAt(0);
  if (Math.abs(e = x.e) < 15e14) {
    while (c0 < 7 && c0 != 1 || c0 == 1 && c.charAt(1) > 3) {
      x = x.times(y);
      c = digitsToString(x.d);
      c0 = c.charAt(0);
      n++;
    }
    e = x.e;
    if (c0 > 1) {
      x = new Ctor("0." + c);
      e++;
    } else {
      x = new Ctor(c0 + "." + c.slice(1));
    }
  } else {
    t = getLn10(Ctor, wpr + 2, pr).times(e + "");
    x = naturalLogarithm(new Ctor(c0 + "." + c.slice(1)), wpr - guard).plus(t);
    Ctor.precision = pr;
    return sd == null ? finalise(x, pr, rm, external = true) : x;
  }
  x1 = x;
  sum2 = numerator = x = divide(x.minus(1), x.plus(1), wpr, 1);
  x2 = finalise(x.times(x), wpr, 1);
  denominator = 3;
  for (; ; ) {
    numerator = finalise(numerator.times(x2), wpr, 1);
    t = sum2.plus(divide(numerator, new Ctor(denominator), wpr, 1));
    if (digitsToString(t.d).slice(0, wpr) === digitsToString(sum2.d).slice(0, wpr)) {
      sum2 = sum2.times(2);
      if (e !== 0) sum2 = sum2.plus(getLn10(Ctor, wpr + 2, pr).times(e + ""));
      sum2 = divide(sum2, new Ctor(n), wpr, 1);
      if (sd == null) {
        if (checkRoundingDigits(sum2.d, wpr - guard, rm, rep)) {
          Ctor.precision = wpr += guard;
          t = numerator = x = divide(x1.minus(1), x1.plus(1), wpr, 1);
          x2 = finalise(x.times(x), wpr, 1);
          denominator = rep = 1;
        } else {
          return finalise(sum2, Ctor.precision = pr, rm, external = true);
        }
      } else {
        Ctor.precision = pr;
        return sum2;
      }
    }
    sum2 = t;
    denominator += 2;
  }
}
function nonFiniteToString(x) {
  return String(x.s * x.s / 0);
}
function parseDecimal(x, str) {
  var e, i, len;
  if ((e = str.indexOf(".")) > -1) str = str.replace(".", "");
  if ((i = str.search(/e/i)) > 0) {
    if (e < 0) e = i;
    e += +str.slice(i + 1);
    str = str.substring(0, i);
  } else if (e < 0) {
    e = str.length;
  }
  for (i = 0; str.charCodeAt(i) === 48; i++) ;
  for (len = str.length; str.charCodeAt(len - 1) === 48; --len) ;
  str = str.slice(i, len);
  if (str) {
    len -= i;
    x.e = e = e - i - 1;
    x.d = [];
    i = (e + 1) % LOG_BASE;
    if (e < 0) i += LOG_BASE;
    if (i < len) {
      if (i) x.d.push(+str.slice(0, i));
      for (len -= LOG_BASE; i < len; ) x.d.push(+str.slice(i, i += LOG_BASE));
      str = str.slice(i);
      i = LOG_BASE - str.length;
    } else {
      i -= len;
    }
    for (; i--; ) str += "0";
    x.d.push(+str);
    if (external) {
      if (x.e > x.constructor.maxE) {
        x.d = null;
        x.e = NaN;
      } else if (x.e < x.constructor.minE) {
        x.e = 0;
        x.d = [0];
      }
    }
  } else {
    x.e = 0;
    x.d = [0];
  }
  return x;
}
function parseOther(x, str) {
  var base, Ctor, divisor, i, isFloat, len, p, xd, xe;
  if (str.indexOf("_") > -1) {
    str = str.replace(/(\d)_(?=\d)/g, "$1");
    if (isDecimal.test(str)) return parseDecimal(x, str);
  } else if (str === "Infinity" || str === "NaN") {
    if (!+str) x.s = NaN;
    x.e = NaN;
    x.d = null;
    return x;
  }
  if (isHex.test(str)) {
    base = 16;
    str = str.toLowerCase();
  } else if (isBinary.test(str)) {
    base = 2;
  } else if (isOctal.test(str)) {
    base = 8;
  } else {
    throw Error(invalidArgument + str);
  }
  i = str.search(/p/i);
  if (i > 0) {
    p = +str.slice(i + 1);
    str = str.substring(2, i);
  } else {
    str = str.slice(2);
  }
  i = str.indexOf(".");
  isFloat = i >= 0;
  Ctor = x.constructor;
  if (isFloat) {
    str = str.replace(".", "");
    len = str.length;
    i = len - i;
    divisor = intPow(Ctor, new Ctor(base), i, i * 2);
  }
  xd = convertBase(str, base, BASE);
  xe = xd.length - 1;
  for (i = xe; xd[i] === 0; --i) xd.pop();
  if (i < 0) return new Ctor(x.s * 0);
  x.e = getBase10Exponent(xd, xe);
  x.d = xd;
  external = false;
  if (isFloat) x = divide(x, divisor, len * 4);
  if (p) x = x.times(Math.abs(p) < 54 ? mathpow(2, p) : Decimal.pow(2, p));
  external = true;
  return x;
}
function sine(Ctor, x) {
  var k, len = x.d.length;
  if (len < 3) {
    return x.isZero() ? x : taylorSeries(Ctor, 2, x, x);
  }
  k = 1.4 * Math.sqrt(len);
  k = k > 16 ? 16 : k | 0;
  x = x.times(1 / tinyPow(5, k));
  x = taylorSeries(Ctor, 2, x, x);
  var sin2_x, d5 = new Ctor(5), d16 = new Ctor(16), d20 = new Ctor(20);
  for (; k--; ) {
    sin2_x = x.times(x);
    x = x.times(d5.plus(sin2_x.times(d16.times(sin2_x).minus(d20))));
  }
  return x;
}
function taylorSeries(Ctor, n, x, y, isHyperbolic) {
  var j, t, u, x2, i = 1, pr = Ctor.precision, k = Math.ceil(pr / LOG_BASE);
  external = false;
  x2 = x.times(x);
  u = new Ctor(y);
  for (; ; ) {
    t = divide(u.times(x2), new Ctor(n++ * n++), pr, 1);
    u = isHyperbolic ? y.plus(t) : y.minus(t);
    y = divide(t.times(x2), new Ctor(n++ * n++), pr, 1);
    t = u.plus(y);
    if (t.d[k] !== void 0) {
      for (j = k; t.d[j] === u.d[j] && j--; ) ;
      if (j == -1) break;
    }
    j = u;
    u = y;
    y = t;
    t = j;
    i++;
  }
  external = true;
  t.d.length = k + 1;
  return t;
}
function tinyPow(b, e) {
  var n = b;
  while (--e) n *= b;
  return n;
}
function toLessThanHalfPi(Ctor, x) {
  var t, isNeg = x.s < 0, pi = getPi(Ctor, Ctor.precision, 1), halfPi = pi.times(0.5);
  x = x.abs();
  if (x.lte(halfPi)) {
    quadrant = isNeg ? 4 : 1;
    return x;
  }
  t = x.divToInt(pi);
  if (t.isZero()) {
    quadrant = isNeg ? 3 : 2;
  } else {
    x = x.minus(t.times(pi));
    if (x.lte(halfPi)) {
      quadrant = isOdd(t) ? isNeg ? 2 : 3 : isNeg ? 4 : 1;
      return x;
    }
    quadrant = isOdd(t) ? isNeg ? 1 : 4 : isNeg ? 3 : 2;
  }
  return x.minus(pi).abs();
}
function toStringBinary(x, baseOut, sd, rm) {
  var base, e, i, k, len, roundUp, str, xd, y, Ctor = x.constructor, isExp = sd !== void 0;
  if (isExp) {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
  } else {
    sd = Ctor.precision;
    rm = Ctor.rounding;
  }
  if (!x.isFinite()) {
    str = nonFiniteToString(x);
  } else {
    str = finiteToString(x);
    i = str.indexOf(".");
    if (isExp) {
      base = 2;
      if (baseOut == 16) {
        sd = sd * 4 - 3;
      } else if (baseOut == 8) {
        sd = sd * 3 - 2;
      }
    } else {
      base = baseOut;
    }
    if (i >= 0) {
      str = str.replace(".", "");
      y = new Ctor(1);
      y.e = str.length - i;
      y.d = convertBase(finiteToString(y), 10, base);
      y.e = y.d.length;
    }
    xd = convertBase(str, 10, base);
    e = len = xd.length;
    for (; xd[--len] == 0; ) xd.pop();
    if (!xd[0]) {
      str = isExp ? "0p+0" : "0";
    } else {
      if (i < 0) {
        e--;
      } else {
        x = new Ctor(x);
        x.d = xd;
        x.e = e;
        x = divide(x, y, sd, rm, 0, base);
        xd = x.d;
        e = x.e;
        roundUp = inexact;
      }
      i = xd[sd];
      k = base / 2;
      roundUp = roundUp || xd[sd + 1] !== void 0;
      roundUp = rm < 4 ? (i !== void 0 || roundUp) && (rm === 0 || rm === (x.s < 0 ? 3 : 2)) : i > k || i === k && (rm === 4 || roundUp || rm === 6 && xd[sd - 1] & 1 || rm === (x.s < 0 ? 8 : 7));
      xd.length = sd;
      if (roundUp) {
        for (; ++xd[--sd] > base - 1; ) {
          xd[sd] = 0;
          if (!sd) {
            ++e;
            xd.unshift(1);
          }
        }
      }
      for (len = xd.length; !xd[len - 1]; --len) ;
      for (i = 0, str = ""; i < len; i++) str += NUMERALS.charAt(xd[i]);
      if (isExp) {
        if (len > 1) {
          if (baseOut == 16 || baseOut == 8) {
            i = baseOut == 16 ? 4 : 3;
            for (--len; len % i; len++) str += "0";
            xd = convertBase(str, base, baseOut);
            for (len = xd.length; !xd[len - 1]; --len) ;
            for (i = 1, str = "1."; i < len; i++) str += NUMERALS.charAt(xd[i]);
          } else {
            str = str.charAt(0) + "." + str.slice(1);
          }
        }
        str = str + (e < 0 ? "p" : "p+") + e;
      } else if (e < 0) {
        for (; ++e; ) str = "0" + str;
        str = "0." + str;
      } else {
        if (++e > len) for (e -= len; e--; ) str += "0";
        else if (e < len) str = str.slice(0, e) + "." + str.slice(e);
      }
    }
    str = (baseOut == 16 ? "0x" : baseOut == 2 ? "0b" : baseOut == 8 ? "0o" : "") + str;
  }
  return x.s < 0 ? "-" + str : str;
}
function truncate(arr, len) {
  if (arr.length > len) {
    arr.length = len;
    return true;
  }
}
function abs(x) {
  return new this(x).abs();
}
function acos(x) {
  return new this(x).acos();
}
function acosh(x) {
  return new this(x).acosh();
}
function add(x, y) {
  return new this(x).plus(y);
}
function asin(x) {
  return new this(x).asin();
}
function asinh(x) {
  return new this(x).asinh();
}
function atan(x) {
  return new this(x).atan();
}
function atanh(x) {
  return new this(x).atanh();
}
function atan2(y, x) {
  y = new this(y);
  x = new this(x);
  var r, pr = this.precision, rm = this.rounding, wpr = pr + 4;
  if (!y.s || !x.s) {
    r = new this(NaN);
  } else if (!y.d && !x.d) {
    r = getPi(this, wpr, 1).times(x.s > 0 ? 0.25 : 0.75);
    r.s = y.s;
  } else if (!x.d || y.isZero()) {
    r = x.s < 0 ? getPi(this, pr, rm) : new this(0);
    r.s = y.s;
  } else if (!y.d || x.isZero()) {
    r = getPi(this, wpr, 1).times(0.5);
    r.s = y.s;
  } else if (x.s < 0) {
    this.precision = wpr;
    this.rounding = 1;
    r = this.atan(divide(y, x, wpr, 1));
    x = getPi(this, wpr, 1);
    this.precision = pr;
    this.rounding = rm;
    r = y.s < 0 ? r.minus(x) : r.plus(x);
  } else {
    r = this.atan(divide(y, x, wpr, 1));
  }
  return r;
}
function cbrt(x) {
  return new this(x).cbrt();
}
function ceil(x) {
  return finalise(x = new this(x), x.e + 1, 2);
}
function clamp(x, min2, max3) {
  return new this(x).clamp(min2, max3);
}
function config(obj) {
  if (!obj || typeof obj !== "object") throw Error(decimalError + "Object expected");
  var i, p, v, useDefaults = obj.defaults === true, ps = [
    "precision",
    1,
    MAX_DIGITS,
    "rounding",
    0,
    8,
    "toExpNeg",
    -EXP_LIMIT,
    0,
    "toExpPos",
    0,
    EXP_LIMIT,
    "maxE",
    0,
    EXP_LIMIT,
    "minE",
    -EXP_LIMIT,
    0,
    "modulo",
    0,
    9
  ];
  for (i = 0; i < ps.length; i += 3) {
    if (p = ps[i], useDefaults) this[p] = DEFAULTS[p];
    if ((v = obj[p]) !== void 0) {
      if (mathfloor(v) === v && v >= ps[i + 1] && v <= ps[i + 2]) this[p] = v;
      else throw Error(invalidArgument + p + ": " + v);
    }
  }
  if (p = "crypto", useDefaults) this[p] = DEFAULTS[p];
  if ((v = obj[p]) !== void 0) {
    if (v === true || v === false || v === 0 || v === 1) {
      if (v) {
        if (typeof crypto != "undefined" && crypto && (crypto.getRandomValues || crypto.randomBytes)) {
          this[p] = true;
        } else {
          throw Error(cryptoUnavailable);
        }
      } else {
        this[p] = false;
      }
    } else {
      throw Error(invalidArgument + p + ": " + v);
    }
  }
  return this;
}
function cos(x) {
  return new this(x).cos();
}
function cosh(x) {
  return new this(x).cosh();
}
function clone(obj) {
  var i, p, ps;
  function Decimal2(v) {
    var e, i2, t, x = this;
    if (!(x instanceof Decimal2)) return new Decimal2(v);
    x.constructor = Decimal2;
    if (isDecimalInstance(v)) {
      x.s = v.s;
      if (external) {
        if (!v.d || v.e > Decimal2.maxE) {
          x.e = NaN;
          x.d = null;
        } else if (v.e < Decimal2.minE) {
          x.e = 0;
          x.d = [0];
        } else {
          x.e = v.e;
          x.d = v.d.slice();
        }
      } else {
        x.e = v.e;
        x.d = v.d ? v.d.slice() : v.d;
      }
      return;
    }
    t = typeof v;
    if (t === "number") {
      if (v === 0) {
        x.s = 1 / v < 0 ? -1 : 1;
        x.e = 0;
        x.d = [0];
        return;
      }
      if (v < 0) {
        v = -v;
        x.s = -1;
      } else {
        x.s = 1;
      }
      if (v === ~~v && v < 1e7) {
        for (e = 0, i2 = v; i2 >= 10; i2 /= 10) e++;
        if (external) {
          if (e > Decimal2.maxE) {
            x.e = NaN;
            x.d = null;
          } else if (e < Decimal2.minE) {
            x.e = 0;
            x.d = [0];
          } else {
            x.e = e;
            x.d = [v];
          }
        } else {
          x.e = e;
          x.d = [v];
        }
        return;
      }
      if (v * 0 !== 0) {
        if (!v) x.s = NaN;
        x.e = NaN;
        x.d = null;
        return;
      }
      return parseDecimal(x, v.toString());
    }
    if (t === "string") {
      if ((i2 = v.charCodeAt(0)) === 45) {
        v = v.slice(1);
        x.s = -1;
      } else {
        if (i2 === 43) v = v.slice(1);
        x.s = 1;
      }
      return isDecimal.test(v) ? parseDecimal(x, v) : parseOther(x, v);
    }
    if (t === "bigint") {
      if (v < 0) {
        v = -v;
        x.s = -1;
      } else {
        x.s = 1;
      }
      return parseDecimal(x, v.toString());
    }
    throw Error(invalidArgument + v);
  }
  Decimal2.prototype = P;
  Decimal2.ROUND_UP = 0;
  Decimal2.ROUND_DOWN = 1;
  Decimal2.ROUND_CEIL = 2;
  Decimal2.ROUND_FLOOR = 3;
  Decimal2.ROUND_HALF_UP = 4;
  Decimal2.ROUND_HALF_DOWN = 5;
  Decimal2.ROUND_HALF_EVEN = 6;
  Decimal2.ROUND_HALF_CEIL = 7;
  Decimal2.ROUND_HALF_FLOOR = 8;
  Decimal2.EUCLID = 9;
  Decimal2.config = Decimal2.set = config;
  Decimal2.clone = clone;
  Decimal2.isDecimal = isDecimalInstance;
  Decimal2.abs = abs;
  Decimal2.acos = acos;
  Decimal2.acosh = acosh;
  Decimal2.add = add;
  Decimal2.asin = asin;
  Decimal2.asinh = asinh;
  Decimal2.atan = atan;
  Decimal2.atanh = atanh;
  Decimal2.atan2 = atan2;
  Decimal2.cbrt = cbrt;
  Decimal2.ceil = ceil;
  Decimal2.clamp = clamp;
  Decimal2.cos = cos;
  Decimal2.cosh = cosh;
  Decimal2.div = div;
  Decimal2.exp = exp;
  Decimal2.floor = floor;
  Decimal2.hypot = hypot;
  Decimal2.ln = ln;
  Decimal2.log = log;
  Decimal2.log10 = log10;
  Decimal2.log2 = log2;
  Decimal2.max = max;
  Decimal2.min = min;
  Decimal2.mod = mod;
  Decimal2.mul = mul;
  Decimal2.pow = pow;
  Decimal2.random = random;
  Decimal2.round = round;
  Decimal2.sign = sign;
  Decimal2.sin = sin;
  Decimal2.sinh = sinh;
  Decimal2.sqrt = sqrt;
  Decimal2.sub = sub;
  Decimal2.sum = sum;
  Decimal2.tan = tan;
  Decimal2.tanh = tanh;
  Decimal2.trunc = trunc;
  if (obj === void 0) obj = {};
  if (obj) {
    if (obj.defaults !== true) {
      ps = ["precision", "rounding", "toExpNeg", "toExpPos", "maxE", "minE", "modulo", "crypto"];
      for (i = 0; i < ps.length; ) if (!obj.hasOwnProperty(p = ps[i++])) obj[p] = this[p];
    }
  }
  Decimal2.config(obj);
  return Decimal2;
}
function div(x, y) {
  return new this(x).div(y);
}
function exp(x) {
  return new this(x).exp();
}
function floor(x) {
  return finalise(x = new this(x), x.e + 1, 3);
}
function hypot() {
  var i, n, t = new this(0);
  external = false;
  for (i = 0; i < arguments.length; ) {
    n = new this(arguments[i++]);
    if (!n.d) {
      if (n.s) {
        external = true;
        return new this(1 / 0);
      }
      t = n;
    } else if (t.d) {
      t = t.plus(n.times(n));
    }
  }
  external = true;
  return t.sqrt();
}
function isDecimalInstance(obj) {
  return obj instanceof Decimal || obj && obj.toStringTag === tag || false;
}
function ln(x) {
  return new this(x).ln();
}
function log(x, y) {
  return new this(x).log(y);
}
function log2(x) {
  return new this(x).log(2);
}
function log10(x) {
  return new this(x).log(10);
}
function max() {
  return maxOrMin(this, arguments, -1);
}
function min() {
  return maxOrMin(this, arguments, 1);
}
function mod(x, y) {
  return new this(x).mod(y);
}
function mul(x, y) {
  return new this(x).mul(y);
}
function pow(x, y) {
  return new this(x).pow(y);
}
function random(sd) {
  var d, e, k, n, i = 0, r = new this(1), rd = [];
  if (sd === void 0) sd = this.precision;
  else checkInt32(sd, 1, MAX_DIGITS);
  k = Math.ceil(sd / LOG_BASE);
  if (!this.crypto) {
    for (; i < k; ) rd[i++] = Math.random() * 1e7 | 0;
  } else if (crypto.getRandomValues) {
    d = crypto.getRandomValues(new Uint32Array(k));
    for (; i < k; ) {
      n = d[i];
      if (n >= 429e7) {
        d[i] = crypto.getRandomValues(new Uint32Array(1))[0];
      } else {
        rd[i++] = n % 1e7;
      }
    }
  } else if (crypto.randomBytes) {
    d = crypto.randomBytes(k *= 4);
    for (; i < k; ) {
      n = d[i] + (d[i + 1] << 8) + (d[i + 2] << 16) + ((d[i + 3] & 127) << 24);
      if (n >= 214e7) {
        crypto.randomBytes(4).copy(d, i);
      } else {
        rd.push(n % 1e7);
        i += 4;
      }
    }
    i = k / 4;
  } else {
    throw Error(cryptoUnavailable);
  }
  k = rd[--i];
  sd %= LOG_BASE;
  if (k && sd) {
    n = mathpow(10, LOG_BASE - sd);
    rd[i] = (k / n | 0) * n;
  }
  for (; rd[i] === 0; i--) rd.pop();
  if (i < 0) {
    e = 0;
    rd = [0];
  } else {
    e = -1;
    for (; rd[0] === 0; e -= LOG_BASE) rd.shift();
    for (k = 1, n = rd[0]; n >= 10; n /= 10) k++;
    if (k < LOG_BASE) e -= LOG_BASE - k;
  }
  r.e = e;
  r.d = rd;
  return r;
}
function round(x) {
  return finalise(x = new this(x), x.e + 1, this.rounding);
}
function sign(x) {
  x = new this(x);
  return x.d ? x.d[0] ? x.s : 0 * x.s : x.s || NaN;
}
function sin(x) {
  return new this(x).sin();
}
function sinh(x) {
  return new this(x).sinh();
}
function sqrt(x) {
  return new this(x).sqrt();
}
function sub(x, y) {
  return new this(x).sub(y);
}
function sum() {
  var i = 0, args = arguments, x = new this(args[i]);
  external = false;
  for (; x.s && ++i < args.length; ) x = x.plus(args[i]);
  external = true;
  return finalise(x, this.precision, this.rounding);
}
function tan(x) {
  return new this(x).tan();
}
function tanh(x) {
  return new this(x).tanh();
}
function trunc(x) {
  return finalise(x = new this(x), x.e + 1, 1);
}
P[Symbol.for("nodejs.util.inspect.custom")] = P.toString;
P[Symbol.toStringTag] = "Decimal";
var Decimal = P.constructor = clone(DEFAULTS);
LN10 = new Decimal(LN10);
PI = new Decimal(PI);

// node_modules/trading-signals/dist/error/NotEnoughDataError.js
var NotEnoughDataError = class extends Error {
  constructor(requiredAmount) {
    super(`Not enough data. A minimum of "${requiredAmount}" inputs is required to perform the computation.`);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "NotEnoughDataError";
  }
};

// node_modules/trading-signals/dist/base/Indicator.js
var IndicatorInputShape = {
  HIGH_LOW: "high-low",
  HIGH_LOW_CLOSE: "high-low-close",
  HIGH_LOW_CLOSE_VOLUME: "high-low-close-volume",
  OPEN_HIGH_LOW_CLOSE: "open-high-low-close",
  OPEN_HIGH_LOW_CLOSE_VOLUME: "open-high-low-close-volume",
  PRICE: "price",
  VOLUME: "volume"
};
var INPUT_SHAPE_FIELDS = {
  [IndicatorInputShape.HIGH_LOW]: ["high", "low"],
  [IndicatorInputShape.HIGH_LOW_CLOSE]: ["high", "low", "close"],
  [IndicatorInputShape.HIGH_LOW_CLOSE_VOLUME]: ["high", "low", "close", "volume"],
  [IndicatorInputShape.OPEN_HIGH_LOW_CLOSE]: ["open", "high", "low", "close"],
  [IndicatorInputShape.OPEN_HIGH_LOW_CLOSE_VOLUME]: ["open", "high", "low", "close", "volume"],
  [IndicatorInputShape.PRICE]: [],
  [IndicatorInputShape.VOLUME]: []
};
var TradingSignal = {
  BEARISH: "BEARISH",
  BULLISH: "BULLISH",
  SIDEWAYS: "SIDEWAYS",
  UNKNOWN: "UNKNOWN"
};
var TechnicalIndicator = class {
  result;
  state = {};
  #previousState;
  trackState(replace) {
    if (replace) {
      if (this.#previousState === void 0) {
        this.#previousState = structuredClone(this.state);
      } else {
        this.state = structuredClone(this.#previousState);
      }
    } else {
      this.#previousState = structuredClone(this.state);
    }
  }
  getState() {
    return structuredClone({ ...this.state, result: this.result });
  }
  getResult() {
    try {
      return this.getResultOrThrow();
    } catch {
      return null;
    }
  }
  getResultOrThrow() {
    if (this.result === void 0) {
      throw new NotEnoughDataError(this.getRequiredInputs());
    }
    return this.result;
  }
  get isStable() {
    return this.result !== void 0;
  }
  add(input) {
    return this.update(input, false);
  }
  replace(input) {
    return this.update(input, true);
  }
  updates(inputs, replace = false) {
    return inputs.map((input) => this.update(input, replace));
  }
};
var IndicatorSeries = class extends TechnicalIndicator {
  previousResult;
  setResult(value, replace) {
    if (replace) {
      this.result = this.previousResult;
    }
    this.previousResult = this.result;
    return this.result = value;
  }
  rollbackLastResult() {
    this.result = this.previousResult;
  }
};
var TrendIndicatorSeries = class extends IndicatorSeries {
  #signalState;
  #previousSignalState;
  setResult(value, replace) {
    const result = super.setResult(value, replace);
    if (!replace) {
      this.#previousSignalState = this.#signalState ?? this.calculateSignalState(void 0);
    }
    this.#signalState = this.calculateSignalState(result);
    return result;
  }
  rollbackLastResult() {
    super.rollbackLastResult();
    this.#signalState = this.#previousSignalState;
  }
  getSignal() {
    const currentState = this.result === void 0 || this.#signalState === void 0 ? this.calculateSignalState(this.getResult()) : this.#signalState;
    const hasChanged = this.#previousSignalState !== void 0 && this.#previousSignalState !== currentState;
    return {
      hasChanged,
      state: currentState
    };
  }
};
var TrendIndicator = class extends TechnicalIndicator {
  previousResult;
  #signalState;
  #previousSignalState;
  setResult(value, replace) {
    if (replace) {
      this.result = this.previousResult;
    }
    this.previousResult = this.result;
    if (!replace) {
      this.#previousSignalState = this.#signalState ?? this.calculateSignalState(void 0);
    }
    this.#signalState = this.calculateSignalState(value);
    return this.result = value;
  }
  getSignal() {
    const currentState = this.result === void 0 || this.#signalState === void 0 ? this.calculateSignalState(this.getResult()) : this.#signalState;
    const hasChanged = this.#previousSignalState !== void 0 && this.#previousSignalState !== currentState;
    return {
      hasChanged,
      state: currentState
    };
  }
};
var ZeroCrossSeries = class extends TrendIndicatorSeries {
  calculateSignalState(result) {
    if (result === null || result === void 0) {
      return TradingSignal.UNKNOWN;
    }
    if (result > 0) {
      return TradingSignal.BULLISH;
    }
    if (result < 0) {
      return TradingSignal.BEARISH;
    }
    return TradingSignal.SIDEWAYS;
  }
};
var ThresholdCrossSeries = class extends TrendIndicatorSeries {
  #overbought;
  #oversold;
  constructor({ overbought, oversold }) {
    super();
    if (!Number.isFinite(overbought) || !Number.isFinite(oversold) || oversold > overbought) {
      throw new Error(`The oversold threshold ("${oversold}") has to be at or below the overbought threshold ("${overbought}").`);
    }
    this.#overbought = overbought;
    this.#oversold = oversold;
  }
  calculateSignalState(result) {
    if (result === null || result === void 0) {
      return TradingSignal.UNKNOWN;
    }
    if (result <= this.#oversold) {
      return TradingSignal.BEARISH;
    }
    if (result >= this.#overbought) {
      return TradingSignal.BULLISH;
    }
    return TradingSignal.SIDEWAYS;
  }
};

// node_modules/trading-signals/dist/util/array/pushUpdate.js
function pushUpdate({ array, item, maxLength, replace }) {
  if (array.length > 0 && replace === true) {
    array[array.length - 1] = item;
  } else {
    array.push(item);
  }
  if (array.length > maxLength) {
    return array.shift();
  }
  return null;
}

// node_modules/trading-signals/dist/momentum/MOM/MOM.js
var MOM = class extends ZeroCrossSeries {
  inputShape = IndicatorInputShape.PRICE;
  #history;
  #historyLength;
  interval;
  constructor(interval) {
    super();
    this.interval = interval;
    this.#historyLength = interval + 1;
    this.#history = [];
  }
  getRequiredInputs() {
    return this.#historyLength;
  }
  update(value, replace) {
    pushUpdate({ array: this.#history, item: value, maxLength: this.#historyLength, replace });
    if (this.#history.length === this.#historyLength) {
      return this.setResult(value - this.#history[0], replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/trend/MA/MovingAverage.js
var MovingAverage = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.PRICE;
  interval;
  #slope;
  constructor(interval) {
    super();
    this.interval = interval;
    this.#slope = new MOM(interval);
  }
  setResult(value, replace) {
    const result = super.setResult(value, replace);
    if (this.isStable) {
      this.#slope.update(result, replace);
    }
    return result;
  }
  getSignal() {
    return this.#slope.getSignal();
  }
};

// node_modules/trading-signals/dist/util/math/getAverage.js
function getAverage(values) {
  return values.length ? values.reduce((sum2, x) => sum2 + x, 0) / values.length : 0;
}

// node_modules/trading-signals/dist/trend/SMA/SMA.js
var SMA = class extends MovingAverage {
  prices = [];
  getRequiredInputs() {
    return this.interval;
  }
  update(price, replace) {
    pushUpdate({ array: this.prices, item: price, maxLength: this.interval, replace });
    if (this.prices.length === this.interval) {
      return this.setResult(getAverage(this.prices), replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/trend/EMA/EMA.js
var EMA = class extends MovingAverage {
  #pricesCounter = 0;
  #weightFactor;
  interval;
  constructor(interval) {
    super(interval);
    this.interval = interval;
    this.#weightFactor = 2 / (this.interval + 1);
  }
  getRequiredInputs() {
    return this.interval;
  }
  update(price, replace) {
    if (!replace || this.#pricesCounter === 0) {
      this.#pricesCounter++;
    }
    const previous = replace ? this.previousResult : this.result;
    return this.setResult(price * this.#weightFactor + (previous ?? price) * (1 - this.#weightFactor), replace);
  }
  getResultOrThrow() {
    if (this.#pricesCounter < this.interval) {
      throw new NotEnoughDataError(this.getRequiredInputs());
    }
    return this.result;
  }
  get isStable() {
    try {
      this.getResultOrThrow();
      return true;
    } catch {
      return false;
    }
  }
};

// node_modules/trading-signals/dist/util/candle/getTrueRange.js
function getTrueRange({ high, low }, previousClose) {
  const highLow = high - low;
  if (previousClose === void 0) {
    return highLow;
  }
  return Math.max(highLow, Math.abs(high - previousClose), Math.abs(low - previousClose));
}

// node_modules/trading-signals/dist/trend/WSMA/WSMA.js
var WSMA = class extends MovingAverage {
  #indicator;
  #smoothingFactor;
  constructor(interval) {
    super(interval);
    this.#indicator = new SMA(interval);
    this.#smoothingFactor = 1 / this.interval;
  }
  getRequiredInputs() {
    return this.interval;
  }
  update(price, replace) {
    const sma = this.#indicator.update(price, replace);
    const previous = replace ? this.previousResult : this.result;
    if (previous !== void 0) {
      const smoothed = (price - previous) * this.#smoothingFactor;
      return this.setResult(smoothed + previous, replace);
    }
    if (sma !== null) {
      return this.setResult(sma, replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/momentum/RSI/RSI.js
var RSI = class extends ThresholdCrossSeries {
  inputShape = IndicatorInputShape.PRICE;
  #previousPrices = [];
  #avgGain;
  #avgLoss;
  #maxValue = 100;
  interval;
  constructor(interval, SmoothingIndicator = WSMA, { overbought = 70, oversold = 30 } = {}) {
    super({ overbought, oversold });
    this.interval = interval;
    this.#avgGain = new SmoothingIndicator(this.interval);
    this.#avgLoss = new SmoothingIndicator(this.interval);
  }
  getRequiredInputs() {
    return this.#avgGain.getRequiredInputs() + 1;
  }
  update(price, replace) {
    pushUpdate({ array: this.#previousPrices, item: price, maxLength: this.interval, replace });
    if (this.#previousPrices.length < 2) {
      return null;
    }
    const currentPrice = price;
    const previousPrice = this.#previousPrices[this.#previousPrices.length - 2];
    if (currentPrice > previousPrice) {
      this.#avgLoss.update(0, replace);
      this.#avgGain.update(price - previousPrice, replace);
    } else {
      this.#avgLoss.update(previousPrice - currentPrice, replace);
      this.#avgGain.update(0, replace);
    }
    if (this.#avgGain.isStable) {
      const avgLoss = this.#avgLoss.getResultOrThrow();
      if (avgLoss === 0) {
        return this.setResult(100, replace);
      }
      const relativeStrength = this.#avgGain.getResultOrThrow() / avgLoss;
      return this.setResult(this.#maxValue - this.#maxValue / (relativeStrength + 1), replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/momentum/MACD/MACD.js
var MACD = class extends TrendIndicator {
  inputShape = IndicatorInputShape.PRICE;
  prices = [];
  short;
  long;
  signal;
  constructor(short, long, signal) {
    super();
    this.short = short;
    this.long = long;
    this.signal = signal;
  }
  getRequiredInputs() {
    return this.long.getRequiredInputs();
  }
  update(price, replace) {
    pushUpdate({ array: this.prices, item: price, maxLength: this.long.interval, replace });
    const short = this.short.update(price, replace);
    const long = this.long.update(price, replace);
    if (this.prices.length === this.long.interval) {
      const macd = short - long;
      const signal = this.signal.update(macd, replace);
      return this.setResult({
        histogram: macd - signal,
        macd,
        signal
      }, replace);
    }
    return null;
  }
  calculateSignalState(result) {
    const hasResult = result !== null && result !== void 0;
    const isBullish = hasResult && result.histogram > 0;
    const isBearish = hasResult && result.histogram < 0;
    switch (true) {
      case !hasResult:
        return TradingSignal.UNKNOWN;
      case isBullish:
        return TradingSignal.BULLISH;
      case isBearish:
      default:
        return TradingSignal.BEARISH;
    }
  }
};

// node_modules/trading-signals/dist/volatility/TR/TR.js
var TR = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #previousCandle;
  #twoPreviousCandle;
  getRequiredInputs() {
    return 1;
  }
  update(candle, replace) {
    if (this.#previousCandle && replace) {
      this.#previousCandle = this.#twoPreviousCandle;
    }
    const trueRange = getTrueRange(candle, this.#previousCandle?.close);
    this.#twoPreviousCandle = this.#previousCandle;
    this.#previousCandle = candle;
    return this.setResult(trueRange, replace);
  }
};

// node_modules/trading-signals/dist/volatility/ATR/ATR.js
var ATR = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #tr;
  #smoothing;
  interval;
  constructor(interval, SmoothingIndicator = WSMA) {
    super();
    this.interval = interval;
    this.#tr = new TR();
    this.#smoothing = new SmoothingIndicator(interval);
  }
  getRequiredInputs() {
    return this.#smoothing.getRequiredInputs();
  }
  update(candle, replace) {
    const trueRange = this.#tr.update(candle, replace);
    this.#smoothing.update(trueRange, replace);
    if (this.#smoothing.isStable) {
      return this.setResult(this.#smoothing.getResultOrThrow(), replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/trend/HT/HilbertTransform.js
var RAD_TO_DEG = 180 / Math.PI;

// node_modules/trading-signals/dist/trend/KAMA/KAMA.js
var KAMA = class _KAMA extends MovingAverage {
  static #FAST = 2 / (2 + 1);
  static #SLOW = 2 / (30 + 1);
  #prices = [];
  getRequiredInputs() {
    return this.interval;
  }
  update(price, replace) {
    pushUpdate({ array: this.#prices, item: price, maxLength: this.interval + 1, replace });
    if (this.#prices.length < this.interval) {
      return null;
    }
    if (this.#prices.length === this.interval) {
      return this.setResult(price, replace);
    }
    let volatility = 0;
    for (let i = 1; i < this.#prices.length; i++) {
      volatility += Math.abs(this.#prices[i] - this.#prices[i - 1]);
    }
    const netChange = Math.abs(price - this.#prices[0]);
    const efficiencyRatio = volatility === 0 ? 1 : netChange / volatility;
    const smoothing = (efficiencyRatio * (_KAMA.#FAST - _KAMA.#SLOW) + _KAMA.#SLOW) ** 2;
    const previous = replace ? this.previousResult : this.result;
    return this.setResult(previous + smoothing * (price - previous), replace);
  }
};

// node_modules/trading-signals/dist/trend/MAMA/MAMA.js
var RAD_TO_DEG2 = 180 / Math.PI;

// src/research/rules.ts
var defaultsSMC = {
  left: 2,
  right: 2,
  obLookback: 12,
  gapBps: 0,
  useBody: false,
  breakBy: "close",
  expiry: 200
};
var names = {
  smc: "SMC \u7ED3\u6784",
  trend: "\u8D8B\u52BF",
  volume: "\u91CF\u4EF7",
  capital: "\u5408\u7EA6\u8D44\u91D1",
  composite: "\u7EFC\u5408"
};
var factors = {
  bos: "\u7ED3\u6784\u7A81\u7834",
  choch: "\u7ED3\u6784\u8F6C\u5411",
  fvg: "\u6709\u6548\u7F3A\u53E3",
  ob: "\u6709\u6548\u8BA2\u5355\u5757",
  sweep: "\u6D41\u52A8\u6027\u626B\u53D6",
  ma: "\u5747\u7EBF\u6392\u5217",
  macd: "MACD",
  higher: "\u9AD8\u5468\u671F\u8D8B\u52BF",
  relativeVolume: "\u76F8\u5BF9\u6210\u4EA4\u91CF",
  buyRatio: "\u4E3B\u52A8\u4E70\u5165\u5360\u6BD4",
  change: "\u4EF7\u683C\u53D8\u5316 %",
  oi: "\u6301\u4ED3\u91CF\u53D8\u5316 %",
  funding: "\u8D44\u91D1\u8D39\u7387 %",
  ratio: "\u8D26\u6237\u591A\u7A7A\u6BD4"
};
var builtins = {
  smc: { weights: { bos: 25, choch: 20, fvg: 20, ob: 20, sweep: 15 } },
  trend: { weights: { ma: 35, macd: 25, higher: 40 } },
  volume: { weights: { relativeVolume: 30, buyRatio: 40, change: 30 } },
  capital: { weights: { oi: 40, funding: 30, ratio: 30 } },
  composite: { weights: { smc: 35, trend: 25, volume: 20, capital: 20 } }
};
var signals = [
  "bos",
  "choch",
  "fvg",
  "ob",
  "sweep",
  "touchFvg",
  "touchOb",
  "trend",
  "higher",
  "ma",
  "macd",
  "score",
  "rsi",
  "volumeRatio",
  "close",
  "change",
  "oi",
  "funding",
  "ratio",
  "buyRatio"
];
var example = {
  interval: "15m",
  higher: "4h",
  side: "long",
  model: "trend",
  all: [{ key: "higher" }, { key: "score", op: "gte", value: 60 }],
  sequence: [{ key: "bos", within: 16 }, { key: "touchFvg" }],
  capital: 1e4,
  sizing: "percent",
  size: 10,
  stopPct: 1,
  stopAt: "percent",
  targets: [
    { r: 1, percent: 50 },
    { r: 2, percent: 50 }
  ],
  adds: [],
  breakEvenR: 1,
  trailPct: 1,
  feeBps: 5,
  slippageBps: 2,
  splitPct: 70
};
function requireOK(ok, reason) {
  if (!ok) throw Error(reason);
}
function range(n, lo, hi, k, int = false) {
  requireOK(
    typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi && (!int || Number.isInteger(n)),
    k + " \u8D85\u51FA\u8303\u56F4 " + lo + "\u2026" + hi
  );
}
function fields(v, keys) {
  requireOK(v && typeof v === "object" && !Array.isArray(v), "\u9700\u8981\u914D\u7F6E\u5BF9\u8C61");
  for (const k of Object.keys(v)) requireOK(keys.includes(k), "\u4E0D\u652F\u6301\u7684\u914D\u7F6E\u9879 " + k);
}
function options(v = {}) {
  fields(v, Object.keys(defaultsSMC));
  const o = { ...defaultsSMC, ...v };
  for (const k of ["left", "right", "obLookback"]) range(o[k], 1, 100, k, true);
  range(o.expiry, 1, 1e5, "expiry", true);
  range(o.gapBps, 0, 1e4, "gapBps");
  requireOK(["close", "wick"].includes(o.breakBy) && typeof o.useBody === "boolean", "\u7ED3\u6784\u53C2\u6570\u65E0\u6548");
  return o;
}
function modelConfig(v) {
  fields(v, ["weights", "thresholds", "lookback", "veto", "interval", "higher", "smc"]);
  fields(v.weights, [...Object.keys(factors), "smc", "trend", "volume", "capital"]);
  let sum2 = 0;
  for (const [k, w2] of Object.entries(v.weights)) {
    range(w2, 0, 1e4, k);
    sum2 += w2;
  }
  requireOK(sum2 > 0, "\u8BF7\u914D\u7F6E\u6B63\u6743\u91CD");
  if (v.lookback !== void 0) range(v.lookback, 1, Number.MAX_SAFE_INTEGER, "lookback", true);
  if (v.veto !== void 0)
    requireOK(["oppositeHigher", "oppositeStructure"].includes(v.veto), "\u5426\u51B3\u6761\u4EF6\u65E0\u6548");
  if (v.interval) period(v.interval);
  if (v.higher) period(v.higher);
  if (v.thresholds) {
    fields(v.thresholds, ["relativeVolume", "buyRatio", "change", "oi", "funding", "ratio"]);
    for (const [k, t] of Object.entries(v.thresholds)) {
      fields(t, ["long", "short", "invert"]);
      range(t.long, -1e9, 1e9, k);
      range(t.short, -1e9, 1e9, k);
      if (t.invert != null) requireOK(typeof t.invert === "boolean", "invert \u9700\u4E3A\u5E03\u5C14\u503C");
    }
  }
  options(v.smc);
  return v;
}
var isModelId = (s) => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function strategyConfig(v) {
  fields(v, [...Object.keys(example), "smc", "any", "exit"]);
  period(v.higher);
  period(v.interval);
  requireOK(["long", "short", "both"].includes(v.side), "\u7F3A\u65B9\u5411");
  if (typeof v.model === "string")
    requireOK(
      Object.hasOwn(builtins, v.model) || isModelId(v.model),
      "\u8BF7\u5F15\u7528\u5185\u7F6E\u6A21\u578B\u540D\u79F0\u3001\u5DF2\u4FDD\u5B58\u8BC4\u5206\u6A21\u578B\u7248\u672C ID \u6216\u5D4C\u5165\u6A21\u578B\u914D\u7F6E"
    );
  else modelConfig(v.model);
  options(v.smc);
  for (const group of [v.all, v.any ?? [], v.sequence ?? [], v.exit ?? []]) {
    requireOK(Array.isArray(group), "\u6761\u4EF6\u9700\u4E3A\u6570\u7EC4");
    for (const c of group) {
      fields(c, ["key", "op", "value", "within", "opposite"]);
      requireOK(signals.includes(c.key), "\u672A\u77E5\u4FE1\u53F7 " + c.key);
      if (c.within !== void 0) range(c.within, 1, Number.MAX_SAFE_INTEGER, "within", true);
      if (c.opposite !== void 0) requireOK(typeof c.opposite === "boolean", "opposite \u65E0\u6548");
      if (c.op || c.value !== void 0 || signals.indexOf(c.key) >= signals.indexOf("score")) {
        requireOK(["gt", "gte", "lt", "lte", "eq"].includes(c.op ?? ""), "\u8BF7\u586B\u5199\u6BD4\u8F83\u7B26");
        range(c.value, -1e18, 1e18, c.key);
      }
    }
  }
  requireOK(v.all.length || v.any?.length || v.sequence?.length, "\u8BF7\u63D0\u4F9B\u5165\u573A\u6761\u4EF6");
  requireOK(["fixed", "percent", "risk"].includes(v.sizing), "\u4ED3\u4F4D\u65B9\u5F0F\u65E0\u6548");
  requireOK(["swing", "ob", "percent"].includes(v.stopAt ?? "percent"), "\u6B62\u635F\u7C7B\u578B\u65E0\u6548");
  range(v.capital, 1e-8, 1e15, "capital");
  range(v.size, 1e-8, v.sizing === "fixed" ? 1e15 : 100, "size");
  range(v.stopPct, 1e-5, 99, "stopPct");
  range(v.trailPct ?? 0, 0, 99, "trailPct");
  range(v.breakEvenR ?? 0, 0, 1e6, "breakEvenR");
  range(v.feeBps, 0, 1e3, "feeBps");
  range(v.slippageBps, 0, 1e3, "slippageBps");
  range(v.splitPct ?? 70, 1, 99, "splitPct");
  for (const levels of [v.targets, v.adds ?? []]) {
    requireOK(Array.isArray(levels), "\u5206\u6279\u53C2\u6570\u65E0\u6548");
    let prev = 0;
    for (const x of levels) {
      fields(x, ["r", "percent"]);
      range(x.r, 1e-6, 1e6, "r");
      range(x.percent, 1e-6, 100, "percent");
      requireOK(x.r > prev, "R \u500D\u6570\u5E94\u9012\u589E");
      prev = x.r;
    }
  }
  requireOK(v.targets.reduce((s, t) => s + t.percent, 0) <= 100.000001, "\u6B62\u76C8\u6BD4\u4F8B\u5408\u8BA1\u8D85\u8FC7 100%");
  return v;
}
function maxRuleWithin(r, m) {
  const seqSpan = (r.sequence ?? []).reduce((acc, c) => acc + (c.within ?? 1), 0);
  const ruleMax = Math.max(
    1,
    seqSpan,
    ...[...r.all, ...r.any ?? [], ...r.exit ?? []].map((c) => c.within ?? 1)
  );
  return Math.max(200, ruleMax, m?.lookback ?? 12, r.smc?.expiry ?? m?.smc?.expiry ?? 200);
}
function needsCapital(m) {
  return ["capital", "oi", "funding", "ratio"].some((k) => m.weights[k] > 0);
}
function higherFor(i) {
  return {
    "1m": "15m",
    "3m": "15m",
    "5m": "1h",
    "15m": "4h",
    "30m": "4h",
    "1h": "4h",
    "4h": "1d",
    "1d": "1w",
    "1w": "1w"
  }[i];
}

// src/research/engine.ts
var Structure = class {
  cfg;
  events = [];
  zones = [];
  active = [];
  direction = 0;
  window = [];
  last = {};
  high;
  low;
  used = /* @__PURE__ */ new Set();
  index = -1;
  constructor(config2 = {}) {
    this.cfg = options(config2);
  }
  step(b) {
    const { left, right, expiry, obLookback, breakBy, gapBps, useBody } = this.cfg;
    const index = ++this.index;
    const add2 = (kind, direction, price, from) => {
      const event = { kind, price, direction, time: b.time, confirmed: b.end + 1, origin: from, index };
      this.events.push(event);
      this.last[kind + direction] = event;
      return event;
    };
    this.active = this.active.filter((z) => {
      const up = z.direction === 1;
      if (index - z.index > expiry) z.status = "expired";
      else if (up ? b.close < z.low : b.close > z.high) z.status = "invalid";
      else if (b.low <= z.high && b.high >= z.low) {
        if (z.status === "fresh")
          add2(z.kind === "fvg" ? "touchFvg" : "touchOb", z.direction, up ? z.high : z.low, z.time);
        z.status = (up ? b.low <= z.low : b.high >= z.high) ? "filled" : "partial";
      }
      if (z.status === "fresh" || z.status === "partial") return true;
      z.until = b.time;
      return false;
    });
    const zone = (kind, d, low, high, t) => {
      if (high <= low) return;
      const z = { kind, direction: d, time: t, index, confirmed: b.end + 1, low, high, status: "fresh" };
      this.zones.push(z);
      this.active.push(z);
      add2(kind, d, low, t);
    };
    const w2 = this.window;
    const a = w2.at(-2);
    if (a && b.low > a.high * (1 + gapBps / 1e4)) zone("fvg", 1, a.high, b.low, a.time);
    if (a && b.high < a.low * (1 - gapBps / 1e4)) zone("fvg", -1, b.high, a.low, a.time);
    const check = (d, p) => {
      if (!p || this.used.has(p.index)) return;
      const extreme = d > 0 ? b.high : b.low;
      if ((extreme - p.price) * d <= 0) return;
      if (breakBy === "close" && (b.close - p.price) * d <= 0) {
        if ((b.close - p.price) * d < 0) add2("sweep", d > 0 ? -1 : 1, p.price, p.origin);
        return;
      }
      this.used.add(p.index);
      add2(!this.direction ? "break" : this.direction === d ? "bos" : "choch", d, p.price, p.origin);
      this.direction = d;
      const source2 = w2.slice(-obLookback).reverse().find((x) => (x.close - x.open) * d < 0);
      if (source2)
        zone(
          "ob",
          d,
          useBody ? Math.min(source2.open, source2.close) : source2.low,
          useBody ? Math.max(source2.open, source2.close) : source2.high,
          source2.time
        );
    };
    if (breakBy === "wick" && this.high && this.low && b.high > this.high.price && b.low < this.low.price) {
      if (b.close > b.open) check(1, this.high);
      else if (b.close < b.open) check(-1, this.low);
    } else {
      check(1, this.high);
      check(-1, this.low);
    }
    w2.push(b);
    if (w2.length >= left + right + 1) {
      const section = w2.slice(-left - right - 1), p = section[left];
      if (section.every((x) => x === p || x.high < p.high)) {
        const k = this.high ? p.high > this.high.price ? "HH" : p.high < this.high.price ? "LH" : "EQH" : "H";
        if (this.high) this.used.delete(this.high.index);
        this.high = add2(k, 1, p.high, p.time);
      } else if (section.every((x) => x === p || x.low > p.low)) {
        const k = this.low ? p.low > this.low.price ? "HL" : p.low < this.low.price ? "LL" : "EQL" : "L";
        if (this.low) this.used.delete(this.low.index);
        this.low = add2(k, -1, p.low, p.time);
      }
      if (!this.direction && this.high && this.low) {
        if (this.high.kind === "HH" && this.low.kind === "HL") this.direction = 1;
        if (this.high.kind === "LH" && this.low.kind === "LL") this.direction = -1;
      }
    }
    if (w2.length > Math.max(obLookback, left + right + 1)) w2.shift();
    if (this.events.length > 5e3) this.events.splice(0, 1e3);
    if (this.zones.length > 5e3) this.zones.splice(0, 1e3);
  }
  recent(key2, d, within) {
    return (this.last[key2 + d]?.index ?? -Infinity) > this.index - within;
  }
  view() {
    return {
      direction: this.direction,
      high: this.high,
      low: this.low,
      events: this.events.slice(-150),
      zones: this.zones.slice(-100),
      rules: this.cfg
    };
  }
};
function structure(bars, config2, now = Date.now()) {
  const smc = new Structure(config2);
  for (const b of bars) if (b.end < now) smc.step(b);
  return smc.view();
}
function fundingExpiry(f) {
  const minute = Math.ceil(f.ts / 6e4) * 6e4;
  return (minute - f.ts <= 1e3 ? minute : f.ts) + (f.hours ?? 8) * 36e5;
}
var valid = (n) => typeof n === "number" && Number.isFinite(n);
var Technical = class {
  ma = [20, 50, 200].map((n) => new SMA(n));
  macd = new MACD(new EMA(12), new EMA(26), new EMA(9));
  rsi = new RSI(14);
  atr = new ATR(14);
  vol = [];
  previous;
  update(b) {
    const [ma20, ma50, ma200] = this.ma.map((m) => m.add(b.close));
    const hist = this.macd.add(b.close)?.histogram;
    const ma = valid(ma200) && valid(ma20) && valid(ma50) ? ma20 > ma50 && ma50 > ma200 ? 1 : ma20 < ma50 && ma50 < ma200 ? -1 : 0 : null;
    const change = this.previous ? (b.close / this.previous - 1) * 100 : null;
    this.previous = b.close;
    const avg = this.vol.length === 20 ? this.vol.reduce((x, y) => x + y) / 20 : 0;
    const volumeRatio = avg > 0 && valid(b.volume) ? b.volume / avg : null;
    this.vol.push(b.volume ?? NaN);
    if (this.vol.length > 20) this.vol.shift();
    return {
      ma20,
      ma50,
      ma200,
      ma,
      macd: valid(hist) ? Math.sign(hist) : null,
      hist,
      rsi: this.rsi.add(b.close),
      atr: this.atr.add(b),
      change,
      volumeRatio,
      buyRatio: b.quote && valid(b.buy) ? b.buy / b.quote : null,
      close: b.close
    };
  }
};
function round2(n) {
  return Math.round(n * 100) / 100;
}
function score(m, v, s, side, detail = true) {
  const d = side === "long" ? 1 : -1;
  const parts = [];
  const within = m.lookback ?? 12;
  let vetoed = false;
  const raw = { ...v, relativeVolume: v.volumeRatio };
  function factor(k) {
    if (["bos", "choch", "fvg", "ob", "sweep"].includes(k) && s.index + 1 < Math.max(s.cfg.left + s.cfg.right + 1, within))
      return null;
    if (["bos", "choch", "sweep"].includes(k)) return +s.recent(k, d, within);
    if (k === "fvg" || k === "ob") return +s.active.some((z) => z.kind === k && z.direction === d);
    const n = raw[k];
    if (!valid(n)) return null;
    const t = m.thresholds?.[k];
    if (t) return +((n - t[side]) * d * (t.invert ? -1 : 1) >= 0);
    switch (k) {
      case "ma":
      case "macd":
      case "higher":
        return +(n === d);
      case "relativeVolume":
        return valid(v.change) ? +(v.change * d > 0) * Math.min(1, n / 2) : null;
      case "buyRatio":
        return Math.max(0, Math.min(1, 0.5 + d * (n - 0.5) * 5));
      case "change":
        return Math.min(1, Math.max(0, n * d));
      case "oi":
        return valid(v.change) ? +(n > 0 && v.change * d > 0) : null;
      case "funding":
        return n === 0 ? 0.5 : +(n * d < 0);
      case "ratio":
        return n === 1 ? 0.5 : +((n - 1) * d < 0);
      default:
        return null;
    }
  }
  const sum2 = Object.values(m.weights).reduce((a, b) => a + b, 0);
  let available = 0, total = 0;
  function collect(weights, scale) {
    for (const [k, w2] of Object.entries(weights)) {
      if (!w2) continue;
      const weight = w2 * scale;
      if (Object.hasOwn(builtins, k)) {
        collect(builtins[k].weights, weight / 100);
        continue;
      }
      const hit2 = factor(k);
      if (hit2 != null) {
        available += weight;
        total += hit2 * weight;
      }
      if (detail)
        parts.push({
          key: k,
          label: factors[k],
          value: raw[k] ?? hit2,
          weight: round2(weight),
          points: hit2 == null ? null : round2(hit2 * weight)
        });
    }
  }
  collect(m.weights, 100 / sum2);
  if (m.veto === "oppositeHigher" && !valid(v.higher))
    return { score: null, coverage: round2(available), parts, missing: "\u7F3A\u5C11\u9AD8\u5468\u671F", vetoed: false };
  vetoed = m.veto === "oppositeHigher" && v.higher === -d || m.veto === "oppositeStructure" && s.direction === -d;
  return {
    score: available < 99.999999 ? null : vetoed ? 0 : round2(total),
    coverage: round2(available),
    parts,
    vetoed
  };
}
function preset(key2, spot) {
  if (key2 === "composite" && spot) return { weights: { smc: 35, trend: 25, volume: 20 } };
  if (!Object.hasOwn(builtins, key2)) throw Error("\u8BC4\u5206\u6A21\u578B\u4E0D\u5B58\u5728");
  return builtins[key2];
}
var Engine = class {
  constructor(data, model, config2) {
    this.data = data;
    this.model = model;
    this.s = new Structure(config2 ?? model.smc);
  }
  s;
  tech = new Technical();
  higher = new Technical();
  hi = 0;
  oi = 0;
  fi = 0;
  h = {};
  step(b) {
    const { higher, metrics, funding } = this.data;
    while (this.hi < higher.length && higher[this.hi].end <= b.end)
      this.h = this.higher.update(higher[this.hi++]);
    while (this.oi < metrics.length && metrics[this.oi].ts + 3e5 <= b.end + 1) this.oi++;
    while (this.fi < funding.length && funding[this.fi].ts <= b.end) this.fi++;
    const o = metrics[this.oi - 1], before = metrics[this.oi - 2], f = funding[this.fi - 1];
    const fresh = o && b.end - o.ts < 6e5;
    this.s.step(b);
    const hasOi = Boolean(fresh && valid(o?.oi) && o.oi >= 0);
    const hasPrevOi = Boolean(valid(before?.oi) && before.oi > 0);
    const values = {
      ...this.tech.update(b),
      trend: this.s.direction,
      higher: this.h.ma ?? null,
      higherEnd: higher[this.hi - 1]?.end,
      oi: hasOi && hasPrevOi && o.ts - before.ts === 3e5 ? (o.oi / before.oi - 1) * 100 : null,
      oiValue: hasOi ? o.oi : null,
      ratio: fresh && valid(o?.ratio) ? o.ratio : null,
      metricsTime: o?.ts,
      funding: f && b.end <= fundingExpiry(f) ? f.rate * 100 : null,
      fundingTime: f?.ts
    };
    const signals2 = {};
    for (const e of this.s.events.slice(-24)) {
      if (e.index === this.s.index) signals2[e.kind + e.direction] = 1;
    }
    const stop = (d) => {
      const z = this.s.active.findLast((z2) => z2.kind === "ob" && z2.direction === d);
      return { swing: d === 1 ? this.s.low?.price : this.s.high?.price, ob: d === 1 ? z?.low : z?.high };
    };
    return {
      bar: b,
      values,
      signals: signals2,
      scores: {
        long: score(this.model, values, this.s, "long", false).score,
        short: score(this.model, values, this.s, "short", false).score
      },
      stop: { long: stop(1), short: stop(-1) }
    };
  }
};
function analyze(data, m, spot, config2) {
  const eng = new Engine(data, m, config2);
  let frame;
  const frames = [];
  for (const b of data.bars) {
    frame = eng.step(b);
    frames.push(frame);
  }
  if (!frame) throw Error("\u6CA1\u6709\u5DF2\u6536\u76D8\u6570\u636E");
  const both = (model) => ({
    long: score(model, frame.values, eng.s, "long"),
    short: score(model, frame.values, eng.s, "short")
  });
  const models = Object.fromEntries(
    Object.keys(names).filter((k) => !spot || k !== "capital").map((k) => [k, both(preset(k, spot))])
  );
  return { frame, frames, models, selected: both(m), smc: eng.s.view() };
}
function ruleSide(c, side) {
  return c.opposite ? side === "long" ? "short" : "long" : side;
}
function hit(frames, i, c, side) {
  const direction = ruleSide(c, side);
  const d = direction === "long" ? 1 : -1;
  for (let j = i; j >= 0 && j > i - (c.within ?? 1); j--) {
    const f = frames[j];
    const x = c.key === "score" ? f.scores[direction] : f.values[c.key] ?? f.signals[c.key + d];
    if (!valid(x)) continue;
    if (!c.op) {
      if (["trend", "higher", "ma", "macd"].includes(c.key) ? x === d : x === 1) return true;
      continue;
    }
    const n = c.value;
    if (c.op === "gt" ? x > n : c.op === "gte" ? x >= n : c.op === "lt" ? x < n : c.op === "lte" ? x <= n : x === n)
      return true;
  }
  return false;
}
function matches(frames, i, r, side) {
  if (i < 0 || r.side !== "both" && r.side !== side) return false;
  if (!r.all.every((x) => hit(frames, i, x, side)) || r.any?.length && !r.any.some((x) => hit(frames, i, x, side)))
    return false;
  let at = i;
  const seq = r.sequence ?? [];
  for (let j = seq.length - 1; j >= 0; j--) {
    const c = seq[j], limit = Math.max(0, at - (c.within ?? 1) + 1);
    while (at >= limit && !hit(frames, at, { ...c, within: 1 }, side)) at--;
    if (at < limit) return false;
    at--;
  }
  return true;
}

// src/research/history.ts
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, statSync, existsSync, copyFileSync, constants, realpathSync } from "node:fs";
import { join, isAbsolute } from "node:path";

// node_modules/fflate/esm/index.mjs
import { createRequire } from "module";
var require2 = createRequire("/");
var Worker;
try {
  Worker = require2("worker_threads").Worker;
} catch (e) {
}
var u8 = Uint8Array;
var u16 = Uint16Array;
var i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = function(eb, start) {
  var b = new u16(31);
  for (var i = 0; i < 31; ++i) {
    b[i] = start += 1 << eb[i - 1];
  }
  var r = new i32(b[30]);
  for (var i = 1; i < 30; ++i) {
    for (var j = b[i]; j < b[i + 1]; ++j) {
      r[j] = j - b[i] << 5 | i;
    }
  }
  return { b, r };
};
var _a = freb(fleb, 2);
var fl = _a.b;
var revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
var fd = _b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (i = 0; i < 32768; ++i) {
  x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var x;
var i;
var hMap = (function(cd, mb, r) {
  var s = cd.length;
  var i = 0;
  var l = new u16(mb);
  for (; i < s; ++i) {
    if (cd[i])
      ++l[cd[i] - 1];
  }
  var le = new u16(mb);
  for (i = 1; i < mb; ++i) {
    le[i] = le[i - 1] + l[i - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i = 0; i < s; ++i) {
      if (cd[i]) {
        var sv = i << 4 | cd[i];
        var r_1 = mb - cd[i];
        var v = le[cd[i] - 1]++ << r_1;
        for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
          co[rev[v] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i = 0; i < s; ++i) {
      if (cd[i]) {
        co[i] = rev[le[cd[i] - 1]++] >> 15 - cd[i];
      }
    }
  }
  return co;
});
var flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i;
var fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
var max2 = function(a) {
  var m = a[0];
  for (var i = 1; i < a.length; ++i) {
    if (a[i] > m)
      m = a[i];
  }
  return m;
};
var bits = function(d, p, m) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
};
var bits16 = function(d, p) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
};
var shft = function(p) {
  return (p + 7) / 8 | 0;
};
var slc = function(v, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  return new u8(v.subarray(s, e));
};
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  "no callback",
  "invalid UTF-8 data",
  "extra field too long",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data"
  // determined by unknown compression method
];
var err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
};
var inflt = function(dat, st, buf, dict) {
  var sl = dat.length, dl = dict ? dict.length : 0;
  if (!sl || st.f && !st.l)
    return buf || new u8(0);
  var noBuf = !buf;
  var resize = noBuf || st.i != 2;
  var noSt = st.i;
  if (noBuf)
    buf = new u8(sl * 3);
  var cbuf = function(l2) {
    var bl = buf.length;
    if (l2 > bl) {
      var nbuf = new u8(Math.max(bl * 2, l2));
      nbuf.set(buf);
      buf = nbuf;
    }
  };
  var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
  var tbts = sl * 8;
  do {
    if (!lm) {
      final = bits(dat, pos, 1);
      var type = bits(dat, pos + 1, 3);
      pos += 3;
      if (!type) {
        var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
        if (t > sl) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + l);
        buf.set(dat.subarray(s, t), bt);
        st.b = bt += l, st.p = pos = t * 8, st.f = final;
        continue;
      } else if (type == 1)
        lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
      else if (type == 2) {
        var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
        var tl = hLit + bits(dat, pos + 5, 31) + 1;
        pos += 14;
        var ldt = new u8(tl);
        var clt = new u8(19);
        for (var i = 0; i < hcLen; ++i) {
          clt[clim[i]] = bits(dat, pos + i * 3, 7);
        }
        pos += hcLen * 3;
        var clb = max2(clt), clbmsk = (1 << clb) - 1;
        var clm = hMap(clt, clb, 1);
        for (var i = 0; i < tl; ) {
          var r = clm[bits(dat, pos, clbmsk)];
          pos += r & 15;
          var s = r >> 4;
          if (s < 16) {
            ldt[i++] = s;
          } else {
            var c = 0, n = 0;
            if (s == 16)
              n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i - 1];
            else if (s == 17)
              n = 3 + bits(dat, pos, 7), pos += 3;
            else if (s == 18)
              n = 11 + bits(dat, pos, 127), pos += 7;
            while (n--)
              ldt[i++] = c;
          }
        }
        var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
        lbt = max2(lt);
        dbt = max2(dt);
        lm = hMap(lt, lbt, 1);
        dm = hMap(dt, dbt, 1);
      } else
        err(1);
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
    }
    if (resize)
      cbuf(bt + 131072);
    var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
    var lpos = pos;
    for (; ; lpos = pos) {
      var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
      pos += c & 15;
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
      if (!c)
        err(2);
      if (sym < 256)
        buf[bt++] = sym;
      else if (sym == 256) {
        lpos = pos, lm = null;
        break;
      } else {
        var add2 = sym - 254;
        if (sym > 264) {
          var i = sym - 257, b = fleb[i];
          add2 = bits(dat, pos, (1 << b) - 1) + fl[i];
          pos += b;
        }
        var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
        if (!d)
          err(3);
        pos += d & 15;
        var dt = fd[dsym];
        if (dsym > 3) {
          var b = fdeb[dsym];
          dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
        }
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + 131072);
        var end = bt + add2;
        if (bt < dt) {
          var shift = dl - dt, dend = Math.min(dt, end);
          if (shift + bt < 0)
            err(3);
          for (; bt < dend; ++bt)
            buf[bt] = dict[shift + bt];
        }
        for (; bt < end; ++bt)
          buf[bt] = buf[bt - dt];
      }
    }
    st.l = lm, st.p = lpos, st.b = bt, st.f = final;
    if (lm)
      final = 1, st.m = lbt, st.d = dm, st.n = dbt;
  } while (!final);
  return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
};
var et = /* @__PURE__ */ new u8(0);
var b2 = function(d, b) {
  return d[b] | d[b + 1] << 8;
};
var b4 = function(d, b) {
  return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
};
var b8 = function(d, b) {
  return b4(d, b) + b4(d, b + 4) * 4294967296;
};
function inflateSync(data, opts) {
  return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
}
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}
var dutf8 = function(d) {
  for (var r = "", i = 0; ; ) {
    var c = d[i++];
    var eb = (c > 127) + (c > 223) + (c > 239);
    if (i + eb > d.length)
      return { s: r, r: slc(d, i - 1) };
    if (!eb)
      r += String.fromCharCode(c);
    else if (eb == 3) {
      c = ((c & 15) << 18 | (d[i++] & 63) << 12 | (d[i++] & 63) << 6 | d[i++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
    } else if (eb & 1)
      r += String.fromCharCode((c & 31) << 6 | d[i++] & 63);
    else
      r += String.fromCharCode((c & 15) << 12 | (d[i++] & 63) << 6 | d[i++] & 63);
  }
};
function strFromU8(dat, latin1) {
  if (latin1) {
    var r = "";
    for (var i = 0; i < dat.length; i += 16384)
      r += String.fromCharCode.apply(null, dat.subarray(i, i + 16384));
    return r;
  } else if (td) {
    return td.decode(dat);
  } else {
    var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
    if (r.length)
      err(8);
    return s;
  }
}
var slzh = function(d, b) {
  return b + 30 + b2(d, b + 26) + b2(d, b + 28);
};
var zh = function(d, b, z) {
  var fnl = b2(d, b + 28), fn = strFromU8(d.subarray(b + 46, b + 46 + fnl), !(b2(d, b + 8) & 2048)), es = b + 46 + fnl, bs = b4(d, b + 20);
  var _a2 = z && bs == 4294967295 ? z64e(d, es) : [bs, b4(d, b + 24), b4(d, b + 42)], sc = _a2[0], su = _a2[1], off = _a2[2];
  return [b2(d, b + 10), sc, su, fn, es + b2(d, b + 30) + b2(d, b + 32), off];
};
var z64e = function(d, b) {
  for (; b2(d, b) != 1; b += 4 + b2(d, b + 2))
    ;
  return [b8(d, b + 12), b8(d, b + 4), b8(d, b + 20)];
};
function unzipSync(data, opts) {
  var files = {};
  var e = data.length - 22;
  for (; b4(data, e) != 101010256; --e) {
    if (!e || data.length - e > 65558)
      err(13);
  }
  ;
  var c = b2(data, e + 8);
  if (!c)
    return {};
  var o = b4(data, e + 16);
  var z = o == 4294967295 || c == 65535;
  if (z) {
    var ze = b4(data, e - 12);
    z = b4(data, ze) == 101075792;
    if (z) {
      c = b4(data, ze + 32);
      o = b4(data, ze + 48);
    }
  }
  var fltr = opts && opts.filter;
  for (var i = 0; i < c; ++i) {
    var _a2 = zh(data, o, z), c_2 = _a2[0], sc = _a2[1], su = _a2[2], fn = _a2[3], no = _a2[4], off = _a2[5], b = slzh(data, off);
    o = no;
    if (!fltr || fltr({
      name: fn,
      size: sc,
      originalSize: su,
      compression: c_2
    })) {
      if (!c_2)
        files[fn] = slc(data, b, b + sc);
      else if (c_2 == 8)
        files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) });
      else
        err(14, "unknown compression type " + c_2);
    }
  }
  return files;
}

// src/market/analysis.ts
function mergeBars(...sets) {
  const byTime = /* @__PURE__ */ new Map();
  for (const list of sets) for (const bar of list) if (Number.isFinite(bar.time)) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}
function parseBars(raw) {
  return mergeBars(
    raw.map((r) => ({
      time: Math.floor(+r[0] / 1e3),
      open: +r[1],
      high: +r[2],
      low: +r[3],
      close: +r[4],
      volume: +r[5],
      end: +r[6],
      quote: +r[7],
      buy: +r[10]
    })).filter((r) => [r.time, r.end, r.open, r.close, r.high, r.low].every(Number.isFinite) && r.low > 0)
  );
}

// src/research/history.ts
var day = 864e5;
var month = (t, n = 0) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
};
function step(i) {
  return periods[period(i)] * 1e3;
}
function floor2(t, i) {
  const off = i === "1w" ? 4 * day : 0;
  return Math.floor((t - off) / step(i)) * step(i) + off;
}
var dateKey = (ts) => new Date(ts).toISOString().slice(0, 10);
var researchSymbol = (s) => symbol(typeof s === "string" ? s.trim() : s);
function source(v) {
  const kind = v.kind ?? "klines", m = market(v.market);
  requireOK(
    ["klines", "markPriceKlines", "metrics", "fundingRate"].includes(kind) && (m === "um" || kind === "klines"),
    "\u4E0D\u652F\u6301\u7684\u6570\u636E\u7C7B\u578B"
  );
  return {
    market: m,
    symbol: researchSymbol(v.symbol),
    kind,
    interval: kind === "metrics" ? "5m" : kind === "fundingRate" ? "event" : period(v.interval ?? "15m")
  };
}
var key = (s) => [s.market, s.symbol, s.kind, s.interval].join(":");
function keepSince(s, cfg, watch, now = Date.now()) {
  const rule = cfg.policies.find((p) => Object.entries(p.match).every(([k, v]) => v === s[k]));
  const n = rule?.years ?? (["BTCUSDT", "ETHUSDT"].includes(s.symbol) ? 5 : watch.includes(s.market + ":" + s.symbol) ? 3 : 0);
  if (n === "date") return rule.since;
  if (n === "all") return s.market === "spot" ? Date.UTC(2017, 6) : Date.UTC(2019, 8);
  if (!n) return now - 7 * day;
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.getTime();
}
function validateSettings(cfg) {
  requireOK(isAbsolute(cfg.dir) && cfg.dir.length < 1024, "\u9700\u8981\u7EDD\u5BF9\u76EE\u5F55");
  requireOK(Number.isFinite(cfg.gib) && cfg.gib >= 0.01 && cfg.gib <= 1e5, "\u5BB9\u91CF\u4E0A\u9650\u65E0\u6548");
  requireOK(Array.isArray(cfg.policies) && Array.isArray(cfg.plans), "\u914D\u7F6E\u65E0\u6548");
  for (const p of cfg.policies) {
    requireOK(
      [1, 3, 5, "all", "date"].includes(p.years) && (p.years !== "date" || Number.isSafeInteger(p.since) && p.since >= Date.UTC(2017, 0) && p.since <= Date.now()),
      "\u4FDD\u5B58\u65E5\u671F\u65E0\u6548"
    );
    requireOK(
      Object.keys(p.match).every((k) => ["symbol", "market", "interval", "kind"].includes(k)),
      "\u4FDD\u5B58\u8303\u56F4\u65E0\u6548"
    );
    if (p.match.symbol) symbol(p.match.symbol);
    if (p.match.market) market(p.match.market);
    if (p.match.interval && p.match.interval !== "event") period(p.match.interval);
    if (p.match.kind) source({ market: "um", symbol: "BTCUSDT", kind: p.match.kind });
  }
  cfg.plans = cfg.plans.map(source);
  return cfg;
}
var ms = (n) => n > 1e14 ? Math.floor(n / 1e3) : n;
var timestamp = (p) => "ts" in p ? p.ts : p.time * 1e3;
function sanitizePoint(p) {
  const t = timestamp(p);
  if (!Number.isFinite(t) || t < Date.UTC(2015, 0) || t > Date.now() + 2 * day) return null;
  if ("open" in p) {
    if (![p.open, p.high, p.low, p.close, p.end].every(Number.isFinite) || p.low <= 0 || p.high < Math.max(p.open, p.close, p.low) || p.low > Math.min(p.open, p.close) || p.end < p.time * 1e3)
      return null;
    return {
      ...p,
      volume: Number.isFinite(p.volume) && p.volume >= 0 ? p.volume : 0,
      quote: Number.isFinite(p.quote) && p.quote >= 0 ? p.quote : 0,
      buy: Number.isFinite(p.buy) && p.buy >= 0 ? p.buy : 0
    };
  }
  if ("rate" in p) {
    if (!Number.isFinite(p.rate) || p.hours != null && (!Number.isFinite(p.hours) || p.hours < 0)) return null;
    return p;
  }
  if (typeof p.oi !== "number" || !Number.isFinite(p.oi) || p.oi < 0 || typeof p.ratio !== "number" || !Number.isFinite(p.ratio) || p.ratio <= 0)
    return null;
  return p;
}
function archiveRows(s, zip, sha) {
  requireOK(
    /^[\da-f]{64}$/i.test(sha) && createHash("sha256").update(zip).digest("hex") === sha.toLowerCase(),
    "\u5F52\u6863\u6821\u9A8C\u5931\u8D25"
  );
  let uncompressed = 0;
  const files = Object.values(
    unzipSync(zip, {
      filter: (f) => {
        uncompressed += f.originalSize;
        return /\.csv$/i.test(f.name) && uncompressed <= 128 * 1024 * 1024;
      }
    })
  );
  requireOK(files.length === 1, "\u5F52\u6863\u5185\u5BB9\u4E0D\u6B63\u786E");
  const lines = strFromU8(files[0]).trim().split(/\r?\n/);
  if (lines.length && !/^\d/.test(lines[0])) lines.shift();
  const rows = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const a = line.split(",");
    let point = null;
    if (s.kind === "metrics") {
      if (a[1] && a[1] !== s.symbol) continue;
      if (!a[2] || !a[6] || +a[6] <= 0) continue;
      point = sanitizePoint({ ts: Date.parse(a[0].replace(" ", "T") + "Z"), oi: +a[2], ratio: +a[6] });
    } else if (s.kind === "fundingRate") {
      point = sanitizePoint({ ts: ms(+a[0]), hours: +a[1] || void 0, rate: +a[2] });
    } else {
      const bar = parseBars([[ms(+a[0]), ...a.slice(1, 6), ms(+a[6]), ...a.slice(7)]])[0];
      if (bar) point = sanitizePoint(bar);
    }
    if (point) rows.push(point);
  }
  return rows;
}
function archiveURL(s, t, daily) {
  const date = dateKey(t).slice(0, daily ? 10 : 7), part = ["metrics", "fundingRate"].includes(s.kind) ? s.kind : s.interval;
  const pair = encodeURIComponent(s.symbol);
  return "https://data.binance.vision/data/" + (s.market === "um" ? "futures/um" : "spot") + "/" + (daily ? "daily" : "monthly") + "/" + s.kind + "/" + pair + "/" + (part === s.interval ? part + "/" : "") + pair + "-" + part + "-" + date + ".zip";
}
var file = "binance-market-v1.sqlite";
function moveStore(from, to) {
  mkdirSync(to, { recursive: true });
  if (!existsSync(from) || realpathSync(from) === realpathSync(to)) return;
  const a = join(from, file), b = join(to, file);
  requireOK(!existsSync(b), "\u76EE\u6807\u5DF2\u5B58\u5728\u884C\u60C5\u5E93\uFF0C\u8BF7\u9009\u62E9\u65B0\u76EE\u5F55");
  if (!existsSync(a)) return;
  const db = new DatabaseSync(a);
  try {
    const status = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    requireOK(!status?.busy, "\u884C\u60C5\u5E93\u6B63\u5728\u4F7F\u7528");
  } finally {
    db.close();
  }
  copyFileSync(a, b, constants.COPYFILE_EXCL);
  const dest = new DatabaseSync(b, { readOnly: true });
  try {
    requireOK(dest.prepare("PRAGMA quick_check").get()?.quick_check === "ok", "\u590D\u5236\u6821\u9A8C\u5931\u8D25");
  } finally {
    dest.close();
  }
}
var History = class {
  constructor(cfg, watch, notify = () => {
  }, fetcher = fetch, access = new RequestLimits()) {
    this.cfg = cfg;
    this.watch = watch;
    this.notify = notify;
    this.fetcher = fetcher;
    this.access = access;
    validateSettings(cfg);
    mkdirSync(cfg.dir, { recursive: true });
    this.path = join(cfg.dir, file);
    this.db = new DatabaseSync(this.path);
    this.db.exec(`PRAGMA busy_timeout=5000;PRAGMA auto_vacuum=INCREMENTAL;PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS series(k TEXT NOT NULL,t INTEGER NOT NULL,v TEXT NOT NULL,PRIMARY KEY(k,t)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS blocks(k TEXT,u TEXT,digest TEXT,checked INTEGER,PRIMARY KEY(k,u)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS usage(k TEXT PRIMARY KEY,at INTEGER);`);
  }
  db;
  path;
  close() {
    this.db.close();
  }
  get bytes() {
    return [this.path, this.path + "-wal"].reduce(
      (n, p) => n + (statSync(p, { throwIfNoEntry: false })?.size ?? 0),
      0
    );
  }
  inventory() {
    const rows = this.db.prepare(
      "SELECT k,min(t) first,max(t) last,count(*) n,sum(length(v)+length(k)+16) bytes FROM series GROUP BY k"
    ).all().map((r) => {
      const [market2, symbol2, kind, interval] = String(r.k).split(":");
      const expected = kind === "fundingRate" ? void 0 : Math.round((Number(r.last) - Number(r.first)) / step(interval)) + 1;
      return {
        ...r,
        market: market2,
        symbol: symbol2,
        kind,
        interval,
        expected,
        coverage: expected ? Math.min(100, Number(r.n) * 100 / expected) : null
      };
    });
    return { rows, bytes: this.bytes, cfg: this.cfg };
  }
  purge(s, before) {
    const k = key(s);
    const { changes } = this.db.prepare("DELETE FROM series WHERE k=? AND t<?").run(k, before);
    if (changes) this.db.prepare("DELETE FROM blocks WHERE k=?").run(k);
    this.db.exec("PRAGMA incremental_vacuum(4096)");
    return changes;
  }
  prune(now = Date.now()) {
    for (const { k } of this.db.prepare("SELECT DISTINCT k FROM series").all()) {
      const [market2, symbol2, kind, interval] = String(k).split(":");
      const s = source({ market: market2, symbol: symbol2, kind, interval });
      const cutoff = keepSince(s, this.cfg, this.watch, now);
      const last2 = Number(this.db.prepare("SELECT at FROM usage WHERE k=?").get(String(k))?.at ?? 0);
      if (now - last2 < 36e5) continue;
      this.purge(s, cutoff);
    }
  }
  write(s, rows, url, digest) {
    const validRows = rows.map(sanitizePoint).filter((x) => x !== null);
    if (!validRows.length && !url) return;
    const k = key(s), limit = this.cfg.gib * 1024 ** 3;
    const space = () => {
      const n = (p) => Number(Object.values(this.db.prepare("PRAGMA " + p).get())[0]);
      return (n("page_count") - n("freelist_count")) * n("page_size");
    };
    if (space() + validRows.length * 200 > limit) this.prune();
    const add2 = this.db.prepare("INSERT OR REPLACE INTO series VALUES(?,?,?)");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const p of validRows) {
        add2.run(k, Math.round(timestamp(p)), JSON.stringify(p));
      }
      if (url)
        this.db.prepare("INSERT OR REPLACE INTO blocks VALUES(?,?,?,?)").run(k, url, digest, Date.now());
      this.db.prepare("INSERT OR REPLACE INTO usage VALUES(?,?)").run(k, Date.now());
      requireOK(space() <= limit, "\u884C\u60C5\u5BB9\u91CF\u4E0D\u8DB3\uFF0C\u8BF7\u6E05\u7406\u6216\u8C03\u6574\u5BB9\u91CF\u4E0A\u9650");
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  read(s, from, to) {
    const rows = [];
    for (const row of this.db.prepare("SELECT v FROM series WHERE k=? AND t>=? AND t<? ORDER BY t").iterate(key(s), from, to))
      rows.push(JSON.parse(String(row.v)));
    return rows;
  }
  gaps(s, from, to) {
    const out = [];
    if (s.kind === "fundingRate") {
      let t2 = from;
      for (const r of this.read(s, from - 9 * 36e5, to)) {
        if (r.ts > t2 + 6e4) out.push({ from: t2, to: r.ts });
        t2 = Math.max(t2, Math.floor(fundingExpiry(r) / 6e4) * 6e4);
      }
      if (t2 < to) out.push({ from: t2, to });
      return out;
    }
    let t = from;
    const width = step(s.interval);
    for (const p of this.db.prepare("SELECT t FROM series WHERE k=? AND t>=? AND t<? ORDER BY t").iterate(key(s), from, to)) {
      const next = Number(p.t);
      if (next > t) out.push({ from: t, to: next });
      t = Math.max(t, next + width);
    }
    if (t < to) out.push({ from: t, to });
    return out;
  }
  async request(url) {
    let last2;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.access.before(url);
        const res = await this.fetcher(url, { signal: AbortSignal.timeout(18e3) });
        if (!res.ok) throw await responseFailure(res);
        return res;
      } catch (e) {
        const limit = detectLimit(e);
        if (limit) {
          this.access.limited(url, limit);
          throw limitedError(limit);
        }
        if (e.status && e.status < 500) throw e;
        last2 = e;
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 350));
      }
    }
    throw last2;
  }
  async json(url) {
    const data = await (await this.request(url)).json();
    if (data?.code != null) {
      const limit = detectLimit(data);
      if (limit) {
        this.access.limited(url, limit);
        throw limitedError(limit);
      }
    }
    return data;
  }
  async pairs(m, quote) {
    const url = m === "um" ? "https://fapi.binance.com/fapi/v1/exchangeInfo" : "https://data-api.binance.vision/api/v3/exchangeInfo?symbolStatus=TRADING&showPermissionSets=false";
    const r = await this.json(url);
    return r.symbols.filter(
      (x) => (x.status ?? x.contractStatus) === "TRADING" && (m === "spot" || x.contractType === "PERPETUAL") && (quote === "all" || x.quoteAsset === (quote || "USDT"))
    ).map((x) => symbol(x.symbol));
  }
  async archive(s, t, daily, recheck) {
    const url = archiveURL(s, t, daily);
    const old = this.db.prepare("SELECT * FROM blocks WHERE k=? AND u=?").get(key(s), url);
    if (old && (!recheck || Date.now() - Number(old.checked) < day)) return true;
    try {
      const sha = (await (await this.request(url + ".CHECKSUM")).text()).trim().split(/\s+/)[0];
      if (old?.digest === sha) {
        this.db.prepare("UPDATE blocks SET checked=? WHERE k=? AND u=?").run(Date.now(), key(s), url);
        return true;
      }
      const buffer = await (await this.request(url)).arrayBuffer();
      const rows = archiveRows(s, new Uint8Array(buffer), sha);
      this.write(s, rows, url, sha);
      return true;
    } catch (e) {
      if ([404, 403].includes(e.status)) return false;
      throw e;
    }
  }
  async rest(s, from, to) {
    const um = s.market === "um";
    const root = um ? "https://fapi.binance.com/fapi/v1" : "https://data-api.binance.vision/api/v3";
    const limit = s.kind === "fundingRate" && to - from <= 200 * 36e5 ? 200 : 500;
    const query = async (path, start, end, interval) => {
      const params = new URLSearchParams({
        ...s.kind === "metrics" ? { period: "5m" } : {},
        symbol: s.symbol,
        startTime: String(start),
        endTime: String(end - 1),
        limit: String(limit),
        ...interval ? { interval } : {}
      });
      const raw = await this.json(path + "?" + params);
      requireOK(Array.isArray(raw), "\u884C\u60C5\u6E90\u672A\u8FD4\u56DE\u6570\u7EC4");
      return raw;
    };
    for (let t = from; t < to; ) {
      if (s.kind === "metrics") {
        if (t < Date.now() - 30 * day) t = Math.max(t, floor2(Date.now() - 30 * day, "5m") + 3e5);
        if (t >= to) return;
        const path = "https://fapi.binance.com/futures/data/";
        const windowEnd = Math.min(to, t + limit * step("5m"));
        const oi = await query(path + "openInterestHist", t, windowEnd);
        const ratio = await query(path + "globalLongShortAccountRatio", t, windowEnd);
        const index = new Map(ratio.map((r) => [+r.timestamp, +r.longShortRatio]));
        const rows = oi.filter((r) => +r.timestamp >= t && +r.timestamp < windowEnd && index.has(+r.timestamp)).map((r) => ({ ts: +r.timestamp, oi: +r.sumOpenInterest, ratio: index.get(+r.timestamp) }));
        if (rows.length) this.write(s, rows);
        t = windowEnd;
      } else {
        let rows;
        if (s.kind === "fundingRate") {
          rows = (await query(root + "/fundingRate", t, to)).map((r) => ({
            ts: +r.fundingTime,
            rate: +r.fundingRate,
            mark: +r.markPrice || void 0
          }));
        } else
          rows = parseBars(await query(root + "/" + s.kind, t, to, s.interval)).filter(
            (b) => b.end < to && b.end < Date.now()
          );
        rows = rows.filter((r) => timestamp(r) >= t && timestamp(r) < to);
        if (!rows.length) return;
        if (s.kind === "fundingRate") {
          const existing = this.read(s, t, timestamp(rows.at(-1)) + 1);
          const intervals = new Map(existing.map((x) => [x.ts, x.hours]));
          for (const row of rows) if (intervals.get(row.ts)) row.hours = intervals.get(row.ts);
        }
        this.write(s, rows);
        if (rows.length < limit) return;
        t = timestamp(rows.at(-1)) + (s.kind === "fundingRate" ? 1 : step(s.interval));
      }
      if (t < to) await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }
  async ensure(s, from, to, recheck = false) {
    const funding = s.kind === "fundingRate";
    if (!funding) {
      from = floor2(from, s.interval);
      to = floor2(Math.min(Date.now(), to), s.interval);
    }
    if (to <= from) return [];
    const recent = floor2(Date.now(), "1d");
    const archives = 28 * day;
    const initial = this.gaps(s, from, to);
    if (!initial.length && !recheck) return [];
    const useArchive = s.kind === "metrics" ? from < recent - 28 * day : to - from >= archives && (s.kind === "fundingRate" || (to - from) / step(s.interval) > 500 || recheck) || from < recent - 90 * day;
    if (useArchive) {
      const daily = s.kind === "metrics";
      for (let t = daily ? floor2(from, "1d") : month(from); t < to && t < recent; t = daily ? t + day : month(t, 1)) {
        const end = daily ? t + day : month(t, 1);
        if (end > recent) break;
        if (!recheck && !initial.some((g) => g.from < end && g.to > t)) continue;
        if (t < (s.market === "spot" ? Date.UTC(2017, 6) : Date.UTC(2019, 8))) continue;
        this.notify(s.symbol + " \xB7 " + s.kind + " " + s.interval + " \xB7 " + dateKey(t));
        await this.archive(s, t, daily, recheck);
      }
    }
    if (useArchive && s.kind !== "metrics" && s.kind !== "fundingRate" && s.interval !== "1w") {
      for (const g of this.gaps(s, from, to)) {
        if (g.to - g.from < 500 * step(s.interval)) continue;
        for (let t = floor2(g.from, "1d"); t + day <= Math.min(recent, g.to); t += day) {
          if (t < month(recent, -1)) continue;
          this.notify(s.symbol + " \xB7 \u6309\u65E5\u8865\u9F50 " + dateKey(t));
          await this.archive(s, t, true, recheck);
        }
      }
    }
    const missing = this.gaps(s, from, to);
    for (const gap of missing) {
      this.notify("\u8865\u9F50 " + s.symbol + " " + s.kind + " " + dateKey(gap.from));
      await this.rest(s, gap.from, gap.to);
    }
    return this.gaps(s, from, to);
  }
  async fundingMarks(pair, events, from, to) {
    const missing = events.filter((f) => !f.mark && f.ts >= from && f.ts < to);
    if (!missing.length) return;
    const s = source({ market: "um", symbol: pair, kind: "markPriceKlines", interval: "1m" });
    const lookup = this.db.prepare("SELECT v FROM series WHERE k=? AND t=?");
    const fs = source({ market: "um", symbol: pair, kind: "fundingRate" });
    const known = this.db.prepare("SELECT v FROM series WHERE k=? AND t=?");
    try {
      await this.rest(fs, missing[0].ts, missing.at(-1).ts + 1);
    } catch (e) {
      if (e.status === 429 || e.status === 418) throw e;
    }
    for (const f of missing) {
      const value = known.get(key(fs), f.ts);
      if (value) f.mark = JSON.parse(String(value.v)).mark;
      if (f.mark) continue;
      const row = lookup.get(key(s), floor2(f.ts, "1m"));
      if (row) f.proxy = JSON.parse(String(row.v)).open;
    }
  }
};

// src/research/backtest.ts
function stats(deals) {
  let wins = 0, losses = 0, gain = 0, loss = 0, streak = 0, worst = 0;
  for (const t of deals) {
    if (t.net > 1e-9) {
      wins++;
      gain += t.net;
      streak = 0;
    } else if (t.net < -1e-9) {
      losses++;
      loss -= t.net;
      worst = Math.max(worst, ++streak);
    } else streak = 0;
  }
  const n = deals.length;
  return {
    count: n,
    wins,
    losses,
    even: n - wins - losses,
    winRate: n ? wins / n * 100 : null,
    profitFactor: loss ? gain / loss : null,
    payoff: wins && losses ? gain / wins / (loss / losses) : null,
    expectancy: n ? (gain - loss) / n : null,
    maxLossStreak: worst,
    net: gain - loss
  };
}
function simulate(data, r, from, to, spot, detail = /* @__PURE__ */ new Map(), progress, resolvedModel) {
  strategyConfig(r);
  if (spot) requireOK(r.side === "long", "\u73B0\u8D27\u53EA\u652F\u6301\u591A\u5934\u7B56\u7565");
  const model = resolvedModel ?? (typeof r.model === "string" ? preset(r.model, spot) : r.model);
  const keepFrames = Math.max(6800, maxRuleWithin(r, model) + 500);
  const trimBatch = Math.min(500, Math.max(100, Math.floor(keepFrames * 0.05)));
  const engine = new Engine(data, model, r.smc), frames = [];
  const trades = [], curve = [], monthly = {}, ambiguousTimes = /* @__PURE__ */ new Set();
  const split = from + (to - from) * (r.splitPct ?? 70) / 100;
  let p, cash = r.capital, peak = cash, drawdown = 0, skips = 0, fi = 0, approxFunding = 0, ambiguous = 0, previousEquity = cash;
  const fee = r.feeBps / 1e4, slip = r.slippageBps / 1e4;
  let taken = 0;
  const remainingShare = r.targets.map((level) => Math.max(0, 100 - (taken += level.percent)) / 100);
  const price = (px, d) => px * (1 + d * slip);
  function enter(b, side, f) {
    const d = side === "long" ? 1 : -1, x = price(b.open, d);
    const stop = r.stopAt && r.stopAt !== "percent" ? f.stop[side][r.stopAt] : x * (1 - d * r.stopPct / 100);
    if (!stop || (x - stop) * d <= 0 || cash <= 0) {
      skips++;
      return;
    }
    const risk = Math.abs(stop - x);
    const qty = Math.min(
      cash / (x * (1 + fee)),
      r.sizing === "risk" ? cash * r.size / 100 / risk : (r.sizing === "fixed" ? r.size : cash * r.size / 100) / x
    );
    const cost = qty * x * fee;
    cash -= cost;
    return {
      side,
      d,
      qty,
      baseQty: qty,
      totalQty: qty,
      avg: x,
      initial: x,
      best: x,
      risk,
      stop,
      start: b.time * 1e3,
      end: 0,
      fees: cost,
      funding: 0,
      gross: 0,
      net: 0,
      target: 0,
      add: 0,
      ambiguous: 0,
      signal: f.bar.end + 1,
      legs: [{ time: b.time * 1e3, qty, price: x, fee: cost, reason: "\u5F00\u4ED3" }]
    };
  }
  function close(pos, quote, time, qty, reason) {
    qty = Math.min(pos.qty, qty);
    const px = price(quote, -pos.d), cost = px * qty * fee, pnl = (px - pos.avg) * qty * pos.d;
    cash += pnl - cost;
    pos.qty -= qty;
    pos.fees += cost;
    pos.gross += pnl;
    pos.legs.push({ time, price: px, qty, fee: cost, reason });
    if (pos.qty <= pos.baseQty * 1e-10) {
      pos.end = time;
      pos.net = pos.gross - pos.fees + pos.funding;
      trades.push(pos);
      p = void 0;
    }
  }
  function fund(b) {
    while (fi < data.funding.length && data.funding[fi].ts <= b.end) {
      const f = data.funding[fi++];
      if (!p || f.ts <= p.start) continue;
      if (!f.mark) approxFunding++;
      const paid = -p.d * (f.mark || f.proxy || b.open) * p.qty * f.rate;
      cash += paid;
      p.funding += paid;
    }
  }
  function track(pos, b, base, allowDetail) {
    const d = pos.d, t = b.time * 1e3;
    const favorable = d === 1 ? b.high : b.low, bad = d === 1 ? b.low : b.high;
    const stop = (bad - pos.stop) * d <= 0;
    const reaches = (v) => (favorable - pos.initial) * d >= v * pos.risk - 1e-12;
    const target = r.targets[pos.target], add2 = r.adds?.[pos.add];
    const conflict = stop && (target && reaches(target.r) || add2 && reaches(add2.r));
    if (conflict && allowDetail) {
      const sub2 = detail.get(base);
      if (sub2?.length && sub2[0].time === b.time && sub2.at(-1).end === b.end && sub2.every((v, i) => !i || v.time * 1e3 === sub2[i - 1].end + 1)) {
        for (const x of sub2) {
          if (!p) break;
          track(p, x, base, false);
        }
        return;
      }
    }
    if (conflict) {
      ambiguousTimes.add(base);
      ambiguous++;
      pos.ambiguous++;
    }
    if (stop) {
      close(pos, (b.open - pos.stop) * d <= 0 ? b.open : pos.stop, t, pos.qty, "\u6B62\u635F");
      return;
    }
    while (p) {
      const a = r.adds?.[pos.add], z = r.targets[pos.target];
      if (a && (!z || a.r < z.r) && reaches(a.r)) {
        pos.add++;
        const x = price(pos.initial + d * pos.risk * a.r, d);
        if (x <= 0) break;
        const qty = Math.min(pos.baseQty * a.percent / 100, Math.max(0, cash / (x * (1 + fee)) - pos.qty));
        if (qty <= 0) {
          skips++;
          continue;
        }
        const cost = x * qty * fee;
        pos.avg = (pos.avg * pos.qty + qty * x) / (pos.qty + qty);
        pos.qty += qty;
        pos.totalQty += qty;
        pos.fees += cost;
        cash -= cost;
        pos.legs.push({ time: t, reason: "\u52A0\u4ED3", qty, price: x, fee: cost });
      } else if (z && reaches(z.r)) {
        const remaining = pos.totalQty * remainingShare[pos.target++];
        close(pos, pos.initial + d * pos.risk * z.r, t, pos.qty - remaining, "\u5206\u6279\u6B62\u76C8");
      } else break;
    }
    pos.best = d === 1 ? Math.max(pos.best, favorable) : Math.min(pos.best, favorable);
  }
  const tighten = (x, n) => {
    if ((n - x.stop) * x.d > 0) x.stop = n;
  };
  const stride = Math.max(1, Math.ceil(data.bars.length / 1500));
  const sides = r.side === "both" ? ["long", "short"] : [r.side];
  for (let idx = 0; idx < data.bars.length; idx++) {
    const b = data.bars[idx], t = b.time * 1e3;
    if (idx % 1024 === 0) progress?.(idx, data.bars.length);
    if (b.end >= to) break;
    const last2 = frames.at(-1);
    if (t >= from && last2) {
      if (!spot) fund({ ...b, end: t + 999 });
      if (p) {
        const side = p.side;
        if (r.exit?.some((c) => hit(frames, frames.length - 1, c, side)))
          close(p, b.open, t, p.qty, "\u6761\u4EF6\u9000\u51FA");
      } else {
        for (const side of sides) {
          if (matches(frames, frames.length - 1, r, side)) {
            p = enter(b, side, last2);
            break;
          }
        }
      }
      if (!spot) fund(b);
      if (p) track(p, b, t, true);
      if (p) {
        if (r.breakEvenR && (p.best - p.initial) * p.d >= p.risk * r.breakEvenR) tighten(p, p.avg);
        if (r.trailPct) tighten(p, p.best * (1 - p.d * r.trailPct / 100));
      }
      const equity = cash + (p ? (b.close - p.avg) * p.qty * p.d : 0);
      peak = Math.max(peak, equity);
      drawdown = Math.max(drawdown, (peak - equity) / peak * 100);
      const month2 = new Date(t).toISOString().slice(0, 7);
      monthly[month2] = (monthly[month2] || 0) + equity - previousEquity;
      previousEquity = equity;
      const next = data.bars[idx + 1];
      if (idx % stride === 0 || !next || next.end >= to) curve.push({ time: t, equity });
    }
    const f = engine.step(b);
    frames.push(f);
    if (frames.length > keepFrames) frames.splice(0, trimBatch);
  }
  return {
    from,
    to,
    rule: r,
    split,
    summary: {
      ...stats(trades),
      drawdown,
      equity: previousEquity,
      returnPct: (previousEquity / r.capital - 1) * 100,
      fees: trades.reduce((x, y) => x + y.fees, 0) + (p?.fees ?? 0),
      funding: trades.reduce((x, y) => x + y.funding, 0) + (p?.funding ?? 0),
      approxFunding,
      skips,
      ambiguous
    },
    inSample: stats(trades.filter((x) => x.end < split)),
    outOfSample: stats(trades.filter((x) => x.start >= split)),
    crossSplit: trades.filter((x) => x.start < split && x.end >= split).length,
    monthly,
    curve,
    trades,
    open: p,
    ambiguousTimes: [...ambiguousTimes],
    resolution: step(r.interval)
  };
}

// src/research/ledger.ts
import { createHash as createHash2, randomUUID } from "node:crypto";
function quoteAssetOf(symbol2) {
  const base = symbol2.split("_")[0];
  return ["USDT", "USDC", "FDUSD", "BFUSD", "BUSD", "BNB", "BTC", "ETH"].find((q) => base.endsWith(q)) || "USDT";
}
function reconstruct(fills, fees, anchor) {
  const groups = /* @__PURE__ */ new Map();
  for (const f of fills) {
    const k = f.symbol + ":" + f.positionSide;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  const trades = [];
  for (const group of groups.values()) {
    let open2 = function(f, d) {
      return {
        key: [f.symbol, f.positionSide, f.id, d].join(":"),
        start: f.time,
        symbol: f.symbol,
        quote,
        side: d === 1 ? "long" : "short",
        qty: 0,
        gross: 0,
        fees: 0,
        extraFees: {},
        funding: 0,
        net: 0,
        issues: [],
        fills: []
      };
    };
    var open = open2;
    group.sort((a, b) => a.time - b.time || a.id.length - b.id.length || a.id.localeCompare(b.id));
    const first = group[0];
    const quote = quoteAssetOf(first.symbol);
    const sign2 = (x) => x.side === "BUY" ? 1 : -1;
    let at = new Decimal(0);
    const reliable = anchor && first.time >= anchor.from;
    if (reliable) {
      const current = anchor.positions.find(
        (x) => x.symbol === first.symbol && x.positionSide === first.positionSide
      );
      at = new Decimal(current?.positionAmt ?? 0);
      for (const x of group) if (x.time <= anchor.time) at = at.minus(new Decimal(x.qty).times(sign2(x)));
    }
    let pos;
    if (!at.isZero()) pos = open2(first, at.gt(0) ? 1 : -1);
    for (const f of group) {
      const d = sign2(f), size = new Decimal(f.qty);
      if (at.isZero() && !pos && f.realized != null && f.realized !== 0) {
        const direct = open2(f, -d);
        const fee = f.commission ?? 0;
        if (fee !== 0) {
          if (!f.asset || f.asset === quote) direct.fees += fee;
          else direct.extraFees[f.asset] = (direct.extraFees[f.asset] || 0) + fee;
        }
        direct.gross += f.realized;
        direct.end = f.time;
        direct.fills.push({ ...f });
        trades.push(direct);
        continue;
      }
      let remaining = size;
      while (remaining.gt(0)) {
        const closing = at.mul(d).lt(0), take = closing ? Decimal.min(remaining, at.abs()) : remaining;
        if (!pos) pos = open2(f, d);
        const share = take.div(size).toNumber();
        const fee = f.commission == null ? null : f.commission * share;
        pos.fills.push({ ...f, qty: take.toNumber(), commission: fee, realized: closing ? f.realized : 0 });
        if (fee != null && fee !== 0) {
          if (!f.asset || f.asset === quote) pos.fees += fee;
          else pos.extraFees[f.asset] = (pos.extraFees[f.asset] || 0) + fee;
        }
        if (closing && f.realized != null) {
          pos.gross += f.realized;
        }
        remaining = remaining.minus(take);
        at = at.plus(take.mul(d));
        pos.qty = at.abs().toNumber();
        if (at.isZero()) {
          pos.end = f.time;
          trades.push(pos);
          pos = void 0;
        }
      }
    }
    if (pos) trades.push(pos);
  }
  for (const f of fees) {
    const owners = trades.filter(
      (t) => t.symbol === f.symbol && t.start < f.time && (!t.end || t.end >= f.time)
    );
    if (owners.length >= 1 && Number.isFinite(f.income)) {
      const share = f.income / owners.length;
      for (const owner of owners) {
        if (!f.asset || f.asset === owner.quote) owner.funding += share;
      }
    }
  }
  for (const t of trades) {
    t.net = t.gross + t.funding - t.fees;
  }
  return trades.sort((a, b) => (a.end ?? Infinity) - (b.end ?? Infinity));
}
function sumExtraFees(list) {
  const out = {};
  for (const t of list) {
    for (const [asset, amt] of Object.entries(t.extraFees ?? {})) {
      if (Number.isFinite(amt) && amt !== 0) out[asset] = (out[asset] || 0) + amt;
    }
  }
  return out;
}
var Ledger = class {
  db;
  constructor(home) {
    this.db = new DatabaseSync2(join2(home, "research.sqlite"));
    this.db.exec(`PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,kind TEXT,name TEXT,ts INTEGER,config TEXT);
 CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,kind TEXT,ts INTEGER,ref TEXT,payload TEXT);
 CREATE INDEX IF NOT EXISTS reports_ref ON reports(ref,ts);
 CREATE INDEX IF NOT EXISTS reports_score_ref ON reports(ref COLLATE NOCASE,ts) WHERE kind='score';
 CREATE TABLE IF NOT EXISTS fills(account TEXT,sym TEXT,id TEXT,ts INTEGER,v TEXT,snap TEXT, PRIMARY KEY(account,sym,id));
 CREATE TABLE IF NOT EXISTS charges(account TEXT,id TEXT,v TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS snapshots(account TEXT,id TEXT,ts INTEGER,v TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS assigned(account TEXT,k TEXT,ts INTEGER,version TEXT,PRIMARY KEY(account,k));
 CREATE TABLE IF NOT EXISTS corrections(account TEXT,k TEXT,ts INTEGER,version TEXT);
 CREATE TABLE IF NOT EXISTS anchors(account TEXT PRIMARY KEY,v TEXT);`);
  }
  close() {
    this.db.close();
  }
  versions(ts = Date.now()) {
    return this.db.prepare("SELECT * FROM versions WHERE ts<=? ORDER BY ts DESC,rowid DESC").all(ts).map((x) => ({
      id: String(x.id),
      kind: String(x.kind),
      name: String(x.name),
      ts: Number(x.ts),
      config: JSON.parse(String(x.config))
    }));
  }
  save(kind, name, config2) {
    const id = randomUUID(), ts = Date.now();
    this.db.prepare("INSERT INTO versions VALUES(?,?,?,?,?)").run(id, kind, name, ts, JSON.stringify(config2));
    return { id, ts, kind, name, config: config2 };
  }
  saveReport(id, kind, ref2, result) {
    this.db.prepare("INSERT OR REPLACE INTO reports VALUES(?,?,?,?,?)").run(id, kind, Date.now(), ref2, JSON.stringify(result));
  }
  report(id, ref2) {
    const r = id ? this.db.prepare("SELECT * FROM reports WHERE id=?").get(id) : this.db.prepare("SELECT * FROM reports WHERE ref=? ORDER BY ts DESC LIMIT 1").get(ref2);
    return r ? { ...JSON.parse(String(r.payload)), id: r.id, ts: r.ts, op: r.kind } : null;
  }
  lastScore(refs, interval, higher) {
    const query = this.db.prepare(
      `SELECT id FROM reports WHERE kind='score' AND ref COLLATE NOCASE IN (${refs.map(() => "?").join(",")})
       ORDER BY ts DESC, rowid DESC`
    );
    for (const row of query.iterate(...refs)) {
      const result = this.report(String(row.id));
      if (result?.interval === interval && result.higher === higher) return result;
    }
    return null;
  }
  ingest(account, fills, charges, anchor) {
    requireOK(account, "\u8BF7\u8FDE\u63A5\u8D26\u6237");
    const put = this.db.prepare(
      "INSERT INTO fills VALUES(?,?,?,?,?,NULL) ON CONFLICT(account,sym,id) DO UPDATE SET v=excluded.v"
    );
    const fee = this.db.prepare("INSERT OR REPLACE INTO charges VALUES(?,?,?)");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const f of fills) put.run(account, f.symbol, f.id, f.time, JSON.stringify(f));
      for (const c of charges) fee.run(account, c.id, JSON.stringify(c));
      if (anchor)
        this.db.prepare("INSERT OR REPLACE INTO anchors VALUES(?,?)").run(account, JSON.stringify(anchor));
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  pending(account) {
    return this.db.prepare("SELECT v FROM fills WHERE account=? AND snap IS NULL ORDER BY ts DESC LIMIT 250").all(account).map((r) => JSON.parse(String(r.v)));
  }
  attach(account, f, id, v) {
    if (v)
      this.db.prepare("INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?)").run(account, id, Date.now(), JSON.stringify(v));
    this.db.prepare("UPDATE fills SET snap=? WHERE account=? AND sym=? AND id=?").run(id, account, f.symbol, f.id);
  }
  snapshot(account, id) {
    const row = this.db.prepare("SELECT v FROM snapshots WHERE account=? AND id=?").get(account, id);
    return row ? JSON.parse(String(row.v)) : null;
  }
  snapshotKey(f, cutoffs) {
    return createHash2("sha256").update(JSON.stringify([f.symbol, f.orderId, f.side, cutoffs])).digest("hex");
  }
  assign(account, key2, version) {
    requireOK(account && typeof key2 === "string" && typeof version === "string", "\u7F3A\u5C11\u4EA4\u6613\u6216\u7248\u672C");
    requireOK(
      !version || this.versions().some((v) => v.kind === "strategy" && v.id === version),
      "\u7B56\u7565\u7248\u672C\u4E0D\u5B58\u5728"
    );
    const ts = Date.now();
    this.db.prepare("INSERT INTO corrections VALUES(?,?,?,?)").run(account, key2, ts, version);
    this.db.prepare("INSERT OR REPLACE INTO assigned VALUES(?,?,?,?)").run(account, key2, ts, version);
  }
  performance(account, args) {
    requireOK(account, "\u8BF7\u8FDE\u63A5\u5F53\u524D Agentic \u8D26\u6237");
    const rows = this.db.prepare("SELECT v,snap FROM fills WHERE account=? ORDER BY ts").all(account);
    const charges = this.db.prepare("SELECT v FROM charges WHERE account=?").all(account).map((r) => JSON.parse(String(r.v)));
    const snapById = /* @__PURE__ */ new Map();
    const fills = rows.map((r) => {
      const f = JSON.parse(String(r.v));
      if (r.snap) snapById.set(f.symbol + ":" + f.id, String(r.snap));
      return f;
    });
    const assigned = new Map(
      this.db.prepare("SELECT * FROM assigned WHERE account=?").all(account).map((x) => [x.k, x.version])
    );
    const anchor = JSON.parse(
      String(this.db.prepare("SELECT v FROM anchors WHERE account=?").get(account)?.v || "null")
    );
    const trades = reconstruct(fills, charges, anchor ?? void 0).filter(
      (t) => (!args.symbol || args.symbol === t.symbol) && (!args.from || t.start >= args.from) && (!args.to || t.start < args.to)
    ).map((t) => {
      const snaps = t.fills.map((x) => snapById.get(t.symbol + ":" + x.id) ?? null);
      return { ...t, snaps, version: assigned.get(t.key) || "" };
    });
    const closed = trades.filter((t) => t.end != null);
    const group = (list) => {
      const quotes = [...new Set(list.map((x) => x.quote))];
      return {
        ...stats(list),
        extraFees: sumExtraFees(list),
        ...quotes.length > 1 ? { net: null, profitFactor: null, expectancy: null, payoff: null } : {},
        byQuote: Object.fromEntries(
          quotes.map((q) => {
            const sub2 = list.filter((t) => t.quote === q);
            return [q, { ...stats(sub2), extraFees: sumExtraFees(sub2) }];
          })
        )
      };
    };
    const versions = this.versions().filter((v) => v.kind === "strategy");
    const offset = Math.max(0, Number(args.offset) || 0);
    const forVersion = (list) => args.version ? list.filter((x) => x.version === args.version) : list;
    const visible = forVersion(trades);
    const closedVisible = forVersion(closed);
    const attributed = closedVisible.filter((t) => t.version);
    return {
      // Without version filter, summarize all closed trades directly by realizedPnl; also provide attributedSummary for attributed-only view.
      summary: group(args.version ? attributed : closedVisible),
      attributedSummary: group(attributed),
      coverage: anchor ? { from: anchor.from, to: anchor.time } : null,
      openCount: visible.length - closedVisible.length,
      unverified: visible.length - closedVisible.length,
      unassigned: closedVisible.length - attributed.length,
      versions: versions.map((v) => ({ ...v, summary: group(closed.filter((t) => t.version === v.id)) })),
      total: visible.length,
      offset,
      trades: visible.reverse().slice(offset, offset + 30).map((t) => ({ ...t, candidates: t.snaps[0] ? this.snapshot(account, t.snaps[0])?.candidates : [] }))
    };
  }
};

// src/research/tasks.ts
function ref(op, v) {
  const interval = v.interval ?? v.model?.interval ?? "15m";
  return JSON.stringify([
    op,
    v.market ?? "um",
    v.scope ?? "single",
    v.scope === "market" || v.scope === "watch" ? "" : researchSymbol(v.symbol),
    interval,
    v.higher ?? v.model?.higher ?? higherFor(interval),
    v.model ?? "composite",
    v.quote ?? "USDT",
    v.version ?? "",
    v.direction ?? "long",
    v.smc ?? null
  ]);
}
function dates(v) {
  const to = Number(v.to ?? Date.now()), from = Number(v.from ?? to - 90 * day);
  requireOK(
    Number.isSafeInteger(to) && Number.isSafeInteger(from) && to <= Date.now() + day && from >= Date.UTC(2017, 0) && from < to,
    "\u8D77\u6B62\u65F6\u95F4\u65E0\u6548\uFF0C\u4F7F\u7528 UTC \u6BEB\u79D2\u65F6\u95F4\u6233"
  );
  return { from, to: Math.min(to, Date.now()) };
}
function gapsReason(s, gaps) {
  return s.symbol + " " + s.kind + " " + s.interval + " \u7F3A\u5931 " + new Date(gaps[0].from).toISOString() + " \u81F3 " + new Date(gaps[0].to).toISOString() + "\uFF0C\u5171 " + gaps.length + " \u6BB5";
}
async function loadSeries(h, v, from, to, capital, _strict = false, needHigher = true, latestOnly = false, warmupBars = 260) {
  const m = market(v.market), pair = researchSymbol(v.symbol), i = period(v.interval), higher = period(v.higher ?? higherFor(i));
  const warnings = [];
  const get = async (s, a, b) => {
    try {
      const gaps = await h.ensure(s, a, b);
      if (gaps.length) warnings.push(gapsReason(s, gaps));
    } catch (e) {
      if ([429, 418, 451].includes(e.status)) throw e;
      warnings.push(e.message);
    }
    return h.read(s, a, b);
  };
  const end = floor2(to, i), start = floor2(from, i);
  const base = await get(
    source({ market: m, symbol: pair, interval: i }),
    start - warmupBars * step(i),
    end
  );
  requireOK(base.length, "\u6CA1\u6709\u53EF\u7528\u7684\u5DF2\u6536\u76D8 K \u7EBF");
  const high = needHigher ? i === higher ? base : await get(
    source({ market: m, symbol: pair, interval: higher }),
    floor2(start, higher) - warmupBars * step(higher),
    floor2(to, higher)
  ) : [];
  const metrics = m === "um" && capital ? await get(
    source({ market: m, symbol: pair, kind: "metrics" }),
    floor2(latestOnly ? end : start, "5m") - 9e5,
    end
  ) : [];
  const funding = m === "um" && (_strict || capital) ? await get(
    source({ market: m, symbol: pair, kind: "fundingRate" }),
    Math.floor(((latestOnly ? end : start) - day) / (8 * 36e5)) * 8 * 36e5,
    end
  ) : [];
  return { data: { bars: base, higher: high, metrics, funding }, warnings };
}
function resolveStrategyModel(db, model, spot) {
  if (typeof model === "object") return modelConfig(model);
  if (Object.hasOwn(builtins, model)) return preset(model, spot);
  const version = db.versions().find((r) => r.kind === "model" && r.id === model);
  requireOK(version, "\u8BC4\u5206\u6A21\u578B\u7248\u672C\u4E0D\u5B58\u5728");
  return modelConfig(version.config);
}
function resolveModel(db, v) {
  if (typeof v.model === "object") return modelConfig(v.model);
  const key2 = v.model ?? "composite";
  if (Object.hasOwn(builtins, key2)) return preset(key2, v.market === "spot");
  const version = db.versions().find((r) => r.kind === "model" && r.id === key2);
  requireOK(version, "\u8BC4\u5206\u6A21\u578B\u7248\u672C\u4E0D\u5B58\u5728");
  return modelConfig(version.config);
}
function scoreRequest(db, v) {
  const model = resolveModel(db, v);
  const interval = period(v.interval ?? model.interval ?? "15m");
  const higher = period(v.higher ?? model.higher ?? higherFor(interval));
  return { model, interval, higher, key: ref("score", { ...v, interval, higher }) };
}
function lastScore(db, v) {
  const { model, interval, higher, key: key2 } = scoreRequest(db, v);
  const refs = /* @__PURE__ */ new Set([key2]);
  if (model.interval || model.higher) {
    for (const i of [interval, "15m"]) {
      for (const h of [higher, higherFor(i)]) refs.add(ref("score", { ...v, interval: i, higher: h }));
    }
  }
  return db.lastScore([...refs], interval, higher);
}
function reportSlice(r, v) {
  if (!r) return null;
  const offset = Math.max(0, Number(v.offset) || 0);
  const field = r.trades ? "trades" : r.rows ? "rows" : null;
  if (!field) return r;
  const count = r[field].length;
  const limit = field === "trades" ? 40 : 50;
  const out = {
    ...r,
    offset,
    count,
    [field]: r[field].slice(offset, offset + limit),
    nextOffset: count > offset + limit ? offset + limit : null
  };
  if (field === "rows" && r.scope !== "single" && !v.detail)
    out.rows = out.rows.map(({ symbol: symbol2, long, short, bar, error, coverage }) => ({
      symbol: symbol2,
      long,
      short,
      bar,
      error,
      coverage
    }));
  if (v.symbolDetail && field === "rows")
    out.selectedRow = r.rows.find((x) => x.symbol === v.symbolDetail);
  return out;
}
async function runWork(w2, progress = () => {
}, access) {
  const { home, cfg, watch, op, account, v, id } = w2;
  const ledger = new Ledger(home);
  let history;
  try {
    switch (op) {
      case "library": {
        requireOK(["list", "validate", "save"].includes(v.action ?? "list"), "\u7B56\u7565\u5E93\u64CD\u4F5C\u65E0\u6548");
        if (v.action === "save" || v.action === "validate") {
          requireOK(["strategy", "model"].includes(v.kind), "\u8BF7\u9009\u62E9\u914D\u7F6E\u7C7B\u578B");
          const config2 = v.kind === "strategy" ? strategyConfig(v.config) : modelConfig(v.config);
          if (v.kind === "strategy" && isModelId(config2.model))
            resolveStrategyModel(ledger, config2.model, false);
          if (v.action === "validate") return config2;
          const name = String(v.name ?? "").trim();
          requireOK(name.length > 0 && name.length <= 64, "\u8BF7\u586B\u5199\u540D\u79F0\uFF0C\u6700\u591A 64 \u5B57");
          return ledger.save(v.kind, name, config2);
        }
        return {
          versions: ledger.versions(),
          builtins,
          names,
          example,
          smc: options(),
          reports: ledger.db.prepare("SELECT id,kind,ts,ref FROM reports WHERE kind='backtest' ORDER BY ts DESC LIMIT 100").all()
        };
      }
      case "report":
        return reportSlice(v.lookup === "score" ? lastScore(ledger, v.params) : ledger.report(v.id, v.ref), v);
      case "performance":
        return ledger.performance(account, v);
      case "assign":
        ledger.assign(account, v.key, v.version);
        return true;
      case "snapshot":
        return ledger.snapshot(account, v.id);
      case "ingest":
        ledger.ingest(account, v.fills, v.charges, v.anchor);
        return ledger.pending(account).length;
      case "settings": {
        const next = validateSettings(v.cfg);
        if (next.dir !== cfg.dir) moveStore(cfg.dir, next.dir);
        return next;
      }
    }
    let done = 0, total = 1;
    const h = history = new History(cfg, watch, (label) => progress(label, done, total), fetch, access);
    if (op === "inventory") return h.inventory();
    if (op === "purge") {
      const s = source(v);
      requireOK(Number.isSafeInteger(v.before) && v.before > 0, "\u8BF7\u6307\u5B9A\u6E05\u7406\u622A\u6B62\u65E5\u671F");
      return { deleted: h.purge(s, v.before) };
    }
    if (op === "gaps") {
      const s = source(v), { from, to } = dates(v);
      return h.gaps(
        s,
        s.kind === "fundingRate" ? from : floor2(from, s.interval),
        s.kind === "fundingRate" ? to : floor2(to, s.interval)
      );
    }
    if (op === "sync" || op === "preview") {
      const plans = (v.plans ?? cfg.plans).map(source);
      requireOK(plans.length > 0, "\u8BF7\u9009\u62E9\u6570\u636E\u96C6");
      const now2 = v.to ?? Date.now();
      const requests = [...new Map(plans.map((s) => [key(s), s])).values()].map((s) => {
        const { from, to } = dates({ from: v.from ?? keepSince(s, cfg, watch, now2), to: now2 });
        const width = s.kind === "fundingRate" ? 288e5 : step(s.interval);
        const rows = Math.ceil((to - from) / width);
        return { s, from, to, rows, estimatedBytes: rows * (s.kind === "metrics" ? 95 : 200) };
      });
      if (op === "preview")
        return {
          requests,
          bytes: requests.reduce((n, x) => n + x.estimatedBytes, 0),
          download: requests.reduce((n, x) => n + Math.ceil(x.estimatedBytes * 0.24), 0)
        };
      h.prune();
      total = requests.length;
      const results = [];
      for (const q of requests) {
        const { s, from, to } = q;
        progress(key(s), done, total);
        try {
          const gaps = await h.ensure(s, from, to, !!v.recheck);
          results.push({ key: key(s), gaps: gaps.length, examples: gaps });
        } catch (e) {
          if ([429, 418, 451].includes(e.status)) throw e;
          results.push({ key: key(s), error: e.message });
        }
        done++;
      }
      return { results, at: Date.now(), incomplete: results.filter((x) => x.error || x.gaps).length };
    }
    if (op === "capture") {
      const pending = ledger.pending(account);
      total = pending.length;
      const failed = /* @__PURE__ */ new Set();
      const errors = [];
      for (const f of pending) {
        const versions = ledger.versions(f.time).filter((x, i, a) => a.findIndex((y) => y.kind === x.kind && y.name === x.name) === i);
        const cutoffs = versions.flatMap((x) => [x.config.interval || "15m", x.config.higher || "4h"]).concat("15m", "4h", "5m").map((i) => floor2(f.time, i));
        const hash = ledger.snapshotKey(f, [cutoffs, versions.map((x) => x.id)]);
        if (ledger.snapshot(account, hash)) {
          ledger.attach(account, f, hash);
          continue;
        }
        if (failed.has(hash)) continue;
        try {
          const base = { market: "um", symbol: f.symbol, interval: "15m", higher: "4h" };
          const cache = /* @__PURE__ */ new Map();
          const evaluate = async (model, params, warmupBars = 260) => {
            const interval = params.interval || "15m", higher = params.higher || higherFor(interval);
            const k = [interval, higher, params === base ? "now" : "sequence", warmupBars].join(":");
            if (!cache.has(k)) {
              const loaded = await loadSeries(
                h,
                { ...base, interval, higher },
                floor2(f.time, interval) - 220 * step(interval),
                f.time,
                true,
                false,
                true,
                params === base,
                warmupBars
              );
              cache.set(k, loaded.data);
            }
            return analyze(cache.get(k), model, false, params.smc);
          };
          const a = await evaluate(builtins.composite, base);
          const candidates = [], models = {}, errorsByVersion = {};
          const side = f.side === "BUY" ? "long" : "short";
          for (const version of versions) {
            const { config: r } = version;
            try {
              const resolved = version.kind === "model" ? r : resolveStrategyModel(ledger, r.model, false);
              const warmupBars = version.kind === "strategy" ? Math.max(260, maxRuleWithin(r, resolved) + 60) : Math.max(260, (resolved.lookback ?? 12) + 60);
              const res = await evaluate(resolved, r, warmupBars);
              models[version.id] = res.selected;
              if (version.kind !== "strategy" || r.side !== "both" && r.side !== side) continue;
              const tests = [...r.all, ...r.any ?? [], ...r.sequence ?? []];
              const passed = tests.filter((c) => hit(res.frames, res.frames.length - 1, c, side)).map((c) => c.key);
              const match = matches(res.frames, res.frames.length - 1, r, side);
              candidates.push({
                version: version.id,
                name: version.name,
                matched: match,
                passed,
                total: tests.length,
                similarity: match ? 100 : Math.min(99, Math.round(passed.length / tests.length * 100))
              });
            } catch (e) {
              if ([429, 418, 451].includes(e.status)) throw e;
              errorsByVersion[version.id] = e.message;
            }
          }
          const snap = {
            asOf: a.frame.bar.end + 1,
            computed: Date.now(),
            rebuilt: Date.now() - f.time > 6e4,
            bar: a.frame.bar,
            values: a.frame.values,
            smc: a.smc,
            scores: a.models,
            custom: models,
            versions: versions.map((x) => x.id),
            errors: errorsByVersion,
            candidates: candidates.sort((a2, b) => b.similarity - a2.similarity)
          };
          ledger.attach(account, f, hash, snap);
        } catch (e) {
          if ([429, 418, 451].includes(e.status)) throw e;
          failed.add(hash);
          errors.push(f.symbol + " " + e.message);
        }
        progress(f.symbol, ++done, total);
      }
      return { failed: failed.size, errors, pending: ledger.pending(account).length };
    }
    const m = market(v.market);
    const now = Number(v.to ?? Date.now());
    requireOK(
      Number.isSafeInteger(now) && now >= Date.UTC(2017, 0) && now <= Date.now() + 1e3,
      "\u622A\u6B62\u65F6\u95F4\u65E0\u6548"
    );
    if (op === "smc") {
      const i = period(v.interval ?? "15m"), s = source({ ...v, kind: "klines", interval: i });
      const end = floor2(now, i), start = end - step(i) * 500;
      const gaps = await h.ensure(s, start, end);
      const bars = h.read(s, start, end);
      requireOK(bars.length > 0, "\u6CA1\u6709\u53EF\u5206\u6790\u6570\u636E");
      const warnings = gaps.some((g) => g.to > bars[0].time * 1e3) ? [gapsReason(s, gaps)] : [];
      const result = {
        market: m,
        symbol: s.symbol,
        interval: i,
        asOf: end,
        bars,
        warnings,
        ...structure(bars, options(v.smc), now)
      };
      ledger.saveReport(id, op, ref(op, v), result);
      return result;
    }
    if (op === "score") {
      const { model, interval, higher, key: key2 } = scoreRequest(ledger, v);
      const scope2 = v.scope ?? "single";
      requireOK(m !== "spot" || !needsCapital(model), "\u73B0\u8D27\u4E0D\u9002\u7528\u5408\u7EA6\u8D44\u91D1\u56E0\u5B50\uFF0C\u8BF7\u4FEE\u6539\u6A21\u578B");
      requireOK(["long", "short"].includes(v.direction ?? "long"), "\u8BC4\u5206\u65B9\u5411\u65E0\u6548");
      requireOK(["USDT", "USDC", "all"].includes(v.quote ?? "USDT"), "\u8BA1\u4EF7\u8303\u56F4\u65E0\u6548");
      requireOK(["single", "watch", "market"].includes(scope2), "\u8BC4\u5206\u8303\u56F4\u65E0\u6548");
      const pairs = scope2 === "single" ? [researchSymbol(v.symbol)] : scope2 === "market" ? await h.pairs(m, v.quote) : watch.filter((k) => k.startsWith(m + ":")).map((k) => k.split(":")[1]);
      total = pairs.length;
      requireOK(total, "\u672A\u627E\u5230\u4EA4\u6613\u5BF9");
      const rows = [];
      for (const pair of pairs) {
        progress("\u8BC4\u5206 " + pair, done, total);
        try {
          const full = scope2 === "single";
          const { data, warnings } = await loadSeries(
            h,
            { market: m, symbol: pair, interval, higher },
            floor2(now, interval) - 220 * step(interval),
            now,
            full || needsCapital(model),
            false,
            full || !!(model.weights.higher || model.weights.trend || model.veto === "oppositeHigher"),
            true
          );
          const a = analyze(data, model, m === "spot", v.smc);
          const { long, short } = a.selected;
          rows.push({
            symbol: pair,
            long: long.score,
            short: short.score,
            coverage: Math.min(long.coverage, short.coverage),
            bar: a.frame.bar,
            values: a.frame.values,
            detail: a.selected,
            models: full ? a.models : void 0,
            warnings,
            error: long.score == null ? "\u6240\u9700\u56E0\u5B50\u4E0D\u5B8C\u6574" : void 0
          });
        } catch (e) {
          if ([429, 418, 451].includes(e.status)) throw e;
          rows.push({ symbol: pair, error: e.message });
        }
        done++;
        if (scope2 !== "single") await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const direction = v.direction === "short" ? "short" : "long";
      rows.sort((a, b) => (b[direction] ?? -1) - (a[direction] ?? -1));
      const result = {
        asOf: floor2(now, interval),
        market: m,
        symbol: scope2 === "single" ? pairs[0] : void 0,
        modelId: typeof v.model === "string" ? v.model : void 0,
        quote: v.quote ?? "USDT",
        interval,
        higher,
        scope: scope2,
        direction,
        model,
        rows,
        total,
        covered: rows.filter((r) => !r.error).length
      };
      if (result.covered) ledger.saveReport(id, op, key2, result);
      return result;
    }
    if (op === "backtest") {
      const r = strategyConfig(
        v.version ? ledger.versions().find((x) => x.id === v.version && x.kind === "strategy")?.config : v.config
      );
      const { from, to } = dates(v), pair = researchSymbol(v.symbol);
      const rules = [...r.all, ...r.any ?? [], ...r.exit ?? [], ...r.sequence ?? []];
      const model = resolveStrategyModel(ledger, r.model, m === "spot");
      const warmupBars = Math.max(260, maxRuleWithin(r, model) + 60);
      const useScore = rules.some((x) => x.key === "score");
      const capital = rules.some((x) => ["funding", "oi", "ratio"].includes(x.key)) || useScore && needsCapital(model);
      requireOK(m !== "spot" || !capital, "\u73B0\u8D27\u4E0D\u9002\u7528\u5408\u7EA6\u8D44\u91D1\u56E0\u5B50");
      requireOK(m !== "spot" || r.side === "long", "\u73B0\u8D27\u53EA\u652F\u6301\u591A\u5934\u7B56\u7565");
      const needHigh = rules.some((x) => x.key === "higher") || useScore && !!(model.weights.higher || model.weights.trend || model.veto === "oppositeHigher");
      const { data, warnings } = await loadSeries(
        h,
        { market: m, symbol: pair, interval: r.interval, higher: r.higher },
        from,
        to,
        capital,
        true,
        needHigh,
        false,
        warmupBars
      );
      requireOK(
        data.bars.some((x) => x.time * 1e3 >= from && x.end < to),
        "\u533A\u95F4\u5185\u6CA1\u6709\u5B8C\u6574 K \u7EBF"
      );
      if (m === "um") await h.fundingMarks(pair, data.funding, from, to);
      const sub2 = /* @__PURE__ */ new Map();
      const run = () => simulate(data, r, from, to, m === "spot", sub2, (n, t) => progress("\u9010\u6839\u56DE\u653E", n, t), model);
      let result = run();
      if (result.ambiguousTimes.length && r.interval !== "1m") {
        const s = source({ market: m, symbol: pair, interval: "1m" });
        for (const t of result.ambiguousTimes) {
          const end = t + step(r.interval);
          try {
            if (!(await h.ensure(s, t, end)).length) sub2.set(t, h.read(s, t, end));
          } catch (e) {
            if (e.status === 429 || e.status === 418) throw e;
          }
        }
        if (sub2.size) result = run();
      }
      const out = { ...result, warnings, market: m, symbol: pair, version: v.version, refined: sub2.size };
      ledger.saveReport(id, op, ref(op, v), out);
      return out;
    }
    if (op === "replay") {
      const r = ledger.report(v.id);
      requireOK(r?.trades, "\u62A5\u544A\u4E0D\u5B58\u5728");
      const trade = r.trades[v.index];
      requireOK(trade, "\u4EA4\u6613\u4E0D\u5B58\u5728");
      const interval = r.rule.interval, s = source({ market: r.market, symbol: r.symbol, interval });
      const from = trade.start - 20 * step(interval), to = Math.min(r.to, trade.end + 10 * step(interval));
      await h.ensure(s, from, to);
      return { trade, bars: h.read(s, from, to) };
    }
    throw Error("\u672A\u77E5\u7814\u7A76\u4EFB\u52A1");
  } finally {
    history?.close();
    ledger.close();
  }
}

// src/research/worker.ts
var w = workerData;
var last = 0;
runWork(
  w,
  (label, done, total) => {
    if (Date.now() - last > 150) {
      parentPort.postMessage({ progress: { label, done, total } });
      last = Date.now();
    }
  },
  {
    // History pages are read sequentially. Only listen while awaiting a permit.
    before(url) {
      return new Promise((resolve, reject) => {
        parentPort.once("message", ({ blocked }) => blocked ? reject(limitedError(blocked)) : resolve());
        parentPort.postMessage({ permit: url });
      });
    },
    limited(url, limit) {
      parentPort.postMessage({ url, limit });
    }
  }
).then((result) => {
  if (w.op === "backtest" || w.op === "score") result = reportSlice(result, {});
  parentPort.postMessage({ result });
}).catch(
  (e) => parentPort.postMessage({ error: String(e.message || e), until: e.localLimit ? e.until : void 0 })
);
/*! Bundled license information:

decimal.js/decimal.mjs:
  (*!
   *  decimal.js v10.6.0
   *  An arbitrary-precision Decimal type for JavaScript.
   *  https://github.com/MikeMcl/decimal.js
   *  Copyright (c) 2025 Michael Mclaughlin <M8ch88l@gmail.com>
   *  MIT Licence
   *)
*/
