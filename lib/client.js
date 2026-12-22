window.__ModuleLoader__.load({id:"dsh-crypto-assistant",factory:require=>{var module={exports:{}},exports=module.exports;
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod2, isNodeMode, target) => (target = mod2 != null ? __create(__getProtoOf(mod2)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod2 || !mod2.__esModule ? __defProp(target, "default", { value: mod2, enumerable: true }) : target,
  mod2
));
var __toCommonJS = (mod2) => __copyProps(__defProp({}, "__esModule", { value: true }), mod2);

// src/client/index.tsx
var index_exports = {};
__export(index_exports, {
  Panel: () => Panel,
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);
var import_react13 = __toESM(require("react"), 1);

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
  var x2 = new this.constructor(this);
  if (x2.s < 0) x2.s = 1;
  return finalise(x2);
};
P.ceil = function() {
  return finalise(new this.constructor(this), this.e + 1, 2);
};
P.clampedTo = P.clamp = function(min2, max2) {
  var k2, x2 = this, Ctor = x2.constructor;
  min2 = new Ctor(min2);
  max2 = new Ctor(max2);
  if (!min2.s || !max2.s) return new Ctor(NaN);
  if (min2.gt(max2)) throw Error(invalidArgument + max2);
  k2 = x2.cmp(min2);
  return k2 < 0 ? min2 : x2.cmp(max2) > 0 ? max2 : new Ctor(x2);
};
P.comparedTo = P.cmp = function(y2) {
  var i, j2, xdL, ydL, x2 = this, xd = x2.d, yd = (y2 = new x2.constructor(y2)).d, xs2 = x2.s, ys2 = y2.s;
  if (!xd || !yd) {
    return !xs2 || !ys2 ? NaN : xs2 !== ys2 ? xs2 : xd === yd ? 0 : !xd ^ xs2 < 0 ? 1 : -1;
  }
  if (!xd[0] || !yd[0]) return xd[0] ? xs2 : yd[0] ? -ys2 : 0;
  if (xs2 !== ys2) return xs2;
  if (x2.e !== y2.e) return x2.e > y2.e ^ xs2 < 0 ? 1 : -1;
  xdL = xd.length;
  ydL = yd.length;
  for (i = 0, j2 = xdL < ydL ? xdL : ydL; i < j2; ++i) {
    if (xd[i] !== yd[i]) return xd[i] > yd[i] ^ xs2 < 0 ? 1 : -1;
  }
  return xdL === ydL ? 0 : xdL > ydL ^ xs2 < 0 ? 1 : -1;
};
P.cosine = P.cos = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (!x2.d) return new Ctor(NaN);
  if (!x2.d[0]) return new Ctor(1);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x2.e, x2.sd()) + LOG_BASE;
  Ctor.rounding = 1;
  x2 = cosine(Ctor, toLessThanHalfPi(Ctor, x2));
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant == 2 || quadrant == 3 ? x2.neg() : x2, pr, rm, true);
};
P.cubeRoot = P.cbrt = function() {
  var e2, m2, n, r2, rep, s, sd, t, t3, t3plusx, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite() || x2.isZero()) return new Ctor(x2);
  external = false;
  s = x2.s * mathpow(x2.s * x2, 1 / 3);
  if (!s || Math.abs(s) == 1 / 0) {
    n = digitsToString(x2.d);
    e2 = x2.e;
    if (s = (e2 - n.length + 1) % 3) n += s == 1 || s == -2 ? "0" : "00";
    s = mathpow(n, 1 / 3);
    e2 = mathfloor((e2 + 1) / 3) - (e2 % 3 == (e2 < 0 ? -1 : 2));
    if (s == 1 / 0) {
      n = "5e" + e2;
    } else {
      n = s.toExponential();
      n = n.slice(0, n.indexOf("e") + 1) + e2;
    }
    r2 = new Ctor(n);
    r2.s = x2.s;
  } else {
    r2 = new Ctor(s.toString());
  }
  sd = (e2 = Ctor.precision) + 3;
  for (; ; ) {
    t = r2;
    t3 = t.times(t).times(t);
    t3plusx = t3.plus(x2);
    r2 = divide(t3plusx.plus(x2).times(t), t3plusx.plus(t3), sd + 2, 1);
    if (digitsToString(t.d).slice(0, sd) === (n = digitsToString(r2.d)).slice(0, sd)) {
      n = n.slice(sd - 3, sd + 1);
      if (n == "9999" || !rep && n == "4999") {
        if (!rep) {
          finalise(t, e2 + 1, 0);
          if (t.times(t).times(t).eq(x2)) {
            r2 = t;
            break;
          }
        }
        sd += 4;
        rep = 1;
      } else {
        if (!+n || !+n.slice(1) && n.charAt(0) == "5") {
          finalise(r2, e2 + 1, 1);
          m2 = !r2.times(r2).times(r2).eq(x2);
        }
        break;
      }
    }
  }
  external = true;
  return finalise(r2, e2, Ctor.rounding, m2);
};
P.decimalPlaces = P.dp = function() {
  var w2, d2 = this.d, n = NaN;
  if (d2) {
    w2 = d2.length - 1;
    n = (w2 - mathfloor(this.e / LOG_BASE)) * LOG_BASE;
    w2 = d2[w2];
    if (w2) for (; w2 % 10 == 0; w2 /= 10) n--;
    if (n < 0) n = 0;
  }
  return n;
};
P.dividedBy = P.div = function(y2) {
  return divide(this, new this.constructor(y2));
};
P.dividedToIntegerBy = P.divToInt = function(y2) {
  var x2 = this, Ctor = x2.constructor;
  return finalise(divide(x2, new Ctor(y2), 0, 1, 1), Ctor.precision, Ctor.rounding);
};
P.equals = P.eq = function(y2) {
  return this.cmp(y2) === 0;
};
P.floor = function() {
  return finalise(new this.constructor(this), this.e + 1, 3);
};
P.greaterThan = P.gt = function(y2) {
  return this.cmp(y2) > 0;
};
P.greaterThanOrEqualTo = P.gte = function(y2) {
  var k2 = this.cmp(y2);
  return k2 == 1 || k2 === 0;
};
P.hyperbolicCosine = P.cosh = function() {
  var k2, n, pr, rm, len, x2 = this, Ctor = x2.constructor, one = new Ctor(1);
  if (!x2.isFinite()) return new Ctor(x2.s ? 1 / 0 : NaN);
  if (x2.isZero()) return one;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x2.e, x2.sd()) + 4;
  Ctor.rounding = 1;
  len = x2.d.length;
  if (len < 32) {
    k2 = Math.ceil(len / 3);
    n = (1 / tinyPow(4, k2)).toString();
  } else {
    k2 = 16;
    n = "2.3283064365386962890625e-10";
  }
  x2 = taylorSeries(Ctor, 1, x2.times(n), new Ctor(1), true);
  var cosh2_x, i = k2, d8 = new Ctor(8);
  for (; i--; ) {
    cosh2_x = x2.times(x2);
    x2 = one.minus(cosh2_x.times(d8.minus(cosh2_x.times(d8))));
  }
  return finalise(x2, Ctor.precision = pr, Ctor.rounding = rm, true);
};
P.hyperbolicSine = P.sinh = function() {
  var k2, pr, rm, len, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite() || x2.isZero()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x2.e, x2.sd()) + 4;
  Ctor.rounding = 1;
  len = x2.d.length;
  if (len < 3) {
    x2 = taylorSeries(Ctor, 2, x2, x2, true);
  } else {
    k2 = 1.4 * Math.sqrt(len);
    k2 = k2 > 16 ? 16 : k2 | 0;
    x2 = x2.times(1 / tinyPow(5, k2));
    x2 = taylorSeries(Ctor, 2, x2, x2, true);
    var sinh2_x, d5 = new Ctor(5), d16 = new Ctor(16), d20 = new Ctor(20);
    for (; k2--; ) {
      sinh2_x = x2.times(x2);
      x2 = x2.times(d5.plus(sinh2_x.times(d16.times(sinh2_x).plus(d20))));
    }
  }
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(x2, pr, rm, true);
};
P.hyperbolicTangent = P.tanh = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite()) return new Ctor(x2.s);
  if (x2.isZero()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 7;
  Ctor.rounding = 1;
  return divide(x2.sinh(), x2.cosh(), Ctor.precision = pr, Ctor.rounding = rm);
};
P.inverseCosine = P.acos = function() {
  var x2 = this, Ctor = x2.constructor, k2 = x2.abs().cmp(1), pr = Ctor.precision, rm = Ctor.rounding;
  if (k2 !== -1) {
    return k2 === 0 ? x2.isNeg() ? getPi(Ctor, pr, rm) : new Ctor(0) : new Ctor(NaN);
  }
  if (x2.isZero()) return getPi(Ctor, pr + 4, rm).times(0.5);
  Ctor.precision = pr + 6;
  Ctor.rounding = 1;
  x2 = new Ctor(1).minus(x2).div(x2.plus(1)).sqrt().atan();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x2.times(2);
};
P.inverseHyperbolicCosine = P.acosh = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (x2.lte(1)) return new Ctor(x2.eq(1) ? 0 : NaN);
  if (!x2.isFinite()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(Math.abs(x2.e), x2.sd()) + 4;
  Ctor.rounding = 1;
  external = false;
  x2 = x2.times(x2).minus(1).sqrt().plus(x2);
  external = true;
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x2.ln();
};
P.inverseHyperbolicSine = P.asinh = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite() || x2.isZero()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 2 * Math.max(Math.abs(x2.e), x2.sd()) + 6;
  Ctor.rounding = 1;
  external = false;
  x2 = x2.times(x2).plus(1).sqrt().plus(x2);
  external = true;
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x2.ln();
};
P.inverseHyperbolicTangent = P.atanh = function() {
  var pr, rm, wpr, xsd, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite()) return new Ctor(NaN);
  if (x2.e >= 0) return new Ctor(x2.abs().eq(1) ? x2.s / 0 : x2.isZero() ? x2 : NaN);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  xsd = x2.sd();
  if (Math.max(xsd, pr) < 2 * -x2.e - 1) return finalise(new Ctor(x2), pr, rm, true);
  Ctor.precision = wpr = xsd - x2.e;
  x2 = divide(x2.plus(1), new Ctor(1).minus(x2), wpr + pr, 1);
  Ctor.precision = pr + 4;
  Ctor.rounding = 1;
  x2 = x2.ln();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x2.times(0.5);
};
P.inverseSine = P.asin = function() {
  var halfPi, k2, pr, rm, x2 = this, Ctor = x2.constructor;
  if (x2.isZero()) return new Ctor(x2);
  k2 = x2.abs().cmp(1);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (k2 !== -1) {
    if (k2 === 0) {
      halfPi = getPi(Ctor, pr + 4, rm).times(0.5);
      halfPi.s = x2.s;
      return halfPi;
    }
    return new Ctor(NaN);
  }
  Ctor.precision = pr + 6;
  Ctor.rounding = 1;
  x2 = x2.div(new Ctor(1).minus(x2.times(x2)).sqrt().plus(1)).atan();
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return x2.times(2);
};
P.inverseTangent = P.atan = function() {
  var i, j2, k2, n, px, t, r2, wpr, x2, x3 = this, Ctor = x3.constructor, pr = Ctor.precision, rm = Ctor.rounding;
  if (!x3.isFinite()) {
    if (!x3.s) return new Ctor(NaN);
    if (pr + 4 <= PI_PRECISION) {
      r2 = getPi(Ctor, pr + 4, rm).times(0.5);
      r2.s = x3.s;
      return r2;
    }
  } else if (x3.isZero()) {
    return new Ctor(x3);
  } else if (x3.abs().eq(1) && pr + 4 <= PI_PRECISION) {
    r2 = getPi(Ctor, pr + 4, rm).times(0.25);
    r2.s = x3.s;
    return r2;
  }
  Ctor.precision = wpr = pr + 10;
  Ctor.rounding = 1;
  k2 = Math.min(28, wpr / LOG_BASE + 2 | 0);
  for (i = k2; i; --i) x3 = x3.div(x3.times(x3).plus(1).sqrt().plus(1));
  external = false;
  j2 = Math.ceil(wpr / LOG_BASE);
  n = 1;
  x2 = x3.times(x3);
  r2 = new Ctor(x3);
  px = x3;
  for (; i !== -1; ) {
    px = px.times(x2);
    t = r2.minus(px.div(n += 2));
    px = px.times(x2);
    r2 = t.plus(px.div(n += 2));
    if (r2.d[j2] !== void 0) for (i = j2; r2.d[i] === t.d[i] && i--; ) ;
  }
  if (k2) r2 = r2.times(2 << k2 - 1);
  external = true;
  return finalise(r2, Ctor.precision = pr, Ctor.rounding = rm, true);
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
P.lessThan = P.lt = function(y2) {
  return this.cmp(y2) < 0;
};
P.lessThanOrEqualTo = P.lte = function(y2) {
  return this.cmp(y2) < 1;
};
P.logarithm = P.log = function(base) {
  var isBase10, d2, denominator, k2, inf, num, sd, r2, arg = this, Ctor = arg.constructor, pr = Ctor.precision, rm = Ctor.rounding, guard = 5;
  if (base == null) {
    base = new Ctor(10);
    isBase10 = true;
  } else {
    base = new Ctor(base);
    d2 = base.d;
    if (base.s < 0 || !d2 || !d2[0] || base.eq(1)) return new Ctor(NaN);
    isBase10 = base.eq(10);
  }
  d2 = arg.d;
  if (arg.s < 0 || !d2 || !d2[0] || arg.eq(1)) {
    return new Ctor(d2 && !d2[0] ? -1 / 0 : arg.s != 1 ? NaN : d2 ? 0 : 1 / 0);
  }
  if (isBase10) {
    if (d2.length > 1) {
      inf = true;
    } else {
      for (k2 = d2[0]; k2 % 10 === 0; ) k2 /= 10;
      inf = k2 !== 1;
    }
  }
  external = false;
  sd = pr + guard;
  num = naturalLogarithm(arg, sd);
  denominator = isBase10 ? getLn10(Ctor, sd + 10) : naturalLogarithm(base, sd);
  r2 = divide(num, denominator, sd, 1);
  if (checkRoundingDigits(r2.d, k2 = pr, rm)) {
    do {
      sd += 10;
      num = naturalLogarithm(arg, sd);
      denominator = isBase10 ? getLn10(Ctor, sd + 10) : naturalLogarithm(base, sd);
      r2 = divide(num, denominator, sd, 1);
      if (!inf) {
        if (+digitsToString(r2.d).slice(k2 + 1, k2 + 15) + 1 == 1e14) {
          r2 = finalise(r2, pr + 1, 0);
        }
        break;
      }
    } while (checkRoundingDigits(r2.d, k2 += 10, rm));
  }
  external = true;
  return finalise(r2, pr, rm);
};
P.minus = P.sub = function(y2) {
  var d2, e2, i, j2, k2, len, pr, rm, xd, xe2, xLTy, yd, x2 = this, Ctor = x2.constructor;
  y2 = new Ctor(y2);
  if (!x2.d || !y2.d) {
    if (!x2.s || !y2.s) y2 = new Ctor(NaN);
    else if (x2.d) y2.s = -y2.s;
    else y2 = new Ctor(y2.d || x2.s !== y2.s ? x2 : NaN);
    return y2;
  }
  if (x2.s != y2.s) {
    y2.s = -y2.s;
    return x2.plus(y2);
  }
  xd = x2.d;
  yd = y2.d;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (!xd[0] || !yd[0]) {
    if (yd[0]) y2.s = -y2.s;
    else if (xd[0]) y2 = new Ctor(x2);
    else return new Ctor(rm === 3 ? -0 : 0);
    return external ? finalise(y2, pr, rm) : y2;
  }
  e2 = mathfloor(y2.e / LOG_BASE);
  xe2 = mathfloor(x2.e / LOG_BASE);
  xd = xd.slice();
  k2 = xe2 - e2;
  if (k2) {
    xLTy = k2 < 0;
    if (xLTy) {
      d2 = xd;
      k2 = -k2;
      len = yd.length;
    } else {
      d2 = yd;
      e2 = xe2;
      len = xd.length;
    }
    i = Math.max(Math.ceil(pr / LOG_BASE), len) + 2;
    if (k2 > i) {
      k2 = i;
      d2.length = 1;
    }
    d2.reverse();
    for (i = k2; i--; ) d2.push(0);
    d2.reverse();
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
    k2 = 0;
  }
  if (xLTy) {
    d2 = xd;
    xd = yd;
    yd = d2;
    y2.s = -y2.s;
  }
  len = xd.length;
  for (i = yd.length - len; i > 0; --i) xd[len++] = 0;
  for (i = yd.length; i > k2; ) {
    if (xd[--i] < yd[i]) {
      for (j2 = i; j2 && xd[--j2] === 0; ) xd[j2] = BASE - 1;
      --xd[j2];
      xd[i] += BASE;
    }
    xd[i] -= yd[i];
  }
  for (; xd[--len] === 0; ) xd.pop();
  for (; xd[0] === 0; xd.shift()) --e2;
  if (!xd[0]) return new Ctor(rm === 3 ? -0 : 0);
  y2.d = xd;
  y2.e = getBase10Exponent(xd, e2);
  return external ? finalise(y2, pr, rm) : y2;
};
P.modulo = P.mod = function(y2) {
  var q2, x2 = this, Ctor = x2.constructor;
  y2 = new Ctor(y2);
  if (!x2.d || !y2.s || y2.d && !y2.d[0]) return new Ctor(NaN);
  if (!y2.d || x2.d && !x2.d[0]) {
    return finalise(new Ctor(x2), Ctor.precision, Ctor.rounding);
  }
  external = false;
  if (Ctor.modulo == 9) {
    q2 = divide(x2, y2.abs(), 0, 3, 1);
    q2.s *= y2.s;
  } else {
    q2 = divide(x2, y2, 0, Ctor.modulo, 1);
  }
  q2 = q2.times(y2);
  external = true;
  return x2.minus(q2);
};
P.naturalExponential = P.exp = function() {
  return naturalExponential(this);
};
P.naturalLogarithm = P.ln = function() {
  return naturalLogarithm(this);
};
P.negated = P.neg = function() {
  var x2 = new this.constructor(this);
  x2.s = -x2.s;
  return finalise(x2);
};
P.plus = P.add = function(y2) {
  var carry, d2, e2, i, k2, len, pr, rm, xd, yd, x2 = this, Ctor = x2.constructor;
  y2 = new Ctor(y2);
  if (!x2.d || !y2.d) {
    if (!x2.s || !y2.s) y2 = new Ctor(NaN);
    else if (!x2.d) y2 = new Ctor(y2.d || x2.s === y2.s ? x2 : NaN);
    return y2;
  }
  if (x2.s != y2.s) {
    y2.s = -y2.s;
    return x2.minus(y2);
  }
  xd = x2.d;
  yd = y2.d;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (!xd[0] || !yd[0]) {
    if (!yd[0]) y2 = new Ctor(x2);
    return external ? finalise(y2, pr, rm) : y2;
  }
  k2 = mathfloor(x2.e / LOG_BASE);
  e2 = mathfloor(y2.e / LOG_BASE);
  xd = xd.slice();
  i = k2 - e2;
  if (i) {
    if (i < 0) {
      d2 = xd;
      i = -i;
      len = yd.length;
    } else {
      d2 = yd;
      e2 = k2;
      len = xd.length;
    }
    k2 = Math.ceil(pr / LOG_BASE);
    len = k2 > len ? k2 + 1 : len + 1;
    if (i > len) {
      i = len;
      d2.length = 1;
    }
    d2.reverse();
    for (; i--; ) d2.push(0);
    d2.reverse();
  }
  len = xd.length;
  i = yd.length;
  if (len - i < 0) {
    i = len;
    d2 = yd;
    yd = xd;
    xd = d2;
  }
  for (carry = 0; i; ) {
    carry = (xd[--i] = xd[i] + yd[i] + carry) / BASE | 0;
    xd[i] %= BASE;
  }
  if (carry) {
    xd.unshift(carry);
    ++e2;
  }
  for (len = xd.length; xd[--len] == 0; ) xd.pop();
  y2.d = xd;
  y2.e = getBase10Exponent(xd, e2);
  return external ? finalise(y2, pr, rm) : y2;
};
P.precision = P.sd = function(z2) {
  var k2, x2 = this;
  if (z2 !== void 0 && z2 !== !!z2 && z2 !== 1 && z2 !== 0) throw Error(invalidArgument + z2);
  if (x2.d) {
    k2 = getPrecision(x2.d);
    if (z2 && x2.e + 1 > k2) k2 = x2.e + 1;
  } else {
    k2 = NaN;
  }
  return k2;
};
P.round = function() {
  var x2 = this, Ctor = x2.constructor;
  return finalise(new Ctor(x2), x2.e + 1, Ctor.rounding);
};
P.sine = P.sin = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite()) return new Ctor(NaN);
  if (x2.isZero()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + Math.max(x2.e, x2.sd()) + LOG_BASE;
  Ctor.rounding = 1;
  x2 = sine(Ctor, toLessThanHalfPi(Ctor, x2));
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant > 2 ? x2.neg() : x2, pr, rm, true);
};
P.squareRoot = P.sqrt = function() {
  var m2, n, sd, r2, rep, t, x2 = this, d2 = x2.d, e2 = x2.e, s = x2.s, Ctor = x2.constructor;
  if (s !== 1 || !d2 || !d2[0]) {
    return new Ctor(!s || s < 0 && (!d2 || d2[0]) ? NaN : d2 ? x2 : 1 / 0);
  }
  external = false;
  s = Math.sqrt(+x2);
  if (s == 0 || s == 1 / 0) {
    n = digitsToString(d2);
    if ((n.length + e2) % 2 == 0) n += "0";
    s = Math.sqrt(n);
    e2 = mathfloor((e2 + 1) / 2) - (e2 < 0 || e2 % 2);
    if (s == 1 / 0) {
      n = "5e" + e2;
    } else {
      n = s.toExponential();
      n = n.slice(0, n.indexOf("e") + 1) + e2;
    }
    r2 = new Ctor(n);
  } else {
    r2 = new Ctor(s.toString());
  }
  sd = (e2 = Ctor.precision) + 3;
  for (; ; ) {
    t = r2;
    r2 = t.plus(divide(x2, t, sd + 2, 1)).times(0.5);
    if (digitsToString(t.d).slice(0, sd) === (n = digitsToString(r2.d)).slice(0, sd)) {
      n = n.slice(sd - 3, sd + 1);
      if (n == "9999" || !rep && n == "4999") {
        if (!rep) {
          finalise(t, e2 + 1, 0);
          if (t.times(t).eq(x2)) {
            r2 = t;
            break;
          }
        }
        sd += 4;
        rep = 1;
      } else {
        if (!+n || !+n.slice(1) && n.charAt(0) == "5") {
          finalise(r2, e2 + 1, 1);
          m2 = !r2.times(r2).eq(x2);
        }
        break;
      }
    }
  }
  external = true;
  return finalise(r2, e2, Ctor.rounding, m2);
};
P.tangent = P.tan = function() {
  var pr, rm, x2 = this, Ctor = x2.constructor;
  if (!x2.isFinite()) return new Ctor(NaN);
  if (x2.isZero()) return new Ctor(x2);
  pr = Ctor.precision;
  rm = Ctor.rounding;
  Ctor.precision = pr + 10;
  Ctor.rounding = 1;
  x2 = x2.sin();
  x2.s = 1;
  x2 = divide(x2, new Ctor(1).minus(x2.times(x2)).sqrt(), pr + 10, 0);
  Ctor.precision = pr;
  Ctor.rounding = rm;
  return finalise(quadrant == 2 || quadrant == 4 ? x2.neg() : x2, pr, rm, true);
};
P.times = P.mul = function(y2) {
  var carry, e2, i, k2, r2, rL, t, xdL, ydL, x2 = this, Ctor = x2.constructor, xd = x2.d, yd = (y2 = new Ctor(y2)).d;
  y2.s *= x2.s;
  if (!xd || !xd[0] || !yd || !yd[0]) {
    return new Ctor(!y2.s || xd && !xd[0] && !yd || yd && !yd[0] && !xd ? NaN : !xd || !yd ? y2.s / 0 : y2.s * 0);
  }
  e2 = mathfloor(x2.e / LOG_BASE) + mathfloor(y2.e / LOG_BASE);
  xdL = xd.length;
  ydL = yd.length;
  if (xdL < ydL) {
    r2 = xd;
    xd = yd;
    yd = r2;
    rL = xdL;
    xdL = ydL;
    ydL = rL;
  }
  r2 = [];
  rL = xdL + ydL;
  for (i = rL; i--; ) r2.push(0);
  for (i = ydL; --i >= 0; ) {
    carry = 0;
    for (k2 = xdL + i; k2 > i; ) {
      t = r2[k2] + yd[i] * xd[k2 - i - 1] + carry;
      r2[k2--] = t % BASE | 0;
      carry = t / BASE | 0;
    }
    r2[k2] = (r2[k2] + carry) % BASE | 0;
  }
  for (; !r2[--rL]; ) r2.pop();
  if (carry) ++e2;
  else r2.shift();
  y2.d = r2;
  y2.e = getBase10Exponent(r2, e2);
  return external ? finalise(y2, Ctor.precision, Ctor.rounding) : y2;
};
P.toBinary = function(sd, rm) {
  return toStringBinary(this, 2, sd, rm);
};
P.toDecimalPlaces = P.toDP = function(dp, rm) {
  var x2 = this, Ctor = x2.constructor;
  x2 = new Ctor(x2);
  if (dp === void 0) return x2;
  checkInt32(dp, 0, MAX_DIGITS);
  if (rm === void 0) rm = Ctor.rounding;
  else checkInt32(rm, 0, 8);
  return finalise(x2, dp + x2.e + 1, rm);
};
P.toExponential = function(dp, rm) {
  var str, x2 = this, Ctor = x2.constructor;
  if (dp === void 0) {
    str = finiteToString(x2, true);
  } else {
    checkInt32(dp, 0, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    x2 = finalise(new Ctor(x2), dp + 1, rm);
    str = finiteToString(x2, true, dp + 1);
  }
  return x2.isNeg() && !x2.isZero() ? "-" + str : str;
};
P.toFixed = function(dp, rm) {
  var str, y2, x2 = this, Ctor = x2.constructor;
  if (dp === void 0) {
    str = finiteToString(x2);
  } else {
    checkInt32(dp, 0, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    y2 = finalise(new Ctor(x2), dp + x2.e + 1, rm);
    str = finiteToString(y2, false, dp + y2.e + 1);
  }
  return x2.isNeg() && !x2.isZero() ? "-" + str : str;
};
P.toFraction = function(maxD) {
  var d2, d0, d1, d22, e2, k2, n, n0, n1, pr, q2, r2, x2 = this, xd = x2.d, Ctor = x2.constructor;
  if (!xd) return new Ctor(x2);
  n1 = d0 = new Ctor(1);
  d1 = n0 = new Ctor(0);
  d2 = new Ctor(d1);
  e2 = d2.e = getPrecision(xd) - x2.e - 1;
  k2 = e2 % LOG_BASE;
  d2.d[0] = mathpow(10, k2 < 0 ? LOG_BASE + k2 : k2);
  if (maxD == null) {
    maxD = e2 > 0 ? d2 : n1;
  } else {
    n = new Ctor(maxD);
    if (!n.isInt() || n.lt(n1)) throw Error(invalidArgument + n);
    maxD = n.gt(d2) ? e2 > 0 ? d2 : n1 : n;
  }
  external = false;
  n = new Ctor(digitsToString(xd));
  pr = Ctor.precision;
  Ctor.precision = e2 = xd.length * LOG_BASE * 2;
  for (; ; ) {
    q2 = divide(n, d2, 0, 1, 1);
    d22 = d0.plus(q2.times(d1));
    if (d22.cmp(maxD) == 1) break;
    d0 = d1;
    d1 = d22;
    d22 = n1;
    n1 = n0.plus(q2.times(d22));
    n0 = d22;
    d22 = d2;
    d2 = n.minus(q2.times(d22));
    n = d22;
  }
  d22 = divide(maxD.minus(d0), d1, 0, 1, 1);
  n0 = n0.plus(d22.times(n1));
  d0 = d0.plus(d22.times(d1));
  n0.s = n1.s = x2.s;
  r2 = divide(n1, d1, e2, 1).minus(x2).abs().cmp(divide(n0, d0, e2, 1).minus(x2).abs()) < 1 ? [n1, d1] : [n0, d0];
  Ctor.precision = pr;
  external = true;
  return r2;
};
P.toHexadecimal = P.toHex = function(sd, rm) {
  return toStringBinary(this, 16, sd, rm);
};
P.toNearest = function(y2, rm) {
  var x2 = this, Ctor = x2.constructor;
  x2 = new Ctor(x2);
  if (y2 == null) {
    if (!x2.d) return x2;
    y2 = new Ctor(1);
    rm = Ctor.rounding;
  } else {
    y2 = new Ctor(y2);
    if (rm === void 0) {
      rm = Ctor.rounding;
    } else {
      checkInt32(rm, 0, 8);
    }
    if (!x2.d) return y2.s ? x2 : y2;
    if (!y2.d) {
      if (y2.s) y2.s = x2.s;
      return y2;
    }
  }
  if (y2.d[0]) {
    external = false;
    x2 = divide(x2, y2, 0, rm, 1).times(y2);
    external = true;
    finalise(x2);
  } else {
    y2.s = x2.s;
    x2 = y2;
  }
  return x2;
};
P.toNumber = function() {
  return +this;
};
P.toOctal = function(sd, rm) {
  return toStringBinary(this, 8, sd, rm);
};
P.toPower = P.pow = function(y2) {
  var e2, k2, pr, r2, rm, s, x2 = this, Ctor = x2.constructor, yn2 = +(y2 = new Ctor(y2));
  if (!x2.d || !y2.d || !x2.d[0] || !y2.d[0]) return new Ctor(mathpow(+x2, yn2));
  x2 = new Ctor(x2);
  if (x2.eq(1)) return x2;
  pr = Ctor.precision;
  rm = Ctor.rounding;
  if (y2.eq(1)) return finalise(x2, pr, rm);
  e2 = mathfloor(y2.e / LOG_BASE);
  if (e2 >= y2.d.length - 1 && (k2 = yn2 < 0 ? -yn2 : yn2) <= MAX_SAFE_INTEGER) {
    r2 = intPow(Ctor, x2, k2, pr);
    return y2.s < 0 ? new Ctor(1).div(r2) : finalise(r2, pr, rm);
  }
  s = x2.s;
  if (s < 0) {
    if (e2 < y2.d.length - 1) return new Ctor(NaN);
    if ((y2.d[e2] & 1) == 0) s = 1;
    if (x2.e == 0 && x2.d[0] == 1 && x2.d.length == 1) {
      x2.s = s;
      return x2;
    }
  }
  k2 = mathpow(+x2, yn2);
  e2 = k2 == 0 || !isFinite(k2) ? mathfloor(yn2 * (Math.log("0." + digitsToString(x2.d)) / Math.LN10 + x2.e + 1)) : new Ctor(k2 + "").e;
  if (e2 > Ctor.maxE + 1 || e2 < Ctor.minE - 1) return new Ctor(e2 > 0 ? s / 0 : 0);
  external = false;
  Ctor.rounding = x2.s = 1;
  k2 = Math.min(12, (e2 + "").length);
  r2 = naturalExponential(y2.times(naturalLogarithm(x2, pr + k2)), pr);
  if (r2.d) {
    r2 = finalise(r2, pr + 5, 1);
    if (checkRoundingDigits(r2.d, pr, rm)) {
      e2 = pr + 10;
      r2 = finalise(naturalExponential(y2.times(naturalLogarithm(x2, e2 + k2)), e2), e2 + 5, 1);
      if (+digitsToString(r2.d).slice(pr + 1, pr + 15) + 1 == 1e14) {
        r2 = finalise(r2, pr + 1, 0);
      }
    }
  }
  r2.s = s;
  external = true;
  Ctor.rounding = rm;
  return finalise(r2, pr, rm);
};
P.toPrecision = function(sd, rm) {
  var str, x2 = this, Ctor = x2.constructor;
  if (sd === void 0) {
    str = finiteToString(x2, x2.e <= Ctor.toExpNeg || x2.e >= Ctor.toExpPos);
  } else {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
    x2 = finalise(new Ctor(x2), sd, rm);
    str = finiteToString(x2, sd <= x2.e || x2.e <= Ctor.toExpNeg, sd);
  }
  return x2.isNeg() && !x2.isZero() ? "-" + str : str;
};
P.toSignificantDigits = P.toSD = function(sd, rm) {
  var x2 = this, Ctor = x2.constructor;
  if (sd === void 0) {
    sd = Ctor.precision;
    rm = Ctor.rounding;
  } else {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
  }
  return finalise(new Ctor(x2), sd, rm);
};
P.toString = function() {
  var x2 = this, Ctor = x2.constructor, str = finiteToString(x2, x2.e <= Ctor.toExpNeg || x2.e >= Ctor.toExpPos);
  return x2.isNeg() && !x2.isZero() ? "-" + str : str;
};
P.truncated = P.trunc = function() {
  return finalise(new this.constructor(this), this.e + 1, 1);
};
P.valueOf = P.toJSON = function() {
  var x2 = this, Ctor = x2.constructor, str = finiteToString(x2, x2.e <= Ctor.toExpNeg || x2.e >= Ctor.toExpPos);
  return x2.isNeg() ? "-" + str : str;
};
function digitsToString(d2) {
  var i, k2, ws2, indexOfLastWord = d2.length - 1, str = "", w2 = d2[0];
  if (indexOfLastWord > 0) {
    str += w2;
    for (i = 1; i < indexOfLastWord; i++) {
      ws2 = d2[i] + "";
      k2 = LOG_BASE - ws2.length;
      if (k2) str += getZeroString(k2);
      str += ws2;
    }
    w2 = d2[i];
    ws2 = w2 + "";
    k2 = LOG_BASE - ws2.length;
    if (k2) str += getZeroString(k2);
  } else if (w2 === 0) {
    return "0";
  }
  for (; w2 % 10 === 0; ) w2 /= 10;
  return str + w2;
}
function checkInt32(i, min2, max2) {
  if (i !== ~~i || i < min2 || i > max2) {
    throw Error(invalidArgument + i);
  }
}
function checkRoundingDigits(d2, i, rm, repeating) {
  var di2, k2, r2, rd;
  for (k2 = d2[0]; k2 >= 10; k2 /= 10) --i;
  if (--i < 0) {
    i += LOG_BASE;
    di2 = 0;
  } else {
    di2 = Math.ceil((i + 1) / LOG_BASE);
    i %= LOG_BASE;
  }
  k2 = mathpow(10, LOG_BASE - i);
  rd = d2[di2] % k2 | 0;
  if (repeating == null) {
    if (i < 3) {
      if (i == 0) rd = rd / 100 | 0;
      else if (i == 1) rd = rd / 10 | 0;
      r2 = rm < 4 && rd == 99999 || rm > 3 && rd == 49999 || rd == 5e4 || rd == 0;
    } else {
      r2 = (rm < 4 && rd + 1 == k2 || rm > 3 && rd + 1 == k2 / 2) && (d2[di2 + 1] / k2 / 100 | 0) == mathpow(10, i - 2) - 1 || (rd == k2 / 2 || rd == 0) && (d2[di2 + 1] / k2 / 100 | 0) == 0;
    }
  } else {
    if (i < 4) {
      if (i == 0) rd = rd / 1e3 | 0;
      else if (i == 1) rd = rd / 100 | 0;
      else if (i == 2) rd = rd / 10 | 0;
      r2 = (repeating || rm < 4) && rd == 9999 || !repeating && rm > 3 && rd == 4999;
    } else {
      r2 = ((repeating || rm < 4) && rd + 1 == k2 || !repeating && rm > 3 && rd + 1 == k2 / 2) && (d2[di2 + 1] / k2 / 1e3 | 0) == mathpow(10, i - 3) - 1;
    }
  }
  return r2;
}
function convertBase(str, baseIn, baseOut) {
  var j2, arr = [0], arrL, i = 0, strL = str.length;
  for (; i < strL; ) {
    for (arrL = arr.length; arrL--; ) arr[arrL] *= baseIn;
    arr[0] += NUMERALS.indexOf(str.charAt(i++));
    for (j2 = 0; j2 < arr.length; j2++) {
      if (arr[j2] > baseOut - 1) {
        if (arr[j2 + 1] === void 0) arr[j2 + 1] = 0;
        arr[j2 + 1] += arr[j2] / baseOut | 0;
        arr[j2] %= baseOut;
      }
    }
  }
  return arr.reverse();
}
function cosine(Ctor, x2) {
  var k2, len, y2;
  if (x2.isZero()) return x2;
  len = x2.d.length;
  if (len < 32) {
    k2 = Math.ceil(len / 3);
    y2 = (1 / tinyPow(4, k2)).toString();
  } else {
    k2 = 16;
    y2 = "2.3283064365386962890625e-10";
  }
  Ctor.precision += k2;
  x2 = taylorSeries(Ctor, 1, x2.times(y2), new Ctor(1));
  for (var i = k2; i--; ) {
    var cos2x = x2.times(x2);
    x2 = cos2x.times(cos2x).minus(cos2x).times(8).plus(1);
  }
  Ctor.precision -= k2;
  return x2;
}
var divide = /* @__PURE__ */ (function() {
  function multiplyInteger(x2, k2, base) {
    var temp, carry = 0, i = x2.length;
    for (x2 = x2.slice(); i--; ) {
      temp = x2[i] * k2 + carry;
      x2[i] = temp % base | 0;
      carry = temp / base | 0;
    }
    if (carry) x2.unshift(carry);
    return x2;
  }
  function compare(a2, b2, aL, bL) {
    var i, r2;
    if (aL != bL) {
      r2 = aL > bL ? 1 : -1;
    } else {
      for (i = r2 = 0; i < aL; i++) {
        if (a2[i] != b2[i]) {
          r2 = a2[i] > b2[i] ? 1 : -1;
          break;
        }
      }
    }
    return r2;
  }
  function subtract(a2, b2, aL, base) {
    var i = 0;
    for (; aL--; ) {
      a2[aL] -= i;
      i = a2[aL] < b2[aL] ? 1 : 0;
      a2[aL] = i * base + a2[aL] - b2[aL];
    }
    for (; !a2[0] && a2.length > 1; ) a2.shift();
  }
  return function(x2, y2, pr, rm, dp, base) {
    var cmp, e2, i, k2, logBase, more, prod, prodL, q2, qd, rem, remL, rem0, sd, t, xi2, xL, yd0, yL, yz, Ctor = x2.constructor, sign2 = x2.s == y2.s ? 1 : -1, xd = x2.d, yd = y2.d;
    if (!xd || !xd[0] || !yd || !yd[0]) {
      return new Ctor(
        // Return NaN if either NaN, or both Infinity or 0.
        !x2.s || !y2.s || (xd ? yd && xd[0] == yd[0] : !yd) ? NaN : (
          // Return ±0 if x is 0 or y is ±Infinity, or return ±Infinity as y is 0.
          xd && xd[0] == 0 || !yd ? sign2 * 0 : sign2 / 0
        )
      );
    }
    if (base) {
      logBase = 1;
      e2 = x2.e - y2.e;
    } else {
      base = BASE;
      logBase = LOG_BASE;
      e2 = mathfloor(x2.e / logBase) - mathfloor(y2.e / logBase);
    }
    yL = yd.length;
    xL = xd.length;
    q2 = new Ctor(sign2);
    qd = q2.d = [];
    for (i = 0; yd[i] == (xd[i] || 0); i++) ;
    if (yd[i] > (xd[i] || 0)) e2--;
    if (pr == null) {
      sd = pr = Ctor.precision;
      rm = Ctor.rounding;
    } else if (dp) {
      sd = pr + (x2.e - y2.e) + 1;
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
        k2 = 0;
        yd = yd[0];
        sd++;
        for (; (i < xL || k2) && sd--; i++) {
          t = k2 * base + (xd[i] || 0);
          qd[i] = t / yd | 0;
          k2 = t % yd | 0;
        }
        more = k2 || i < xL;
      } else {
        k2 = base / (yd[0] + 1) | 0;
        if (k2 > 1) {
          yd = multiplyInteger(yd, k2, base);
          xd = multiplyInteger(xd, k2, base);
          yL = yd.length;
          xL = xd.length;
        }
        xi2 = yL;
        rem = xd.slice(0, yL);
        remL = rem.length;
        for (; remL < yL; ) rem[remL++] = 0;
        yz = yd.slice();
        yz.unshift(0);
        yd0 = yd[0];
        if (yd[1] >= base / 2) ++yd0;
        do {
          k2 = 0;
          cmp = compare(yd, rem, yL, remL);
          if (cmp < 0) {
            rem0 = rem[0];
            if (yL != remL) rem0 = rem0 * base + (rem[1] || 0);
            k2 = rem0 / yd0 | 0;
            if (k2 > 1) {
              if (k2 >= base) k2 = base - 1;
              prod = multiplyInteger(yd, k2, base);
              prodL = prod.length;
              remL = rem.length;
              cmp = compare(prod, rem, prodL, remL);
              if (cmp == 1) {
                k2--;
                subtract(prod, yL < prodL ? yz : yd, prodL, base);
              }
            } else {
              if (k2 == 0) cmp = k2 = 1;
              prod = yd.slice();
            }
            prodL = prod.length;
            if (prodL < remL) prod.unshift(0);
            subtract(rem, prod, remL, base);
            if (cmp == -1) {
              remL = rem.length;
              cmp = compare(yd, rem, yL, remL);
              if (cmp < 1) {
                k2++;
                subtract(rem, yL < remL ? yz : yd, remL, base);
              }
            }
            remL = rem.length;
          } else if (cmp === 0) {
            k2++;
            rem = [0];
          }
          qd[i++] = k2;
          if (cmp && rem[0]) {
            rem[remL++] = xd[xi2] || 0;
          } else {
            rem = [xd[xi2]];
            remL = 1;
          }
        } while ((xi2++ < xL || rem[0] !== void 0) && sd--);
        more = rem[0] !== void 0;
      }
      if (!qd[0]) qd.shift();
    }
    if (logBase == 1) {
      q2.e = e2;
      inexact = more;
    } else {
      for (i = 1, k2 = qd[0]; k2 >= 10; k2 /= 10) i++;
      q2.e = i + e2 * logBase - 1;
      finalise(q2, dp ? pr + q2.e + 1 : pr, rm, more);
    }
    return q2;
  };
})();
function finalise(x2, sd, rm, isTruncated) {
  var digits, i, j2, k2, rd, roundUp, w2, xd, xdi, Ctor = x2.constructor;
  out: if (sd != null) {
    xd = x2.d;
    if (!xd) return x2;
    for (digits = 1, k2 = xd[0]; k2 >= 10; k2 /= 10) digits++;
    i = sd - digits;
    if (i < 0) {
      i += LOG_BASE;
      j2 = sd;
      w2 = xd[xdi = 0];
      rd = w2 / mathpow(10, digits - j2 - 1) % 10 | 0;
    } else {
      xdi = Math.ceil((i + 1) / LOG_BASE);
      k2 = xd.length;
      if (xdi >= k2) {
        if (isTruncated) {
          for (; k2++ <= xdi; ) xd.push(0);
          w2 = rd = 0;
          digits = 1;
          i %= LOG_BASE;
          j2 = i - LOG_BASE + 1;
        } else {
          break out;
        }
      } else {
        w2 = k2 = xd[xdi];
        for (digits = 1; k2 >= 10; k2 /= 10) digits++;
        i %= LOG_BASE;
        j2 = i - LOG_BASE + digits;
        rd = j2 < 0 ? 0 : w2 / mathpow(10, digits - j2 - 1) % 10 | 0;
      }
    }
    isTruncated = isTruncated || sd < 0 || xd[xdi + 1] !== void 0 || (j2 < 0 ? w2 : w2 % mathpow(10, digits - j2 - 1));
    roundUp = rm < 4 ? (rd || isTruncated) && (rm == 0 || rm == (x2.s < 0 ? 3 : 2)) : rd > 5 || rd == 5 && (rm == 4 || isTruncated || rm == 6 && // Check whether the digit to the left of the rounding digit is odd.
    (i > 0 ? j2 > 0 ? w2 / mathpow(10, digits - j2) : 0 : xd[xdi - 1]) % 10 & 1 || rm == (x2.s < 0 ? 8 : 7));
    if (sd < 1 || !xd[0]) {
      xd.length = 0;
      if (roundUp) {
        sd -= x2.e + 1;
        xd[0] = mathpow(10, (LOG_BASE - sd % LOG_BASE) % LOG_BASE);
        x2.e = -sd || 0;
      } else {
        xd[0] = x2.e = 0;
      }
      return x2;
    }
    if (i == 0) {
      xd.length = xdi;
      k2 = 1;
      xdi--;
    } else {
      xd.length = xdi + 1;
      k2 = mathpow(10, LOG_BASE - i);
      xd[xdi] = j2 > 0 ? (w2 / mathpow(10, digits - j2) % mathpow(10, j2) | 0) * k2 : 0;
    }
    if (roundUp) {
      for (; ; ) {
        if (xdi == 0) {
          for (i = 1, j2 = xd[0]; j2 >= 10; j2 /= 10) i++;
          j2 = xd[0] += k2;
          for (k2 = 1; j2 >= 10; j2 /= 10) k2++;
          if (i != k2) {
            x2.e++;
            if (xd[0] == BASE) xd[0] = 1;
          }
          break;
        } else {
          xd[xdi] += k2;
          if (xd[xdi] != BASE) break;
          xd[xdi--] = 0;
          k2 = 1;
        }
      }
    }
    for (i = xd.length; xd[--i] === 0; ) xd.pop();
  }
  if (external) {
    if (x2.e > Ctor.maxE) {
      x2.d = null;
      x2.e = NaN;
    } else if (x2.e < Ctor.minE) {
      x2.e = 0;
      x2.d = [0];
    }
  }
  return x2;
}
function finiteToString(x2, isExp, sd) {
  if (!x2.isFinite()) return nonFiniteToString(x2);
  var k2, e2 = x2.e, str = digitsToString(x2.d), len = str.length;
  if (isExp) {
    if (sd && (k2 = sd - len) > 0) {
      str = str.charAt(0) + "." + str.slice(1) + getZeroString(k2);
    } else if (len > 1) {
      str = str.charAt(0) + "." + str.slice(1);
    }
    str = str + (x2.e < 0 ? "e" : "e+") + x2.e;
  } else if (e2 < 0) {
    str = "0." + getZeroString(-e2 - 1) + str;
    if (sd && (k2 = sd - len) > 0) str += getZeroString(k2);
  } else if (e2 >= len) {
    str += getZeroString(e2 + 1 - len);
    if (sd && (k2 = sd - e2 - 1) > 0) str = str + "." + getZeroString(k2);
  } else {
    if ((k2 = e2 + 1) < len) str = str.slice(0, k2) + "." + str.slice(k2);
    if (sd && (k2 = sd - len) > 0) {
      if (e2 + 1 === len) str += ".";
      str += getZeroString(k2);
    }
  }
  return str;
}
function getBase10Exponent(digits, e2) {
  var w2 = digits[0];
  for (e2 *= LOG_BASE; w2 >= 10; w2 /= 10) e2++;
  return e2;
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
function getZeroString(k2) {
  var zs2 = "";
  for (; k2--; ) zs2 += "0";
  return zs2;
}
function intPow(Ctor, x2, n, pr) {
  var isTruncated, r2 = new Ctor(1), k2 = Math.ceil(pr / LOG_BASE + 4);
  external = false;
  for (; ; ) {
    if (n % 2) {
      r2 = r2.times(x2);
      if (truncate(r2.d, k2)) isTruncated = true;
    }
    n = mathfloor(n / 2);
    if (n === 0) {
      n = r2.d.length - 1;
      if (isTruncated && r2.d[n] === 0) ++r2.d[n];
      break;
    }
    x2 = x2.times(x2);
    truncate(x2.d, k2);
  }
  external = true;
  return r2;
}
function isOdd(n) {
  return n.d[n.d.length - 1] & 1;
}
function maxOrMin(Ctor, args, n) {
  var k2, y2, x2 = new Ctor(args[0]), i = 0;
  for (; ++i < args.length; ) {
    y2 = new Ctor(args[i]);
    if (!y2.s) {
      x2 = y2;
      break;
    }
    k2 = x2.cmp(y2);
    if (k2 === n || k2 === 0 && x2.s === n) {
      x2 = y2;
    }
  }
  return x2;
}
function naturalExponential(x2, sd) {
  var denominator, guard, j2, pow2, sum2, t, wpr, rep = 0, i = 0, k2 = 0, Ctor = x2.constructor, rm = Ctor.rounding, pr = Ctor.precision;
  if (!x2.d || !x2.d[0] || x2.e > 17) {
    return new Ctor(x2.d ? !x2.d[0] ? 1 : x2.s < 0 ? 0 : 1 / 0 : x2.s ? x2.s < 0 ? 0 : x2 : 0 / 0);
  }
  if (sd == null) {
    external = false;
    wpr = pr;
  } else {
    wpr = sd;
  }
  t = new Ctor(0.03125);
  while (x2.e > -2) {
    x2 = x2.times(t);
    k2 += 5;
  }
  guard = Math.log(mathpow(2, k2)) / Math.LN10 * 2 + 5 | 0;
  wpr += guard;
  denominator = pow2 = sum2 = new Ctor(1);
  Ctor.precision = wpr;
  for (; ; ) {
    pow2 = finalise(pow2.times(x2), wpr, 1);
    denominator = denominator.times(++i);
    t = sum2.plus(divide(pow2, denominator, wpr, 1));
    if (digitsToString(t.d).slice(0, wpr) === digitsToString(sum2.d).slice(0, wpr)) {
      j2 = k2;
      while (j2--) sum2 = finalise(sum2.times(sum2), wpr, 1);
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
function naturalLogarithm(y2, sd) {
  var c2, c0, denominator, e2, numerator, rep, sum2, t, wpr, x1, x2, n = 1, guard = 10, x3 = y2, xd = x3.d, Ctor = x3.constructor, rm = Ctor.rounding, pr = Ctor.precision;
  if (x3.s < 0 || !xd || !xd[0] || !x3.e && xd[0] == 1 && xd.length == 1) {
    return new Ctor(xd && !xd[0] ? -1 / 0 : x3.s != 1 ? NaN : xd ? 0 : x3);
  }
  if (sd == null) {
    external = false;
    wpr = pr;
  } else {
    wpr = sd;
  }
  Ctor.precision = wpr += guard;
  c2 = digitsToString(xd);
  c0 = c2.charAt(0);
  if (Math.abs(e2 = x3.e) < 15e14) {
    while (c0 < 7 && c0 != 1 || c0 == 1 && c2.charAt(1) > 3) {
      x3 = x3.times(y2);
      c2 = digitsToString(x3.d);
      c0 = c2.charAt(0);
      n++;
    }
    e2 = x3.e;
    if (c0 > 1) {
      x3 = new Ctor("0." + c2);
      e2++;
    } else {
      x3 = new Ctor(c0 + "." + c2.slice(1));
    }
  } else {
    t = getLn10(Ctor, wpr + 2, pr).times(e2 + "");
    x3 = naturalLogarithm(new Ctor(c0 + "." + c2.slice(1)), wpr - guard).plus(t);
    Ctor.precision = pr;
    return sd == null ? finalise(x3, pr, rm, external = true) : x3;
  }
  x1 = x3;
  sum2 = numerator = x3 = divide(x3.minus(1), x3.plus(1), wpr, 1);
  x2 = finalise(x3.times(x3), wpr, 1);
  denominator = 3;
  for (; ; ) {
    numerator = finalise(numerator.times(x2), wpr, 1);
    t = sum2.plus(divide(numerator, new Ctor(denominator), wpr, 1));
    if (digitsToString(t.d).slice(0, wpr) === digitsToString(sum2.d).slice(0, wpr)) {
      sum2 = sum2.times(2);
      if (e2 !== 0) sum2 = sum2.plus(getLn10(Ctor, wpr + 2, pr).times(e2 + ""));
      sum2 = divide(sum2, new Ctor(n), wpr, 1);
      if (sd == null) {
        if (checkRoundingDigits(sum2.d, wpr - guard, rm, rep)) {
          Ctor.precision = wpr += guard;
          t = numerator = x3 = divide(x1.minus(1), x1.plus(1), wpr, 1);
          x2 = finalise(x3.times(x3), wpr, 1);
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
function nonFiniteToString(x2) {
  return String(x2.s * x2.s / 0);
}
function parseDecimal(x2, str) {
  var e2, i, len;
  if ((e2 = str.indexOf(".")) > -1) str = str.replace(".", "");
  if ((i = str.search(/e/i)) > 0) {
    if (e2 < 0) e2 = i;
    e2 += +str.slice(i + 1);
    str = str.substring(0, i);
  } else if (e2 < 0) {
    e2 = str.length;
  }
  for (i = 0; str.charCodeAt(i) === 48; i++) ;
  for (len = str.length; str.charCodeAt(len - 1) === 48; --len) ;
  str = str.slice(i, len);
  if (str) {
    len -= i;
    x2.e = e2 = e2 - i - 1;
    x2.d = [];
    i = (e2 + 1) % LOG_BASE;
    if (e2 < 0) i += LOG_BASE;
    if (i < len) {
      if (i) x2.d.push(+str.slice(0, i));
      for (len -= LOG_BASE; i < len; ) x2.d.push(+str.slice(i, i += LOG_BASE));
      str = str.slice(i);
      i = LOG_BASE - str.length;
    } else {
      i -= len;
    }
    for (; i--; ) str += "0";
    x2.d.push(+str);
    if (external) {
      if (x2.e > x2.constructor.maxE) {
        x2.d = null;
        x2.e = NaN;
      } else if (x2.e < x2.constructor.minE) {
        x2.e = 0;
        x2.d = [0];
      }
    }
  } else {
    x2.e = 0;
    x2.d = [0];
  }
  return x2;
}
function parseOther(x2, str) {
  var base, Ctor, divisor, i, isFloat, len, p2, xd, xe2;
  if (str.indexOf("_") > -1) {
    str = str.replace(/(\d)_(?=\d)/g, "$1");
    if (isDecimal.test(str)) return parseDecimal(x2, str);
  } else if (str === "Infinity" || str === "NaN") {
    if (!+str) x2.s = NaN;
    x2.e = NaN;
    x2.d = null;
    return x2;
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
    p2 = +str.slice(i + 1);
    str = str.substring(2, i);
  } else {
    str = str.slice(2);
  }
  i = str.indexOf(".");
  isFloat = i >= 0;
  Ctor = x2.constructor;
  if (isFloat) {
    str = str.replace(".", "");
    len = str.length;
    i = len - i;
    divisor = intPow(Ctor, new Ctor(base), i, i * 2);
  }
  xd = convertBase(str, base, BASE);
  xe2 = xd.length - 1;
  for (i = xe2; xd[i] === 0; --i) xd.pop();
  if (i < 0) return new Ctor(x2.s * 0);
  x2.e = getBase10Exponent(xd, xe2);
  x2.d = xd;
  external = false;
  if (isFloat) x2 = divide(x2, divisor, len * 4);
  if (p2) x2 = x2.times(Math.abs(p2) < 54 ? mathpow(2, p2) : Decimal.pow(2, p2));
  external = true;
  return x2;
}
function sine(Ctor, x2) {
  var k2, len = x2.d.length;
  if (len < 3) {
    return x2.isZero() ? x2 : taylorSeries(Ctor, 2, x2, x2);
  }
  k2 = 1.4 * Math.sqrt(len);
  k2 = k2 > 16 ? 16 : k2 | 0;
  x2 = x2.times(1 / tinyPow(5, k2));
  x2 = taylorSeries(Ctor, 2, x2, x2);
  var sin2_x, d5 = new Ctor(5), d16 = new Ctor(16), d20 = new Ctor(20);
  for (; k2--; ) {
    sin2_x = x2.times(x2);
    x2 = x2.times(d5.plus(sin2_x.times(d16.times(sin2_x).minus(d20))));
  }
  return x2;
}
function taylorSeries(Ctor, n, x2, y2, isHyperbolic) {
  var j2, t, u2, x22, i = 1, pr = Ctor.precision, k2 = Math.ceil(pr / LOG_BASE);
  external = false;
  x22 = x2.times(x2);
  u2 = new Ctor(y2);
  for (; ; ) {
    t = divide(u2.times(x22), new Ctor(n++ * n++), pr, 1);
    u2 = isHyperbolic ? y2.plus(t) : y2.minus(t);
    y2 = divide(t.times(x22), new Ctor(n++ * n++), pr, 1);
    t = u2.plus(y2);
    if (t.d[k2] !== void 0) {
      for (j2 = k2; t.d[j2] === u2.d[j2] && j2--; ) ;
      if (j2 == -1) break;
    }
    j2 = u2;
    u2 = y2;
    y2 = t;
    t = j2;
    i++;
  }
  external = true;
  t.d.length = k2 + 1;
  return t;
}
function tinyPow(b2, e2) {
  var n = b2;
  while (--e2) n *= b2;
  return n;
}
function toLessThanHalfPi(Ctor, x2) {
  var t, isNeg = x2.s < 0, pi2 = getPi(Ctor, Ctor.precision, 1), halfPi = pi2.times(0.5);
  x2 = x2.abs();
  if (x2.lte(halfPi)) {
    quadrant = isNeg ? 4 : 1;
    return x2;
  }
  t = x2.divToInt(pi2);
  if (t.isZero()) {
    quadrant = isNeg ? 3 : 2;
  } else {
    x2 = x2.minus(t.times(pi2));
    if (x2.lte(halfPi)) {
      quadrant = isOdd(t) ? isNeg ? 2 : 3 : isNeg ? 4 : 1;
      return x2;
    }
    quadrant = isOdd(t) ? isNeg ? 1 : 4 : isNeg ? 3 : 2;
  }
  return x2.minus(pi2).abs();
}
function toStringBinary(x2, baseOut, sd, rm) {
  var base, e2, i, k2, len, roundUp, str, xd, y2, Ctor = x2.constructor, isExp = sd !== void 0;
  if (isExp) {
    checkInt32(sd, 1, MAX_DIGITS);
    if (rm === void 0) rm = Ctor.rounding;
    else checkInt32(rm, 0, 8);
  } else {
    sd = Ctor.precision;
    rm = Ctor.rounding;
  }
  if (!x2.isFinite()) {
    str = nonFiniteToString(x2);
  } else {
    str = finiteToString(x2);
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
      y2 = new Ctor(1);
      y2.e = str.length - i;
      y2.d = convertBase(finiteToString(y2), 10, base);
      y2.e = y2.d.length;
    }
    xd = convertBase(str, 10, base);
    e2 = len = xd.length;
    for (; xd[--len] == 0; ) xd.pop();
    if (!xd[0]) {
      str = isExp ? "0p+0" : "0";
    } else {
      if (i < 0) {
        e2--;
      } else {
        x2 = new Ctor(x2);
        x2.d = xd;
        x2.e = e2;
        x2 = divide(x2, y2, sd, rm, 0, base);
        xd = x2.d;
        e2 = x2.e;
        roundUp = inexact;
      }
      i = xd[sd];
      k2 = base / 2;
      roundUp = roundUp || xd[sd + 1] !== void 0;
      roundUp = rm < 4 ? (i !== void 0 || roundUp) && (rm === 0 || rm === (x2.s < 0 ? 3 : 2)) : i > k2 || i === k2 && (rm === 4 || roundUp || rm === 6 && xd[sd - 1] & 1 || rm === (x2.s < 0 ? 8 : 7));
      xd.length = sd;
      if (roundUp) {
        for (; ++xd[--sd] > base - 1; ) {
          xd[sd] = 0;
          if (!sd) {
            ++e2;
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
        str = str + (e2 < 0 ? "p" : "p+") + e2;
      } else if (e2 < 0) {
        for (; ++e2; ) str = "0" + str;
        str = "0." + str;
      } else {
        if (++e2 > len) for (e2 -= len; e2--; ) str += "0";
        else if (e2 < len) str = str.slice(0, e2) + "." + str.slice(e2);
      }
    }
    str = (baseOut == 16 ? "0x" : baseOut == 2 ? "0b" : baseOut == 8 ? "0o" : "") + str;
  }
  return x2.s < 0 ? "-" + str : str;
}
function truncate(arr, len) {
  if (arr.length > len) {
    arr.length = len;
    return true;
  }
}
function abs(x2) {
  return new this(x2).abs();
}
function acos(x2) {
  return new this(x2).acos();
}
function acosh(x2) {
  return new this(x2).acosh();
}
function add(x2, y2) {
  return new this(x2).plus(y2);
}
function asin(x2) {
  return new this(x2).asin();
}
function asinh(x2) {
  return new this(x2).asinh();
}
function atan(x2) {
  return new this(x2).atan();
}
function atanh(x2) {
  return new this(x2).atanh();
}
function atan2(y2, x2) {
  y2 = new this(y2);
  x2 = new this(x2);
  var r2, pr = this.precision, rm = this.rounding, wpr = pr + 4;
  if (!y2.s || !x2.s) {
    r2 = new this(NaN);
  } else if (!y2.d && !x2.d) {
    r2 = getPi(this, wpr, 1).times(x2.s > 0 ? 0.25 : 0.75);
    r2.s = y2.s;
  } else if (!x2.d || y2.isZero()) {
    r2 = x2.s < 0 ? getPi(this, pr, rm) : new this(0);
    r2.s = y2.s;
  } else if (!y2.d || x2.isZero()) {
    r2 = getPi(this, wpr, 1).times(0.5);
    r2.s = y2.s;
  } else if (x2.s < 0) {
    this.precision = wpr;
    this.rounding = 1;
    r2 = this.atan(divide(y2, x2, wpr, 1));
    x2 = getPi(this, wpr, 1);
    this.precision = pr;
    this.rounding = rm;
    r2 = y2.s < 0 ? r2.minus(x2) : r2.plus(x2);
  } else {
    r2 = this.atan(divide(y2, x2, wpr, 1));
  }
  return r2;
}
function cbrt(x2) {
  return new this(x2).cbrt();
}
function ceil(x2) {
  return finalise(x2 = new this(x2), x2.e + 1, 2);
}
function clamp(x2, min2, max2) {
  return new this(x2).clamp(min2, max2);
}
function config(obj) {
  if (!obj || typeof obj !== "object") throw Error(decimalError + "Object expected");
  var i, p2, v2, useDefaults = obj.defaults === true, ps2 = [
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
  for (i = 0; i < ps2.length; i += 3) {
    if (p2 = ps2[i], useDefaults) this[p2] = DEFAULTS[p2];
    if ((v2 = obj[p2]) !== void 0) {
      if (mathfloor(v2) === v2 && v2 >= ps2[i + 1] && v2 <= ps2[i + 2]) this[p2] = v2;
      else throw Error(invalidArgument + p2 + ": " + v2);
    }
  }
  if (p2 = "crypto", useDefaults) this[p2] = DEFAULTS[p2];
  if ((v2 = obj[p2]) !== void 0) {
    if (v2 === true || v2 === false || v2 === 0 || v2 === 1) {
      if (v2) {
        if (typeof crypto != "undefined" && crypto && (crypto.getRandomValues || crypto.randomBytes)) {
          this[p2] = true;
        } else {
          throw Error(cryptoUnavailable);
        }
      } else {
        this[p2] = false;
      }
    } else {
      throw Error(invalidArgument + p2 + ": " + v2);
    }
  }
  return this;
}
function cos(x2) {
  return new this(x2).cos();
}
function cosh(x2) {
  return new this(x2).cosh();
}
function clone(obj) {
  var i, p2, ps2;
  function Decimal2(v2) {
    var e2, i2, t, x2 = this;
    if (!(x2 instanceof Decimal2)) return new Decimal2(v2);
    x2.constructor = Decimal2;
    if (isDecimalInstance(v2)) {
      x2.s = v2.s;
      if (external) {
        if (!v2.d || v2.e > Decimal2.maxE) {
          x2.e = NaN;
          x2.d = null;
        } else if (v2.e < Decimal2.minE) {
          x2.e = 0;
          x2.d = [0];
        } else {
          x2.e = v2.e;
          x2.d = v2.d.slice();
        }
      } else {
        x2.e = v2.e;
        x2.d = v2.d ? v2.d.slice() : v2.d;
      }
      return;
    }
    t = typeof v2;
    if (t === "number") {
      if (v2 === 0) {
        x2.s = 1 / v2 < 0 ? -1 : 1;
        x2.e = 0;
        x2.d = [0];
        return;
      }
      if (v2 < 0) {
        v2 = -v2;
        x2.s = -1;
      } else {
        x2.s = 1;
      }
      if (v2 === ~~v2 && v2 < 1e7) {
        for (e2 = 0, i2 = v2; i2 >= 10; i2 /= 10) e2++;
        if (external) {
          if (e2 > Decimal2.maxE) {
            x2.e = NaN;
            x2.d = null;
          } else if (e2 < Decimal2.minE) {
            x2.e = 0;
            x2.d = [0];
          } else {
            x2.e = e2;
            x2.d = [v2];
          }
        } else {
          x2.e = e2;
          x2.d = [v2];
        }
        return;
      }
      if (v2 * 0 !== 0) {
        if (!v2) x2.s = NaN;
        x2.e = NaN;
        x2.d = null;
        return;
      }
      return parseDecimal(x2, v2.toString());
    }
    if (t === "string") {
      if ((i2 = v2.charCodeAt(0)) === 45) {
        v2 = v2.slice(1);
        x2.s = -1;
      } else {
        if (i2 === 43) v2 = v2.slice(1);
        x2.s = 1;
      }
      return isDecimal.test(v2) ? parseDecimal(x2, v2) : parseOther(x2, v2);
    }
    if (t === "bigint") {
      if (v2 < 0) {
        v2 = -v2;
        x2.s = -1;
      } else {
        x2.s = 1;
      }
      return parseDecimal(x2, v2.toString());
    }
    throw Error(invalidArgument + v2);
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
      ps2 = ["precision", "rounding", "toExpNeg", "toExpPos", "maxE", "minE", "modulo", "crypto"];
      for (i = 0; i < ps2.length; ) if (!obj.hasOwnProperty(p2 = ps2[i++])) obj[p2] = this[p2];
    }
  }
  Decimal2.config(obj);
  return Decimal2;
}
function div(x2, y2) {
  return new this(x2).div(y2);
}
function exp(x2) {
  return new this(x2).exp();
}
function floor(x2) {
  return finalise(x2 = new this(x2), x2.e + 1, 3);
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
function ln(x2) {
  return new this(x2).ln();
}
function log(x2, y2) {
  return new this(x2).log(y2);
}
function log2(x2) {
  return new this(x2).log(2);
}
function log10(x2) {
  return new this(x2).log(10);
}
function max() {
  return maxOrMin(this, arguments, -1);
}
function min() {
  return maxOrMin(this, arguments, 1);
}
function mod(x2, y2) {
  return new this(x2).mod(y2);
}
function mul(x2, y2) {
  return new this(x2).mul(y2);
}
function pow(x2, y2) {
  return new this(x2).pow(y2);
}
function random(sd) {
  var d2, e2, k2, n, i = 0, r2 = new this(1), rd = [];
  if (sd === void 0) sd = this.precision;
  else checkInt32(sd, 1, MAX_DIGITS);
  k2 = Math.ceil(sd / LOG_BASE);
  if (!this.crypto) {
    for (; i < k2; ) rd[i++] = Math.random() * 1e7 | 0;
  } else if (crypto.getRandomValues) {
    d2 = crypto.getRandomValues(new Uint32Array(k2));
    for (; i < k2; ) {
      n = d2[i];
      if (n >= 429e7) {
        d2[i] = crypto.getRandomValues(new Uint32Array(1))[0];
      } else {
        rd[i++] = n % 1e7;
      }
    }
  } else if (crypto.randomBytes) {
    d2 = crypto.randomBytes(k2 *= 4);
    for (; i < k2; ) {
      n = d2[i] + (d2[i + 1] << 8) + (d2[i + 2] << 16) + ((d2[i + 3] & 127) << 24);
      if (n >= 214e7) {
        crypto.randomBytes(4).copy(d2, i);
      } else {
        rd.push(n % 1e7);
        i += 4;
      }
    }
    i = k2 / 4;
  } else {
    throw Error(cryptoUnavailable);
  }
  k2 = rd[--i];
  sd %= LOG_BASE;
  if (k2 && sd) {
    n = mathpow(10, LOG_BASE - sd);
    rd[i] = (k2 / n | 0) * n;
  }
  for (; rd[i] === 0; i--) rd.pop();
  if (i < 0) {
    e2 = 0;
    rd = [0];
  } else {
    e2 = -1;
    for (; rd[0] === 0; e2 -= LOG_BASE) rd.shift();
    for (k2 = 1, n = rd[0]; n >= 10; n /= 10) k2++;
    if (k2 < LOG_BASE) e2 -= LOG_BASE - k2;
  }
  r2.e = e2;
  r2.d = rd;
  return r2;
}
function round(x2) {
  return finalise(x2 = new this(x2), x2.e + 1, this.rounding);
}
function sign(x2) {
  x2 = new this(x2);
  return x2.d ? x2.d[0] ? x2.s : 0 * x2.s : x2.s || NaN;
}
function sin(x2) {
  return new this(x2).sin();
}
function sinh(x2) {
  return new this(x2).sinh();
}
function sqrt(x2) {
  return new this(x2).sqrt();
}
function sub(x2, y2) {
  return new this(x2).sub(y2);
}
function sum() {
  var i = 0, args = arguments, x2 = new this(args[i]);
  external = false;
  for (; x2.s && ++i < args.length; ) x2 = x2.plus(args[i]);
  external = true;
  return finalise(x2, this.precision, this.rounding);
}
function tan(x2) {
  return new this(x2).tan();
}
function tanh(x2) {
  return new this(x2).tanh();
}
function trunc(x2) {
  return finalise(x2 = new this(x2), x2.e + 1, 1);
}
P[Symbol.for("nodejs.util.inspect.custom")] = P.toString;
P[Symbol.toStringTag] = "Decimal";
var Decimal = P.constructor = clone(DEFAULTS);
LN10 = new Decimal(LN10);
PI = new Decimal(PI);

// src/shared/orders.ts
var testTools = ["spot.orderTest", "futures_usds.testOrder", "spot.sorOrderTest"];
var venues = { spot: "\u73B0\u8D27", futures_usds: "U \u672C\u4F4D", futures_coin: "\u5E01\u672C\u4F4D" };
var venueFor = (m2) => m2 === "cm" ? "futures_coin" : m2 === "um" ? "futures_usds" : "spot";
var marketFor = (v2) => v2 === "futures_coin" ? "cm" : v2 === "futures_usds" ? "um" : v2;
var cancelTool = (v2) => v2 === "spot" ? "spot.deleteOrder" : v2 === "margin" ? "margin.marginAccountCancelOrder" : v2 + ".cancelOrder";
var truthy = (v2) => v2 === true || String(v2).toLowerCase() === "true";
var isSingleCancel = (name) => /\.(?:cancelOrder|deleteOrder|cancelAlgoOrder|marginAccountCancelOrder|cancelLimitOrder|deleteOrderList|marginAccountCancelOco)$/.test(
  name
);
var isOrderTool = (name) => /\.(?:newOrder|newAlgoOrder|sorOrder|placeLimitOrder|orderOco|orderList(?:Oco|Oto|Otoco|Opo|Opoco)|marginAccountNew(?:Order|Oco|Oto|Otoco))$/.test(
  name
);
var finishWindowMs = 15e3;
var smartDefaults = { wait: 5, chases: 3, timeout: 30, marketFinish: false };
var decimalInput = (x2) => /^\d+(?:\.\d*)?(?:e[+-]?\d+)?$/i.test(String(x2)) && Number.isFinite(Number(x2)) && Number(x2) > 0;
var Dec = Decimal.clone({ precision: 42 });
var PositionSizer = class {
  static previewInitial(s, a2, input) {
    if (!["futures_usds", "futures_coin"].includes(s.venue) || isExit(a2) || !Number.isSafeInteger(s.leverage) || s.leverage < 1 || input.unit === "percent")
      return;
    try {
      const { order, issue, targetInitial } = this.calculate(s, a2, input);
      const initial2 = issue ? targetInitial : order.initial;
      if (initial2 && order.target && order.amount)
        return {
          initial: initial2,
          amount: issue ? order.target : order.amount,
          price: order.price,
          targetOnly: !!issue
        };
    } catch {
      return;
    }
  }
  static convert(s, a2, input) {
    const { order, issue } = this.calculate(s, a2, input);
    if (order.params.quantity != null && !decimalInput(order.params.quantity))
      throw Error(issue || "\u6362\u7B97\u6570\u91CF\u4E3A\u96F6");
    return { ...order, warning: issue };
  }
  static calculate(s, a2, input) {
    const cm = s.venue === "futures_coin", spot = s.venue === "spot", market = a2.type === "MARKET", closing = isExit(a2);
    if (input.unit === "percent") {
      if (!decimalInput(input.value) || +input.value > 100) throw Error("\u6BD4\u4F8B\u5FC5\u987B\u5927\u4E8E 0 \u4E14\u4E0D\u8D85\u8FC7 100");
      const unit2 = spot && market && a2.side === "BUY" && s.quoteMarket !== false ? "quote" : "quantity";
      const value2 = this.inputFromPercent(s, a2, unit2, +input.value);
      if (!value2 || !+value2) throw Error("\u65E0\u53EF\u9760\u53EF\u7528\u91CF\u6216\u4F4E\u4E8E\u6700\u5C0F\u6B65\u957F");
      input = { ...input, unit: unit2, value: value2 };
    }
    if (!["margin", "quote", "quantity"].includes(input.unit) || !decimalInput(input.value))
      throw Error("\u8BF7\u8F93\u5165\u6709\u6548\u7684\u91D1\u989D\u6216\u6570\u91CF");
    if (input.unit === "margin" && (spot || closing)) throw Error("\u4EC5\u5408\u7EA6\u5F00\u4ED3\u53EF\u586B\u521D\u59CB\u4FDD\u8BC1\u91D1");
    const price = market ? a2.side === "BUY" ? s.ask : s.bid : a2.price;
    if (spot && market && a2.side === "BUY" && input.unit === "quote" && s.quoteMarket !== false && (!decimalInput(price) || !decimalInput(s.step))) {
      return {
        issue: "\u65E0\u6CD5\u4F30\u7B97\u6210\u4EA4\u6570\u91CF\uFF0C\u6309\u624B\u586B\u8BA1\u4EF7\u91D1\u989D\u63D0\u4EA4",
        targetInitial: void 0,
        order: {
          quantity: void 0,
          params: { quoteOrderQty: String(input.value) },
          target: input.value,
          amount: input.value,
          price: void 0,
          initial: void 0,
          minimum: void 0
        }
      };
    }
    if (input.unit === "quantity" && (!decimalInput(price) && market || !decimalInput(market && +s.marketStep > 0 ? s.marketStep : s.step))) {
      if (!market && !decimalInput(price)) throw Error("\u8BF7\u8F93\u5165\u59D4\u6258\u4EF7\u683C");
      return {
        issue: !decimalInput(price) ? "\u672A\u53D6\u5F97\u62A5\u4EF7\uFF0C\u6309\u624B\u586B\u6570\u91CF\u63D0\u4EA4" : "\u65E0\u6CD5\u6838\u5BF9\u6570\u91CF\u6B65\u957F",
        targetInitial: void 0,
        order: {
          quantity: String(input.value),
          params: { quantity: String(input.value) },
          target: void 0,
          amount: void 0,
          price: void 0,
          initial: void 0,
          minimum: void 0
        }
      };
    }
    if (!decimalInput(price)) throw Error(market ? "\u76D8\u53E3\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u5237\u65B0" : "\u8BF7\u8F93\u5165\u59D4\u6258\u4EF7\u683C");
    const step = market && +s.marketStep > 0 ? s.marketStep : s.step;
    if (!decimalInput(step) || cm && !decimalInput(s.contractSize)) throw Error("\u4EA4\u6613\u89C4\u5219\u6216\u5408\u7EA6\u9762\u503C\u7F3A\u5931");
    const lev = +(s.leverage ?? input.leverage);
    if (input.unit === "margin" && !Number.isSafeInteger(lev)) throw Error("\u8BF7\u5148\u6838\u5BF9\u5F53\u524D\u6760\u6746");
    if (input.unit === "margin" && !(lev > 0)) throw Error("\u6760\u6746\u4E0D\u53EF\u7528");
    const px = new Dec(price), per = cm ? new Dec(s.contractSize) : px, value = new Dec(input.value);
    const target = input.unit === "quantity" ? value.times(per) : input.unit === "margin" ? value.times(lev).times(cm ? px : 1) : value;
    const direct = spot && a2.side === "BUY" && market && input.unit === "quote" && s.quoteMarket !== false;
    const qty = input.unit === "quantity" ? value : target.div(per).div(step).floor().times(step);
    let issue = input.unit === "quantity" && !value.mod(step).isZero() ? "\u6570\u91CF\u6B65\u957F " + step + " " + s.unit : "";
    const actual = direct ? target : qty.times(per);
    const margin = (amount) => !spot && lev > 0 ? amount.div(lev).div(cm ? px : 1).toDecimalPlaces(12, Dec.ROUND_CEIL).toFixed() : void 0;
    const minNotional = closing || market && s.applyMinToMarket === false ? 0 : s.minNotional || 0;
    const minQty = Dec.max(
      step,
      s.minQty || 0,
      market ? s.minMarketQty || 0 : 0,
      new Dec(minNotional).div(per)
    ).div(step).ceil().times(step);
    const minimum = direct ? Dec.max(minNotional, Dec.max(step, s.minQty || 0, s.minMarketQty || 0).times(per)) : minQty.times(per);
    const minInput = input.unit === "quantity" ? minQty : input.unit === "margin" ? minimum.div(lev).div(cm ? px : 1) : minimum;
    const unit = input.unit === "quantity" ? s.unit : input.unit === "margin" ? s.marginAsset : s.quote;
    const minimumText = minInput.toDecimalPlaces(12, Dec.ROUND_CEIL).toFixed() + " " + unit;
    if (actual.lt(minimum) || !direct && qty.lt(minQty)) issue ||= "\u6700\u4F4E\u9700 " + minimumText + "\uFF0C\u672A\u589E\u52A0\u6570\u91CF";
    if (direct && s.quoteStep && !value.mod(s.quoteStep).isZero()) issue ||= "\u8BA1\u4EF7\u91D1\u989D\u6B65\u957F " + s.quoteStep;
    return {
      issue,
      targetInitial: issue ? margin(target) : void 0,
      order: {
        target: target.toFixed(),
        amount: actual.toFixed(),
        minimum: minimumText,
        unit,
        quantity: qty.toFixed(),
        price: px.toFixed(),
        initial: margin(actual),
        params: direct ? { quoteOrderQty: value.toFixed() } : { quantity: qty.toFixed() }
      }
    };
  }
  static inputFromPercent(s, a2, unit, percent) {
    const closing = isExit(a2), cm = s.venue === "futures_coin";
    const price = a2.type === "MARKET" ? a2.side === "BUY" ? s.ask : s.bid : a2.price;
    const step = a2.type === "MARKET" && +s.marketStep > 0 ? s.marketStep : s.step;
    if (!decimalInput(price) || !decimalInput(step)) return;
    if (s.venue === "spot" && a2.side === "BUY" && unit === "quote" && s.freeQuote != null) {
      return this.size(
        { available: s.freeQuote, step: s.quoteStep || "0.00000001", unit: s.quote, source: "\u4F59\u989D" },
        percent
      ).quantity;
    }
    const available = s.venue === "spot" ? a2.side === "SELL" ? s.freeBase : s.freeQuote != null ? new Dec(s.freeQuote).div(price).toFixed() : void 0 : closing ? s.closable?.[a2.side === "SELL" ? "LONG" : "SHORT"] : s.maxOpen?.[a2.side === "BUY" ? "LONG" : "SHORT"];
    if (available == null || cm && !decimalInput(s.contractSize)) return;
    const qty = this.size({ available, step, unit: s.unit, source: "\u53EF\u7528\u6570\u91CF" }, percent).quantity;
    if (unit === "quantity") return qty;
    const quote = new Dec(qty).times(cm ? s.contractSize : price);
    if (unit === "quote") return quote.toFixed();
    if (+s.leverage > 0)
      return quote.div(s.leverage).div(cm ? price : 1).toDecimalPlaces(14, Dec.ROUND_DOWN).toFixed();
  }
  static size(basis, percent) {
    if (!basis || !Number.isFinite(percent) || percent < 0 || percent > 100)
      throw Error("\u65E0\u53EF\u9760\u7684\u53EF\u7528\u6570\u91CF\u6216\u6BD4\u4F8B\u65E0\u6548");
    const { available, step } = basis;
    if (!decimalInput(step) || !Number.isFinite(+available) || +available < 0) throw Error("\u65E0\u6CD5\u786E\u8BA4\u53EF\u7528\u6570\u91CF");
    const quantity = new Decimal(available).mul(percent).div(100).div(step).floor().mul(step).toFixed();
    return { ...basis, percent, quantity };
  }
  static basis(snapshot, args, closing) {
    const { venue, base, freeBase, freeQuote, step, unit, marketStep } = snapshot;
    const increment = args.type === "MARKET" && +marketStep > 0 ? marketStep : step;
    if (!increment) return;
    if (venue === "spot") {
      if (args.side === "SELL" && freeBase != null)
        return { available: freeBase, step: increment, unit: base, source: "\u53EF\u7528\u4F59\u989D" };
      if (args.side === "BUY" && freeQuote != null) {
        if (args.type === "MARKET" && snapshot.quoteStep)
          return {
            available: freeQuote,
            step: snapshot.quoteStep,
            unit: snapshot.quote,
            source: "\u53EF\u7528\u8BA1\u4EF7\u4F59\u989D"
          };
        if (decimalInput(args.price))
          return {
            available: new Decimal(freeQuote).div(args.price).toFixed(),
            step: increment,
            unit: base,
            source: "\u53EF\u7528\u4F59\u989D \xF7 \u59D4\u6258\u4EF7"
          };
      }
      return;
    }
    const side = closing ? args.side === "SELL" ? "LONG" : "SHORT" : args.side === "BUY" ? "LONG" : "SHORT";
    const available = closing ? snapshot.closable?.[side] : snapshot.maxOpen?.[side];
    if (available != null)
      return { available, step: increment, unit, source: closing ? "\u53EF\u5E73\u6570\u91CF" : "\u4EA4\u6613\u6240\u53EF\u5F00\u91CF" };
  }
};
function exitParams(side, hedge) {
  return {
    side: side === "LONG" ? "SELL" : "BUY",
    positionSide: hedge ? side : "BOTH",
    ...!hedge ? { reduceOnly: "true" } : {}
  };
}
var isExit = (a2) => truthy(a2?.reduceOnly) || truthy(a2?.closePosition) || a2?.positionSide === "LONG" && a2?.side === "SELL" || a2?.positionSide === "SHORT" && a2?.side === "BUY";

// src/client/mobile.tsx
var import_react7 = __toESM(require("react"), 1);

// node_modules/lucide-react/dist/esm/createLucideIcon.js
var import_react2 = require("react");

// node_modules/lucide-react/dist/esm/shared/src/utils.js
var toKebabCase = (string) => string.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
var toCamelCase = (string) => string.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (match, p1, p2) => p2 ? p2.toUpperCase() : p1.toLowerCase()
);
var toPascalCase = (string) => {
  const camelCase = toCamelCase(string);
  return camelCase.charAt(0).toUpperCase() + camelCase.slice(1);
};
var mergeClasses = (...classes) => classes.filter((className, index, array) => {
  return Boolean(className) && className.trim() !== "" && array.indexOf(className) === index;
}).join(" ").trim();
var hasA11yProp = (props) => {
  for (const prop in props) {
    if (prop.startsWith("aria-") || prop === "role" || prop === "title") {
      return true;
    }
  }
};

// node_modules/lucide-react/dist/esm/Icon.js
var import_react = require("react");

// node_modules/lucide-react/dist/esm/defaultAttributes.js
var defaultAttributes = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round"
};

// node_modules/lucide-react/dist/esm/Icon.js
var Icon = (0, import_react.forwardRef)(
  ({
    color = "currentColor",
    size: size2 = 24,
    strokeWidth = 2,
    absoluteStrokeWidth,
    className = "",
    children,
    iconNode,
    ...rest
  }, ref) => (0, import_react.createElement)(
    "svg",
    {
      ref,
      ...defaultAttributes,
      width: size2,
      height: size2,
      stroke: color,
      strokeWidth: absoluteStrokeWidth ? Number(strokeWidth) * 24 / Number(size2) : strokeWidth,
      className: mergeClasses("lucide", className),
      ...!children && !hasA11yProp(rest) && { "aria-hidden": "true" },
      ...rest
    },
    [
      ...iconNode.map(([tag2, attrs]) => (0, import_react.createElement)(tag2, attrs)),
      ...Array.isArray(children) ? children : [children]
    ]
  )
);

// node_modules/lucide-react/dist/esm/createLucideIcon.js
var createLucideIcon = (iconName, iconNode) => {
  const Component = (0, import_react2.forwardRef)(
    ({ className, ...props }, ref) => (0, import_react2.createElement)(Icon, {
      ref,
      iconNode,
      className: mergeClasses(
        `lucide-${toKebabCase(toPascalCase(iconName))}`,
        `lucide-${iconName}`,
        className
      ),
      ...props
    })
  );
  Component.displayName = toPascalCase(iconName);
  return Component;
};

// node_modules/lucide-react/dist/esm/icons/arrow-down.js
var __iconNode = [
  ["path", { d: "M12 5v14", key: "s699le" }],
  ["path", { d: "m19 12-7 7-7-7", key: "1idqje" }]
];
var ArrowDown = createLucideIcon("arrow-down", __iconNode);

// node_modules/lucide-react/dist/esm/icons/arrow-up.js
var __iconNode2 = [
  ["path", { d: "m5 12 7-7 7 7", key: "hav0vg" }],
  ["path", { d: "M12 19V5", key: "x0mq9r" }]
];
var ArrowUp = createLucideIcon("arrow-up", __iconNode2);

// node_modules/lucide-react/dist/esm/icons/bell.js
var __iconNode3 = [
  ["path", { d: "M10.268 21a2 2 0 0 0 3.464 0", key: "vwvbt9" }],
  [
    "path",
    {
      d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",
      key: "11g9vi"
    }
  ]
];
var Bell = createLucideIcon("bell", __iconNode3);

// node_modules/lucide-react/dist/esm/icons/chart-candlestick.js
var __iconNode4 = [
  ["path", { d: "M9 5v4", key: "14uxtq" }],
  ["rect", { width: "4", height: "6", x: "7", y: "9", rx: "1", key: "f4fvz0" }],
  ["path", { d: "M9 15v2", key: "r5rk32" }],
  ["path", { d: "M17 3v2", key: "1l2re6" }],
  ["rect", { width: "4", height: "8", x: "15", y: "5", rx: "1", key: "z38je5" }],
  ["path", { d: "M17 13v3", key: "5l0wba" }],
  ["path", { d: "M3 3v16a2 2 0 0 0 2 2h16", key: "c24i48" }]
];
var ChartCandlestick = createLucideIcon("chart-candlestick", __iconNode4);

// node_modules/lucide-react/dist/esm/icons/check.js
var __iconNode5 = [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]];
var Check = createLucideIcon("check", __iconNode5);

// node_modules/lucide-react/dist/esm/icons/chevron-down.js
var __iconNode6 = [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]];
var ChevronDown = createLucideIcon("chevron-down", __iconNode6);

// node_modules/lucide-react/dist/esm/icons/chevron-right.js
var __iconNode7 = [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]];
var ChevronRight = createLucideIcon("chevron-right", __iconNode7);

// node_modules/lucide-react/dist/esm/icons/chevrons-up-down.js
var __iconNode8 = [
  ["path", { d: "m7 15 5 5 5-5", key: "1hf1tw" }],
  ["path", { d: "m7 9 5-5 5 5", key: "sgt6xg" }]
];
var ChevronsUpDown = createLucideIcon("chevrons-up-down", __iconNode8);

// node_modules/lucide-react/dist/esm/icons/clock-3.js
var __iconNode9 = [
  ["path", { d: "M12 6v6h4", key: "135r8i" }],
  ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }]
];
var Clock3 = createLucideIcon("clock-3", __iconNode9);

// node_modules/lucide-react/dist/esm/icons/copy.js
var __iconNode10 = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2", key: "17jyea" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2", key: "zix9uf" }]
];
var Copy = createLucideIcon("copy", __iconNode10);

// node_modules/lucide-react/dist/esm/icons/database.js
var __iconNode11 = [
  ["ellipse", { cx: "12", cy: "5", rx: "9", ry: "3", key: "msslwz" }],
  ["path", { d: "M3 5V19A9 3 0 0 0 21 19V5", key: "1wlel7" }],
  ["path", { d: "M3 12A9 3 0 0 0 21 12", key: "mv7ke4" }]
];
var Database = createLucideIcon("database", __iconNode11);

// node_modules/lucide-react/dist/esm/icons/download.js
var __iconNode12 = [
  ["path", { d: "M12 15V3", key: "m9g1x1" }],
  ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", key: "ih7n3h" }],
  ["path", { d: "m7 10 5 5 5-5", key: "brsn70" }]
];
var Download = createLucideIcon("download", __iconNode12);

// node_modules/lucide-react/dist/esm/icons/external-link.js
var __iconNode13 = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
];
var ExternalLink = createLucideIcon("external-link", __iconNode13);

// node_modules/lucide-react/dist/esm/icons/history.js
var __iconNode14 = [
  ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", key: "1357e3" }],
  ["path", { d: "M3 3v5h5", key: "1xhq8a" }],
  ["path", { d: "M12 7v5l4 2", key: "1fdv2h" }]
];
var History = createLucideIcon("history", __iconNode14);

// node_modules/lucide-react/dist/esm/icons/layers.js
var __iconNode15 = [
  [
    "path",
    {
      d: "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",
      key: "zw3jo"
    }
  ],
  [
    "path",
    {
      d: "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12",
      key: "1wduqc"
    }
  ],
  [
    "path",
    {
      d: "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17",
      key: "kqbvx6"
    }
  ]
];
var Layers = createLucideIcon("layers", __iconNode15);

// node_modules/lucide-react/dist/esm/icons/minus.js
var __iconNode16 = [["path", { d: "M5 12h14", key: "1ays0h" }]];
var Minus = createLucideIcon("minus", __iconNode16);

// node_modules/lucide-react/dist/esm/icons/moon.js
var __iconNode17 = [
  [
    "path",
    {
      d: "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401",
      key: "kfwtm"
    }
  ]
];
var Moon = createLucideIcon("moon", __iconNode17);

// node_modules/lucide-react/dist/esm/icons/pause.js
var __iconNode18 = [
  ["rect", { x: "14", y: "3", width: "5", height: "18", rx: "1", key: "kaeet6" }],
  ["rect", { x: "5", y: "3", width: "5", height: "18", rx: "1", key: "1wsw3u" }]
];
var Pause = createLucideIcon("pause", __iconNode18);

// node_modules/lucide-react/dist/esm/icons/play.js
var __iconNode19 = [
  [
    "path",
    {
      d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
      key: "10ikf1"
    }
  ]
];
var Play = createLucideIcon("play", __iconNode19);

// node_modules/lucide-react/dist/esm/icons/plus.js
var __iconNode20 = [
  ["path", { d: "M5 12h14", key: "1ays0h" }],
  ["path", { d: "M12 5v14", key: "s699le" }]
];
var Plus = createLucideIcon("plus", __iconNode20);

// node_modules/lucide-react/dist/esm/icons/radar.js
var __iconNode21 = [
  ["path", { d: "M19.07 4.93A10 10 0 0 0 6.99 3.34", key: "z3du51" }],
  ["path", { d: "M4 6h.01", key: "oypzma" }],
  ["path", { d: "M2.29 9.62A10 10 0 1 0 21.31 8.35", key: "qzzz0" }],
  ["path", { d: "M16.24 7.76A6 6 0 1 0 8.23 16.67", key: "1yjesh" }],
  ["path", { d: "M12 18h.01", key: "mhygvu" }],
  ["path", { d: "M17.99 11.66A6 6 0 0 1 15.77 16.67", key: "1u2y91" }],
  ["circle", { cx: "12", cy: "12", r: "2", key: "1c9p78" }],
  ["path", { d: "m13.41 10.59 5.66-5.66", key: "mhq4k0" }]
];
var Radar = createLucideIcon("radar", __iconNode21);

// node_modules/lucide-react/dist/esm/icons/rotate-cw.js
var __iconNode22 = [
  ["path", { d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", key: "1p45f6" }],
  ["path", { d: "M21 3v5h-5", key: "1q7to0" }]
];
var RotateCw = createLucideIcon("rotate-cw", __iconNode22);

// node_modules/lucide-react/dist/esm/icons/shield-check.js
var __iconNode23 = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]
];
var ShieldCheck = createLucideIcon("shield-check", __iconNode23);

// node_modules/lucide-react/dist/esm/icons/sliders-horizontal.js
var __iconNode24 = [
  ["path", { d: "M10 5H3", key: "1qgfaw" }],
  ["path", { d: "M12 19H3", key: "yhmn1j" }],
  ["path", { d: "M14 3v4", key: "1sua03" }],
  ["path", { d: "M16 17v4", key: "1q0r14" }],
  ["path", { d: "M21 12h-9", key: "1o4lsq" }],
  ["path", { d: "M21 19h-5", key: "1rlt1p" }],
  ["path", { d: "M21 5h-7", key: "1oszz2" }],
  ["path", { d: "M8 10v4", key: "tgpxqk" }],
  ["path", { d: "M8 12H3", key: "a7s4jb" }]
];
var SlidersHorizontal = createLucideIcon("sliders-horizontal", __iconNode24);

// node_modules/lucide-react/dist/esm/icons/star.js
var __iconNode25 = [
  [
    "path",
    {
      d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
      key: "r04s7s"
    }
  ]
];
var Star = createLucideIcon("star", __iconNode25);

// node_modules/lucide-react/dist/esm/icons/sun.js
var __iconNode26 = [
  ["circle", { cx: "12", cy: "12", r: "4", key: "4exip2" }],
  ["path", { d: "M12 2v2", key: "tus03m" }],
  ["path", { d: "M12 20v2", key: "1lh1kg" }],
  ["path", { d: "m4.93 4.93 1.41 1.41", key: "149t6j" }],
  ["path", { d: "m17.66 17.66 1.41 1.41", key: "ptbguv" }],
  ["path", { d: "M2 12h2", key: "1t8f8n" }],
  ["path", { d: "M20 12h2", key: "1q8mjw" }],
  ["path", { d: "m6.34 17.66-1.41 1.41", key: "1m8zz5" }],
  ["path", { d: "m19.07 4.93-1.41 1.41", key: "1shlcs" }]
];
var Sun = createLucideIcon("sun", __iconNode26);

// node_modules/lucide-react/dist/esm/icons/trash-2.js
var __iconNode27 = [
  ["path", { d: "M10 11v6", key: "nco0om" }],
  ["path", { d: "M14 11v6", key: "outv1u" }],
  ["path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", key: "miytrc" }],
  ["path", { d: "M3 6h18", key: "d0wm0j" }],
  ["path", { d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", key: "e791ji" }]
];
var Trash2 = createLucideIcon("trash-2", __iconNode27);

// node_modules/lucide-react/dist/esm/icons/x.js
var __iconNode28 = [
  ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
  ["path", { d: "m6 6 12 12", key: "d8bk6v" }]
];
var X = createLucideIcon("x", __iconNode28);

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
function symbol(s) {
  const v2 = String(s || "").trim().toUpperCase();
  if (!/^[\p{Script=Han}A-Z0-9_]{2,48}$/u.test(v2)) throw Error("\u8BF7\u8F93\u5165\u5B8C\u6574\u4EA4\u6613\u5BF9\uFF0C\u4F8B\u5982 BTCUSDT");
  return v2;
}
var newsKeyword = (q2) => String(q2 || "").trim().toUpperCase().replace(/^(.+)USD[TC]$/, "$1");
var defaults = { spot: "BTCUSDC", um: "BTCUSDT", cm: "BTCUSD_PERP" };
function tradeSymbol(m2, value) {
  if (!Object.hasOwn(defaults, m2)) throw Error("\u5E02\u573A\u65E0\u6548");
  return symbol(value);
}
var route = "/api/dsh-crypto/v1";
var msg = (e2) => e2 instanceof Error ? e2.message : "\u8BF7\u6C42\u5931\u8D25";
var intervalLabel = {
  above: "\u4EF7\u683C\u4E0A\u7A7F",
  below: "\u4EF7\u683C\u4E0B\u7A7F",
  rise: "5 \u5206\u949F\u4E0A\u6DA8 %",
  fall: "5 \u5206\u949F\u4E0B\u8DCC %",
  volume: "5 \u5206\u949F\u653E\u91CF\u500D\u6570"
};

// src/client/shared.tsx
var import_react3 = __toESM(require("react"), 1);

// package.json
var package_default = {
  name: "dsh-crypto-assistant",
  version: "3.3.5",
  type: "module",
  license: "MIT",
  author: "roomfull",
  description: "\u5728 DSH \u4FA7\u680F\u4E0E\u5BF9\u8BDD\u4E2D\u770B\u76D8\u3001\u91CF\u5316\u7814\u7A76\u3001\u4E8B\u4EF6\u5524\u9192\u4E0E\u53D7\u63A7\u4EA4\u6613\uFF1A\u514D\u767B\u5F55\u76F4\u8FDE\u73B0\u8D27/\u6C38\u7EED\u5B9E\u65F6\u6D41\u3001SMC \u806A\u660E\u94B1\u7ED3\u6784\u3001\u56DB\u7EF4\u8BC4\u5206\u4E0E\u672C\u673A SQLite \u5386\u53F2\u56DE\u6D4B\uFF0C\u5185\u7F6E 21 \u4E2A\u5BF9\u8BDD\u5DE5\u5177\u3001\u96F6 Token \u4E8B\u4EF6\u5524\u9192 Hook\u3001Paper/Live \u9694\u79BB\u4EA4\u6613\u8BA1\u5212\u4E0E\u786C\u98CE\u63A7\u62A4\u680F",
  keywords: [
    "dsh-plugin",
    "deepseek-harness",
    "crypto",
    "trading",
    "smc",
    "backtest",
    "mcp"
  ],
  repository: {
    type: "git",
    url: "git+https://github.com/roomfull/dsh-crypto-assistant.git"
  },
  homepage: "https://github.com/roomfull/dsh-crypto-assistant#readme",
  bugs: {
    url: "https://github.com/roomfull/dsh-crypto-assistant/issues"
  },
  engines: {
    node: ">=22.22.0"
  },
  main: "./lib/index.js",
  exports: {
    ".": "./lib/index.js",
    "./client": "./lib/client.js",
    "./package.json": "./package.json",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  files: [
    "lib",
    "cordis.patch.yml",
    "README.md",
    "VERIFICATION.md",
    "NOTICE*",
    "LICENSE*"
  ],
  dsh: {
    bundle: {
      patch: "./cordis.patch.yml"
    },
    client: {
      platform: "web",
      inject: [],
      immediately: false,
      external: []
    }
  },
  scripts: {
    build: "node scripts/build.mjs",
    typecheck: "tsc --noEmit",
    test: "tsx --test tests/*.test.ts",
    smoke: "node scripts/smoke.mjs",
    check: "npm run typecheck && npm test && npm run build && npm run smoke",
    "pack:plugin": "npm run check && npm pack --pack-destination dist",
    probe: "tsx scripts/probe.ts",
    "test:reports": "tsx --test tests/reports.test.ts"
  },
  devDependencies: {
    "@modelcontextprotocol/sdk": "1.32.2",
    "@types/node": "^24.0.0",
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "@types/ws": "^8.18.0",
    ajv: "^8.17.1",
    "csv-parse": "^5.6.0",
    "decimal.js": "^10.6.0",
    esbuild: "^0.25.0",
    "fast-xml-parser": "^5.4.1",
    fflate: "^0.8.2",
    "lightweight-charts": "^5.0.0",
    "lucide-react": "^0.545.0",
    prettier: "^3.10.2",
    react: "^18.3.1",
    "react-dom": "^18.3.1",
    "trading-signals": "^8.3.0",
    tsx: "^4.20.0",
    typescript: "^5.8.3",
    ws: "^8.18.3"
  }
};

// src/client/shared.tsx
async function api(op, args = {}) {
  const res = await fetch(route, {
    method: "POST",
    headers: { "X-DSH-Crypto": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ op, args }),
    cache: "no-store"
  });
  if (!res.headers.get("content-type")?.includes("application/json")) {
    if (res.status === 401 || res.status === 403)
      throw Error("DSH \u672A\u80FD\u9A8C\u8BC1\u672C\u673A\u8FDE\u63A5\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00 DSH\u3002\u6B64\u6B65\u9AA4\u65E0\u9700\u767B\u5F55\u5E01\u5B89\u3002");
    if (res.status === 404 || res.status === 405)
      throw Error("DSH \u672A\u52A0\u8F7D\u5E01\u5708\u52A9\u624B\u63A5\u53E3\uFF0C\u8BF7\u5B8C\u6574\u9000\u51FA\u5E76\u91CD\u65B0\u6253\u5F00 DSH\u3002");
    throw Error("\u5E01\u5708\u52A9\u624B\u540E\u53F0\u54CD\u5E94\u5F02\u5E38\uFF08HTTP " + res.status + "\uFF09\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0\u3002");
  }
  const body = await res.json();
  if (body.error) throw Error(body.error);
  if (op === "status" && body.value?.version !== package_default.version)
    throw Error("\u5E01\u5708\u52A9\u624B\u524D\u540E\u53F0\u7248\u672C\u4E0D\u4E00\u81F4\u3002\u8BF7\u4FDD\u5B58\u5DE5\u4F5C\uFF0C\u5B8C\u5168\u9000\u51FA DeepSeek Harness\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\u3002");
  return body.value;
}
function useData(op, args = {}, interval = 0, rev = 0) {
  const key = JSON.stringify([op, args]);
  const [state, set] = (0, import_react3.useState)({ key: "" });
  (0, import_react3.useEffect)(() => {
    let stopped = false, timer;
    const load = async () => {
      if (!op) return;
      let nextDelay = interval;
      try {
        const data = await api(op, args);
        if (!stopped) set({ key, data });
      } catch (e2) {
        const errText = msg(e2);
        const isRateLimit = /-1003|限流|请求受限|Too many requests/i.test(errText);
        if (isRateLimit && interval) nextDelay = Math.max(interval * 3, 45e3);
        if (!stopped)
          set((old) => ({
            key,
            error: errText,
            data: old.key === key && (!op.startsWith("account_") || isRateLimit) ? old.data : void 0
          }));
      }
      if (!stopped && interval) timer = window.setTimeout(load, nextDelay);
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, interval, rev]);
  return state.key === key ? state : { key, data: void 0, error: "" };
}
function useRecords(op, filter, rev) {
  const key = JSON.stringify([op, filter, rev]);
  const [history, setHistory] = (0, import_react3.useState)();
  const [busy, setBusy] = (0, import_react3.useState)(false);
  const [failure, fail] = (0, import_react3.useState)("");
  const extra = history?.key === key ? history : void 0;
  const { data: first, error } = useData(extra ? "" : op, filter, 1e4, rev);
  const page = extra ?? first;
  (0, import_react3.useEffect)(() => {
    setHistory(void 0);
    fail("");
  }, [key]);
  const load = async () => {
    if (!page?.next || busy) return;
    setBusy(true);
    fail("");
    try {
      const next = await api(op, { ...filter, before: page.next });
      setHistory({ key, rows: [...page.rows, ...next.rows], next: next.next });
    } catch (e2) {
      fail(msg(e2));
    } finally {
      setBusy(false);
    }
  };
  const more = page?.next && /* @__PURE__ */ import_react3.default.createElement("button", { className: "sub", disabled: busy, onClick: load }, busy ? "\u52A0\u8F7D\u4E2D\u2026" : "\u52A0\u8F7D\u66F4\u591A\u8BB0\u5F55");
  return { data: page?.rows, error: failure || error, more };
}
function fmt(n, d2 = 8) {
  if (n === void 0 || n === null || n === "" || !Number.isFinite(+n)) return "\u2014";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: d2 });
}
function compact(n) {
  if (n == null || !Number.isFinite(+n)) return "\u2014";
  const a2 = Math.abs(n);
  return a2 >= 1e8 ? fmt(n / 1e8, 2) + " \u4EBF" : a2 >= 1e4 ? fmt(n / 1e4, 1) + " \u4E07" : fmt(n, 2);
}
var signed = (v2, suffix = "%") => v2 == null ? "\u2014" : (v2 > 0 ? "+" : "") + fmt(v2, 2) + suffix;
var tone = (v2) => v2 == null ? "" : v2 > 0 ? "pos" : v2 < 0 ? "neg" : "";
var time = (n, full = false) => !n ? "\u2014" : new Date(Number(n)).toLocaleString("zh-CN", {
  timeZone: "Asia/Shanghai",
  ...full ? { month: "2-digit", day: "2-digit" } : {},
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});
function Wait({
  error,
  ready,
  children
}) {
  return /* @__PURE__ */ import_react3.default.createElement(import_react3.default.Fragment, null, error ? /* @__PURE__ */ import_react3.default.createElement("p", { className: "warn" }, error, ready ? " \xB7 \u663E\u793A\u4E0A\u6B21\u6570\u636E" : "") : !ready ? /* @__PURE__ */ import_react3.default.createElement("div", { className: "quiet" }, "\u6B63\u5728\u540C\u6B65\u2026") : null, ready ? children : null);
}
function Options({
  value,
  items,
  onChange,
  disabled = false
}) {
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "options" }, Object.entries(items).map(([k2, label]) => /* @__PURE__ */ import_react3.default.createElement("button", { key: k2, disabled, "aria-pressed": value === k2, onClick: () => onChange(k2) }, label)));
}
function KV({ values }) {
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "kv" }, Object.entries(values).map(([k2, v2]) => /* @__PURE__ */ import_react3.default.createElement("div", { key: k2 }, /* @__PURE__ */ import_react3.default.createElement("small", null, k2), /* @__PURE__ */ import_react3.default.createElement("strong", null, v2 ?? "\u2014"))));
}
var problems = (v2) => [...new Set(Object.values(v2?.errors || {}))].join(" \xB7 ");
function Login({ go }) {
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "empty" }, /* @__PURE__ */ import_react3.default.createElement("strong", null, "\u8FDE\u63A5 Agentic \u5B50\u8D26\u6237"), /* @__PURE__ */ import_react3.default.createElement("p", null, "\u5B8C\u6210\u5E01\u5B89\u5B98\u65B9\u6388\u6743\u540E\uFF0C\u53EF\u67E5\u770B\u8D44\u91D1\u3001\u4ED3\u4F4D\u4E0E\u8BA2\u5355\u3002\u4E3B\u8D26\u6237\u4E0D\u53C2\u4E0E\u4EA4\u6613\u3002"), /* @__PURE__ */ import_react3.default.createElement("button", { className: "accent", onClick: () => go("\u8BBE\u7F6E") }, "\u6253\u5F00\u8FDE\u63A5\u8BBE\u7F6E"));
}

// src/client/cards.tsx
var import_react5 = __toESM(require("react"), 1);

// src/client/fields.tsx
var import_react4 = __toESM(require("react"), 1);

// src/client/zh.json
var zh_default = {
  altcoin_breakout_scanner_spot: "\u73B0\u8D27\u7A81\u7834\u626B\u63CF",
  altcoin_deep_analysis: "\u5C71\u5BE8\u5E01\u6DF1\u5EA6\u5206\u6790",
  altcoin_deep_research: "\u5C71\u5BE8\u5E01\u7814\u7A76",
  altcoin_kol_sentiment: "KOL\u60C5\u7EEA",
  altcoin_official_dynamics: "\u5B98\u65B9\u52A8\u6001",
  altcoin_scanner_perp: "\u6C38\u7EED\u626B\u63CF",
  altcoin_sector_analysis: "\u677F\u5757\u5206\u6790",
  altcoin_token_profile: "\u4EE3\u5E01\u6863\u6848",
  assess_crypto_proxy_equity_beta: "\u52A0\u5BC6\u5173\u8054\u80A1\u8D1D\u5854",
  btc_cross_asset_correlation: "BTC\u8DE8\u8D44\u4EA7\u76F8\u5173\u6027",
  btc_deep_analysis: "BTC\u6DF1\u5EA6\u5206\u6790",
  btc_etf_institutional_demand: "BTC\u673A\u6784\u9700\u6C42",
  crypto_coin_detail: "\u5E01\u79CD\u8BE6\u60C5",
  crypto_derivatives_crowding: "\u884D\u751F\u54C1\u62E5\u6324\u5EA6",
  crypto_macro_overview: "\u5B8F\u89C2\u6982\u89C8",
  crypto_market_structure_snapshot: "\u5E02\u573A\u7ED3\u6784\u5FEB\u7167",
  crypto_market_tape_snapshot: "\u5E02\u573A\u6210\u4EA4\u5FEB\u7167",
  crypto_sector_report: "\u677F\u5757\u62A5\u544A",
  crypto_sector_rotation_snapshot: "\u677F\u5757\u8F6E\u52A8",
  crypto_sentiment_pulse: "\u5E02\u573A\u60C5\u7EEA",
  crypto_spot_asset_report: "\u73B0\u8D27\u8D44\u4EA7\u62A5\u544A",
  daily_market_overview: "\u6BCF\u65E5\u5E02\u573A\u6982\u89C8",
  getTokenAiReport: "\u4EE3\u5E01AI\u62A5\u544A",
  kline_pattern_recognition: "K\u7EBF\u5F62\u6001",
  macro_financial_conditions: "\u5B8F\u89C2\u91D1\u878D\u73AF\u5883",
  macro_liquidity_monitor: "\u6D41\u52A8\u6027\u76D1\u6D4B",
  macro_news_aggregator: "\u5B8F\u89C2\u65B0\u95FB",
  majors_deep_analysis: "\u4E3B\u6D41\u5E01\u5206\u6790",
  onchain_memecoin_analysis: "\u94FE\u4E0AMeme\u5206\u6790",
  onchain_memecoin_token_profile: "Meme\u6863\u6848",
  onchain_token_scanner: "\u94FE\u4E0A\u4EE3\u5E01\u626B\u63CF",
  perp_contract_analysis: "\u6C38\u7EED\u5408\u7EA6\u5206\u6790",
  portfolio_analysis: "\u6295\u8D44\u7EC4\u5408\u5206\u6790",
  rank_crypto_equity_balance_sheet_quality: "\u52A0\u5BC6\u80A1\u8D44\u4EA7\u8D28\u91CF",
  us_equity_index_snapshot: "\u7F8E\u80A1\u6307\u6570",
  us_equity_momentum_scanner: "\u7F8E\u80A1\u52A8\u91CF\u626B\u63CF",
  us_equity_research_dossier: "\u7F8E\u80A1\u7814\u7A76",
  us_equity_sector_rotation: "\u7F8E\u80A1\u677F\u5757\u8F6E\u52A8",
  us_equity_trade_planning_context: "\u7F8E\u80A1\u4EA4\u6613\u80CC\u666F",
  us_equity_upcoming_event_calendar: "\u7F8E\u80A1\u4E8B\u4EF6",
  us_equity_uptrend_quality_scanner: "\u7F8E\u80A1\u8D8B\u52BF\u626B\u63CF",
  acceptQuote: "\u63A5\u53D7\u62A5\u4EF7",
  cancelLimitOrder: "\u64A4\u9500\u9650\u4EF7\u5355",
  getConvertTradeHistory: "\u95EA\u5151\u6210\u4EA4\u8BB0\u5F55",
  listAllConvertPairs: "\u95EA\u5151\u4EA4\u6613\u5BF9",
  orderStatus: "\u95EA\u5151\u8BA2\u5355\u72B6\u6001",
  placeLimitOrder: "\u95EA\u5151\u9650\u4EF7\u5355",
  queryLimitOpenOrders: "\u5F53\u524D\u95EA\u5151\u59D4\u6258",
  queryOrderQuantityPrecisionPerAsset: "\u8D44\u4EA7\u6570\u91CF\u7CBE\u5EA6",
  sendQuoteRequest: "\u8BF7\u6C42\u62A5\u4EF7",
  accountInformation: "\u8D26\u6237\u4FE1\u606F",
  accountTradeList: "\u4E2A\u4EBA\u6210\u4EA4",
  allOrders: "\u5386\u53F2\u8BA2\u5355",
  autoCancelAllOpenOrders: "\u5B9A\u65F6\u64A4\u9500\u5168\u90E8\u8BA2\u5355",
  basis: "\u57FA\u5DEE",
  cancelAllOpenOrders: "\u64A4\u9500\u5168\u90E8\u59D4\u6258",
  cancelMultipleOrders: "\u6279\u91CF\u64A4\u5355",
  cancelOrder: "\u5355\u7B14\u64A4\u5355",
  changeInitialLeverage: "\u8C03\u6574\u6760\u6746",
  changeMarginType: "\u5207\u6362\u4FDD\u8BC1\u91D1\u6A21\u5F0F",
  changePositionMode: "\u5207\u6362\u6301\u4ED3\u6A21\u5F0F",
  checkServerTime: "\u670D\u52A1\u5668\u65F6\u95F4",
  closeUserDataStream: "\u5173\u95ED\u7528\u6237\u6570\u636E\u6D41",
  compressedAggregateTradesList: "\u5F52\u96C6\u6210\u4EA4",
  continuousContractKlineCandlestickData: "\u8FDE\u7EED\u5408\u7EA6K\u7EBF",
  currentAllOpenOrders: "\u5F53\u524D\u59D4\u6258",
  exchangeInformation: "\u5408\u7EA6\u4EA4\u6613\u89C4\u5219",
  futuresAccountBalance: "\u5408\u7EA6\u4F59\u989D",
  getCurrentPositionMode: "\u6301\u4ED3\u6A21\u5F0F",
  getDownloadIdForFuturesOrderHistory: "\u7533\u8BF7\u8BA2\u5355\u5386\u53F2\u6587\u4EF6",
  getDownloadIdForFuturesTradeHistory: "\u7533\u8BF7\u6210\u4EA4\u5386\u53F2\u6587\u4EF6",
  getDownloadIdForFuturesTransactionHistory: "\u7533\u8BF7\u8D44\u91D1\u5386\u53F2\u6587\u4EF6",
  getFundingRateHistoryOfPerpetualFutures: "\u5386\u53F2\u8D44\u91D1\u8D39\u7387",
  getFundingRateInfo: "\u8D44\u91D1\u8D39\u7387\u4FE1\u606F",
  getFuturesOrderHistoryDownloadLinkById: "\u8BA2\u5355\u8BB0\u5F55\u4E0B\u8F7D\u94FE\u63A5",
  getFuturesTradeDownloadLinkById: "\u6210\u4EA4\u8BB0\u5F55\u4E0B\u8F7D\u94FE\u63A5",
  getFuturesTransactionHistoryDownloadLinkById: "\u8D44\u91D1\u8BB0\u5F55\u4E0B\u8F7D\u94FE\u63A5",
  getIncomeHistory: "\u8D44\u91D1\u6D41\u6C34",
  getOrderModifyHistory: "\u6539\u5355\u8BB0\u5F55",
  getPositionMarginChangeHistory: "\u4FDD\u8BC1\u91D1\u53D8\u66F4\u8BB0\u5F55",
  indexPriceAndMarkPrice: "\u6307\u6570\u4EF7\u4E0E\u6807\u8BB0\u4EF7",
  indexPriceKlineCandlestickData: "\u6307\u6570\u4EF7\u683CK\u7EBF",
  keepaliveUserDataStream: "\u5EF6\u957F\u6570\u636E\u6D41",
  klineCandlestickData: "K\u7EBF",
  longShortRatio: "\u591A\u7A7A\u6BD4",
  markPriceKlineCandlestickData: "\u6807\u8BB0\u4EF7\u683CK\u7EBF",
  modifyIsolatedPositionMargin: "\u8C03\u6574\u9010\u4ED3\u4FDD\u8BC1\u91D1",
  modifyMultipleOrders: "\u6279\u91CF\u6539\u5355",
  modifyOrder: "\u4FEE\u6539\u8BA2\u5355",
  newOrder: "\u4E0B\u5355",
  notionalBracketForPair: "\u4EA4\u6613\u5BF9\u540D\u4E49\u6863\u4F4D",
  notionalBracketForSymbol: "\u5408\u7EA6\u540D\u4E49\u6863\u4F4D",
  oldTradesLookup: "\u5386\u53F2\u6210\u4EA4",
  openInterest: "\u672A\u5E73\u4ED3\u91CF",
  openInterestStatistics: "\u6301\u4ED3\u91CF\u7EDF\u8BA1",
  orderBook: "\u8BA2\u5355\u7C3F",
  placeMultipleOrders: "\u6279\u91CF\u4E0B\u5355",
  positionAdlQuantileEstimation: "\u81EA\u52A8\u51CF\u4ED3\u6392\u5E8F",
  positionInformation: "\u6301\u4ED3\u4FE1\u606F",
  premiumIndexKlineData: "\u6EA2\u4EF7\u6307\u6570K\u7EBF",
  queryCurrentOpenOrder: "\u67E5\u8BE2\u6D3B\u52A8\u59D4\u6258",
  queryIndexPriceConstituents: "\u6307\u6570\u6210\u5206",
  queryOrder: "\u67E5\u5355",
  recentTradesList: "\u6700\u8FD1\u6210\u4EA4",
  startUserDataStream: "\u5F00\u542F\u7528\u6237\u6570\u636E\u6D41",
  symbolOrderBookTicker: "\u6700\u4F18\u4E70\u5356\u4EF7",
  symbolPriceTicker: "\u6700\u65B0\u4EF7\u683C",
  takerBuySellVolume: "\u4E3B\u52A8\u4E70\u5356\u91CF",
  testConnectivity: "\u6D4B\u8BD5\u8FDE\u63A5",
  ticker24hrPriceChangeStatistics: "24\u5C0F\u65F6\u7EDF\u8BA1",
  topTraderLongShortRatioAccounts: "\u5927\u6237\u591A\u7A7A\u8D26\u6237\u6BD4",
  topTraderLongShortRatioPositions: "\u5927\u6237\u591A\u7A7A\u6301\u4ED3\u6BD4",
  userCommissionRate: "\u4E2A\u4EBA\u8D39\u7387",
  usersForceOrders: "\u5F3A\u5E73\u8BA2\u5355",
  acceptTheOfferedQuote: "\u63A5\u53D7\u5408\u7EA6\u62A5\u4EF7",
  accountInformationV2: "\u8D26\u6237\u4FE1\u606FV2",
  accountInformationV3: "\u8D26\u6237\u4FE1\u606FV3",
  adlRisk: "\u81EA\u52A8\u51CF\u4ED3\u98CE\u9669",
  assetIndex: "\u8D44\u4EA7\u6307\u6570",
  cancelAlgoOrder: "\u64A4\u9500\u6761\u4EF6\u5355",
  cancelAllAlgoOpenOrders: "\u64A4\u9500\u5168\u90E8\u6761\u4EF6\u5355",
  changeMultiAssetsMode: "\u5207\u6362\u591A\u8D44\u4EA7\u6A21\u5F0F",
  classicPortfolioMarginAccountInformation: "\u7ECF\u5178\u7EC4\u5408\u4FDD\u8BC1\u91D1\u8D26\u6237",
  compositeIndexSymbolInformation: "\u7EFC\u5408\u6307\u6570\u6210\u5206",
  currentAllAlgoOpenOrders: "\u5F53\u524D\u6761\u4EF6\u5355",
  futuresAccountBalanceV2: "\u4F59\u989DV2",
  futuresAccountBalanceV3: "\u4F59\u989DV3",
  futuresAccountConfiguration: "\u5408\u7EA6\u8D26\u6237\u914D\u7F6E",
  futuresTradfiPerpsContract: "\u4F20\u7EDF\u8D44\u4EA7\u6C38\u7EED",
  futuresTradingQuantitativeRulesIndicators: "\u91CF\u5316\u4EA4\u6613\u6307\u6807",
  getBnbBurnStatus: "BNB\u62B5\u6263\u72B6\u6001",
  getCurrentMultiAssetsMode: "\u591A\u8D44\u4EA7\u6A21\u5F0F",
  getFundingRateHistory: "\u5386\u53F2\u8D44\u91D1\u8D39\u7387",
  markPrice: "\u6807\u8BB0\u4EF7\u683C",
  newAlgoOrder: "\u6B62\u76C8\u6B62\u635F\u6761\u4EF6\u5355",
  notionalAndLeverageBrackets: "\u6760\u6746\u6863\u4F4D",
  positionInformationV2: "\u6301\u4ED3\u4FE1\u606FV2",
  positionInformationV3: "\u6301\u4ED3\u4FE1\u606FV3",
  quarterlyContractSettlementPrice: "\u5B63\u5EA6\u5408\u7EA6\u7ED3\u7B97\u4EF7",
  queryAlgoOrder: "\u67E5\u8BE2\u6761\u4EF6\u5355",
  queryAllAlgoOrders: "\u6761\u4EF6\u5355\u5386\u53F2",
  queryInsuranceFundBalanceSnapshot: "\u4FDD\u9669\u57FA\u91D1\u5FEB\u7167",
  queryUserRateLimit: "\u4E2A\u4EBA\u9650\u9891",
  rpiOrderBook: "RPI\u8BA2\u5355\u7C3F",
  symbolConfiguration: "\u5408\u7EA6\u914D\u7F6E",
  symbolPriceTickerV2: "\u6700\u65B0\u4EF7\u683CV2",
  testOrder: "\u6D4B\u8BD5\u4E0B\u5355",
  toggleBnbBurnOnFuturesTrade: "\u4FEE\u6539BNB\u62B5\u6263",
  tradingSchedule: "\u4EA4\u6613\u65E5\u7A0B",
  adjustCrossMarginMaxLeverage: "\u5168\u4ED3\u6700\u5927\u6760\u6746\u8C03\u6574",
  createSpecialKey: "\u521B\u5EFA\u4E13\u7528\u5BC6\u94A5",
  crossMarginCollateralRatio: "\u5168\u4ED3\u62B5\u62BC\u7387",
  deleteSpecialKey: "\u5220\u9664\u4E13\u7528\u5BC6\u94A5",
  disableIsolatedMarginAccount: "\u505C\u7528\u9010\u4ED3\u8D26\u6237",
  editIpForSpecialKey: "\u7F16\u8F91\u5BC6\u94A5IP",
  enableIsolatedMarginAccount: "\u542F\u7528\u9010\u4ED3\u8D26\u6237",
  exitSpecialKeyMode: "\u9000\u51FA\u4E13\u7528\u5BC6\u94A5\u6A21\u5F0F",
  getAllCrossMarginPairs: "\u5168\u4ED3\u4EA4\u6613\u5BF9",
  getAllIsolatedMarginSymbol: "\u9010\u4ED3\u4EA4\u6613\u5BF9",
  getAllMarginAssets: "\u6760\u6746\u8D44\u4EA7",
  getCrossMarginTransferHistory: "\u5168\u4ED3\u5212\u8F6C\u8BB0\u5F55",
  getDelistSchedule: "\u4E0B\u67B6\u8BA1\u5212",
  getForceLiquidationRecord: "\u5F3A\u5E73\u8BB0\u5F55",
  getFutureHourlyInterestRate: "\u4E0B\u4E00\u5C0F\u65F6\u5229\u7387",
  getInterestHistory: "\u5229\u606F\u5386\u53F2",
  getLimitPricePairs: "\u9650\u4EF7\u4EA4\u6613\u5BF9",
  getListSchedule: "\u4E0A\u67B6\u8BA1\u5212",
  getMarginAssetRiskBasedLiquidationRatio: "\u8D44\u4EA7\u5F3A\u5E73\u7387",
  getMarginRestrictedAssets: "\u53D7\u9650\u8D44\u4EA7",
  getSmallLiabilityExchangeCoinList: "\u5C0F\u989D\u8D1F\u503A\u5E01\u79CD",
  getSmallLiabilityExchangeHistory: "\u5C0F\u989D\u8D1F\u503A\u8BB0\u5F55",
  getSummaryOfMarginAccount: "\u6760\u6746\u8D26\u6237\u6982\u89C8",
  liquidationLoanRepay: "\u6E05\u7B97\u8FD8\u6B3E",
  marginAccountBorrowRepay: "\u6760\u6746\u501F\u8FD8\u6B3E",
  marginAccountCancelAllOpenOrdersOnASymbol: "\u64A4\u9500\u4EA4\u6613\u5BF9\u5168\u90E8\u59D4\u6258",
  marginAccountCancelOco: "\u64A4\u9500OCO",
  marginAccountCancelOrder: "\u6760\u6746\u5355\u7B14\u64A4\u5355",
  marginAccountNewOco: "\u6760\u6746OCO",
  marginAccountNewOrder: "\u6760\u6746\u4E0B\u5355",
  marginAccountNewOto: "\u6760\u6746OTO",
  marginAccountNewOtoco: "\u6760\u6746OTOCO",
  marginManualLiquidation: "\u624B\u52A8\u6E05\u7B97",
  queryBorrowRepayRecordsInMarginAccount: "\u501F\u8FD8\u8BB0\u5F55",
  queryCrossIsolatedMarginCapitalFlow: "\u6760\u6746\u8D44\u91D1\u6D41",
  queryCrossMarginAccountDetails: "\u5168\u4ED3\u8D26\u6237\u8BE6\u60C5",
  queryCrossMarginFeeData: "\u5168\u4ED3\u8D39\u7387",
  queryCurrentMarginOrderCountUsage: "\u8BA2\u5355\u8BA1\u6570",
  queryEnabledIsolatedMarginAccountLimit: "\u9010\u4ED3\u8D26\u6237\u4E0A\u9650",
  queryIsolatedMarginAccountInfo: "\u9010\u4ED3\u8D26\u6237\u8BE6\u60C5",
  queryIsolatedMarginFeeData: "\u9010\u4ED3\u8D39\u7387",
  queryIsolatedMarginTierData: "\u9010\u4ED3\u6863\u4F4D",
  queryLiabilityCoinLeverageBracketInCrossMarginProMode: "\u5168\u4ED3\u8D1F\u503A\u6760\u6746\u6863\u4F4D",
  queryLiquidationLoan: "\u6E05\u7B97\u501F\u6B3E",
  queryLiquidationLoanRepayHistory: "\u6E05\u7B97\u8FD8\u6B3E\u8BB0\u5F55",
  queryMarginAccountsAllOco: "\u5386\u53F2OCO",
  queryMarginAccountsAllOrders: "\u6760\u6746\u8BA2\u5355\u5386\u53F2",
  queryMarginAccountsOco: "\u67E5\u8BE2OCO",
  queryMarginAccountsOpenOco: "\u5F53\u524DOCO",
  queryMarginAccountsOpenOrders: "\u5F53\u524D\u6760\u6746\u59D4\u6258",
  queryMarginAccountsOrder: "\u6760\u6746\u67E5\u5355",
  queryMarginAccountsTradeList: "\u6760\u6746\u6210\u4EA4",
  queryMarginAvailableInventory: "\u6760\u6746\u53EF\u501F\u5E93\u5B58",
  queryMarginInterestRateHistory: "\u5386\u53F2\u5229\u7387",
  queryMarginPriceindex: "\u6760\u6746\u4EF7\u683C\u6307\u6570",
  queryMaxBorrow: "\u6700\u5927\u53EF\u501F\u989D",
  queryMaxTransferOutAmount: "\u6700\u5927\u8F6C\u51FA\u989D",
  queryPreventedMatches: "\u81EA\u6210\u4EA4\u9884\u9632\u8BB0\u5F55",
  querySpecialKey: "\u67E5\u8BE2\u4E13\u7528\u5BC6\u94A5",
  querySpecialKeyList: "\u4E13\u7528\u5BC6\u94A5\u5217\u8868",
  smallLiabilityExchange: "\u5C0F\u989D\u8D1F\u503A\u5151\u6362",
  accountCommission: "\u8D26\u6237\u624B\u7EED\u8D39",
  aggTrades: "\u5F52\u96C6\u6210\u4EA4",
  allOrderList: "\u7EC4\u5408\u5355\u5386\u53F2",
  avgPrice: "\u5E73\u5747\u4EF7",
  deleteOpenOrders: "\u64A4\u9500\u5168\u90E8\u59D4\u6258",
  deleteOrder: "\u5355\u7B14\u64A4\u5355",
  deleteOrderList: "\u64A4\u9500\u7EC4\u5408\u5355",
  depth: "\u8BA2\u5355\u7C3F",
  exchangeInfo: "\u4EA4\u6613\u89C4\u5219",
  executionRules: "\u6267\u884C\u89C4\u5219",
  getAccount: "\u73B0\u8D27\u4F59\u989D",
  getOpenOrders: "\u5F53\u524D\u59D4\u6258",
  getOrder: "\u67E5\u5355",
  getOrderList: "\u67E5\u8BE2\u7EC4\u5408\u5355",
  getTrades: "\u6700\u8FD1\u6210\u4EA4",
  historicalBlockTrades: "\u5927\u5B97\u5386\u53F2\u6210\u4EA4",
  historicalTrades: "\u5386\u53F2\u6210\u4EA4",
  klines: "K\u7EBF",
  myAllocations: "\u5206\u914D\u8BB0\u5F55",
  myFilters: "\u8D26\u6237\u4EA4\u6613\u9650\u5236",
  myPreventedMatches: "\u81EA\u6210\u4EA4\u9884\u9632\u8BB0\u5F55",
  myTrades: "\u4E2A\u4EBA\u6210\u4EA4",
  openOrderList: "\u5F53\u524D\u7EC4\u5408\u5355",
  orderAmendKeepPriority: "\u4FDD\u7559\u4F18\u5148\u7EA7\u6539\u5355",
  orderAmendments: "\u6539\u5355\u8BB0\u5F55",
  orderCancelReplace: "\u64A4\u5355\u5E76\u91CD\u4E0B",
  orderListOco: "OCO\u6B62\u76C8\u6B62\u635F",
  orderListOpo: "OPO\u7EC4\u5408\u5355",
  orderListOpoco: "OPOCO\u7EC4\u5408\u5355",
  orderListOto: "OTO\u7EC4\u5408\u5355",
  orderListOtoco: "OTOCO\u5F00\u4ED3\u53CA\u4FDD\u62A4\u5355",
  orderOco: "OCO\u7EC4\u5408\u5355",
  orderTest: "\u6D4B\u8BD5\u4E0B\u5355",
  ping: "\u6D4B\u8BD5\u8FDE\u63A5",
  rateLimitOrder: "\u8BA2\u5355\u9891\u6B21\u9650\u5236",
  referencePrice: "\u53C2\u8003\u4EF7",
  referencePriceCalculation: "\u53C2\u8003\u4EF7\u8BA1\u7B97\u65B9\u5F0F",
  sorOrder: "\u667A\u80FD\u8DEF\u7531\u4E0B\u5355",
  sorOrderTest: "\u6D4B\u8BD5\u667A\u80FD\u8DEF\u7531",
  ticker: "\u6EDA\u52A8\u884C\u60C5",
  ticker24hr: "24\u5C0F\u65F6\u884C\u60C5",
  tickerBookTicker: "\u4E70\u4E00\u5356\u4E00",
  tickerPrice: "\u6700\u65B0\u4EF7",
  tickerTradingDay: "\u4EA4\u6613\u65E5\u884C\u60C5",
  time: "\u670D\u52A1\u5668\u65F6\u95F4",
  uiKlines: "\u56FE\u8868K\u7EBF",
  getMainAccountAsset: "\u4E3B\u8D26\u6237\u8D44\u4EA7",
  accountApiTradingStatus: "API\u4EA4\u6613\u72B6\u6001",
  accountInfo: "\u8D26\u6237\u8D44\u6599",
  accountStatus: "\u8D26\u6237\u72B6\u6001",
  allCoinsInformation: "\u5E01\u79CD\u548C\u7F51\u7EDC",
  assetDetail: "\u8D44\u4EA7\u660E\u7EC6",
  assetDividendRecord: "\u5206\u7EA2\u8BB0\u5F55",
  checkQuestionnaireRequirements: "\u95EE\u5377\u8981\u6C42",
  dailyAccountSnapshot: "\u6BCF\u65E5\u8D26\u6237\u5FEB\u7167",
  depositAddress: "\u5145\u503C\u5730\u5740",
  depositHistory: "\u5145\u503C\u8BB0\u5F55",
  depositHistoryTravelRule: "\u65C5\u884C\u89C4\u5219\u5145\u503C\u8BB0\u5F55",
  depositHistoryV2: "\u5145\u503C\u8BB0\u5F55V2",
  dustlog: "\u5C0F\u989D\u5151\u6362\u8BB0\u5F55",
  fetchAddressVerificationList: "\u5730\u5740\u9A8C\u8BC1\u5217\u8868",
  fetchDepositAddressListWithNetwork: "\u5206\u7F51\u7EDC\u5145\u503C\u5730\u5740",
  fetchWithdrawAddressList: "\u63D0\u73B0\u5730\u5740\u5217\u8868",
  fetchWithdrawQuota: "\u63D0\u73B0\u989D\u5EA6",
  getCloudMiningPaymentAndRefundHistory: "\u4E91\u7B97\u529B\u652F\u4ED8\u9000\u6B3E",
  getCountryList: "\u56FD\u5BB6\u5217\u8868",
  getOpenSymbolList: "\u53EF\u7528\u4EA4\u6613\u5BF9",
  getRegionList: "\u5730\u533A\u5217\u8868",
  getSymbolsDelistScheduleForSpot: "\u73B0\u8D27\u4E0B\u67B6\u8BA1\u5212",
  queryUserDelegationHistory: "\u59D4\u6258\u7BA1\u7406\u8BB0\u5F55",
  queryUserUniversalTransferHistory: "\u94B1\u5305\u5212\u8F6C\u5386\u53F2",
  queryUserWalletBalance: "\u94B1\u5305\u4F59\u989D",
  systemStatus: "\u7CFB\u7EDF\u72B6\u6001",
  tradeFee: "\u4EA4\u6613\u8D39\u7387",
  userUniversalTransfer: "\u94B1\u5305\u5212\u8F6C",
  vaspList: "\u670D\u52A1\u5546\u5217\u8868",
  withdrawHistory: "\u63D0\u73B0\u5386\u53F2",
  withdrawHistoryV1: "\u63D0\u73B0\u5386\u53F2V1",
  withdrawHistoryV2: "\u63D0\u73B0\u5386\u53F2V2"
};

// src/client/fields.tsx
function toolMode(v2) {
  if (v2.internal) return "internal";
  if (v2.readOnly) return "read";
  if (v2.annotations?.readOnlyHint === false || v2.annotations?.destructiveHint === true) return "write";
  return "open";
}
var modeLabels = {
  read: "\u53EA\u8BFB\u67E5\u8BE2",
  write: "\u9700\u786E\u8BA4\u5199\u5165",
  open: "\u539F\u751F\u5DE5\u5177",
  internal: "\u4EC5\u63D2\u4EF6\u5185\u90E8"
};
var groups = {
  ...venues,
  margin: "\u6760\u6746",
  wallet: "\u94B1\u5305",
  analysis: "\u5206\u6790",
  convert: "\u95EA\u5151",
  sub_account: "\u5B50\u8D26\u6237"
};
function caption(name) {
  const [group, k2] = name.split(".");
  return [groups[group], Object.hasOwn(zh_default, k2) ? zh_default[k2] : k2 || name].filter(Boolean).join(" \xB7 ");
}
var titles = {
  symbol: "\u4EA4\u6613\u5BF9",
  symbols: "\u4EA4\u6613\u5BF9\u5217\u8868",
  side: "\u65B9\u5411",
  type: "\u7C7B\u578B",
  price: "\u4EF7\u683C",
  quantity: "\u6570\u91CF",
  timeInForce: "\u6709\u6548\u65B9\u5F0F",
  quoteOrderQty: "\u8BA1\u4EF7\u91D1\u989D",
  newClientOrderId: "\u5BA2\u6237\u8BA2\u5355\u7F16\u53F7",
  origClientOrderId: "\u539F\u5BA2\u6237\u8BA2\u5355\u7F16\u53F7",
  orderId: "\u59D4\u6258\u7F16\u53F7",
  recvWindow: "\u63A5\u6536\u7A97\u53E3\uFF08\u6BEB\u79D2\uFF09",
  positionSide: "\u6301\u4ED3\u65B9\u5411",
  positionAmt: "\u4ED3\u4F4D\u6570\u91CF",
  reduceOnly: "\u53EA\u51CF\u4ED3",
  closePosition: "\u89E6\u53D1\u65F6\u5168\u5E73",
  priceProtect: "\u4EF7\u683C\u4FDD\u62A4",
  workingType: "\u89E6\u53D1\u4EF7\u683C\u6E90",
  triggerPrice: "\u89E6\u53D1\u4EF7",
  stopPrice: "\u89E6\u53D1\u4EF7",
  activationPrice: "\u6FC0\u6D3B\u4EF7\u683C",
  activatePrice: "\u6FC0\u6D3B\u4EF7\u683C",
  callbackRate: "\u56DE\u8C03\u6BD4\u4F8B",
  algoType: "\u6761\u4EF6\u7C7B\u578B",
  algoId: "\u6761\u4EF6\u5355\u7F16\u53F7",
  clientAlgoId: "\u5BA2\u6237\u6761\u4EF6\u5355\u7F16\u53F7",
  leverage: "\u6760\u6746\u500D\u6570",
  marginType: "\u4FDD\u8BC1\u91D1\u6A21\u5F0F",
  asset: "\u8D44\u4EA7",
  amount: "\u91D1\u989D",
  limit: "\u8FD4\u56DE\u6761\u6570",
  startTime: "\u5F00\u59CB\u65F6\u95F4",
  endTime: "\u7ED3\u675F\u65F6\u95F4",
  interval: "\u5468\u671F",
  pair: "\u4EA4\u6613\u5BF9",
  orderListId: "\u7EC4\u5408\u5355\u7F16\u53F7",
  priceMatch: "\u4EF7\u683C\u5339\u914D",
  newOrderRespType: "\u56DE\u62A5\u7C7B\u578B",
  strategyId: "\u7B56\u7565\u7F16\u53F7",
  strategyType: "\u7B56\u7565\u7C7B\u578B",
  icebergQty: "\u51B0\u5C71\u53EF\u89C1\u6570\u91CF",
  trailingDelta: "\u8DDF\u8E2A\u5E45\u5EA6",
  selfTradePreventionMode: "\u81EA\u6210\u4EA4\u4FDD\u62A4",
  goodTillDate: "\u6709\u6548\u622A\u6B62\u65F6\u95F4",
  quoteId: "\u62A5\u4EF7\u7F16\u53F7",
  limitPrice: "\u9650\u4EF7",
  baseAsset: "\u57FA\u7840\u8D44\u4EA7",
  quoteAsset: "\u8BA1\u4EF7\u8D44\u4EA7",
  baseAmount: "\u57FA\u7840\u6570\u91CF",
  quoteAmount: "\u8BA1\u4EF7\u6570\u91CF",
  isIsolated: "\u662F\u5426\u9010\u4ED3",
  sideEffectType: "\u501F\u8FD8\u65B9\u5F0F",
  fromAsset: "\u8F6C\u51FA\u5E01\u79CD",
  toAsset: "\u8F6C\u5165\u5E01\u79CD",
  fromAmount: "\u8F6C\u51FA\u6570\u91CF",
  toAmount: "\u8F6C\u5165\u6570\u91CF",
  walletType: "\u94B1\u5305\u7C7B\u578B",
  omitZeroBalances: "\u5FFD\u7565\u96F6\u4F59\u989D",
  aboveType: "\u4E0A\u65B9\u8BA2\u5355\u7C7B\u578B",
  belowType: "\u4E0B\u65B9\u8BA2\u5355\u7C7B\u578B",
  abovePrice: "\u4E0A\u65B9\u59D4\u6258\u4EF7",
  belowPrice: "\u4E0B\u65B9\u59D4\u6258\u4EF7",
  aboveStopPrice: "\u4E0A\u65B9\u89E6\u53D1\u4EF7",
  belowStopPrice: "\u4E0B\u65B9\u89E6\u53D1\u4EF7",
  workingSide: "\u4E3B\u5355\u65B9\u5411",
  workingPrice: "\u4E3B\u5355\u4EF7\u683C",
  workingQuantity: "\u4E3B\u5355\u6570\u91CF",
  workingTimeInForce: "\u4E3B\u5355\u6709\u6548\u671F",
  pendingSide: "\u5F85\u751F\u6548\u65B9\u5411",
  pendingQuantity: "\u5F85\u751F\u6548\u6570\u91CF",
  pendingAboveType: "\u5F85\u751F\u6548\u4E0A\u65B9\u7C7B\u578B",
  pendingBelowType: "\u5F85\u751F\u6548\u4E0B\u65B9\u7C7B\u578B",
  pendingAboveStopPrice: "\u5F85\u751F\u6548\u4E0A\u65B9\u89E6\u53D1\u4EF7",
  pendingBelowStopPrice: "\u5F85\u751F\u6548\u4E0B\u65B9\u89E6\u53D1\u4EF7",
  pendingAbovePrice: "\u5F85\u751F\u6548\u4E0A\u65B9\u4EF7\u683C",
  pendingBelowPrice: "\u5F85\u751F\u6548\u4E0B\u65B9\u4EF7\u683C",
  fromSymbol: "\u8F6C\u51FA\u4EA4\u6613\u5BF9",
  toSymbol: "\u8F6C\u5165\u4EA4\u6613\u5BF9"
};
var enums = {
  BUY: "\u4E70\u5165",
  SELL: "\u5356\u51FA",
  LIMIT: "\u9650\u4EF7",
  LIMIT_MAKER: "\u53EA\u6302\u5355",
  MARKET: "\u5E02\u4EF7",
  GTC: "\u6301\u7EED\u6709\u6548",
  GTX: "\u53EA\u6302\u5355",
  IOC: "\u7ACB\u5373\u6210\u4EA4\u5E76\u64A4\u4F59\u91CF",
  FOK: "\u7ACB\u5373\u5168\u90E8\u6210\u4EA4",
  GTD: "\u6307\u5B9A\u671F\u9650",
  STOP_LOSS: "\u6B62\u635F\u5E02\u4EF7",
  STOP_LOSS_LIMIT: "\u6B62\u635F\u9650\u4EF7",
  STOP_MARKET: "\u6B62\u635F\u5E02\u4EF7",
  STOP: "\u6B62\u635F\u9650\u4EF7",
  TAKE_PROFIT: "\u6B62\u76C8",
  TAKE_PROFIT_MARKET: "\u6B62\u76C8\u5E02\u4EF7",
  TAKE_PROFIT_LIMIT: "\u6B62\u76C8\u9650\u4EF7",
  TRAILING_STOP_MARKET: "\u8DDF\u8E2A\u6B62\u635F",
  BOTH: "\u5355\u5411",
  LONG: "\u591A\u4ED3",
  SHORT: "\u7A7A\u4ED3",
  MARK_PRICE: "\u6807\u8BB0\u4EF7",
  CONTRACT_PRICE: "\u6700\u65B0\u4EF7",
  ISOLATED: "\u9010\u4ED3",
  CROSSED: "\u5168\u4ED3",
  true: "\u662F",
  false: "\u5426"
};
function translated(k2) {
  return Object.hasOwn(titles, k2) ? titles[k2] : k2;
}
function Field({
  field,
  schema,
  value,
  update,
  required = false
}) {
  const options2 = schema.enum ?? (schema.type === "boolean" ? [true, false] : void 0);
  const title = translated(field);
  const complex = ["array", "object"].includes(schema.type) || !schema.type && !options2;
  const invalidJson = !!(value && typeof value === "object" && value.__invalidJSON);
  const serialized = complex && !invalidJson ? value === void 0 ? "" : JSON.stringify(value, null, 2) : null;
  const [raw, setRaw] = (0, import_react4.useState)(serialized ?? "");
  const [error, E2] = (0, import_react4.useState)("");
  (0, import_react4.useEffect)(() => {
    if (serialized !== null) {
      setRaw(serialized);
      E2("");
    }
  }, [serialized]);
  const choices = Array.isArray(options2) && options2.every((v2) => typeof v2 !== "object");
  return /* @__PURE__ */ import_react4.default.createElement("label", { className: "bnField", title: schema.description }, /* @__PURE__ */ import_react4.default.createElement("span", null, title, required ? " *" : "", " ", title !== field && /* @__PURE__ */ import_react4.default.createElement("small", null, field)), choices ? /* @__PURE__ */ import_react4.default.createElement(
    "select",
    {
      "aria-label": field,
      value: value === void 0 ? "" : String(value),
      onChange: (e2) => update(options2.find((v2) => String(v2) === e2.target.value))
    },
    /* @__PURE__ */ import_react4.default.createElement("option", { value: "" }, "\u8BF7\u9009\u62E9"),
    options2.map((x2) => /* @__PURE__ */ import_react4.default.createElement("option", { key: String(x2), value: String(x2) }, Object.hasOwn(enums, String(x2)) ? enums[x2] + " \xB7 " : "", String(x2)))
  ) : complex ? /* @__PURE__ */ import_react4.default.createElement(
    "textarea",
    {
      "aria-label": field,
      rows: 3,
      spellCheck: false,
      value: raw,
      placeholder: schema.type === "array" ? "JSON \u6570\u7EC4" : "JSON \u503C",
      onChange: (e2) => {
        const text = e2.target.value;
        setRaw(text);
        try {
          update(text.trim() ? JSON.parse(text) : void 0);
          E2("");
        } catch {
          update({ __invalidJSON: true });
          E2("\u8BF7\u586B\u5199\u6709\u6548 JSON");
        }
      }
    }
  ) : /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      "aria-label": field,
      value: value ?? "",
      inputMode: ["integer", "number"].includes(schema.type) ? "decimal" : "text",
      autoComplete: "off",
      placeholder: required ? "\u5FC5\u586B" : schema.type,
      onChange: (e2) => update(
        e2.target.value === "" ? void 0 : field === "symbol" ? e2.target.value.toUpperCase() : e2.target.value
      )
    }
  ), error && /* @__PURE__ */ import_react4.default.createElement("span", { role: "alert" }, error));
}
function Fields({
  schema,
  values,
  change,
  skip = [],
  primary: primary2 = []
}) {
  const keys = Object.keys(schema.properties ?? {}).filter((k2) => !skip.includes(k2));
  const must = schema.required ?? [];
  const field = (k2) => /* @__PURE__ */ import_react4.default.createElement(
    Field,
    {
      key: k2,
      field: k2,
      schema: schema.properties[k2],
      value: values[k2],
      required: must.includes(k2),
      update: (v2) => change(k2, v2)
    }
  );
  const top = keys.filter((k2) => must.includes(k2) || primary2.includes(k2));
  const optional = keys.filter((k2) => !top.includes(k2));
  return /* @__PURE__ */ import_react4.default.createElement(import_react4.default.Fragment, null, top.map(field), optional.length > 0 && /* @__PURE__ */ import_react4.default.createElement("details", { className: "bnAdvanced", open: optional.some((k2) => values[k2] !== void 0) || void 0 }, /* @__PURE__ */ import_react4.default.createElement("summary", null, "\u66F4\u591A\u53C2\u6570 \xB7 ", optional.length), optional.map(field)));
}
function Directory({ ctx, pick }) {
  const [q2, Q2] = (0, import_react4.useState)(""), [group, G2] = (0, import_react4.useState)(""), [mode, M2] = (0, import_react4.useState)(""), [n, N2] = (0, import_react4.useState)(30);
  const { status, run } = ctx;
  const { data, error } = useData("catalog", {}, 0, status.revision);
  const list = (data ?? []).filter(
    (v2) => (!group || v2.name.split(".")[0] === group) && (!mode || toolMode(v2) === mode) && [v2.name, caption(v2.name), v2.description].join(" ").toLowerCase().includes(q2.trim().toLowerCase())
  );
  return /* @__PURE__ */ import_react4.default.createElement("div", { className: "bnStack" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react4.default.createElement("b", null, "MCP \u539F\u751F\u5DE5\u5177 \xB7 ", data?.length ?? "\u2014"), /* @__PURE__ */ import_react4.default.createElement("button", { className: "sub", disabled: status.syncing, onClick: () => run(() => api("refreshTools")) }, status.syncing ? "\u66F4\u65B0\u4E2D\u2026" : "\u5237\u65B0\u76EE\u5F55")), /* @__PURE__ */ import_react4.default.createElement("small", null, "\u4E0A\u6B21\u66F4\u65B0 ", time(status.lastRefresh), " \xB7 \u5DE5\u5177\u53EF\u89C1\u6027\u4E0E\u8D26\u6237\u6743\u9650\u5206\u522B\u6821\u9A8C"), /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      type: "search",
      placeholder: "\u641C\u7D22\u4E2D\u6587\u7528\u9014\u3001\u5DE5\u5177\u540D\u6216\u63CF\u8FF0",
      value: q2,
      onChange: (e2) => Q2(e2.target.value)
    }
  ), /* @__PURE__ */ import_react4.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react4.default.createElement("select", { "aria-label": "\u4E1A\u52A1\u5206\u7C7B", value: group, onChange: (e2) => G2(e2.target.value) }, /* @__PURE__ */ import_react4.default.createElement("option", { value: "" }, "\u5168\u90E8\u5206\u7C7B"), Object.keys({
    ...groups,
    ...Object.fromEntries((data ?? []).map((t) => [t.name.split(".")[0], true]))
  }).map((k2) => /* @__PURE__ */ import_react4.default.createElement("option", { value: k2, key: k2 }, groups[k2] ?? k2))), /* @__PURE__ */ import_react4.default.createElement("select", { "aria-label": "\u6743\u9650\u7B5B\u9009", value: mode, onChange: (e2) => M2(e2.target.value) }, /* @__PURE__ */ import_react4.default.createElement("option", { value: "" }, "\u6240\u6709\u7C7B\u578B"), Object.keys(modeLabels).map((k2) => /* @__PURE__ */ import_react4.default.createElement("option", { value: k2, key: k2 }, modeLabels[k2])))), /* @__PURE__ */ import_react4.default.createElement(Wait, { ready: data, error }, /* @__PURE__ */ import_react4.default.createElement("small", null, list.length, " \u9879\u7ED3\u679C"), list.slice(0, n).map((v2) => {
    const m2 = toolMode(v2);
    return /* @__PURE__ */ import_react4.default.createElement("button", { key: v2.name, className: "bnTool", onClick: () => pick(v2.name) }, /* @__PURE__ */ import_react4.default.createElement("span", null, /* @__PURE__ */ import_react4.default.createElement("b", null, caption(v2.name)), /* @__PURE__ */ import_react4.default.createElement("small", null, v2.name)), /* @__PURE__ */ import_react4.default.createElement("span", { className: "bnTag " + m2 }, modeLabels[m2]));
  }), list.length > n && /* @__PURE__ */ import_react4.default.createElement("button", { onClick: () => N2(n + 40) }, "\u663E\u793A\u66F4\u591A")));
}
function Definition({ tool }) {
  const m2 = toolMode(tool);
  return /* @__PURE__ */ import_react4.default.createElement(import_react4.default.Fragment, null, /* @__PURE__ */ import_react4.default.createElement("details", { className: "bnAdvanced" }, /* @__PURE__ */ import_react4.default.createElement("summary", null, "\u5B98\u65B9\u8BF4\u660E\u4E0E Schema \xB7 ", modeLabels[m2]), /* @__PURE__ */ import_react4.default.createElement("p", null, tool.name), /* @__PURE__ */ import_react4.default.createElement("pre", null, tool.description), /* @__PURE__ */ import_react4.default.createElement("pre", null, JSON.stringify(tool.inputSchema, null, 2)), tool.last && /* @__PURE__ */ import_react4.default.createElement("small", null, "\u6700\u8FD1\u8C03\u7528 ", time(tool.last.ts), " \xB7 ", tool.last.status, " \xB7 ", tool.last.ms, " ms")), tool.internal && /* @__PURE__ */ import_react4.default.createElement("div", { className: "warn" }, "\u7528\u6237\u6570\u636E\u6D41\u5DE5\u5177\u4EC5\u9650\u63D2\u4EF6\u5185\u90E8\u4F7F\u7528\u3002"));
}
function Interaction({ item, ctx }) {
  const [form, F2] = (0, import_react4.useState)({});
  const answer = (action) => ctx.run(() => api("answer", { id: item.id, action, content: form }));
  return /* @__PURE__ */ import_react4.default.createElement("div", { className: "card bnStack", role: "alert" }, /* @__PURE__ */ import_react4.default.createElement("b", null, "\u5E01\u5B89 MCP \u9700\u8981\u989D\u5916\u9A8C\u8BC1"), /* @__PURE__ */ import_react4.default.createElement("p", null, item.message), item.url ? /* @__PURE__ */ import_react4.default.createElement("a", { target: "_blank", rel: "noreferrer", href: item.url }, "\u6253\u5F00 ", new URL(item.url).hostname, " \u8FDB\u884C\u9A8C\u8BC1") : /* @__PURE__ */ import_react4.default.createElement(Fields, { schema: item.schema, values: form, change: (k2, v2) => F2({ ...form, [k2]: v2 }) }), /* @__PURE__ */ import_react4.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react4.default.createElement("button", { onClick: () => answer("decline") }, "\u62D2\u7EDD"), /* @__PURE__ */ import_react4.default.createElement("button", { className: "accent", onClick: () => answer("accept") }, item.url ? "\u672C\u4EBA\u5DF2\u5B8C\u6210\u9A8C\u8BC1" : "\u540C\u610F\u5E76\u63D0\u4EA4")));
}

// src/client/cards.tsx
function Receipt({ draft: d2 }) {
  const kind = d2.kind ?? d2.policy;
  const a2 = d2.args || {}, r2 = d2.result || {}, p2 = d2.details || {};
  const amount = p2.amount ?? (+a2.quantity > 0 && +a2.price > 0 && !d2.name.startsWith("futures_coin") ? new Decimal(a2.price).mul(a2.quantity).toFixed() : void 0);
  const values = {
    \u4EA4\u6613\u5BF9: a2.symbol,
    \u65B9\u5411: enums[a2.side],
    \u7C7B\u578B: enums[a2.type] ?? a2.type,
    \u6301\u4ED3\u65B9\u5411: enums[a2.positionSide],
    \u59D4\u6258\u4EF7\u683C: a2.price,
    \u6570\u91CF: a2.quantity,
    \u8BA1\u4EF7\u91D1\u989D: a2.quoteOrderQty,
    \u540D\u4E49\u91D1\u989D: amount ? amount + " " + (p2.quote || "\u8BA1\u4EF7\u5E01") : void 0,
    \u53C2\u8003\u4EF7: p2.reference,
    \u6807\u8BB0\u4EF7: p2.mark,
    \u89E6\u53D1\u4EF7: a2.triggerPrice ?? a2.stopPrice,
    \u6709\u6548\u65B9\u5F0F: a2.timeInForce,
    \u53EF\u7528\u4F59\u989D: p2.free != null ? p2.free + " " + p2.asset : void 0,
    \u5F53\u524D\u53EF\u5E73: p2.available,
    \u4ED3\u4F4D\u6570\u91CF: p2.position?.qty,
    \u5165\u573A\u4EF7: p2.position?.entry,
    \u9884\u8BA1\u521D\u59CB\u4FDD\u8BC1\u91D1: p2.initial != null ? fmt(p2.initial, 12) + " " + (p2.asset ?? "") : void 0,
    \u6760\u6746: p2.leverage ?? p2.position?.leverage,
    \u4FDD\u8BC1\u91D1\u6A21\u5F0F: p2.marginType ?? p2.position?.margin,
    \u4EA4\u6613\u6240\u7F16\u53F7: r2.orderId ?? r2.algoId ?? r2.orderListId ?? a2.orderId ?? a2.algoId,
    \u5DF2\u6210\u4EA4: r2.executedQty
  };
  return /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react5.default.createElement("b", null, d2.smart ? "\u667A\u80FD\u5E73\u4ED3" : caption(d2.name)), /* @__PURE__ */ import_react5.default.createElement("span", { className: "bnTag" }, d2.status)), /* @__PURE__ */ import_react5.default.createElement("small", null, "Agentic \xB7 ", d2.account?.slice(-8), "\u3000", d2.name), /* @__PURE__ */ import_react5.default.createElement(KV, { values: Object.fromEntries(Object.entries(values).filter(([, v2]) => v2 != null)) }), p2.previousConfig && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, "\u5408\u7EA6\u8BBE\u7F6E\u5DF2\u53D8\u5316 \xB7 \u539F\u6760\u6746 ", p2.previousConfig.leverage ?? "\u2014", "\xD7 \xB7 \u539F\u6A21\u5F0F", " ", !p2.previousConfig.marginType ? "\u2014" : p2.previousConfig.marginType === "ISOLATED" ? "\u9010\u4ED3" : "\u5168\u4ED3", "\u3002\u8BF7\u6838\u5BF9\u6700\u65B0\u8BBE\u7F6E\u548C\u6570\u91CF\u3002"), p2.partialClose && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, "\u6302\u5355\u5360\u7528\u90E8\u5206\u4ED3\u4F4D\uFF0C\u672C\u6B21\u53EA\u5E73\u53EF\u7528\u7684 ", a2.quantity, "\uFF0C\u5DF2\u6709\u6302\u5355\u4FDD\u7559\u3002"), p2.warnings?.map((w2) => /* @__PURE__ */ import_react5.default.createElement("div", { key: w2, className: "warn" }, w2)), p2.change && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, p2.change.key === "leverage" ? "\u6760\u6746" : "\u4FDD\u8BC1\u91D1\u6A21\u5F0F", " ", p2.change.from, " \u2192 ", p2.change.to, "\u3002\u4FEE\u6539\u4F1A\u5F71\u54CD\u8BE5\u5408\u7EA6\u7684\u5DF2\u6709\u4ED3\u4F4D\u548C\u540E\u7EED\u59D4\u6258\uFF0C\u53EF\u80FD\u6539\u53D8\u4FDD\u8BC1\u91D1\u8981\u6C42\u3002", Object.entries(p2.change.positions).map(([dir, x2]) => /* @__PURE__ */ import_react5.default.createElement("div", { key: dir }, dir, " \xB7 ", x2.qty))), d2.sizing && /* @__PURE__ */ import_react5.default.createElement("small", null, "\u8F93\u5165", { margin: "\u521D\u59CB\u4FDD\u8BC1\u91D1", quote: "\u540D\u4E49\u91D1\u989D", quantity: "\u6570\u91CF", percent: "\u6BD4\u4F8B %" }[d2.sizing.unit], " ", d2.sizing.value, " ", d2.sizing.unit === "margin" ? p2.asset : d2.sizing.unit === "quote" ? p2.quote : ""), p2.stopEstimate && /* @__PURE__ */ import_react5.default.createElement("small", null, "\u6B62\u635F\u5E02\u4EF7\u817F\u6309\u89E6\u53D1\u4EF7\u4F30\u7B97\uFF0C\u5B9E\u9645\u6210\u4EA4\u53EF\u80FD\u6709\u6ED1\u70B9\u3002"), p2.workingStatus && /* @__PURE__ */ import_react5.default.createElement("small", null, "\u4E3B\u5355\u72B6\u6001 ", p2.workingStatus, " \xB7 \u7EC4\u5408\u5355\u7ED3\u679C\u672A\u786E\u8BA4"), p2.test && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, "\u5B98\u65B9\u6D4B\u8BD5\u5355 \xB7 \u4E0D\u8FDB\u5165\u64AE\u5408\uFF0C\u4E0D\u4EA7\u751F\u771F\u5B9E\u8BA2\u5355\u3002"), d2.smart && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, "\u4EC5\u672C\u65B9\u5411 \xB7 \u8DDF\u968F\u76D8\u53E3\u81EA\u52A8\u64A4\u6302\uFF0C\u6BCF\u8F6E ", d2.smart.wait, " \u79D2\uFF0C\u6700\u591A\u8FFD\u4EF7 ", d2.smart.chases, " \u6B21\uFF0C\u603B\u65F6\u9650", " ", d2.smart.timeout, " \u79D2\u3002", d2.smart.marketFinish ? `\u6388\u6743\u5230\u9650\u540E\u5269\u4F59\u8F6C\u5E02\u4EF7\uFF0C\u6700\u665A\u5728\u8FFD\u4EF7\u622A\u6B62\u540E ${finishWindowMs / 1e3} \u79D2\u5185\u63D0\u4EA4\uFF0C\u53EF\u80FD\u53D1\u751F\u6ED1\u70B9\u3002` : "\u5230\u9650\u64A4\u9500\u5269\u5355\uFF0C\u4E0D\u8F6C\u5E02\u4EF7\u3002"), (truthy(a2.closePosition) || truthy(a2.reduceOnly)) && /* @__PURE__ */ import_react5.default.createElement("small", null, truthy(a2.closePosition) ? "\u89E6\u53D1\u65F6\u5168\u5E73\u8BE5\u65B9\u5411\uFF0C\u5305\u542B\u4E4B\u540E\u65B0\u589E\u7684\u4ED3\u4F4D" : "\u53EA\u51CF\u4ED3"), kind === "write" && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, /All|Multiple|deleteOpenOrders/.test(d2.name) ? "\u6279\u91CF\u64CD\u4F5C\u4F1A\u5F71\u54CD\u591A\u7B14\u59D4\u6258\uFF0C\u8BF7\u6838\u5BF9\u8303\u56F4\u3002" : "\u8BF7\u9010\u9879\u6838\u5B9E\u64CD\u4F5C\u5BF9\u8C61\u548C\u5F71\u54CD\u8303\u56F4\u3002"), /* @__PURE__ */ import_react5.default.createElement(
    "details",
    {
      open: kind === "write" || kind === "cancel" || !a2.symbol || Object.keys(a2).some(
        (k2) => ![
          "symbol",
          "price",
          "side",
          "type",
          "timeInForce",
          "quantity",
          "newClientOrderId",
          "positionSide"
        ].includes(k2)
      )
    },
    /* @__PURE__ */ import_react5.default.createElement("summary", null, "\u539F\u751F\u53C2\u6570"),
    /* @__PURE__ */ import_react5.default.createElement("pre", null, JSON.stringify(a2, null, 2))
  ), d2.error && /* @__PURE__ */ import_react5.default.createElement("p", { className: "warn" }, d2.error), d2.result != null && /* @__PURE__ */ import_react5.default.createElement("details", null, /* @__PURE__ */ import_react5.default.createElement("summary", null, "\u5E01\u5B89\u56DE\u6267"), /* @__PURE__ */ import_react5.default.createElement("pre", null, JSON.stringify(d2.result, null, 2))));
}
function Review({
  result,
  close,
  confirm,
  busy
}) {
  const dialog = (0, import_react5.useRef)(null);
  (0, import_react5.useEffect)(() => {
    const el = dialog.current;
    el.showModal();
    return () => {
      el.close();
    };
  }, []);
  return /* @__PURE__ */ import_react5.default.createElement(
    "dialog",
    {
      ref: dialog,
      className: "bnReview",
      onCancel: (e2) => {
        e2.preventDefault();
        if (!busy) close();
      }
    },
    /* @__PURE__ */ import_react5.default.createElement("div", { className: "bnStack" }, /* @__PURE__ */ import_react5.default.createElement("h3", null, "\u8BF7\u6838\u5BF9\u672C\u6B21\u64CD\u4F5C"), result.refreshed && /* @__PURE__ */ import_react5.default.createElement("b", { className: "warn" }, "\u5DF2\u66F4\u65B0\u6821\u9A8C\u7ED3\u679C\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002"), /* @__PURE__ */ import_react5.default.createElement(Receipt, { draft: result.draft }), /* @__PURE__ */ import_react5.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react5.default.createElement("button", { onClick: close, disabled: busy }, "\u8FD4\u56DE"), /* @__PURE__ */ import_react5.default.createElement("button", { className: "accent", disabled: busy, onClick: confirm }, busy ? "\u6B63\u5728\u6838\u5BF9\u2026" : result.draft.details?.test ? "\u786E\u8BA4\u53D1\u9001\u6D4B\u8BD5\u5355" : result.draft.smart ? "\u6388\u6743\u5E76\u542F\u52A8" : "\u786E\u8BA4\u63D0\u4EA4")))
  );
}
function useSubmit(onResult) {
  const [review, R2] = (0, import_react5.useState)(), [busy, B2] = (0, import_react5.useState)(false), [error, E2] = (0, import_react5.useState)("");
  const lock = (0, import_react5.useRef)(false);
  const send = async (get, nonce) => {
    if (lock.current) return;
    lock.current = true;
    B2(true);
    E2("");
    if (nonce) R2(void 0);
    try {
      const d2 = await get();
      const res = await api("confirm", { id: d2.id, nonce, expectReview: d2.extra });
      if (res.review) R2(res);
      else {
        R2(void 0);
        onResult(res.draft);
      }
    } catch (e2) {
      R2(void 0);
      E2(msg(e2));
    } finally {
      B2(false);
      lock.current = false;
    }
  };
  const panel = /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, review && /* @__PURE__ */ import_react5.default.createElement(
    Review,
    {
      result: review,
      busy,
      close: () => R2(void 0),
      confirm: () => send(async () => review.draft, review.review.nonce)
    }
  ), error && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn", role: "alert" }, error), busy && /* @__PURE__ */ import_react5.default.createElement("small", { role: "status" }, "\u6B63\u5728\u4E0E\u5E01\u5B89\u6838\u5BF9\uFF0C\u8BF7\u52FF\u91CD\u590D\u64CD\u4F5C\u2026"));
  return { busy, send, panel };
}
async function nativeDraft(account, name, args, replace) {
  return api("draft", { name, account, args, replace });
}
function CancelButton({
  row,
  venue,
  account,
  refresh
}) {
  const [result, R2] = (0, import_react5.useState)();
  const { busy, panel, send } = useSubmit((d2) => {
    R2(d2);
    refresh(d2);
  });
  const args = row.algoId != null ? { algoId: row.algoId } : {
    symbol: row.symbol,
    orderId: row.orderId,
    ...venue === "margin" && row.isIsolated != null ? { isIsolated: String(row.isIsolated).toUpperCase() } : {}
  };
  return /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, result ? /* @__PURE__ */ import_react5.default.createElement("small", null, result.status, " ", result.error) : /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      disabled: busy,
      onClick: () => send(
        () => nativeDraft(account, row.algoId != null ? venue + ".cancelAlgoOrder" : cancelTool(venue), args)
      )
    },
    "\u64A4\u9500\u6B64\u5355"
  ), panel);
}
function OrderCard({
  id,
  edit,
  watch
}) {
  const [rev, F2] = (0, import_react5.useState)(0), [poll, P3] = (0, import_react5.useState)(true), [error, E2] = (0, import_react5.useState)("");
  const { data: d2, error: failed } = useData("getDraft", { id }, poll ? 4500 : 0, rev);
  const update = () => F2((v2) => v2 + 1);
  const { busy, panel, send } = useSubmit(update);
  (0, import_react5.useEffect)(() => {
    if (busy) watch?.(true);
    return () => {
      if (busy) watch?.(false);
    };
  }, [busy, watch]);
  const pending = d2?.status === "\u5F85\u672C\u4EBA\u786E\u8BA4";
  const kind = d2?.kind ?? d2?.policy;
  const refresh = async () => {
    try {
      await api("checkOrder", { id });
      update();
    } catch (e2) {
      E2(msg(e2));
    }
  };
  (0, import_react5.useEffect)(() => {
    if (d2 && !pending) P3(false);
  }, [d2?.status]);
  if (!d2 && failed)
    return /* @__PURE__ */ import_react5.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react5.default.createElement("small", null, failed), /* @__PURE__ */ import_react5.default.createElement("button", { className: "sub", onClick: update }, "\u91CD\u8BD5\u8BFB\u53D6"));
  if (!d2) return /* @__PURE__ */ import_react5.default.createElement("small", null, "\u6B63\u5728\u8BFB\u53D6\u8BA2\u5355\u2026");
  return /* @__PURE__ */ import_react5.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react5.default.createElement(Receipt, { draft: d2 }), failed && /* @__PURE__ */ import_react5.default.createElement("small", { className: "warn" }, failed, " \xB7 \u663E\u793A\u4E0A\u6B21\u8BA2\u5355\u72B6\u6001"), pending && /* @__PURE__ */ import_react5.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react5.default.createElement("button", { disabled: busy, onClick: () => edit(d2) }, "\u4FEE\u6539"), /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      disabled: busy,
      onClick: async () => {
        try {
          await api("discard", { id });
          update();
        } catch (e2) {
          E2(msg(e2));
        }
      }
    },
    "\u653E\u5F03"
  ), /* @__PURE__ */ import_react5.default.createElement("button", { className: "accent", disabled: busy, onClick: () => send(async () => d2) }, kind === "cancel" ? "\u786E\u8BA4\u64A4\u5355" : "\u63D0\u4EA4")), !pending && kind === "order" && (["\u7ED3\u679C\u672A\u786E\u8BA4", "\u5F85\u6838\u5B9E"].includes(d2.status) || d2.result) && /* @__PURE__ */ import_react5.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react5.default.createElement("button", { onClick: refresh }, "\u56DE\u67E5\u72B6\u6001"), d2.result && !d2.name.startsWith("convert.") && (d2.result.orderId != null || d2.result.algoId != null) && ["NEW", "PARTIALLY_FILLED"].includes(d2.status) && /* @__PURE__ */ import_react5.default.createElement(
    CancelButton,
    {
      row: d2.result,
      venue: d2.name.split(".")[0],
      account: d2.account,
      refresh
    }
  )), panel, error && /* @__PURE__ */ import_react5.default.createElement("small", null, error));
}
function Ratio({
  value,
  change,
  disabled = false
}) {
  return /* @__PURE__ */ import_react5.default.createElement("div", { className: "bnRatio" }, /* @__PURE__ */ import_react5.default.createElement(
    "input",
    {
      "aria-label": "\u4ED3\u4F4D\u6BD4\u4F8B",
      type: "range",
      min: 0,
      max: 100,
      value,
      disabled,
      onChange: (e2) => change(+e2.target.value)
    }
  ), /* @__PURE__ */ import_react5.default.createElement("div", { className: "between" }, [25, 50, 75, 100].map((n) => /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "sub",
      key: n,
      disabled,
      "aria-pressed": n === value,
      onClick: () => change(n)
    },
    n,
    "%"
  ))));
}
function CloseActions({ ctx, row }) {
  const [smart, S2] = (0, import_react5.useState)(false), [ratio, P3] = (0, import_react5.useState)(100), [qty, Q2] = (0, import_react5.useState)(""), [result, R2] = (0, import_react5.useState)();
  const [options2, O2] = (0, import_react5.useState)({
    ...smartDefaults,
    ...ctx.status.smartPrefs,
    marketFinish: false
  });
  const venue = venueFor(ctx.m), side = +row.positionAmt > 0 ? "LONG" : "SHORT", symbol2 = row.symbol;
  const { busy, send, panel } = useSubmit((d2) => {
    R2(d2);
    S2(false);
    O2((o2) => ({ ...o2, marketFinish: false }));
    void ctx.run(async () => {
    });
  });
  const { data, error } = useData("snapshot", { venue, symbol: symbol2 }, smart ? 5e3 : 0, ctx.rev);
  const basis = data && data.account === ctx.status.account && data.symbol === row.symbol && PositionSizer.basis(data, { side: side === "LONG" ? "SELL" : "BUY" }, true);
  const size2 = basis ? PositionSizer.size(basis, ratio) : void 0;
  const start2 = (smart2) => send(async () => ({
    ...await api("closeDraft", {
      account: ctx.status.account,
      symbol: symbol2,
      side,
      venue,
      ...smart2 ? { options: options2, quantity: qty || size2?.quantity } : {}
    }),
    extra: ctx.status.extra
  }));
  const open = (protect) => ctx.go("\u4EA4\u6613", { symbol: symbol2, intent: protect ? "protect" : "reduce", side, entry: row.entryPrice });
  return /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react5.default.createElement("button", { onClick: () => open(true) }, "\u6B62\u76C8\u6B62\u635F"), /* @__PURE__ */ import_react5.default.createElement("button", { onClick: () => open(false) }, "\u666E\u901A\u5E73\u4ED3"), /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      onClick: () => {
        O2((o2) => ({ ...o2, marketFinish: false }));
        S2(!smart);
      },
      "aria-pressed": smart
    },
    "\u667A\u80FD\u5E73\u4ED3"
  ), /* @__PURE__ */ import_react5.default.createElement("button", { className: "bnRed", disabled: busy, onClick: () => start2(false) }, basis && +basis.available < Math.abs(+row.positionAmt) ? "\u5E02\u4EF7\u5E73\u53EF\u7528 " + basis.available + " " + basis.unit : "\u5E02\u4EF7\u5168\u5E73")), smart && /* @__PURE__ */ import_react5.default.createElement("div", { className: "bnStack" }, /* @__PURE__ */ import_react5.default.createElement("b", null, "\u667A\u80FD\u5E73\u4ED3 \xB7 ", enums[side], " \xB7 Post Only"), /* @__PURE__ */ import_react5.default.createElement("small", null, "\u53EF\u5E73 ", basis?.available ?? "\u2014", " ", basis?.unit, " \xB7 ", side === "LONG" ? "\u5356\u4E00" : "\u4E70\u4E00", " ", side === "LONG" ? data?.ask : data?.bid), /* @__PURE__ */ import_react5.default.createElement("label", null, "\u5E73\u4ED3\u6570\u91CF", /* @__PURE__ */ import_react5.default.createElement(
    "input",
    {
      inputMode: "decimal",
      value: qty || size2?.quantity || "",
      onChange: (e2) => {
        P3(0);
        Q2(e2.target.value);
      }
    }
  )), /* @__PURE__ */ import_react5.default.createElement(
    Ratio,
    {
      value: ratio,
      disabled: !basis,
      change: (n) => {
        P3(n);
        Q2("");
      }
    }
  ), /* @__PURE__ */ import_react5.default.createElement("div", { className: "bnTriple" }, [
    ["wait", "\u6BCF\u8F6E\u79D2\u6570"],
    ["chases", "\u6700\u591A\u8FFD\u4EF7"],
    ["timeout", "\u603B\u65F6\u9650\uFF08\u79D2\uFF09"]
  ].map(([k2, label]) => /* @__PURE__ */ import_react5.default.createElement("label", { key: k2 }, label, /* @__PURE__ */ import_react5.default.createElement(
    "input",
    {
      type: "number",
      min: k2 === "chases" ? 0 : 1,
      value: options2[k2],
      onChange: (e2) => O2({ ...options2, [k2]: Number(e2.target.value) })
    }
  )))), /* @__PURE__ */ import_react5.default.createElement("label", { className: "bnSwitch" }, /* @__PURE__ */ import_react5.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: options2.marketFinish,
      onChange: (e2) => O2({ ...options2, marketFinish: e2.target.checked })
    }
  ), "\u5230\u9650\u540E\u64A4\u5355\uFF0C\u5269\u4F59\u8F6C\u5E02\u4EF7\uFF08\u8FFD\u4EF7\u622A\u6B62\u540E\u6700\u591A ", finishWindowMs / 1e3, " \u79D2\uFF09"), /* @__PURE__ */ import_react5.default.createElement("small", null, "\u542F\u52A8\u5373\u6388\u6743\u672C\u6B21\u81EA\u52A8\u64A4\u6302\u3002\u5207\u6362\u9875\u9762\u4ECD\u4F1A\u7EE7\u7EED\uFF0C\u5F02\u5E38\u9000\u51FA\u53EF\u80FD\u7559\u4E0B\u6302\u5355\u3002"), error && /* @__PURE__ */ import_react5.default.createElement("div", { className: "warn" }, error), /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      className: "accent",
      disabled: busy || !basis || !+(qty || size2?.quantity || 0),
      onClick: () => start2(true)
    },
    "\u542F\u52A8\u667A\u80FD\u5E73\u4ED3"
  )), panel, result && /* @__PURE__ */ import_react5.default.createElement(Receipt, { draft: result }));
}
function Tasks({ ctx }) {
  const [history, H2] = (0, import_react5.useState)(false);
  const { data, error, more } = useRecords(history ? "taskHistory" : "", {}, ctx.rev);
  const tasks = [...ctx.status.tasks ?? []];
  const known = new Set(tasks.map((t) => t.id));
  if (history)
    for (const r2 of data ?? []) {
      if (known.has(r2.id)) continue;
      const { active, live, ...entry } = r2.detail;
      tasks.push({ ...entry, status: active || live ? "\u5386\u53F2\u4EFB\u52A1\u4E2D\u65AD\uFF0C\u8BF7\u6838\u67E5\u4EA4\u6613\u6240\u59D4\u6258" : entry.status });
    }
  if (!tasks.length && !ctx.status.hasTaskHistory) return null;
  return /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react5.default.createElement("b", null, "\u667A\u80FD\u5E73\u4ED3 \xB7 ", tasks.filter((t) => t.active).length, " \u8FD0\u884C\u4E2D"), /* @__PURE__ */ import_react5.default.createElement("button", { className: "sub", onClick: () => H2(!history) }, history ? "\u6536\u8D77" : "\u67E5\u770B\u5386\u53F2")), tasks.filter((t) => t.active || t.live || history).map((t) => /* @__PURE__ */ import_react5.default.createElement("div", { className: "card bnStack", key: t.id }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react5.default.createElement("b", null, t.symbol, " \xB7 ", enums[t.side]), /* @__PURE__ */ import_react5.default.createElement("small", null, time(t.lastUpdate))), /* @__PURE__ */ import_react5.default.createElement("small", null, t.status, " \xB7 \u8FFD\u4EF7 ", t.chases, "/", t.options.chases), /* @__PURE__ */ import_react5.default.createElement("progress", { max: +t.target, value: +t.done }), /* @__PURE__ */ import_react5.default.createElement(
    KV,
    {
      values: { \u5DF2\u6210\u4EA4: t.done, \u5269\u4F59: t.remaining, \u6302\u5355\u4EF7\u683C: t.live?.price, \u5F53\u524D\u59D4\u6258: t.live?.id }
    }
  ), t.error && /* @__PURE__ */ import_react5.default.createElement("p", { className: "warn" }, t.error), t.active ? /* @__PURE__ */ import_react5.default.createElement("button", { onClick: () => ctx.run(() => api("stopTask", { id: t.id })) }, "\u505C\u6B62\u5E76\u64A4\u9500\u672C\u4EFB\u52A1\u6302\u5355") : t.live ? /* @__PURE__ */ import_react5.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react5.default.createElement("button", { onClick: () => ctx.run(() => api("checkTask", { id: t.id })) }, "\u56DE\u67E5\u5269\u4F59\u59D4\u6258"), /* @__PURE__ */ import_react5.default.createElement("button", { className: "sub", onClick: () => ctx.run(() => api("dismissTask", { id: t.id })) }, "\u6E05\u9664\u63D0\u793A")) : null)), history && /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, error && /* @__PURE__ */ import_react5.default.createElement("small", null, error), more));
}
function ChatCards({ ids, open }) {
  const [needsStatus, watch] = (0, import_react5.useState)(false);
  const { data } = useData(needsStatus ? "status" : "", {}, 2e3);
  const [error, E2] = (0, import_react5.useState)("");
  return /* @__PURE__ */ import_react5.default.createElement("div", { className: "bnStack" }, data?.interaction && /* @__PURE__ */ import_react5.default.createElement(
    Interaction,
    {
      key: data.interaction.id,
      item: data.interaction,
      ctx: {
        run: async (fn2) => {
          try {
            await fn2();
          } catch (e2) {
            E2(msg(e2));
          }
        }
      }
    }
  ), error && /* @__PURE__ */ import_react5.default.createElement("small", null, error), ids.map((id) => /* @__PURE__ */ import_react5.default.createElement(
    OrderCard,
    {
      id,
      key: id,
      watch,
      edit: (d2) => {
        const target = marketFor(d2.name.split(".")[0]);
        const market = Object.hasOwn(defaults, target) ? target : "um";
        open(
          new URLSearchParams({
            page: "\u4EA4\u6613",
            id,
            edit: "1",
            market,
            symbol: d2.args.symbol || defaults[market]
          }).toString()
        );
      }
    }
  )));
}

// src/client/leverage.tsx
var import_react6 = __toESM(require("react"), 1);
function Principal({ calc, lev, snap }) {
  return /* @__PURE__ */ import_react6.default.createElement("div", { className: "principal22", "aria-live": "polite" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "data21" }, /* @__PURE__ */ import_react6.default.createElement("span", null, calc?.targetOnly ? "\u7406\u8BBA\u672C\u91D1" : "\u9884\u8BA1\u4FDD\u8BC1\u91D1", !calc?.targetOnly && "\uFF08\u672C\u91D1\uFF09"), /* @__PURE__ */ import_react6.default.createElement("b", null, calc ? "\u2248 " + fmt(
    calc.initial,
    +calc.initial < 1e-6 ? 12 : snap?.venue === "futures_coin" || +calc.initial < 0.01 ? 8 : 4
  ) : "\u2014", " ", snap?.marginAsset)), /* @__PURE__ */ import_react6.default.createElement("small", null, calc ? fmt(calc.amount, 12) + " " + snap?.quote + " \xF7 " + lev + "\xD7" + (snap?.venue === "futures_coin" ? " \xF7 " + fmt(calc.price, 12) : "") : "\u4ED3\u4F4D\u91D1\u989D \xF7 " + lev + "\xD7" + (snap?.venue === "futures_coin" ? " \xF7 \u4EF7\u683C" : ""), calc?.targetOnly ? " \xB7 \u672A\u6309\u6B65\u957F\u6298\u7B97" : " \xB7 \u672A\u542B\u624B\u7EED\u8D39"));
}
function Picker({
  settings,
  field,
  dismiss,
  review
}) {
  const { ctx, snap, multiple, trial, estimate } = settings;
  const { s, m: m2 } = ctx;
  const lev = field === "leverage";
  const [value, V2] = (0, import_react6.useState)(String(lev ? multiple || 20 : snap?.marginType || "CROSSED"));
  const dialog = (0, import_react6.useRef)(null);
  const limits = useData(lev && !trial ? "limits" : "", { market: m2, symbol: s }, 0, ctx.rev);
  const loadedMax = Number(limits.data?.max);
  const hasLimits = Number.isSafeInteger(loadedMax) && loadedMax >= 1 && !limits.error;
  const max2 = trial ? 150 : hasLimits ? loadedMax : 125;
  const n = Number(value);
  const valid = lev ? /^\d+$/.test(value) && Number.isSafeInteger(n) && n >= 1 && n <= max2 : ["CROSSED", "ISOLATED"].includes(value);
  const choices = [.../* @__PURE__ */ new Set([1, 5, 10, 20, 50, 100, max2])].filter((x2) => x2 <= max2);
  const allowed = valid && (trial || (lev ? !snap?.leverage || n !== multiple : !snap?.marginType || value !== snap.marginType));
  const pick = (num) => V2(String(Math.min(max2, Math.max(1, num))));
  const title = lev ? trial ? "\u8BD5\u7B97\u6760\u6746" : "\u8C03\u6574\u6760\u6746" : "\u4FDD\u8BC1\u91D1\u6A21\u5F0F";
  (0, import_react6.useLayoutEffect)(() => {
    const node = dialog.current;
    const root = node.closest(".bna");
    const place = () => {
      const box = root.getBoundingClientRect();
      const width = Math.min(box.width, window.innerWidth, 520);
      node.style.width = width + "px";
      node.style.left = Math.max(0, Math.min(window.innerWidth - width, box.left + (box.width - width) / 2)) + "px";
      node.style.bottom = Math.max(0, window.innerHeight - box.bottom) + "px";
      node.style.maxHeight = Math.min(box.height, window.innerHeight) * 0.94 + "px";
    };
    place();
    node.showModal();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      node.close();
    };
  }, []);
  return /* @__PURE__ */ import_react6.default.createElement(
    "dialog",
    {
      ref: dialog,
      className: "bnReview leverage22",
      "aria-label": title,
      onCancel: (e2) => {
        e2.preventDefault();
        dismiss();
      },
      onClick: (e2) => {
        if (e2.target === dialog.current && e2.clientY < dialog.current.getBoundingClientRect().top) dismiss();
      }
    },
    /* @__PURE__ */ import_react6.default.createElement("div", { className: "grip22" }),
    /* @__PURE__ */ import_react6.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react6.default.createElement("h3", null, title), /* @__PURE__ */ import_react6.default.createElement("button", { className: "icon", "aria-label": "\u5173\u95ED\u8BBE\u7F6E\u9762\u677F", onClick: dismiss }, /* @__PURE__ */ import_react6.default.createElement(X, { size: 19 }))),
    /* @__PURE__ */ import_react6.default.createElement("small", null, s, " \xB7", " ", trial ? "\u4EC5\u672C\u5730\u8BD5\u7B97\uFF0C\u4E0D\u4FEE\u6539\u8D26\u6237" : lev ? "\u8D26\u6237\u5F53\u524D " + multiple + "\xD7" + (valid ? " \u2192 " + n + "\xD7" : "") : snap?.marginType === "ISOLATED" ? "\u5F53\u524D\u9010\u4ED3" : "\u5F53\u524D\u5168\u4ED3"),
    lev ? /* @__PURE__ */ import_react6.default.createElement(import_react6.default.Fragment, null, /* @__PURE__ */ import_react6.default.createElement("div", { className: "stepper22" }, /* @__PURE__ */ import_react6.default.createElement("button", { "aria-label": "\u51CF\u5C11\u6760\u6746", disabled: n <= 1, onClick: () => pick(n - 1) }, /* @__PURE__ */ import_react6.default.createElement(Minus, { size: 17 })), /* @__PURE__ */ import_react6.default.createElement("div", null, /* @__PURE__ */ import_react6.default.createElement(
      "input",
      {
        type: "text",
        inputMode: "numeric",
        maxLength: 4,
        "aria-label": "\u6760\u6746\u500D\u6570",
        value,
        onFocus: (e2) => e2.target.select(),
        onChange: (e2) => {
          if (/^\d*$/.test(e2.target.value)) V2(e2.target.value);
        }
      }
    ), "\xD7"), /* @__PURE__ */ import_react6.default.createElement("button", { "aria-label": "\u589E\u52A0\u6760\u6746", disabled: n >= max2, onClick: () => pick(n + 1) }, /* @__PURE__ */ import_react6.default.createElement(Plus, { size: 17 }))), /* @__PURE__ */ import_react6.default.createElement(
      "input",
      {
        "aria-label": "\u9009\u62E9\u6760\u6746",
        type: "range",
        min: "1",
        max: max2,
        step: "1",
        value: Math.max(1, Math.min(max2, n || 1)),
        onChange: (e2) => V2(e2.target.value)
      }
    ), /* @__PURE__ */ import_react6.default.createElement("div", { className: "ticks22" }, choices.map((x2) => /* @__PURE__ */ import_react6.default.createElement("button", { key: x2, "aria-pressed": x2 === n, onClick: () => pick(x2) }, x2, "\xD7"))), !valid ? /* @__PURE__ */ import_react6.default.createElement("small", { className: "neg" }, "\u8BF7\u8F93\u5165 1 \u81F3 ", max2, " \u7684\u6574\u6570\u500D\u6570") : estimate && /* @__PURE__ */ import_react6.default.createElement(Principal, { snap, lev: n, calc: estimate(n) }), /* @__PURE__ */ import_react6.default.createElement("small", null, trial ? "\u8BD5\u7B97\u8303\u56F4 1\u2013150\xD7\uFF0C\u53EF\u7528\u500D\u6570\u4EE5\u767B\u5F55\u540E\u4EA4\u6613\u6240\u6863\u4F4D\u4E3A\u51C6\u3002" : hasLimits ? "\u6309\u5F53\u524D\u6301\u4ED3\u548C\u8D26\u6237\u6863\u4F4D\uFF0C\u6700\u9AD8\u53EF\u9009 " + max2 + "\xD7\u3002" : "\u53EF\u624B\u52A8\u8F93\u5165 1\u2013125\xD7 \u63D0\u4EA4\uFF0C\u5B9E\u9645\u53EF\u7528\u4E0A\u9650\u7531\u5E01\u5B89\u5B9E\u76D8\u6821\u9A8C\u3002")) : /* @__PURE__ */ import_react6.default.createElement(Options, { items: { CROSSED: "\u5168\u4ED3", ISOLATED: "\u9010\u4ED3" }, value, onChange: V2 }),
    lev && !trial && /* @__PURE__ */ import_react6.default.createElement("small", null, Object.entries(snap?.held ?? {}).map(([dir, p2]) => (dir === "LONG" ? "\u591A\u4ED3 " : "\u7A7A\u4ED3 ") + p2.qty + " " + snap?.unit).join(" \xB7 ") || "\u5F53\u524D\u65E0\u6301\u4ED3"),
    !trial && /* @__PURE__ */ import_react6.default.createElement("small", null, lev ? "\u53D8\u66F4\u4F1A\u5F71\u54CD\u8BE5\u5408\u7EA6\u7684\u4FDD\u8BC1\u91D1\u8981\u6C42\u3002\u8BF7\u6838\u5BF9\u500D\u6570\u548C\u5DF2\u6709\u4ED3\u4F4D\u3002" : "\u53D8\u66F4\u53EF\u80FD\u5F71\u54CD\u5DF2\u6709\u4ED3\u4F4D\u548C\u6302\u5355\u7684\u4FDD\u8BC1\u91D1\u8981\u6C42\u3002"),
    /* @__PURE__ */ import_react6.default.createElement(
      "button",
      {
        className: "apply22",
        disabled: !allowed,
        onClick: () => {
          if (allowed) review(value);
        }
      },
      trial ? "\u786E\u8BA4\u8BD5\u7B97" : lev ? "\u786E\u8BA4\u8C03\u6574" : "\u786E\u8BA4\u5207\u6362"
    )
  );
}
function ContractSettings(settings) {
  const { ctx, snap, trial, multiple, setTrial } = settings;
  const { m: m2, s, status } = ctx;
  const [field, setField] = (0, import_react6.useState)();
  const [adjusting, setAdjusting] = (0, import_react6.useState)(false);
  const submitting = (0, import_react6.useRef)(false);
  const busy = adjusting;
  const dismiss = () => setField(void 0);
  const adjust = async (key, value, snapshot) => {
    if (submitting.current) return;
    submitting.current = true;
    setAdjusting(true);
    const lev = key === "leverage";
    const label = lev ? "\u6760\u6746" : "\u4FDD\u8BC1\u91D1\u6A21\u5F0F";
    if (lev) setTrial(multiple);
    ctx.flash("");
    try {
      const d2 = await api(lev ? "adjustLeverage" : "adjustMargin", {
        market: m2,
        symbol: s,
        account: status.account,
        [key]: lev ? Number(value) : value,
        preview: snapshot ? { from: lev ? multiple : snapshot.marginType, hedge: snapshot.hedge, held: snapshot.held } : void 0
      });
      if (d2.status === "\u8BBE\u7F6E\u5DF2\u6838\u5B9E") {
        if (lev) setTrial(Number(value));
        ctx.flash(
          s + " " + label + "\u5DF2\u8C03\u6574\u4E3A " + (lev ? value + "\xD7" : value === "ISOLATED" ? "\u9010\u4ED3" : "\u5168\u4ED3")
        );
      } else {
        const old = lev ? multiple + "\xD7" : snapshot?.marginType === "ISOLATED" ? "\u9010\u4ED3" : snapshot?.marginType === "CROSSED" ? "\u5168\u4ED3" : "\u539F\u6A21\u5F0F";
        ctx.flash(
          s + " " + label + "\u4FEE\u6539\u5931\u8D25 \xB7 " + (d2.status === "\u5DF2\u62D2\u7EDD" ? d2.error : "\u672A\u6536\u5230\u786E\u8BA4\uFF0C\u539F\u503C " + old + (d2.error ? " \xB7 " + d2.error : ""))
        );
      }
    } catch (e2) {
      ctx.flash(s + " " + label + "\u4FEE\u6539\u5931\u8D25 \xB7 " + msg(e2));
    } finally {
      submitting.current = false;
      setAdjusting(false);
      void ctx.run(async () => {
      });
    }
  };
  const review = (value) => {
    if (!field) return;
    dismiss();
    if (trial) {
      if (field === "leverage") setTrial(Number(value));
      return;
    }
    if (!status.connected) return;
    void adjust(field, value, snap);
  };
  const open = (key) => {
    setField(key);
  };
  return /* @__PURE__ */ import_react6.default.createElement(import_react6.default.Fragment, null, /* @__PURE__ */ import_react6.default.createElement("div", { className: "ctrl21 contract22" }, /* @__PURE__ */ import_react6.default.createElement("button", { disabled: trial || busy, onClick: () => open("marginType") }, snap?.marginType === "ISOLATED" ? "\u9010\u4ED3" : snap?.marginType === "CROSSED" ? "\u5168\u4ED3" : "\u4ED3\u4F4D\u6A21\u5F0F", !trial && /* @__PURE__ */ import_react6.default.createElement(ChevronDown, { size: 12 })), /* @__PURE__ */ import_react6.default.createElement(
    "button",
    {
      className: "multiple22",
      "aria-haspopup": "dialog",
      "aria-label": (trial ? "\u8BD5\u7B97\u6760\u6746 " : "\u8C03\u6574\u6760\u6746 ") + multiple + "\xD7",
      disabled: busy,
      onClick: () => open("leverage")
    },
    trial ? "\u8BD5\u7B97 " : "",
    multiple,
    "\xD7",
    /* @__PURE__ */ import_react6.default.createElement(ChevronDown, { size: 13 })
  ), /* @__PURE__ */ import_react6.default.createElement("span", { title: "\u8D44\u4EA7\u6A21\u5F0F\uFF0C\u53EA\u8BFB" }, m2 === "cm" ? "\u5E01\u672C\u4F4D" : snap?.multi === true ? "\u8054\u5408" : snap?.multi === false ? "\u5355\u8D44\u4EA7" : "\u6A21\u5F0F \u2014")), field && /* @__PURE__ */ import_react6.default.createElement(Picker, { settings, field, review, dismiss }), adjusting && /* @__PURE__ */ import_react6.default.createElement("small", { role: "status" }, "\u6B63\u5728\u66F4\u65B0\u5408\u7EA6\u8BBE\u7F6E\u2026"));
}

// src/client/mobile.tsx
function Favorite({ ctx, pair }) {
  const favorite = ctx.status.watch?.includes(ctx.m + ":" + pair);
  return /* @__PURE__ */ import_react7.default.createElement(
    "button",
    {
      className: "star",
      "aria-pressed": !!favorite,
      "aria-label": "\u81EA\u9009 " + pair,
      onClick: () => ctx.run(() => api("watch", { market: ctx.m, symbol: pair }))
    },
    /* @__PURE__ */ import_react7.default.createElement(Star, { size: 16, fill: favorite ? "#edae21" : "none", color: favorite ? "#edae21" : "currentColor" })
  );
}
function PairList({ ctx, close }) {
  const { m: m2, go, status, rev } = ctx;
  const { data, error } = useData("pairs", { market: m2 }, 2e4, rev);
  const [q2, Q2] = (0, import_react7.useState)(""), [tab, T2] = (0, import_react7.useState)("all"), [asset, A2] = (0, import_react7.useState)("any"), [n, N2] = (0, import_react7.useState)(60);
  const recent = status.recent?.[m2] || [];
  const rows = (data || []).filter(
    (r2) => (r2.symbol.includes(q2) || r2.base.includes(q2)) && (asset === "any" || (asset === "other" ? !["USDC", "USDT"].includes(r2.quote) : r2.quote === asset)) && (tab === "fav" ? status.watch?.includes(m2 + ":" + r2.symbol) : tab === "recent" ? recent.includes(r2.symbol) : true)
  );
  if (tab === "recent") rows.sort((a2, b2) => recent.indexOf(a2.symbol) - recent.indexOf(b2.symbol));
  const choose = (s) => ctx.run(async () => {
    const symbol2 = tradeSymbol(m2, s);
    await api("choose", { symbol: symbol2, market: m2 });
    close?.();
    go("\u4EA4\u6613", { symbol: symbol2, name: ctx.nav.name || "" });
  });
  return /* @__PURE__ */ import_react7.default.createElement("div", { className: "pairList" }, /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react7.default.createElement("b", null, "\u9009\u62E9\u4EA4\u6613\u5BF9"), close && /* @__PURE__ */ import_react7.default.createElement("button", { "aria-label": "\u6536\u8D77\u9009\u62E9\u5668", className: "icon", onClick: close }, /* @__PURE__ */ import_react7.default.createElement(X, { size: 16 }))), /* @__PURE__ */ import_react7.default.createElement(
    "form",
    {
      className: "row",
      onSubmit: (e2) => {
        e2.preventDefault();
        if (q2 && (!data || data.some((r2) => r2.symbol === q2))) void choose(q2);
      }
    },
    /* @__PURE__ */ import_react7.default.createElement(
      "input",
      {
        placeholder: "\u641C\u7D22\u4EA4\u6613\u5BF9\u3001\u5E01\u79CD",
        "aria-label": "\u641C\u7D22\u5B8C\u6574\u4EA4\u6613\u5BF9",
        value: q2,
        onChange: (e2) => {
          Q2(e2.target.value.toUpperCase().replace(/[\s/]/g, ""));
          T2("all");
          A2("any");
        }
      }
    )
  ), /* @__PURE__ */ import_react7.default.createElement(Options, { items: { fav: "\u81EA\u9009", recent: "\u6700\u8FD1", all: "\u5168\u90E8", hot: "\u70ED\u95E8" }, value: tab, onChange: T2 }), m2 !== "cm" && /* @__PURE__ */ import_react7.default.createElement(
    Options,
    {
      items: { any: "\u5168\u90E8\u8BA1\u4EF7", USDT: "USDT", USDC: "USDC", other: "\u5176\u4ED6" },
      value: asset,
      onChange: A2
    }
  ), /* @__PURE__ */ import_react7.default.createElement("small", null, tab === "hot" ? "\u6210\u4EA4\u989D\u524D 20" : "\u6309\u6210\u4EA4\u989D\u6392\u5E8F", " \xB7 \u6700\u65B0\u4EF7 / 24h"), /* @__PURE__ */ import_react7.default.createElement(Wait, { ready: data, error }, rows.slice(0, tab === "hot" ? 20 : n).map((r2) => /* @__PURE__ */ import_react7.default.createElement("div", { key: r2.symbol, className: "pairline" }, /* @__PURE__ */ import_react7.default.createElement(Favorite, { ctx, pair: r2.symbol }), /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => choose(r2.symbol) }, /* @__PURE__ */ import_react7.default.createElement("b", null, r2.symbol), /* @__PURE__ */ import_react7.default.createElement("span", null, fmt(r2.price)), /* @__PURE__ */ import_react7.default.createElement("span", { className: tone(r2.change) }, signed(r2.change))))), !rows.length && /* @__PURE__ */ import_react7.default.createElement("p", null, "\u5F53\u524D\u7B5B\u9009\u6CA1\u6709\u4EA4\u6613\u5BF9"), tab !== "hot" && rows.length > n && /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => N2(n + 80) }, "\u66F4\u591A\u4EA4\u6613\u5BF9")), error && q2 && /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => choose(q2) }, "\u624B\u52A8\u6838\u5BF9 ", q2));
}
function Book({ t, fill, snap }) {
  const [expanded, expand] = (0, import_react7.useState)(false);
  const bids = t?.bids.slice(0, expanded ? void 0 : 8) ?? [], asks = t?.asks.slice(0, expanded ? void 0 : 8) ?? [];
  const sum2 = (l2) => l2.reduce((x2, r2) => x2 + Number(r2[1]), 0);
  const total = sum2(bids) + sum2(asks), ratio = total ? sum2(bids) * 100 / total : 0;
  const max2 = Math.max(...bids.concat(asks).map((r2) => Number(r2[1])));
  const rows = (l2, side) => l2.map(([p2, v2]) => /* @__PURE__ */ import_react7.default.createElement("button", { className: "level " + side, key: p2, onClick: () => fill(p2) }, /* @__PURE__ */ import_react7.default.createElement("i", { style: { width: 100 * Number(v2) / max2 + "%" } }), /* @__PURE__ */ import_react7.default.createElement("span", null, fmt(p2)), /* @__PURE__ */ import_react7.default.createElement("span", null, +v2 < 1e3 ? fmt(v2) : compact(v2))));
  const left = t?.next ? Math.max(0, Math.floor((t.next - Date.now()) / 1e3)) : 0;
  return /* @__PURE__ */ import_react7.default.createElement("aside", { className: "depth21" }, snap?.venue !== "spot" && /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, /* @__PURE__ */ import_react7.default.createElement("small", null, "\u8D44\u91D1\u8D39\u7387 / \u5012\u8BA1\u65F6"), /* @__PURE__ */ import_react7.default.createElement("div", null, t?.rate != null && t.rate !== "" ? fmt(+t.rate * 100, 5) + "%" : "\u2014", " /", " ", left ? [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60].map((n) => String(n).padStart(2, "0")).join(":") : "\u2014")), /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react7.default.createElement("small", null, "\u4EF7\u683C", /* @__PURE__ */ import_react7.default.createElement("br", null), snap?.quote), /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6570\u91CF", /* @__PURE__ */ import_react7.default.createElement("br", null), snap?.unit)), t ? /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, rows(asks.reverse(), "neg"), /* @__PURE__ */ import_react7.default.createElement("div", { className: "mid21" }, /* @__PURE__ */ import_react7.default.createElement("strong", { className: tone(t.change) }, fmt(t.last)), t.mark != null && /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6807\u8BB0 ", fmt(t.mark))), rows(bids, "pos"), Math.max(t.bids.length, t.asks.length) > 8 && /* @__PURE__ */ import_react7.default.createElement("button", { type: "button", className: "sub", onClick: () => expand((v2) => !v2) }, expanded ? "\u6536\u8D77\u76D8\u53E3" : "\u5C55\u5F00\u5168\u90E8\u6863\u4F4D"), /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react7.default.createElement("span", { className: "pos" }, fmt(ratio, 1), "%"), /* @__PURE__ */ import_react7.default.createElement("span", { className: "neg" }, fmt(100 - ratio, 1), "%")), /* @__PURE__ */ import_react7.default.createElement("div", { className: "ratio" }, /* @__PURE__ */ import_react7.default.createElement("i", { style: { width: ratio + "%" } })), /* @__PURE__ */ import_react7.default.createElement("small", null, "\u4E70\u5356\u6DF1\u5EA6 \xB7 \u5404 ", Math.min(bids.length, asks.length), " \u6863")) : /* @__PURE__ */ import_react7.default.createElement("p", null, "\u7B49\u5F85\u6709\u6548\u76D8\u53E3"));
}
function inferSymbolQuote(sym, cm) {
  if (cm) return "USD";
  const base = String(sym || "").trim().toUpperCase().split("_")[0];
  return ["USDC", "USDT", "FDUSD", "BFUSD", "BTC", "ETH", "BNB"].find((q2) => base.endsWith(q2) && base.length > q2.length) || "USDT";
}
function compactAccountError(err) {
  if (!err) return "";
  if (/-1003|请求受限|限流保护冷却中|Too much request weight|Way too many requests/i.test(err)) {
    return "\u5E01\u5B89 MCP \u901A\u9053\u5F53\u524D\u8BF7\u6C42\u6743\u91CD\u53D7\u9650 (-1003)\uFF0C\u5B9E\u65F6\u76D8\u53E3\u6B63\u5E38\uFF0C\u8D26\u6237\u4F59\u989D\u7A0D\u540E\u81EA\u52A8\u6062\u590D";
  }
  return err;
}
function MobileTicket({
  ctx,
  tool,
  done,
  pick
}) {
  const { s, m: m2, status, rev, nav } = ctx, venue = venueFor(m2), spot = m2 === "spot", cm = m2 === "cm", test = testTools.includes(tool.name);
  const offline = !status.connected;
  const init = nav.intent === "reduce" && !test;
  const ref = ctx.trialInput;
  const prior = ref?.current;
  const restore = !offline && !spot && !init && !test && prior?.venue === venue && prior.symbol === s ? prior : void 0;
  const [pairs, P3] = (0, import_react7.useState)(false), [trialLev, setTrialLev] = (0, import_react7.useState)(5), [depth, B2] = (0, import_react7.useState)(true), [close, C2] = (0, import_react7.useState)(init), [side, S2] = (0, import_react7.useState)(init && nav.side === "LONG" ? "SELL" : "BUY"), [type, Y2] = (0, import_react7.useState)("LIMIT"), [price, F2] = (0, import_react7.useState)(), [tif, I2] = (0, import_react7.useState)("GTC"), [unit, U2] = (0, import_react7.useState)(
    restore?.unit ?? (spot ? "quote" : init ? "quantity" : "margin")
  ), [value, V2] = (0, import_react7.useState)(restore?.value ?? ""), [pct, R2] = (0, import_react7.useState)(0), [protect, H2] = (0, import_react7.useState)(false), [result, Z2] = (0, import_react7.useState)("");
  (0, import_react7.useEffect)(() => {
    if (ref) ref.current = offline && !spot && value ? { venue, symbol: s, unit, value } : void 0;
  }, [offline, venue, s, unit, value]);
  const state = useData(offline ? "publicRules" : "snapshot", { venue, market: m2, symbol: s }, spot ? 3e4 : 18e3, rev);
  const quotes = useData("tape", { market: m2, symbol: s }, 1e3, rev);
  const raw = state.data;
  const valid = (d2) => d2?.symbol === s && d2.venue === venue;
  const primary2 = valid(raw) && raw.account === status.account ? raw : void 0;
  const fallback = useData(
    !offline && !primary2 && (state.error || raw) ? "publicRules" : "",
    { venue, market: m2, symbol: s },
    spot ? 3e4 : 18e3,
    rev
  );
  const snap = primary2 ?? (valid(fallback.data) ? fallback.data : void 0);
  const trial = !spot && offline;
  const multiple = trial ? trialLev : Number.isSafeInteger(primary2?.leverage) && primary2.leverage >= 1 ? primary2.leverage : trialLev;
  const canSubmit = !offline && !tool.preview;
  const t = quotes.data?.symbol === s ? quotes.data : void 0;
  const ask = t?.asks?.[0]?.[0], bid = t?.bids?.[0]?.[0], best = side === "BUY" ? ask : bid;
  (0, import_react7.useEffect)(() => {
    if (best && +best > 0 && price === void 0) F2(new Decimal(best).toFixed());
  }, [best, price]);
  const { send, panel, busy } = useSubmit((d2) => {
    if (test) {
      Z2(d2.error || "\u5B98\u65B9\u6D4B\u8BD5\u5355 \xB7 " + d2.status);
      return;
    }
    done(d2.id);
  });
  const fill = (p2) => {
    if (!(+p2 > 0)) return;
    Z2("");
    F2(new Decimal(p2).toFixed());
    Y2("LIMIT");
    R2(0);
  };
  const reset = (u2) => {
    V2("");
    R2(0);
    U2(u2);
    Z2("");
  };
  const mode = (c2, buy) => {
    C2(c2);
    S2(buy ? "BUY" : "SELL");
    reset(spot ? buy ? "quote" : "quantity" : c2 ? "quantity" : "margin");
  };
  const market = type === "MARKET";
  const args = (dir) => ({
    symbol: s,
    type,
    ...market ? {} : { price, timeInForce: tif },
    ...spot ? { side: dir } : close ? exitParams(dir === "SELL" ? "LONG" : "SHORT", snap?.hedge) : { side: dir, positionSide: snap?.hedge ? dir === "BUY" ? "LONG" : "SHORT" : "BOTH" }
  });
  const basis = {
    ...snap,
    ...ask ? { ask } : {},
    ...bid ? { bid } : {},
    leverage: multiple
  };
  const realUnit = unit === "percent" ? "quantity" : unit;
  function proportional(dir, n) {
    try {
      return PositionSizer.inputFromPercent(basis, args(dir), realUnit, n);
    } catch {
      return void 0;
    }
  }
  const available = spot ? side === "BUY" ? snap?.freeQuote : snap?.freeBase : close ? snap?.closable?.[side === "SELL" ? "LONG" : "SHORT"] : snap?.freeMargin;
  const coin = spot ? side === "BUY" ? snap?.quote : snap?.base : close ? snap?.unit : snap?.marginAsset;
  const inferredQuote = inferSymbolQuote(s, cm);
  const quoteLabel = snap?.quote || inferredQuote;
  const unitLabel = snap?.unit || (cm ? "\u5F20" : "");
  const marginLabel = snap?.marginAsset || inferredQuote;
  const units2 = {
    ...!spot && !close ? { margin: "\u521D\u59CB\u4FDD\u8BC1\u91D1 \xB7 " + marginLabel } : {},
    quote: (spot ? side === "BUY" ? "\u652F\u4ED8\u91D1\u989D" : "\u9884\u8BA1\u83B7\u5F97" : cm ? "\u5408\u7EA6\u9762\u503C" : "\u4ED3\u4F4D\u91D1\u989D") + " \xB7 " + quoteLabel,
    quantity: (cm ? "\u5408\u7EA6\u5F20\u6570" : "\u6570\u91CF") + (unitLabel ? " \xB7 " + unitLabel : ""),
    ...close ? { percent: "\u53EF\u5E73\u6BD4\u4F8B \xB7 %" } : {}
  };
  const estimate = (dir, customValue = value, customPct = pct) => {
    const amount = unit === "percent" ? proportional(dir, +customValue) : customValue;
    try {
      if (!snap) {
        if (unit === "quantity" && +customValue > 0 && (market || price && +price > 0)) {
          const notional = !market && price ? new Decimal(price).mul(customValue).toFixed() : void 0;
          return {
            size: {
              quantity: customValue,
              amount: notional,
              target: notional,
              minimum: void 0,
              warning: void 0,
              initial: void 0
            },
            sizing: void 0
          };
        }
        throw Error("\u7B49\u5F85\u4EA4\u6613\u89C4\u5219\u4E0E\u884C\u60C5");
      }
      if (!amount || +amount <= 0) throw Error("\u8BF7\u6838\u5BF9\u53EF\u7528\u6570\u91CF");
      const sizing = {
        value: customPct ? String(customPct) : unit === "percent" ? customValue : amount,
        unit: customPct || unit === "percent" ? "percent" : realUnit,
        leverage: multiple,
        marginType: snap.marginType
      };
      const size3 = PositionSizer.convert(basis, args(dir), sizing);
      return { size: size3, sizing };
    } catch (e2) {
      return { error: msg(e2) };
    }
  };
  const { size: size2, error } = estimate(side);
  const marginAt = (leverage) => snap && (!market || t || snap.ask || snap.bid) ? PositionSizer.previewInitial({ ...basis, leverage }, args(side), { unit: realUnit, value }) : void 0;
  const canSlide = canSubmit && Number(proportional(side, 100)) > 0;
  const slide = (n) => {
    R2(n);
    V2(unit === "percent" ? String(n) : proportional(side, n) || "");
  };
  const action = (dir) => {
    if (!canSubmit || busy) return;
    let nextValue = value;
    let nextPct = pct;
    if (dir !== side && pct && unit !== "percent") {
      const converted = proportional(dir, pct);
      if (converted) nextValue = converted;
      else nextPct = 0;
      V2(nextValue);
      R2(nextPct);
    }
    S2(dir);
    Z2("");
    const { size: size3, sizing, error: estErr } = estimate(dir, nextValue, nextPct);
    if (!size3) {
      if (estErr) Z2(estErr);
      return;
    }
    const orderArgs = sizing ? args(dir) : { ...args(dir), quantity: size3.quantity };
    const get = async () => ({
      ...await api("draft", {
        name: tool.name,
        account: status.account,
        args: orderArgs,
        ...sizing ? { sizing: { ...sizing, expectedQty: size3.quantity } } : {}
      }),
      extra: status.extra
    });
    void send(get);
  };
  const dual = !spot && !test;
  const button = (dir, label, hint) => {
    const converted = dir !== side && pct && unit !== "percent" ? proportional(dir, pct) : void 0;
    const nextVal = dir !== side && pct && unit !== "percent" ? converted ?? value : value;
    const nextPct = dir !== side && pct && unit !== "percent" && !converted ? 0 : pct;
    const other = estimate(dir, nextVal, nextPct);
    const disabled = !canSubmit || busy || !nextVal || !other.size;
    return /* @__PURE__ */ import_react7.default.createElement(
      "button",
      {
        className: "order21 " + (dir === "BUY" ? "buy21" : "sell21"),
        disabled,
        key: dir,
        onClick: () => action(dir)
      },
      /* @__PURE__ */ import_react7.default.createElement("b", null, test ? "\u590D\u6838\u5B98\u65B9\u6D4B\u8BD5\u5355" : label),
      !test && hint && /* @__PURE__ */ import_react7.default.createElement("span", null, hint)
    );
  };
  return /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react7.default.createElement("div", { className: "pairTitle" }, /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => P3(!pairs), "aria-expanded": pairs }, s, !spot && /* @__PURE__ */ import_react7.default.createElement("small", null, !cm || s.endsWith("PERP") ? "\u6C38\u7EED" : "\u4EA4\u5272"), /* @__PURE__ */ import_react7.default.createElement(ChevronDown, { size: 15 })), /* @__PURE__ */ import_react7.default.createElement(Favorite, { ctx, pair: s })), /* @__PURE__ */ import_react7.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react7.default.createElement("span", { className: tone(t?.change) }, signed(t?.change)), /* @__PURE__ */ import_react7.default.createElement("button", { className: "icon", onClick: () => B2(!depth), "aria-label": "\u5C55\u5F00\u6216\u6536\u8D77\u76D8\u53E3" }, /* @__PURE__ */ import_react7.default.createElement(ChevronsUpDown, { size: 16 })))), pairs && /* @__PURE__ */ import_react7.default.createElement(
    PairList,
    {
      ctx: { ...ctx, nav: { ...ctx.nav, name: test ? tool.name : void 0 } },
      close: () => P3(false)
    }
  ), test && /* @__PURE__ */ import_react7.default.createElement("div", { className: "warn" }, "\u5B98\u65B9\u6D4B\u8BD5\u5355 \xB7 ", tool.name, " \xB7 \u4E0D\u8FDB\u5165\u64AE\u5408"), !t && /* @__PURE__ */ import_react7.default.createElement("small", null, compactAccountError(quotes.error) || "\u6B63\u5728\u8BFB\u53D6\u76D8\u53E3\u2026"), (primary2 || t) && /* @__PURE__ */ import_react7.default.createElement("small", null, primary2 && "\u8D26\u6237 " + new Date(primary2.ts).toLocaleTimeString(), t && (primary2 ? " \xB7 " : "") + "\u76D8\u53E3 " + new Date(t.ts).toLocaleTimeString(), quotes.error ? " \xB7 \u76D8\u53E3\u66F4\u65B0\u5931\u8D25\uFF0C\u663E\u793A\u4E0A\u6B21\u6570\u636E" : primary2?.staleAccountNotice ? " \xB7 " + primary2.staleAccountNotice : state.error && primary2 ? " \xB7 \u4F59\u989D\u66F4\u65B0\u53D7\u9650\uFF0C\u663E\u793A\u4E0A\u6B21\u6570\u636E" : ""), /* @__PURE__ */ import_react7.default.createElement("div", { className: "sheet21 " + (depth ? "" : "fold21") }, /* @__PURE__ */ import_react7.default.createElement("div", { className: "left21" }, offline && !spot ? /* @__PURE__ */ import_react7.default.createElement("div", { className: "options" }, /* @__PURE__ */ import_react7.default.createElement("button", { "aria-pressed": "true" }, "\u5F00\u4ED3"), /* @__PURE__ */ import_react7.default.createElement("button", { disabled: true, title: "\u8FDE\u63A5\u540E\u67E5\u770B\u53EF\u5E73\u4ED3\u4F4D" }, "\u5E73\u4ED3")) : /* @__PURE__ */ import_react7.default.createElement(
    Options,
    {
      value: spot ? side : close ? "close" : "open",
      items: spot ? { BUY: "\u4E70\u5165", SELL: "\u5356\u51FA" } : { open: "\u5F00\u4ED3", close: "\u5E73\u4ED3" },
      onChange: (x2) => mode(x2 === "close", x2 === "BUY" || x2 === "open")
    }
  ), !spot && /* @__PURE__ */ import_react7.default.createElement(
    ContractSettings,
    {
      key: [trial, multiple, snap?.marginType].join("/"),
      ctx,
      snap,
      trial,
      multiple,
      setTrial: setTrialLev,
      estimate: close ? void 0 : marginAt
    }
  ), !spot && !offline && !primary2?.leverage && /* @__PURE__ */ import_react7.default.createElement("small", null, compactAccountError(state.error) || "\u672A\u8BFB\u53D6\u5230\u8D26\u6237\u6760\u6746\uFF0C\u6682\u6309 " + multiple + "\xD7 \u6362\u7B97\uFF0C\u53EF\u70B9\u51FB\u4E0A\u65B9\u8C03\u6574\u5B9E\u76D8\u6760\u6746"), spot && !offline && !primary2 && state.error && /* @__PURE__ */ import_react7.default.createElement("small", null, compactAccountError(state.error)), dual && /* @__PURE__ */ import_react7.default.createElement(
    Options,
    {
      value: side,
      items: close ? { SELL: "\u5E73\u591A", BUY: "\u5E73\u7A7A" } : { BUY: "\u505A\u591A", SELL: "\u505A\u7A7A" },
      onChange: (dir) => {
        S2(dir);
        if (pct && unit !== "percent") {
          const converted = proportional(dir, pct);
          if (converted) V2(converted);
          else R2(0);
        }
      }
    }
  ), /* @__PURE__ */ import_react7.default.createElement(
    "select",
    {
      "aria-label": "\u59D4\u6258\u7C7B\u578B",
      value: type,
      onChange: (e2) => {
        Z2("");
        Y2(e2.target.value);
        R2(0);
      }
    },
    /* @__PURE__ */ import_react7.default.createElement("option", { value: "LIMIT" }, "\u9650\u4EF7\u5355"),
    /* @__PURE__ */ import_react7.default.createElement("option", { value: "MARKET" }, "\u5E02\u4EF7\u5355")
  ), !market ? /* @__PURE__ */ import_react7.default.createElement("div", { className: "price21" }, /* @__PURE__ */ import_react7.default.createElement("label", null, /* @__PURE__ */ import_react7.default.createElement("small", null, "\u4EF7\u683C ", snap?.quote), /* @__PURE__ */ import_react7.default.createElement(
    "input",
    {
      inputMode: "decimal",
      "aria-label": "\u59D4\u6258\u4EF7\u683C",
      value: price ?? "",
      onChange: (e2) => {
        F2(e2.target.value);
        Z2("");
        R2(0);
      }
    }
  )), /* @__PURE__ */ import_react7.default.createElement("button", { disabled: !best, onClick: () => fill(best) }, "\u6700\u4F18\u4EF7")) : /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6309\u5F53\u524D\u5BF9\u624B\u4EF7\u4F30\u7B97\uFF0C\u5B9E\u9645\u6210\u4EA4\u4EF7\u53EF\u80FD\u53D8\u5316\u3002"), /* @__PURE__ */ import_react7.default.createElement(
    Wait,
    {
      ready: snap || !offline,
      error: !snap && compactAccountError(fallback.error || state.error || (raw ? "\u8D26\u6237\u5FEB\u7167\u5DF2\u8FC7\u671F" : "")) || ""
    },
    /* @__PURE__ */ import_react7.default.createElement("label", { className: "amount21" }, /* @__PURE__ */ import_react7.default.createElement("select", { "aria-label": "\u4E0B\u5355\u5355\u4F4D", value: unit, onChange: (e2) => reset(e2.target.value) }, Object.entries(units2).map(([k2, v2]) => /* @__PURE__ */ import_react7.default.createElement("option", { key: k2, value: k2 }, v2))), /* @__PURE__ */ import_react7.default.createElement(
      "input",
      {
        "aria-label": "\u4E0B\u5355\u91D1\u989D\u6216\u6570\u91CF",
        inputMode: "decimal",
        placeholder: "0.00",
        value,
        onChange: (e2) => {
          V2(e2.target.value);
          R2(0);
          Z2("");
        }
      }
    )),
    !spot && !close && /* @__PURE__ */ import_react7.default.createElement(Principal, { snap, lev: multiple, calc: marginAt(multiple) }),
    !offline && /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, /* @__PURE__ */ import_react7.default.createElement("div", { className: "slider21" }, /* @__PURE__ */ import_react7.default.createElement(
      "input",
      {
        "aria-label": "\u4E0B\u5355\u6BD4\u4F8B",
        disabled: !canSlide,
        type: "range",
        min: "0",
        max: "100",
        step: "1",
        value: pct,
        onChange: (e2) => slide(+e2.target.value)
      }
    ), /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, [25, 50, 75, 100].map((n) => /* @__PURE__ */ import_react7.default.createElement("button", { key: n, disabled: !canSlide, "aria-pressed": pct === n, onClick: () => slide(n) }, n, "%")))), /* @__PURE__ */ import_react7.default.createElement("div", { className: "data21" }, /* @__PURE__ */ import_react7.default.createElement("span", null, close ? "\u53EF\u5E73" : "\u53EF\u7528"), /* @__PURE__ */ import_react7.default.createElement("b", null, fmt(available), " ", coin)), !canSlide && /* @__PURE__ */ import_react7.default.createElement("small", null, close ? "\u65E0\u53EF\u9760\u53EF\u5E73\u91CF" : spot ? "\u65E0\u53EF\u7528\u4F59\u989D\u6216\u4EF7\u683C" : "\u672A\u53D6\u5F97\u53EF\u9760\u53EF\u5F00\u91CF\uFF0C\u53EF\u624B\u586B\u91D1\u989D")),
    /* @__PURE__ */ import_react7.default.createElement("div", { className: "between" }, !test && !offline && /* @__PURE__ */ import_react7.default.createElement("button", { className: "sub", onClick: () => H2(!protect) }, "\u6B62\u76C8 / \u6B62\u635F \u25BE"), !market && /* @__PURE__ */ import_react7.default.createElement("select", { "aria-label": "\u6709\u6548\u65B9\u5F0F", value: tif, onChange: (e2) => I2(e2.target.value) }, ["GTC", "IOC", "FOK"].map((k2) => /* @__PURE__ */ import_react7.default.createElement("option", { key: k2 }, k2)))),
    protect && /* @__PURE__ */ import_react7.default.createElement("div", { className: "setting21" }, spot ? /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => pick("spot.orderListOtoco") }, "\u7EC4\u5408\u4E0B\u5355 OTOCO"), /* @__PURE__ */ import_react7.default.createElement("button", { onClick: () => pick("spot.orderListOco") }, "\u53CC\u5411\u4FDD\u62A4 OCO")) : /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, /* @__PURE__ */ import_react7.default.createElement("small", null, "\u4FDD\u62A4\u5355\u9700\u6709\u53EF\u5E73\u6301\u4ED3\uFF0C\u5355\u72EC\u786E\u8BA4\u3002\u8BF7\u5728\u6761\u4EF6\u5355\u4E2D\u6838\u5B9E\u72B6\u6001\u3002"), /* @__PURE__ */ import_react7.default.createElement(
      "button",
      {
        onClick: () => ctx.go("\u4EA4\u6613", {
          intent: "protect",
          side: (close ? side === "SELL" : side === "BUY") ? "LONG" : "SHORT"
        })
      },
      "\u8BBE\u7F6E\u72EC\u7ACB\u4FDD\u62A4\u5355"
    ))),
    /* @__PURE__ */ import_react7.default.createElement("div", { className: "calc21" }, cm && /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6BCF\u5F20\u9762\u503C ", snap?.contractSize, " USD"), size2 ? /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, [
      [spot ? "\u76EE\u6807\u91D1\u989D" : "\u76EE\u6807\u4ED3\u4F4D", size2.target, snap?.quote],
      [market ? "\u4F30\u8BA1\u91D1\u989D" : "\u5B9E\u9645\u59D4\u6258", size2.amount, snap?.quote],
      ["\u9884\u8BA1\u6570\u91CF", size2.quantity, snap?.unit]
    ].map(([k2, x2, u2]) => /* @__PURE__ */ import_react7.default.createElement("div", { className: "data21", key: k2 }, /* @__PURE__ */ import_react7.default.createElement("span", null, k2), /* @__PURE__ */ import_react7.default.createElement("b", null, fmt(x2, 12), " ", u2))), size2.minimum && /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6700\u4F4E\u9700 ", size2.minimum, " \xB7 \u672A\u542B\u624B\u7EED\u8D39"), size2.warning && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, size2.warning), !spot && !close && snap?.freeMargin == null && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u672A\u83B7\u53D6\u5230\u53EF\u7528\u4FDD\u8BC1\u91D1"), !spot && !close && size2.initial != null && +size2.initial > +snap?.freeMargin && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u9884\u8BA1\u4FDD\u8BC1\u91D1\u4E0D\u8DB3"), !spot && close && Number(size2.quantity) > +available && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u8D85\u8FC7\u53EF\u5E73\u6570\u91CF ", available), !spot && !close && Number(size2.quantity) > +snap?.maxOpen?.[side === "BUY" ? "LONG" : "SHORT"] && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u6700\u5927\u53EF\u5F00 ", snap?.maxOpen?.[side === "BUY" ? "LONG" : "SHORT"]), spot && Number(side === "BUY" ? size2.amount : size2.quantity) > +available && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u9884\u8BA1\u53EF\u7528\u4F59\u989D\u4E0D\u8DB3")) : value && error ? /* @__PURE__ */ import_react7.default.createElement("small", { className: "neg" }, error) : /* @__PURE__ */ import_react7.default.createElement("small", null, "\u6700\u5C0F\u6570\u91CF ", fmt(snap?.minQty), " ", snap?.unit, snap?.minNotional && !close ? " \xB7 \u6700\u4F4E " + fmt(snap.minNotional) + " " + snap.quote : "")),
    !spot && !close && !snap?.hedge && (snap?.held?.LONG || snap?.held?.SHORT) && /* @__PURE__ */ import_react7.default.createElement("small", { className: "warn" }, "\u5355\u5411\u6301\u4ED3 \xB7 \u53CD\u5411\u59D4\u6258\u53EF\u80FD\u51CF\u4ED3\u3001\u5E73\u4ED3\u6216\u53CD\u5411\u5F00\u4ED3\u3002"),
    offline ? /* @__PURE__ */ import_react7.default.createElement("button", { className: "accent", onClick: () => ctx.go("\u8BBE\u7F6E") }, "\u8FDE\u63A5\u8D26\u6237\u540E\u4EA4\u6613") : dual ? /* @__PURE__ */ import_react7.default.createElement(import_react7.default.Fragment, null, button(close ? "SELL" : "BUY", close ? "\u5E73\u591A" : "\u5F00\u591A", close ? "\u5356\u51FA" : "\u770B\u6DA8"), button(close ? "BUY" : "SELL", close ? "\u5E73\u7A7A" : "\u5F00\u7A7A", close ? "\u4E70\u5165" : "\u770B\u8DCC")) : button(side, side === "BUY" ? "\u4E70\u5165" : "\u5356\u51FA", s),
    result && /* @__PURE__ */ import_react7.default.createElement("small", { role: "status" }, result),
    panel
  )), depth && /* @__PURE__ */ import_react7.default.createElement(Book, { t, snap, fill })));
}

// src/client/HookList.tsx
var import_react8 = __toESM(require("react"), 1);

// src/client/hookSummary.ts
var units = { m: "\u5206\u949F", h: "\u5C0F\u65F6", d: "\u5929", w: "\u5468" };
var comparisons = {
  gt: "\u9AD8\u4E8E",
  gte: "\u4E0D\u4F4E\u4E8E",
  lt: "\u4F4E\u4E8E",
  lte: "\u4E0D\u9AD8\u4E8E",
  eq: "\u7B49\u4E8E",
  cross_above: "\u5411\u4E0A\u7A81\u7834",
  cross_below: "\u5411\u4E0B\u8DCC\u7834"
};
var priceOps = {
  above: "gte",
  below: "lte",
  lte: "lte",
  cross_above: "cross_above",
  cross_below: "cross_below"
};
var fields = {
  close: "\u6536\u76D8\u4EF7",
  lastPrice: "\u6700\u65B0\u4EF7",
  markPrice: "\u6807\u8BB0\u4EF7",
  volumeRatio: "\u91CF\u6BD4",
  macdHist: "MACD \u67F1"
};
var orderEvents = {
  filled: "\u5168\u90E8\u6210\u4EA4",
  partially_filled: "\u90E8\u5206\u6210\u4EA4",
  canceled: "\u64A4\u9500\u6216\u8FC7\u671F",
  any: "\u4EFB\u610F\u72B6\u6001\u53D8\u5316"
};
var number = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 15 });
var numeric = (x2) => (typeof x2 === "number" || typeof x2 === "string" && x2.trim() !== "") && Number.isFinite(Number(x2));
var only = (x2, keys) => Object.keys(x2).every((k2) => keys.includes(k2));
function macdFlip(x2) {
  const steps = x2.sequence;
  if (!Array.isArray(steps) || steps.length !== 2 || !only(x2, ["interval", "higher", "model", "side", "all", "sequence"]))
    return false;
  if (x2.all && (!Array.isArray(x2.all) || x2.all.length !== 1 || x2.all[0]?.key !== "macd" || !only(x2.all[0], ["key"])))
    return false;
  return steps.every(
    (step, i) => step?.key === "macd" && only(step, ["key", "opposite", "within", "withinBars"]) && (step.withinBars ?? step.within) === 1 && Boolean(step.opposite) === (i === 0)
  );
}
function hookSummary(h2) {
  const s = h2.spec;
  const span = h2.interval.replace(/^(\d+)([mhdw])$/, (_2, n, unit) => n + " " + units[unit]);
  const cadence = h2.onBarClose ? span + "\u6536\u76D8\u68C0\u67E5" : "\u76D8\u4E2D\u68C0\u67E5";
  const fallback = { title: "\u81EA\u5B9A\u4E49\u7EC4\u5408\u6761\u4EF6", detail: cadence + "\uFF0C\u5C55\u5F00\u67E5\u770B\u539F\u59CB\u6761\u4EF6" };
  if (!s || typeof s !== "object") return fallback;
  if (h2.kind === "order") {
    const events = Array.isArray(s.events) ? s.events : Array.isArray(s.on) ? s.on : [s.event || "filled"];
    const labels2 = events.map((k2) => {
      const key = String(k2).toLowerCase();
      return Object.hasOwn(orderEvents, key) ? orderEvents[key] : void 0;
    });
    return {
      title: "\u76D1\u542C\u8BA2\u5355\u4E8B\u4EF6",
      detail: labels2.length && labels2.every(Boolean) ? labels2.join("\u3001") : "\u5C55\u5F00\u67E5\u770B\u4E8B\u4EF6\u6761\u4EF6"
    };
  }
  if (h2.kind === "price") {
    const field = s.useLastPrice ? "\u6700\u65B0\u4EF7" : "\u6807\u8BB0\u4EF7";
    const rule = s.rule || "above";
    if (["leave_zone", "enter_zone", "between"].includes(rule)) {
      const lo = s.min ?? s.low, hi2 = s.max ?? s.high;
      if (!numeric(lo) || !numeric(hi2)) return fallback;
      const min2 = number.format(lo), max2 = number.format(hi2);
      return rule === "leave_zone" ? { title: "\u4EF7\u683C\u79BB\u5F00\u6307\u5B9A\u533A\u95F4", detail: field + "\u4F4E\u4E8E " + min2 + " \u6216\u9AD8\u4E8E " + max2 } : { title: "\u4EF7\u683C\u8FDB\u5165\u6307\u5B9A\u533A\u95F4", detail: field + "\u5728 " + min2 + " \u81F3 " + max2 + " \u4E4B\u95F4" };
    }
    const value = s.threshold ?? s.price ?? s.value;
    const op = comparisons[priceOps[rule]];
    return op && numeric(value) ? { title: "\u4EF7\u683C\u63D0\u9192", detail: field + op + " " + number.format(value) } : fallback;
  }
  const rawExprSpec = s.episode !== void 0 ? Object.fromEntries(Object.entries(s).filter(([k2]) => k2 !== "episode")) : s;
  const x2 = rawExprSpec.expr ?? rawExprSpec.condition ?? rawExprSpec;
  if (!x2 || typeof x2 !== "object" || Array.isArray(x2)) return fallback;
  if (macdFlip(x2)) {
    const direction = x2.side === "long" ? "\u7531\u8D1F\u8F6C\u6B63" : x2.side === "short" ? "\u7531\u6B63\u8F6C\u8D1F" : "\u6B63\u8D1F\u5207\u6362";
    return { title: "MACD \u52A8\u80FD\u7FFB\u5411", detail: cadence + " \xB7 MACD \u67F1" + direction };
  }
  if (!only(x2, ["left", "field", "key", "op", "value", "right"])) return fallback;
  if (["left", "field", "key"].filter((k2) => k2 in x2).length !== 1 || "right" in x2 && "value" in x2)
    return fallback;
  const left = x2.left ?? x2.field ?? x2.key, right = x2.right ?? x2.value;
  if (typeof left !== "string" || !Object.hasOwn(fields, left) || !Object.hasOwn(comparisons, x2.op) || typeof right !== "number" || !Number.isFinite(right))
    return fallback;
  if (h2.onBarClose && left === "close" && x2.op === "gt" && right === 0)
    return { title: "\u5168\u5C40\u884C\u60C5\u590D\u67E5", detail: "\u6BCF " + span + "\u6536\u76D8\u68C0\u67E5" };
  return {
    title: left === "close" ? "K \u7EBF\u4EF7\u683C\u63D0\u9192" : "\u6307\u6807\u63D0\u9192",
    detail: (h2.onBarClose ? span : "\u76D8\u4E2D") + fields[left] + comparisons[x2.op] + " " + number.format(right)
  };
}
function hookLifetime(h2, now) {
  if (h2.status === "triggered" || h2.status === "expired") return "";
  if (!h2.expiresAt) return "\u957F\u671F\u6709\u6548";
  const seconds = Math.ceil((h2.expiresAt - now) / 1e3);
  if (seconds <= 0) return "\u6709\u6548\u671F\u5DF2\u8FC7";
  if (seconds < 60) return "\u5269\u4F59 " + seconds + " \u79D2";
  if (seconds < 3600) return "\u5269\u4F59 " + Math.ceil(seconds / 60) + " \u5206\u949F";
  return "\u5269\u4F59 " + Math.floor(seconds / 3600) + " \u5C0F\u65F6 " + Math.floor(seconds % 3600 / 60) + " \u5206\u949F";
}

// src/client/HookList.tsx
var labels = { active: "\u76D1\u63A7\u4E2D", paused: "\u5DF2\u6682\u505C", triggered: "\u5DF2\u89E6\u53D1", expired: "\u5DF2\u8FC7\u671F", removed: "\u5DF2\u79FB\u9664" };
function HookCard({ h: h2, run, stale, manual }) {
  const [expanded, setExpanded] = (0, import_react8.useState)(false);
  const { title, detail } = hookSummary(h2);
  const active = h2.status === "active";
  const life = hookLifetime(h2, Date.now());
  const label = manual && active ? "\u624B\u52A8\u6A21\u5F0F" : labels[h2.status];
  const action = (name) => run(() => api("hook_manage", { action: name, id: h2.id }));
  return /* @__PURE__ */ import_react8.default.createElement("article", { className: "hookCard", "aria-label": h2.symbol + " " + title }, /* @__PURE__ */ import_react8.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react8.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react8.default.createElement("b", null, h2.symbol), /* @__PURE__ */ import_react8.default.createElement("span", { className: "hookKind" }, h2.kind === "order" ? "\u8BA2\u5355" : h2.kind === "price" ? "\u4EF7\u683C" : h2.interval), /* @__PURE__ */ import_react8.default.createElement("span", { className: "hookKind" }, h2.planId ? "\u7BA1\u5355" : "\u4E3B\u54E8")), /* @__PURE__ */ import_react8.default.createElement("span", { className: "hookBadge", "data-status": active && manual ? "paused" : h2.status }, label)), /* @__PURE__ */ import_react8.default.createElement("div", { className: "hookRule" }, /* @__PURE__ */ import_react8.default.createElement("strong", null, title), /* @__PURE__ */ import_react8.default.createElement("div", null, detail)), /* @__PURE__ */ import_react8.default.createElement("div", { className: "hookMeta" }, /* @__PURE__ */ import_react8.default.createElement("span", null, /* @__PURE__ */ import_react8.default.createElement(Clock3, { size: 13, "aria-hidden": true }), h2.once ? "\u5355\u6B21\u89E6\u53D1" : "\u6301\u7EED\u76D1\u63A7"), life && /* @__PURE__ */ import_react8.default.createElement("span", null, life), /* @__PURE__ */ import_react8.default.createElement("span", null, "\u5DF2\u89E6\u53D1 ", h2.triggerCount, " \u6B21")), h2.lastTriggeredAt > 0 && /* @__PURE__ */ import_react8.default.createElement("div", { className: "hookLast" }, "\u6700\u8FD1\u89E6\u53D1 ", time(h2.lastTriggeredAt, true)), /* @__PURE__ */ import_react8.default.createElement("div", { className: "between hookActions" }, /* @__PURE__ */ import_react8.default.createElement("button", { "aria-expanded": expanded, onClick: () => setExpanded(!expanded) }, "\u8BE6\u7EC6\u4FE1\u606F ", /* @__PURE__ */ import_react8.default.createElement(ChevronDown, { size: 14, "aria-hidden": true })), /* @__PURE__ */ import_react8.default.createElement("div", { className: "row" }, active && /* @__PURE__ */ import_react8.default.createElement("button", { disabled: stale, onClick: () => action("pause") }, /* @__PURE__ */ import_react8.default.createElement(Pause, { size: 13 }), "\u6682\u505C"), h2.status === "paused" && /* @__PURE__ */ import_react8.default.createElement("button", { disabled: stale, onClick: () => action("resume") }, /* @__PURE__ */ import_react8.default.createElement(Play, { size: 13 }), "\u6062\u590D"), /* @__PURE__ */ import_react8.default.createElement("button", { disabled: stale, onClick: () => action("remove") }, /* @__PURE__ */ import_react8.default.createElement(Trash2, { size: 13 }), "\u79FB\u9664"))), expanded && /* @__PURE__ */ import_react8.default.createElement("div", { className: "hookDetail" }, /* @__PURE__ */ import_react8.default.createElement("b", null, "\u5524\u9192\u63D0\u793A\u8BCD"), /* @__PURE__ */ import_react8.default.createElement("div", null, h2.prompt || "\u2014"), /* @__PURE__ */ import_react8.default.createElement("b", null, "\u539F\u59CB\u6761\u4EF6 \xB7 ", h2.kind.toUpperCase()), /* @__PURE__ */ import_react8.default.createElement("pre", null, JSON.stringify(h2.spec, null, 2)), /* @__PURE__ */ import_react8.default.createElement("b", null, "\u6700\u8FD1\u6C42\u503C"), /* @__PURE__ */ import_react8.default.createElement("div", null, h2.lastEvalDetail || "\u6682\u65E0\u8BB0\u5F55"), /* @__PURE__ */ import_react8.default.createElement("dl", null, /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u521B\u5EFA\u65F6\u95F4"), /* @__PURE__ */ import_react8.default.createElement("dd", null, time(h2.createdAt, true)), /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u5230\u671F\u65F6\u95F4"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.expiresAt ? time(h2.expiresAt, true) : "\u672A\u8BBE\u7F6E"), /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u4F18\u5148\u7EA7"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.priority), /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u51B7\u5374\u65F6\u95F4"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.cooldownSec, " \u79D2"), /* @__PURE__ */ import_react8.default.createElement("dt", null, "Hook ID"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.id), h2.planId && /* @__PURE__ */ import_react8.default.createElement(import_react8.default.Fragment, null, /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u7ED1\u5B9A\u8BA1\u5212"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.planId)), /* @__PURE__ */ import_react8.default.createElement("dt", null, "\u6240\u5C5E\u4F1A\u8BDD"), /* @__PURE__ */ import_react8.default.createElement("dd", null, h2.sessionId || "\u672A\u7ED1\u5B9A"))));
}
function HookList({ hooks, historyCount, ...props }) {
  if (!hooks) return /* @__PURE__ */ import_react8.default.createElement("small", null, "\u6B63\u5728\u8BFB\u53D6\u76EF\u76D8\u76D1\u63A7\u2026");
  const active = hooks.filter((h2) => h2.status === "active");
  const paused = hooks.filter((h2) => h2.status === "paused");
  const history = hooks.filter((h2) => h2.status === "triggered" || h2.status === "expired");
  const total = historyCount ?? history.length;
  const card = (h2) => /* @__PURE__ */ import_react8.default.createElement(HookCard, { key: h2.id, h: h2, ...props });
  return /* @__PURE__ */ import_react8.default.createElement("section", { className: "hookList", "aria-label": "AI \u76EF\u76D8\u76D1\u63A7" }, /* @__PURE__ */ import_react8.default.createElement("div", { className: "between hookHeading" }, /* @__PURE__ */ import_react8.default.createElement("b", { className: "row" }, /* @__PURE__ */ import_react8.default.createElement(Radar, { size: 17, "aria-hidden": true }), "AI \u76EF\u76D8\u76D1\u63A7"), /* @__PURE__ */ import_react8.default.createElement("span", null, props.manual ? "\u624B\u52A8\u6A21\u5F0F" : active.length + " \u4E2A\u8FD0\u884C\u4E2D")), props.stale && /* @__PURE__ */ import_react8.default.createElement("div", { className: "warn", role: "alert" }, "\u5237\u65B0\u5931\u8D25\uFF0C\u4EE5\u4E0B\u4E3A\u4E0A\u6B21\u7684\u76D1\u63A7\u8BB0\u5F55\uFF0C\u72B6\u6001\u53EF\u80FD\u5DF2\u8FC7\u671F\u3002"), active.length ? active.map(card) : /* @__PURE__ */ import_react8.default.createElement("small", { className: "quiet" }, "\u6682\u65E0\u8FD0\u884C\u4E2D\u7684\u76D1\u63A7"), /* @__PURE__ */ import_react8.default.createElement("div", { className: "hookGroups" }, /* @__PURE__ */ import_react8.default.createElement("details", null, /* @__PURE__ */ import_react8.default.createElement("summary", null, /* @__PURE__ */ import_react8.default.createElement(Pause, { size: 14, "aria-hidden": true }), "\u5DF2\u6682\u505C", /* @__PURE__ */ import_react8.default.createElement("span", null, paused.length), /* @__PURE__ */ import_react8.default.createElement(ChevronDown, { size: 15 })), paused.length ? paused.map(card) : /* @__PURE__ */ import_react8.default.createElement("small", null, "\u6682\u65E0\u6682\u505C\u8BB0\u5F55")), /* @__PURE__ */ import_react8.default.createElement("details", null, /* @__PURE__ */ import_react8.default.createElement("summary", null, /* @__PURE__ */ import_react8.default.createElement(History, { size: 15, "aria-hidden": true }), "\u5386\u53F2\u8BB0\u5F55", /* @__PURE__ */ import_react8.default.createElement("span", null, total), /* @__PURE__ */ import_react8.default.createElement(ChevronDown, { size: 15 })), total > history.length && /* @__PURE__ */ import_react8.default.createElement("small", null, "\u663E\u793A\u6700\u8FD1 ", history.length, " \u6761\uFF0C\u5171 ", total, " \u6761"), history.length ? history.map(card) : /* @__PURE__ */ import_react8.default.createElement("small", null, "\u6682\u65E0\u5DF2\u89E6\u53D1\u6216\u8FC7\u671F\u8BB0\u5F55"))));
}

// src/client/research.tsx
var import_react10 = __toESM(require("react"), 1);

// src/client/quotes.tsx
var import_react9 = __toESM(require("react"), 1);

// node_modules/fancy-canvas/size.mjs
function size(_a) {
  var width = _a.width, height = _a.height;
  if (width < 0) {
    throw new Error("Negative width is not allowed for Size");
  }
  if (height < 0) {
    throw new Error("Negative height is not allowed for Size");
  }
  return {
    width,
    height
  };
}
function equalSizes(first, second) {
  return first.width === second.width && first.height === second.height;
}

// node_modules/fancy-canvas/device-pixel-ratio.mjs
var Observable = (
  /** @class */
  (function() {
    function Observable2(win) {
      var _this = this;
      this._resolutionListener = function() {
        return _this._onResolutionChanged();
      };
      this._resolutionMediaQueryList = null;
      this._observers = [];
      this._window = win;
      this._installResolutionListener();
    }
    Observable2.prototype.dispose = function() {
      this._uninstallResolutionListener();
      this._window = null;
    };
    Object.defineProperty(Observable2.prototype, "value", {
      get: function() {
        return this._window.devicePixelRatio;
      },
      enumerable: false,
      configurable: true
    });
    Observable2.prototype.subscribe = function(next) {
      var _this = this;
      var observer = { next };
      this._observers.push(observer);
      return {
        unsubscribe: function() {
          _this._observers = _this._observers.filter(function(o2) {
            return o2 !== observer;
          });
        }
      };
    };
    Observable2.prototype._installResolutionListener = function() {
      if (this._resolutionMediaQueryList !== null) {
        throw new Error("Resolution listener is already installed");
      }
      var dppx = this._window.devicePixelRatio;
      this._resolutionMediaQueryList = this._window.matchMedia("all and (resolution: ".concat(dppx, "dppx)"));
      this._resolutionMediaQueryList.addListener(this._resolutionListener);
    };
    Observable2.prototype._uninstallResolutionListener = function() {
      if (this._resolutionMediaQueryList !== null) {
        this._resolutionMediaQueryList.removeListener(this._resolutionListener);
        this._resolutionMediaQueryList = null;
      }
    };
    Observable2.prototype._reinstallResolutionListener = function() {
      this._uninstallResolutionListener();
      this._installResolutionListener();
    };
    Observable2.prototype._onResolutionChanged = function() {
      var _this = this;
      this._observers.forEach(function(observer) {
        return observer.next(_this._window.devicePixelRatio);
      });
      this._reinstallResolutionListener();
    };
    return Observable2;
  })()
);
function createObservable(win) {
  return new Observable(win);
}

// node_modules/fancy-canvas/canvas-element-bitmap-size.mjs
var DevicePixelContentBoxBinding = (
  /** @class */
  (function() {
    function DevicePixelContentBoxBinding2(canvasElement, transformBitmapSize, options2) {
      var _a;
      this._canvasElement = null;
      this._bitmapSizeChangedListeners = [];
      this._suggestedBitmapSize = null;
      this._suggestedBitmapSizeChangedListeners = [];
      this._devicePixelRatioObservable = null;
      this._canvasElementResizeObserver = null;
      this._canvasElement = canvasElement;
      this._canvasElementClientSize = size({
        width: this._canvasElement.clientWidth,
        height: this._canvasElement.clientHeight
      });
      this._transformBitmapSize = transformBitmapSize !== null && transformBitmapSize !== void 0 ? transformBitmapSize : (function(size2) {
        return size2;
      });
      this._allowResizeObserver = (_a = options2 === null || options2 === void 0 ? void 0 : options2.allowResizeObserver) !== null && _a !== void 0 ? _a : true;
      this._chooseAndInitObserver();
    }
    DevicePixelContentBoxBinding2.prototype.dispose = function() {
      var _a, _b;
      if (this._canvasElement === null) {
        throw new Error("Object is disposed");
      }
      (_a = this._canvasElementResizeObserver) === null || _a === void 0 ? void 0 : _a.disconnect();
      this._canvasElementResizeObserver = null;
      (_b = this._devicePixelRatioObservable) === null || _b === void 0 ? void 0 : _b.dispose();
      this._devicePixelRatioObservable = null;
      this._suggestedBitmapSizeChangedListeners.length = 0;
      this._bitmapSizeChangedListeners.length = 0;
      this._canvasElement = null;
    };
    Object.defineProperty(DevicePixelContentBoxBinding2.prototype, "canvasElement", {
      get: function() {
        if (this._canvasElement === null) {
          throw new Error("Object is disposed");
        }
        return this._canvasElement;
      },
      enumerable: false,
      configurable: true
    });
    Object.defineProperty(DevicePixelContentBoxBinding2.prototype, "canvasElementClientSize", {
      get: function() {
        return this._canvasElementClientSize;
      },
      enumerable: false,
      configurable: true
    });
    Object.defineProperty(DevicePixelContentBoxBinding2.prototype, "bitmapSize", {
      get: function() {
        return size({
          width: this.canvasElement.width,
          height: this.canvasElement.height
        });
      },
      enumerable: false,
      configurable: true
    });
    DevicePixelContentBoxBinding2.prototype.resizeCanvasElement = function(clientSize) {
      this._canvasElementClientSize = size(clientSize);
      this.canvasElement.style.width = "".concat(this._canvasElementClientSize.width, "px");
      this.canvasElement.style.height = "".concat(this._canvasElementClientSize.height, "px");
      this._invalidateBitmapSize();
    };
    DevicePixelContentBoxBinding2.prototype.subscribeBitmapSizeChanged = function(listener) {
      this._bitmapSizeChangedListeners.push(listener);
    };
    DevicePixelContentBoxBinding2.prototype.unsubscribeBitmapSizeChanged = function(listener) {
      this._bitmapSizeChangedListeners = this._bitmapSizeChangedListeners.filter(function(l2) {
        return l2 !== listener;
      });
    };
    Object.defineProperty(DevicePixelContentBoxBinding2.prototype, "suggestedBitmapSize", {
      get: function() {
        return this._suggestedBitmapSize;
      },
      enumerable: false,
      configurable: true
    });
    DevicePixelContentBoxBinding2.prototype.subscribeSuggestedBitmapSizeChanged = function(listener) {
      this._suggestedBitmapSizeChangedListeners.push(listener);
    };
    DevicePixelContentBoxBinding2.prototype.unsubscribeSuggestedBitmapSizeChanged = function(listener) {
      this._suggestedBitmapSizeChangedListeners = this._suggestedBitmapSizeChangedListeners.filter(function(l2) {
        return l2 !== listener;
      });
    };
    DevicePixelContentBoxBinding2.prototype.applySuggestedBitmapSize = function() {
      if (this._suggestedBitmapSize === null) {
        return;
      }
      var oldSuggestedSize = this._suggestedBitmapSize;
      this._suggestedBitmapSize = null;
      this._resizeBitmap(oldSuggestedSize);
      this._emitSuggestedBitmapSizeChanged(oldSuggestedSize, this._suggestedBitmapSize);
    };
    DevicePixelContentBoxBinding2.prototype._resizeBitmap = function(newSize) {
      var oldSize = this.bitmapSize;
      if (equalSizes(oldSize, newSize)) {
        return;
      }
      this.canvasElement.width = newSize.width;
      this.canvasElement.height = newSize.height;
      this._emitBitmapSizeChanged(oldSize, newSize);
    };
    DevicePixelContentBoxBinding2.prototype._emitBitmapSizeChanged = function(oldSize, newSize) {
      var _this = this;
      this._bitmapSizeChangedListeners.forEach(function(listener) {
        return listener.call(_this, oldSize, newSize);
      });
    };
    DevicePixelContentBoxBinding2.prototype._suggestNewBitmapSize = function(newSize) {
      var oldSuggestedSize = this._suggestedBitmapSize;
      var finalNewSize = size(this._transformBitmapSize(newSize, this._canvasElementClientSize));
      var newSuggestedSize = equalSizes(this.bitmapSize, finalNewSize) ? null : finalNewSize;
      if (oldSuggestedSize === null && newSuggestedSize === null) {
        return;
      }
      if (oldSuggestedSize !== null && newSuggestedSize !== null && equalSizes(oldSuggestedSize, newSuggestedSize)) {
        return;
      }
      this._suggestedBitmapSize = newSuggestedSize;
      this._emitSuggestedBitmapSizeChanged(oldSuggestedSize, newSuggestedSize);
    };
    DevicePixelContentBoxBinding2.prototype._emitSuggestedBitmapSizeChanged = function(oldSize, newSize) {
      var _this = this;
      this._suggestedBitmapSizeChangedListeners.forEach(function(listener) {
        return listener.call(_this, oldSize, newSize);
      });
    };
    DevicePixelContentBoxBinding2.prototype._chooseAndInitObserver = function() {
      var _this = this;
      if (!this._allowResizeObserver) {
        this._initDevicePixelRatioObservable();
        return;
      }
      isDevicePixelContentBoxSupported().then(function(isSupported) {
        return isSupported ? _this._initResizeObserver() : _this._initDevicePixelRatioObservable();
      });
    };
    DevicePixelContentBoxBinding2.prototype._initDevicePixelRatioObservable = function() {
      var _this = this;
      if (this._canvasElement === null) {
        return;
      }
      var win = canvasElementWindow(this._canvasElement);
      if (win === null) {
        throw new Error("No window is associated with the canvas");
      }
      this._devicePixelRatioObservable = createObservable(win);
      this._devicePixelRatioObservable.subscribe(function() {
        return _this._invalidateBitmapSize();
      });
      this._invalidateBitmapSize();
    };
    DevicePixelContentBoxBinding2.prototype._invalidateBitmapSize = function() {
      var _a, _b;
      if (this._canvasElement === null) {
        return;
      }
      var win = canvasElementWindow(this._canvasElement);
      if (win === null) {
        return;
      }
      var ratio = (_b = (_a = this._devicePixelRatioObservable) === null || _a === void 0 ? void 0 : _a.value) !== null && _b !== void 0 ? _b : win.devicePixelRatio;
      var canvasRects = this._canvasElement.getClientRects();
      var newSize = (
        // eslint-disable-next-line no-negated-condition
        canvasRects[0] !== void 0 ? predictedBitmapSize(canvasRects[0], ratio) : size({
          width: this._canvasElementClientSize.width * ratio,
          height: this._canvasElementClientSize.height * ratio
        })
      );
      this._suggestNewBitmapSize(newSize);
    };
    DevicePixelContentBoxBinding2.prototype._initResizeObserver = function() {
      var _this = this;
      if (this._canvasElement === null) {
        return;
      }
      this._canvasElementResizeObserver = new ResizeObserver(function(entries) {
        var entry = entries.find(function(entry2) {
          return entry2.target === _this._canvasElement;
        });
        if (!entry || !entry.devicePixelContentBoxSize || !entry.devicePixelContentBoxSize[0]) {
          return;
        }
        var entrySize = entry.devicePixelContentBoxSize[0];
        var newSize = size({
          width: entrySize.inlineSize,
          height: entrySize.blockSize
        });
        _this._suggestNewBitmapSize(newSize);
      });
      this._canvasElementResizeObserver.observe(this._canvasElement, { box: "device-pixel-content-box" });
    };
    return DevicePixelContentBoxBinding2;
  })()
);
function bindTo(canvasElement, target) {
  if (target.type === "device-pixel-content-box") {
    return new DevicePixelContentBoxBinding(canvasElement, target.transform, target.options);
  }
  throw new Error("Unsupported binding target");
}
function canvasElementWindow(canvasElement) {
  return canvasElement.ownerDocument.defaultView;
}
function isDevicePixelContentBoxSupported() {
  return new Promise(function(resolve) {
    var ro = new ResizeObserver(function(entries) {
      resolve(entries.every(function(entry) {
        return "devicePixelContentBoxSize" in entry;
      }));
      ro.disconnect();
    });
    ro.observe(document.body, { box: "device-pixel-content-box" });
  }).catch(function() {
    return false;
  });
}
function predictedBitmapSize(canvasRect, ratio) {
  return size({
    width: Math.round(canvasRect.left * ratio + canvasRect.width * ratio) - Math.round(canvasRect.left * ratio),
    height: Math.round(canvasRect.top * ratio + canvasRect.height * ratio) - Math.round(canvasRect.top * ratio)
  });
}

// node_modules/fancy-canvas/canvas-rendering-target.mjs
var CanvasRenderingTarget2D = (
  /** @class */
  (function() {
    function CanvasRenderingTarget2D2(context, mediaSize, bitmapSize) {
      if (mediaSize.width === 0 || mediaSize.height === 0) {
        throw new TypeError("Rendering target could only be created on a media with positive width and height");
      }
      this._mediaSize = mediaSize;
      if (bitmapSize.width === 0 || bitmapSize.height === 0) {
        throw new TypeError("Rendering target could only be created using a bitmap with positive integer width and height");
      }
      this._bitmapSize = bitmapSize;
      this._context = context;
    }
    CanvasRenderingTarget2D2.prototype.useMediaCoordinateSpace = function(f2) {
      try {
        this._context.save();
        this._context.setTransform(1, 0, 0, 1, 0, 0);
        this._context.scale(this._horizontalPixelRatio, this._verticalPixelRatio);
        return f2({
          context: this._context,
          mediaSize: this._mediaSize
        });
      } finally {
        this._context.restore();
      }
    };
    CanvasRenderingTarget2D2.prototype.useBitmapCoordinateSpace = function(f2) {
      try {
        this._context.save();
        this._context.setTransform(1, 0, 0, 1, 0, 0);
        return f2({
          context: this._context,
          mediaSize: this._mediaSize,
          bitmapSize: this._bitmapSize,
          horizontalPixelRatio: this._horizontalPixelRatio,
          verticalPixelRatio: this._verticalPixelRatio
        });
      } finally {
        this._context.restore();
      }
    };
    Object.defineProperty(CanvasRenderingTarget2D2.prototype, "_horizontalPixelRatio", {
      get: function() {
        return this._bitmapSize.width / this._mediaSize.width;
      },
      enumerable: false,
      configurable: true
    });
    Object.defineProperty(CanvasRenderingTarget2D2.prototype, "_verticalPixelRatio", {
      get: function() {
        return this._bitmapSize.height / this._mediaSize.height;
      },
      enumerable: false,
      configurable: true
    });
    return CanvasRenderingTarget2D2;
  })()
);
function tryCreateCanvasRenderingTarget2D(binding, contextOptions) {
  var mediaSize = binding.canvasElementClientSize;
  if (mediaSize.width === 0 || mediaSize.height === 0) {
    return null;
  }
  var bitmapSize = binding.bitmapSize;
  if (bitmapSize.width === 0 || bitmapSize.height === 0) {
    return null;
  }
  var context = binding.canvasElement.getContext("2d", contextOptions);
  if (context === null) {
    return null;
  }
  return new CanvasRenderingTarget2D(context, mediaSize, bitmapSize);
}

// node_modules/lightweight-charts/dist/lightweight-charts.production.mjs
var e = { title: "", visible: true, hitTestTolerance: 3, lastValueVisible: true, priceLineVisible: true, priceLineSource: 0, priceLineWidth: 1, priceLineColor: "", priceLineStyle: 2, baseLineVisible: true, baseLineWidth: 1, baseLineColor: "#B2B5BE", baseLineStyle: 0, priceFormat: { type: "price", precision: 2, minMove: 0.01 } };
var r;
var h;
function a(t, i) {
  const n = (function(t2, i2) {
    switch (t2) {
      case 0:
      default:
        return [];
      case 1:
        return [i2, i2];
      case 2:
        return [2 * i2, 2 * i2];
      case 3:
        return [6 * i2, 6 * i2];
      case 4:
        return [i2, 4 * i2];
    }
  })(i, t.lineWidth);
  return t.setLineDash(n), n;
}
function l(t, i, n, s) {
  t.beginPath();
  const e2 = t.lineWidth % 2 ? 0.5 : 0;
  t.moveTo(n, i + e2), t.lineTo(s, i + e2), t.stroke();
}
function o(t, i) {
  if (!t) throw new Error("Assertion failed" + (i ? ": " + i : ""));
}
function _(t) {
  if (void 0 === t) throw new Error("Value is undefined");
  return t;
}
function u(t) {
  if (null === t) throw new Error("Value is null");
  return t;
}
function c(t) {
  return u(_(t));
}
!(function(t) {
  t[t.Simple = 0] = "Simple", t[t.WithSteps = 1] = "WithSteps", t[t.Curved = 2] = "Curved";
})(r || (r = {})), (function(t) {
  t[t.Solid = 0] = "Solid", t[t.Dotted = 1] = "Dotted", t[t.Dashed = 2] = "Dashed", t[t.LargeDashed = 3] = "LargeDashed", t[t.SparseDotted = 4] = "SparseDotted";
})(h || (h = {}));
var d = class {
  constructor() {
    this.t = [];
  }
  i(t, i, n) {
    const s = { h: t, l: i, o: true === n };
    this.t.push(s);
  }
  _(t) {
    const i = this.t.findIndex((i2) => t === i2.h);
    i > -1 && this.t.splice(i, 1);
  }
  u(t) {
    this.t = this.t.filter((i) => i.l !== t);
  }
  p(t, i, n) {
    const s = [...this.t];
    this.t = this.t.filter((t2) => !t2.o), s.forEach((s2) => s2.h(t, i, n));
  }
  v() {
    return this.t.length > 0;
  }
  m() {
    this.t = [];
  }
};
function f(t) {
  return "object" == typeof t && null !== t && !Array.isArray(t);
}
function p(t, ...i) {
  for (const n of i) for (const i2 in n) {
    if (void 0 === n[i2] || !Object.prototype.hasOwnProperty.call(n, i2) || ["__proto__", "constructor", "prototype"].includes(i2)) continue;
    const s = n[i2], e2 = Object.prototype.hasOwnProperty.call(t, i2) ? t[i2] : void 0;
    f(s) && f(e2) ? p(e2, s) : t[i2] = s;
  }
  return t;
}
function v(t) {
  return "number" == typeof t && isFinite(t);
}
function m(t) {
  return "number" == typeof t && t % 1 == 0;
}
function w(t) {
  return "string" == typeof t;
}
function M(t) {
  return "boolean" == typeof t;
}
function g(t) {
  const i = t;
  if (!i || "object" != typeof i) return i;
  let n, s, e2;
  for (s in n = Array.isArray(i) ? [] : {}, i) Object.prototype.hasOwnProperty.call(i, s) && (e2 = i[s], n[s] = e2 && "object" == typeof e2 ? g(e2) : e2);
  return n;
}
function b(t) {
  return null !== t;
}
function S(t) {
  return null === t ? void 0 : t;
}
var x = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
function C(t, i, n) {
  return void 0 === i && (i = x), `${n = void 0 !== n ? `${n} ` : ""}${t}px ${i}`;
}
var y = class {
  constructor(t) {
    this.M = { S: 1, C: 5, P: NaN, k: "", T: "", R: "", D: "", V: 0, I: 0, B: 0, A: 0, L: 0 }, this.O = t;
  }
  N() {
    const t = this.M, i = this.F(), n = this.W();
    return t.P === i && t.T === n || (t.P = i, t.T = n, t.k = C(i, n), t.A = 2.5 / 12 * i, t.V = t.A, t.I = i / 12 * t.C, t.B = i / 12 * t.C, t.L = 0), t.R = this.H(), t.D = this.U(), this.M;
  }
  H() {
    return this.O.N().layout.textColor;
  }
  U() {
    return this.O.$();
  }
  F() {
    return this.O.N().layout.fontSize;
  }
  W() {
    return this.O.N().layout.fontFamily;
  }
};
function P2(t) {
  return t < 0 ? 0 : t > 255 ? 255 : Math.round(t) || 0;
}
function k(t) {
  return 0.199 * t[0] + 0.687 * t[1] + 0.114 * t[2];
}
var T = class {
  constructor(t, i) {
    this.j = /* @__PURE__ */ new Map(), this.q = t, i && (this.j = i);
  }
  Y(t, i) {
    if ("transparent" === t) return t;
    const n = this.K(t), s = n[3];
    return `rgba(${n[0]}, ${n[1]}, ${n[2]}, ${i * s})`;
  }
  Z(t) {
    const i = this.K(t);
    return { G: `rgb(${i[0]}, ${i[1]}, ${i[2]})`, X: k(i) > 160 ? "black" : "white" };
  }
  J(t) {
    return k(this.K(t));
  }
  tt(t, i, n) {
    const [s, e2, r2, h2] = this.K(t), [a2, l2, o2, _2] = this.K(i), u2 = [P2(s + n * (a2 - s)), P2(e2 + n * (l2 - e2)), P2(r2 + n * (o2 - r2)), (c2 = h2 + n * (_2 - h2), c2 <= 0 || c2 > 1 ? Math.min(Math.max(c2, 0), 1) : Math.round(1e4 * c2) / 1e4)];
    var c2;
    return `rgba(${u2[0]}, ${u2[1]}, ${u2[2]}, ${u2[3]})`;
  }
  K(t) {
    const i = this.j.get(t);
    if (i) return i;
    const n = (function(t2) {
      const i2 = document.createElement("div");
      i2.style.display = "none", document.body.appendChild(i2), i2.style.color = t2;
      const n2 = window.getComputedStyle(i2).color;
      return document.body.removeChild(i2), n2;
    })(t), s = n.match(/^rgba?\s*\((\d+),\s*(\d+),\s*(\d+)(?:,\s*(\d*\.?\d+))?\)$/);
    if (!s) {
      if (this.q.length) for (const i2 of this.q) {
        const n2 = i2(t);
        if (n2) return this.j.set(t, n2), n2;
      }
      throw new Error(`Failed to parse color: ${t}`);
    }
    const e2 = [parseInt(s[1], 10), parseInt(s[2], 10), parseInt(s[3], 10), s[4] ? parseFloat(s[4]) : 1];
    return this.j.set(t, e2), e2;
  }
};
var R = class {
  constructor() {
    this.it = [];
  }
  nt(t) {
    this.it = t;
  }
  st(t, i, n) {
    this.it.forEach((s) => {
      s.st(t, i, n);
    });
  }
};
var D = class {
  st(t, i, n) {
    t.useBitmapCoordinateSpace((t2) => this.et(t2, i, n));
  }
};
var V = class extends D {
  constructor() {
    super(...arguments), this.rt = null;
  }
  ht(t) {
    this.rt = t;
  }
  et({ context: t, horizontalPixelRatio: i, verticalPixelRatio: n }) {
    if (null === this.rt || null === this.rt.lt) return;
    const s = this.rt.lt, e2 = this.rt, r2 = Math.max(1, Math.floor(i)) % 2 / 2, h2 = (h3) => {
      t.beginPath();
      for (let a2 = s.to - 1; a2 >= s.from; --a2) {
        const s2 = e2.ot[a2], l2 = Math.round(s2._t * i) + r2, o2 = s2.ut * n, _2 = h3 * n + r2;
        t.moveTo(l2, o2), t.arc(l2, o2, _2, 0, 2 * Math.PI);
      }
      t.fill();
    };
    e2.ct > 0 && (t.fillStyle = e2.dt, h2(e2.ft + e2.ct)), t.fillStyle = e2.vt, h2(e2.ft);
  }
};
function I() {
  return { ot: [{ _t: 0, ut: 0, wt: 0, Mt: 0 }], vt: "", dt: "", ft: 0, ct: 0, lt: null };
}
var B = { from: 0, to: 1 };
var A = class {
  constructor(t, i, n) {
    this.gt = new R(), this.bt = [], this.St = [], this.xt = true, this.O = t, this.Ct = i, this.yt = n, this.gt.nt(this.bt);
  }
  Pt(t) {
    this.kt(), this.xt = true;
  }
  Tt() {
    return this.xt && (this.Rt(), this.xt = false), this.gt;
  }
  kt() {
    const t = this.yt.Dt();
    t.length !== this.bt.length && (this.St = t.map(I), this.bt = this.St.map((t2) => {
      const i = new V();
      return i.ht(t2), i;
    }), this.gt.nt(this.bt));
  }
  Rt() {
    const t = 2 === this.Ct.N().mode || !this.Ct.Vt(), i = this.yt.It(), n = this.Ct.Bt(), s = this.O.At();
    this.kt(), i.forEach((i2, e2) => {
      const r2 = this.St[e2], h2 = i2.Et(n), a2 = i2.Lt();
      !t && null !== h2 && i2.Vt() && null !== a2 ? (r2.vt = h2.Ot, r2.ft = h2.ft, r2.ct = h2.zt, r2.ot[0].Mt = h2.Mt, r2.ot[0].ut = i2.Ft().Nt(h2.Mt, a2.Wt), r2.dt = h2.Ht ?? this.O.Ut(r2.ot[0].ut / i2.Ft().$t()), r2.ot[0].wt = n, r2.ot[0]._t = s.jt(n), r2.lt = B) : r2.lt = null;
    });
  }
};
var E = class extends D {
  constructor(t) {
    super(), this.qt = t;
  }
  et({ context: t, bitmapSize: i, horizontalPixelRatio: n, verticalPixelRatio: s }) {
    if (null === this.qt) return;
    const e2 = this.qt.Yt.Vt, r2 = this.qt.Kt.Vt;
    if (!e2 && !r2) return;
    const h2 = Math.round(this.qt._t * n), o2 = Math.round(this.qt.ut * s);
    t.lineCap = "butt", e2 && h2 >= 0 && (t.lineWidth = Math.floor(this.qt.Yt.ct * n), t.strokeStyle = this.qt.Yt.R, t.fillStyle = this.qt.Yt.R, a(t, this.qt.Yt.Zt), (function(t2, i2, n2, s2) {
      t2.beginPath();
      const e3 = t2.lineWidth % 2 ? 0.5 : 0;
      t2.moveTo(i2 + e3, n2), t2.lineTo(i2 + e3, s2), t2.stroke();
    })(t, h2, 0, i.height)), r2 && o2 >= 0 && (t.lineWidth = Math.floor(this.qt.Kt.ct * s), t.strokeStyle = this.qt.Kt.R, t.fillStyle = this.qt.Kt.R, a(t, this.qt.Kt.Zt), l(t, o2, 0, i.width));
  }
};
var L = class {
  constructor(t, i) {
    this.xt = true, this.Gt = { Yt: { ct: 1, Zt: 0, R: "", Vt: false }, Kt: { ct: 1, Zt: 0, R: "", Vt: false }, _t: 0, ut: 0 }, this.Xt = new E(this.Gt), this.Jt = t, this.yt = i;
  }
  Pt() {
    this.xt = true;
  }
  Tt(t) {
    return this.xt && (this.Rt(), this.xt = false), this.Xt;
  }
  Rt() {
    const t = this.Jt.Vt(), i = this.yt.Qt().N().crosshair, n = this.Gt;
    if (2 === i.mode) return n.Kt.Vt = false, void (n.Yt.Vt = false);
    n.Kt.Vt = t && this.Jt.ti(this.yt), n.Yt.Vt = t && this.Jt.ii(), n.Kt.ct = i.horzLine.width, n.Kt.Zt = i.horzLine.style, n.Kt.R = i.horzLine.color, n.Yt.ct = i.vertLine.width, n.Yt.Zt = i.vertLine.style, n.Yt.R = i.vertLine.color, n._t = this.Jt.ni(), n.ut = this.Jt.si();
  }
};
function O(t, i, n, s, e2, r2) {
  t.fillRect(i + r2, n, s - 2 * r2, r2), t.fillRect(i + r2, n + e2 - r2, s - 2 * r2, r2), t.fillRect(i, n, r2, e2), t.fillRect(i + s - r2, n, r2, e2);
}
function z(t, i, n, s, e2, r2) {
  t.save(), t.globalCompositeOperation = "copy", t.fillStyle = r2, t.fillRect(i, n, s, e2), t.restore();
}
function N(t, i, n, s, e2, r2) {
  t.beginPath(), t.roundRect ? t.roundRect(i, n, s, e2, r2) : (t.lineTo(i + s - r2[1], n), 0 !== r2[1] && t.arcTo(i + s, n, i + s, n + r2[1], r2[1]), t.lineTo(i + s, n + e2 - r2[2]), 0 !== r2[2] && t.arcTo(i + s, n + e2, i + s - r2[2], n + e2, r2[2]), t.lineTo(i + r2[3], n + e2), 0 !== r2[3] && t.arcTo(i, n + e2, i, n + e2 - r2[3], r2[3]), t.lineTo(i, n + r2[0]), 0 !== r2[0] && t.arcTo(i, n, i + r2[0], n, r2[0]));
}
function F(t, i, n, s, e2, r2, h2 = 0, a2 = [0, 0, 0, 0], l2 = "") {
  if (t.save(), !h2 || !l2 || l2 === r2) return N(t, i, n, s, e2, a2), t.fillStyle = r2, t.fill(), void t.restore();
  const o2 = h2 / 2;
  var _2;
  N(t, i + o2, n + o2, s - h2, e2 - h2, (_2 = -o2, a2.map((t2) => 0 === t2 ? t2 : t2 + _2))), "transparent" !== r2 && (t.fillStyle = r2, t.fill()), "transparent" !== l2 && (t.lineWidth = h2, t.strokeStyle = l2, t.closePath(), t.stroke()), t.restore();
}
function W(t, i, n, s, e2, r2, h2) {
  t.save(), t.globalCompositeOperation = "copy";
  const a2 = t.createLinearGradient(0, 0, 0, e2);
  a2.addColorStop(0, r2), a2.addColorStop(1, h2), t.fillStyle = a2, t.fillRect(i, n, s, e2), t.restore();
}
var H = class {
  constructor(t, i) {
    this.ht(t, i);
  }
  ht(t, i) {
    this.qt = t, this.ei = i;
  }
  $t(t, i) {
    return this.qt.Vt ? t.P + t.A + t.V : 0;
  }
  st(t, i, n, s) {
    if (!this.qt.Vt || 0 === this.qt.ri.length) return;
    const e2 = this.qt.R, r2 = this.ei.G, h2 = t.useBitmapCoordinateSpace((t2) => {
      const h3 = t2.context;
      h3.font = i.k;
      const a2 = this.hi(t2, i, n, s), l2 = a2.ai;
      return a2.li ? F(h3, l2.oi, l2._i, l2.ui, l2.ci, r2, l2.di, [l2.ft, 0, 0, l2.ft], r2) : F(h3, l2.fi, l2._i, l2.ui, l2.ci, r2, l2.di, [0, l2.ft, l2.ft, 0], r2), this.qt.pi && (h3.fillStyle = e2, h3.fillRect(l2.fi, l2.mi, l2.wi - l2.fi, l2.Mi)), this.qt.gi && (h3.fillStyle = i.D, h3.fillRect(a2.li ? l2.bi - l2.di : 0, l2._i, l2.di, l2.Si - l2._i)), a2;
    });
    t.useMediaCoordinateSpace(({ context: t2 }) => {
      const n2 = h2.xi;
      t2.font = i.k, t2.textAlign = h2.li ? "right" : "left", t2.textBaseline = "middle", t2.fillStyle = e2, t2.fillText(this.qt.ri, n2.Ci, (n2._i + n2.Si) / 2 + n2.yi);
    });
  }
  hi(t, i, n, s) {
    const { context: e2, bitmapSize: r2, mediaSize: h2, horizontalPixelRatio: a2, verticalPixelRatio: l2 } = t, o2 = this.qt.pi || !this.qt.Pi ? i.C : 0, _2 = this.qt.ki ? i.S : 0, u2 = i.A + this.ei.Ti, c2 = i.V + this.ei.Ri, d2 = i.I, f2 = i.B, p2 = this.qt.ri, v2 = i.P, m2 = n.Di(e2, p2), w2 = Math.ceil(n.Vi(e2, p2)), M2 = v2 + u2 + c2, g2 = i.S + d2 + f2 + w2 + o2, b2 = Math.max(1, Math.floor(l2));
    let S2 = Math.round(M2 * l2);
    S2 % 2 != b2 % 2 && (S2 += 1);
    const x2 = _2 > 0 ? Math.max(1, Math.floor(_2 * a2)) : 0, C2 = Math.round(g2 * a2), y2 = Math.round(o2 * a2), P3 = this.ei.Ii ?? this.ei.Bi ?? this.ei.Ai, k2 = Math.round(P3 * l2) - Math.floor(0.5 * l2), T2 = Math.floor(k2 + b2 / 2 - S2 / 2), R2 = T2 + S2, D2 = "right" === s, V2 = D2 ? h2.width - _2 : _2, I2 = D2 ? r2.width - x2 : x2;
    let B2, A2, E2;
    return D2 ? (B2 = I2 - C2, A2 = I2 - y2, E2 = V2 - o2 - d2 - _2) : (B2 = I2 + C2, A2 = I2 + y2, E2 = V2 + o2 + d2), { li: D2, ai: { _i: T2, mi: k2, Si: R2, ui: C2, ci: S2, ft: 2 * a2, di: x2, oi: B2, fi: I2, wi: A2, Mi: b2, bi: r2.width }, xi: { _i: T2 / l2, Si: R2 / l2, Ci: E2, yi: m2 } };
  }
};
var U = class {
  constructor(t) {
    this.Ei = { Ai: 0, G: "#000", Ri: 0, Ti: 0 }, this.Li = { ri: "", Vt: false, pi: true, Pi: false, Ht: "", R: "#FFF", gi: false, ki: false }, this.Oi = { ri: "", Vt: false, pi: false, Pi: true, Ht: "", R: "#FFF", gi: true, ki: true }, this.xt = true, this.zi = new (t || H)(this.Li, this.Ei), this.Ni = new (t || H)(this.Oi, this.Ei);
  }
  ri() {
    return this.Fi(), this.Li.ri;
  }
  Ai() {
    return this.Fi(), this.Ei.Ai;
  }
  Pt() {
    this.xt = true;
  }
  $t(t, i = false) {
    return Math.max(this.zi.$t(t, i), this.Ni.$t(t, i));
  }
  Wi() {
    return this.Ei.Ii ?? null;
  }
  Hi() {
    return this.Ei.Ii ?? this.Ei.Bi ?? this.Ai();
  }
  Ui(t) {
    this.Ei.Bi = t ?? void 0;
  }
  $i() {
    return this.Fi(), this.Li.Vt || this.Oi.Vt;
  }
  ji() {
    return this.Fi(), this.Li.Vt;
  }
  Tt(t) {
    return this.Fi(), this.Li.pi = this.Li.pi && t.N().ticksVisible, this.Oi.pi = this.Oi.pi && t.N().ticksVisible, this.zi.ht(this.Li, this.Ei), this.Ni.ht(this.Oi, this.Ei), this.zi;
  }
  qi() {
    return this.Fi(), this.zi.ht(this.Li, this.Ei), this.Ni.ht(this.Oi, this.Ei), this.Ni;
  }
  Fi() {
    this.xt && (this.Li.pi = true, this.Oi.pi = false, this.Yi(this.Li, this.Oi, this.Ei));
  }
};
var $ = class extends U {
  constructor(t, i, n) {
    super(), this.Jt = t, this.Ki = i, this.Zi = n;
  }
  Yi(t, i, n) {
    if (t.Vt = false, 2 === this.Jt.N().mode) return;
    const s = this.Jt.N().horzLine;
    if (!s.labelVisible) return;
    const e2 = this.Ki.Lt();
    if (!this.Jt.Vt() || this.Ki.Gi() || null === e2) return;
    const r2 = this.Ki.Xi().Z(s.labelBackgroundColor);
    n.G = r2.G, t.R = r2.X;
    const h2 = 2 / 12 * this.Ki.P();
    n.Ti = h2, n.Ri = h2;
    const a2 = this.Zi(this.Ki);
    n.Ai = a2.Ai, t.ri = this.Ki.Ji(a2.Mt, e2), t.Vt = true;
  }
};
var j = /[1-9]/g;
var q = class {
  constructor() {
    this.qt = null;
  }
  ht(t) {
    this.qt = t;
  }
  st(t, i) {
    if (null === this.qt || false === this.qt.Vt || 0 === this.qt.ri.length) return;
    const n = t.useMediaCoordinateSpace(({ context: t2 }) => (t2.font = i.k, Math.round(i.Qi.Vi(t2, u(this.qt).ri, j))));
    if (n <= 0) return;
    const s = i.tn, e2 = n + 2 * s, r2 = e2 / 2, h2 = this.qt.nn;
    let a2 = this.qt.Ai, l2 = Math.floor(a2 - r2) + 0.5;
    l2 < 0 ? (a2 += Math.abs(0 - l2), l2 = Math.floor(a2 - r2) + 0.5) : l2 + e2 > h2 && (a2 -= Math.abs(h2 - (l2 + e2)), l2 = Math.floor(a2 - r2) + 0.5);
    const o2 = l2 + e2, _2 = Math.ceil(0 + i.S + i.C + i.A + i.P + i.V);
    t.useBitmapCoordinateSpace(({ context: t2, horizontalPixelRatio: n2, verticalPixelRatio: s2 }) => {
      const e3 = u(this.qt);
      t2.fillStyle = e3.G;
      const r3 = Math.round(l2 * n2), h3 = Math.round(0 * s2), a3 = Math.round(o2 * n2), c2 = Math.round(_2 * s2), d2 = Math.round(2 * n2);
      if (t2.beginPath(), t2.moveTo(r3, h3), t2.lineTo(r3, c2 - d2), t2.arcTo(r3, c2, r3 + d2, c2, d2), t2.lineTo(a3 - d2, c2), t2.arcTo(a3, c2, a3, c2 - d2, d2), t2.lineTo(a3, h3), t2.fill(), e3.pi) {
        const r4 = Math.round(e3.Ai * n2), a4 = h3, l3 = Math.round((a4 + i.C) * s2);
        t2.fillStyle = e3.R;
        const o3 = Math.max(1, Math.floor(n2)), _3 = Math.floor(0.5 * n2);
        t2.fillRect(r4 - _3, a4, o3, l3 - a4);
      }
    }), t.useMediaCoordinateSpace(({ context: t2 }) => {
      const n2 = u(this.qt), e3 = 0 + i.S + i.C + i.A + i.P / 2;
      t2.font = i.k, t2.textAlign = "left", t2.textBaseline = "middle", t2.fillStyle = n2.R;
      const r3 = i.Qi.Di(t2, "Apr0");
      t2.translate(l2 + s, e3 + r3), t2.fillText(n2.ri, 0, 0);
    });
  }
};
var Y = class {
  constructor(t, i, n) {
    this.xt = true, this.Xt = new q(), this.Gt = { Vt: false, G: "#4c525e", R: "white", ri: "", nn: 0, Ai: NaN, pi: true }, this.Ct = t, this.sn = i, this.Zi = n;
  }
  Pt() {
    this.xt = true;
  }
  Tt() {
    return this.xt && (this.Rt(), this.xt = false), this.Xt.ht(this.Gt), this.Xt;
  }
  Rt() {
    const t = this.Gt;
    if (t.Vt = false, 2 === this.Ct.N().mode) return;
    const i = this.Ct.N().vertLine;
    if (!i.labelVisible) return;
    const n = this.sn.At();
    if (n.Gi()) return;
    t.nn = n.nn();
    const s = this.Zi();
    if (null === s) return;
    t.Ai = s.Ai;
    const e2 = n.en(this.Ct.Bt());
    t.ri = n.rn(u(e2)), t.Vt = true;
    const r2 = this.sn.Xi().Z(i.labelBackgroundColor);
    t.G = r2.G, t.R = r2.X, t.pi = n.N().ticksVisible;
  }
};
var K = class {
  constructor() {
    this.hn = null, this.an = 0;
  }
  ln() {
    return this.an;
  }
  _n(t) {
    this.an = t;
  }
  Ft() {
    return this.hn;
  }
  un(t) {
    this.hn = t;
  }
  cn(t) {
    return [];
  }
  dn() {
    return [];
  }
  Vt() {
    return true;
  }
};
var Z;
!(function(t) {
  t[t.Normal = 0] = "Normal", t[t.Magnet = 1] = "Magnet", t[t.Hidden = 2] = "Hidden", t[t.MagnetOHLC = 3] = "MagnetOHLC";
})(Z || (Z = {}));
var G = class extends K {
  constructor(t, i) {
    super(), this.yt = null, this.fn = NaN, this.pn = 0, this.vn = false, this.mn = /* @__PURE__ */ new Map(), this.wn = false, this.Mn = /* @__PURE__ */ new WeakMap(), this.gn = /* @__PURE__ */ new WeakMap(), this.bn = NaN, this.Sn = NaN, this.xn = NaN, this.Cn = NaN, this.sn = t, this.yn = i;
    this.Pn = /* @__PURE__ */ ((t2, i2) => (n2) => {
      const s = i2(), e2 = t2();
      if (n2 === u(this.yt).kn()) return { Mt: e2, Ai: s };
      {
        const t3 = u(n2.Lt());
        return { Mt: n2.Tn(s, t3), Ai: s };
      }
    })(() => this.fn, () => this.Sn);
    const n = /* @__PURE__ */ ((t2, i2) => () => {
      const n2 = this.sn.At().Rn(t2()), s = i2();
      return n2 && Number.isFinite(s) ? { wt: n2, Ai: s } : null;
    })(() => this.pn, () => this.ni());
    this.Dn = new Y(this, t, n);
  }
  N() {
    return this.yn;
  }
  Vn(t, i) {
    this.xn = t, this.Cn = i;
  }
  In() {
    this.xn = NaN, this.Cn = NaN;
  }
  Bn() {
    return this.xn;
  }
  An() {
    return this.Cn;
  }
  En(t, i, n) {
    this.wn || (this.wn = true), this.vn = true, this.Ln(t, i, n);
  }
  Bt() {
    return this.pn;
  }
  ni() {
    return this.bn;
  }
  si() {
    return this.Sn;
  }
  Vt() {
    return this.vn;
  }
  On() {
    this.vn = false, this.zn(), this.fn = NaN, this.bn = NaN, this.Sn = NaN, this.yt = null, this.In(), this.Nn();
  }
  Fn(t) {
    if (!this.yn.doNotSnapToHiddenSeriesIndices) return t;
    const i = this.sn, n = i.At();
    let s = null, e2 = null;
    for (const n2 of i.Wn()) {
      const i2 = n2.Un().Hn(t, -1);
      if (i2) {
        if (i2.$n === t) return t;
        (null === s || i2.$n > s) && (s = i2.$n);
      }
      const r3 = n2.Un().Hn(t, 1);
      if (r3) {
        if (r3.$n === t) return t;
        (null === e2 || r3.$n < e2) && (e2 = r3.$n);
      }
    }
    const r2 = [s, e2].filter(b);
    if (0 === r2.length) return t;
    const h2 = n.jt(t), a2 = r2.map((t2) => Math.abs(h2 - n.jt(t2)));
    return r2[a2.indexOf(Math.min(...a2))];
  }
  jn(t) {
    let i = this.Mn.get(t);
    i || (i = new L(this, t), this.Mn.set(t, i));
    let n = this.gn.get(t);
    return n || (n = new A(this.sn, this, t), this.gn.set(t, n)), [i, n];
  }
  ti(t) {
    return t === this.yt && this.yn.horzLine.visible;
  }
  ii() {
    return this.yn.vertLine.visible;
  }
  qn(t, i) {
    this.vn && this.yt === t || this.mn.clear();
    const n = [];
    return this.yt === t && n.push(this.Yn(this.mn, i, this.Pn)), n;
  }
  dn() {
    return this.vn ? [this.Dn] : [];
  }
  Kn() {
    return this.yt;
  }
  Nn() {
    this.sn.Zn().forEach((t) => {
      this.Mn.get(t)?.Pt(), this.gn.get(t)?.Pt();
    }), this.mn.forEach((t) => t.Pt()), this.Dn.Pt();
  }
  Gn(t) {
    return t && !t.kn().Gi() ? t.kn() : null;
  }
  Ln(t, i, n) {
    this.Xn(t, i, n) && this.Nn();
  }
  Xn(t, i, n) {
    const s = this.bn, e2 = this.Sn, r2 = this.fn, h2 = this.pn, a2 = this.yt, l2 = this.Gn(n);
    this.pn = t, this.bn = isNaN(t) ? NaN : this.sn.At().jt(t), this.yt = n;
    const o2 = null !== l2 ? l2.Lt() : null;
    return null !== l2 && null !== o2 ? (this.fn = i, this.Sn = l2.Nt(i, o2)) : (this.fn = NaN, this.Sn = NaN), s !== this.bn || e2 !== this.Sn || h2 !== this.pn || r2 !== this.fn || a2 !== this.yt;
  }
  zn() {
    const t = this.sn.Jn().map((t2) => t2.Un().Qn()).filter(b), i = 0 === t.length ? null : Math.max(...t);
    this.pn = null !== i ? i : NaN;
  }
  Yn(t, i, n) {
    let s = t.get(i);
    return void 0 === s && (s = new $(this, i, n), t.set(i, s)), s;
  }
};
function X2(t) {
  return "left" === t || "right" === t;
}
var J = class _J {
  constructor(t) {
    this.ts = /* @__PURE__ */ new Map(), this.ns = [], this.ss = t;
  }
  es(t, i) {
    const n = (function(t2, i2) {
      return void 0 === t2 ? i2 : { rs: Math.max(t2.rs, i2.rs), hs: t2.hs || i2.hs };
    })(this.ts.get(t), i);
    this.ts.set(t, n);
  }
  ls() {
    return this.ss;
  }
  _s(t) {
    const i = this.ts.get(t);
    return void 0 === i ? { rs: this.ss } : { rs: Math.max(this.ss, i.rs), hs: i.hs };
  }
  us() {
    this.cs(), this.ns = [{ ds: 0 }];
  }
  fs(t) {
    this.cs(), this.ns = [{ ds: 1, Wt: t }];
  }
  ps(t) {
    this.vs(), this.ns.push({ ds: 5, Wt: t });
  }
  cs() {
    this.vs(), this.ns.push({ ds: 6 });
  }
  ws() {
    this.cs(), this.ns = [{ ds: 4 }];
  }
  Ms(t) {
    this.cs(), this.ns.push({ ds: 2, Wt: t });
  }
  gs(t) {
    this.cs(), this.ns.push({ ds: 3, Wt: t });
  }
  bs() {
    return this.ns;
  }
  Ss(t) {
    for (const i of t.ns) this.xs(i);
    this.ss = Math.max(this.ss, t.ss), t.ts.forEach((t2, i) => {
      this.es(i, t2);
    });
  }
  static Cs() {
    return new _J(2);
  }
  static ys() {
    return new _J(3);
  }
  xs(t) {
    switch (t.ds) {
      case 0:
        this.us();
        break;
      case 1:
        this.fs(t.Wt);
        break;
      case 2:
        this.Ms(t.Wt);
        break;
      case 3:
        this.gs(t.Wt);
        break;
      case 4:
        this.ws();
        break;
      case 5:
        this.ps(t.Wt);
        break;
      case 6:
        this.vs();
    }
  }
  vs() {
    const t = this.ns.findIndex((t2) => 5 === t2.ds);
    -1 !== t && this.ns.splice(t, 1);
  }
};
var Q = class {
  formatTickmarks(t) {
    return t.map((t2) => this.format(t2));
  }
};
var tt = ".";
function it(t, i) {
  if (!v(t)) return "n/a";
  if (!m(i)) throw new TypeError("invalid length");
  if (i < 0 || i > 16) throw new TypeError("invalid length");
  if (0 === i) return t.toString();
  return ("0000000000000000" + t.toString()).slice(-i);
}
var nt = class extends Q {
  constructor(t, i) {
    if (super(), i || (i = 1), v(t) && m(t) || (t = 100), t < 0) throw new TypeError("invalid base");
    this.Ki = t, this.Ps = i, this.ks();
  }
  format(t) {
    const i = t < 0 ? "\u2212" : "";
    return t = Math.abs(t), i + this.Ts(t);
  }
  ks() {
    if (this.Rs = 0, this.Ki > 0 && this.Ps > 0) {
      let t = this.Ki;
      for (; t > 1; ) t /= 10, this.Rs++;
    }
  }
  Ts(t) {
    const i = this.Ki / this.Ps;
    let n = Math.floor(t), s = "";
    const e2 = void 0 !== this.Rs ? this.Rs : NaN;
    if (i > 1) {
      let r2 = +(Math.round(t * i) - n * i).toFixed(this.Rs);
      r2 >= i && (r2 -= i, n += 1), s = tt + it(+r2.toFixed(this.Rs) * this.Ps, e2);
    } else n = Math.round(t * i) / i, e2 > 0 && (s = tt + it(0, e2));
    return n.toFixed(0) + s;
  }
};
var st = class extends nt {
  constructor(t = 100) {
    super(t);
  }
  format(t) {
    return `${super.format(t)}%`;
  }
};
var et = class extends Q {
  constructor(t) {
    super(), this.Ds = t;
  }
  format(t) {
    let i = "";
    return t < 0 && (i = "-", t = -t), t < 995 ? i + this.Vs(t) : t < 999995 ? i + this.Vs(t / 1e3) + "K" : t < 999999995 ? (t = 1e3 * Math.round(t / 1e3), i + this.Vs(t / 1e6) + "M") : (t = 1e6 * Math.round(t / 1e6), i + this.Vs(t / 1e9) + "B");
  }
  Vs(t) {
    let i;
    const n = Math.pow(10, this.Ds);
    return i = (t = Math.round(t * n) / n) >= 1e-15 && t < 1 ? t.toFixed(this.Ds).replace(/\.?0+$/, "") : String(t), i.replace(/(\.[1-9]*)0+$/, (t2, i2) => i2);
  }
};
var rt = /[2-9]/g;
var ht = class {
  constructor(t = 50) {
    this.Is = 0, this.Bs = 1, this.As = 1, this.Es = {}, this.Ls = /* @__PURE__ */ new Map(), this.Os = t;
  }
  zs() {
    this.Is = 0, this.Ls.clear(), this.Bs = 1, this.As = 1, this.Es = {};
  }
  Vi(t, i, n) {
    return this.Ns(t, i, n).width;
  }
  Di(t, i, n) {
    const s = this.Ns(t, i, n);
    return ((s.actualBoundingBoxAscent || 0) - (s.actualBoundingBoxDescent || 0)) / 2;
  }
  Ns(t, i, n) {
    const s = n || rt, e2 = String(i).replace(s, "0");
    if (this.Ls.has(e2)) return _(this.Ls.get(e2)).Fs;
    if (this.Is === this.Os) {
      const t2 = this.Es[this.As];
      delete this.Es[this.As], this.Ls.delete(t2), this.As++, this.Is--;
    }
    t.save(), t.textBaseline = "middle";
    const r2 = t.measureText(e2);
    return t.restore(), 0 === r2.width && i.length || (this.Ls.set(e2, { Fs: r2, Ws: this.Bs }), this.Es[this.Bs] = e2, this.Is++, this.Bs++), r2;
  }
};
var at = class {
  constructor(t) {
    this.Hs = null, this.M = null, this.Us = "right", this.$s = t;
  }
  js(t, i, n) {
    this.Hs = t, this.M = i, this.Us = n;
  }
  st(t) {
    null !== this.M && null !== this.Hs && this.Hs.st(t, this.M, this.$s, this.Us);
  }
};
var lt = class {
  constructor(t, i, n) {
    this.qs = t, this.$s = new ht(50), this.Ys = i, this.O = n, this.F = -1, this.Xt = new at(this.$s);
  }
  Tt() {
    const t = this.O.Ks(this.Ys);
    if (null === t) return null;
    const i = t.Zs(this.Ys) ? t.Gs() : this.Ys.Ft();
    if (null === i) return null;
    const n = t.Xs(i);
    if ("overlay" === n) return null;
    const s = this.O.Js();
    return s.P !== this.F && (this.F = s.P, this.$s.zs()), this.Xt.js(this.qs.qi(), s, n), this.Xt;
  }
};
var ot = 7;
var _t = class extends D {
  constructor() {
    super(...arguments), this.qt = null;
  }
  ht(t) {
    this.qt = t;
  }
  Qs(t, i) {
    if (!this.qt?.Vt) return null;
    const { ut: n, ct: s, te: e2 = ot, ie: r2 } = this.qt;
    return i >= n - s - e2 && i <= n + s + e2 ? { ne: this.qt, se: Math.abs(i - n), ee: 2, re: "price-line", ie: r2 } : null;
  }
  et({ context: t, bitmapSize: i, horizontalPixelRatio: n, verticalPixelRatio: s }) {
    if (null === this.qt) return;
    if (false === this.qt.Vt) return;
    const e2 = Math.round(this.qt.ut * s);
    e2 < 0 || e2 > i.height || (t.lineCap = "butt", t.strokeStyle = this.qt.R, t.lineWidth = Math.floor(this.qt.ct * n), a(t, this.qt.Zt), l(t, e2, 0, i.width));
  }
};
var ut = class {
  constructor(t) {
    this.he = { ut: 0, R: "rgba(0, 0, 0, 0)", ct: 1, Zt: 0, Vt: false }, this.ae = new _t(), this.xt = true, this.le = t, this.oe = t.Qt(), this.ae.ht(this.he);
  }
  Pt() {
    this.xt = true;
  }
  Tt() {
    return this.le.Vt() ? (this.xt && (this._e(), this.xt = false), this.ae) : null;
  }
};
var ct = class extends ut {
  constructor(t) {
    super(t);
  }
  _e() {
    this.he.Vt = false;
    const t = this.le.Ft(), i = t.ue().ue;
    if (2 !== i && 3 !== i) return;
    const n = this.le.N();
    if (!n.baseLineVisible || !this.le.Vt()) return;
    const s = this.le.Lt();
    null !== s && (this.he.Vt = true, this.he.ut = t.Nt(s.Wt, s.Wt), this.he.R = n.baseLineColor, this.he.ct = n.baseLineWidth, this.he.Zt = n.baseLineStyle);
  }
};
var dt = class extends D {
  constructor() {
    super(...arguments), this.qt = null;
  }
  ht(t) {
    this.qt = t;
  }
  ce() {
    return this.qt;
  }
  et({ context: t, horizontalPixelRatio: i, verticalPixelRatio: n }) {
    const s = this.qt;
    if (null === s) return;
    const e2 = Math.max(1, Math.floor(i)), r2 = e2 % 2 / 2, h2 = Math.round(s.de.x * i) + r2, a2 = s.de.y * n;
    t.fillStyle = s.fe, t.beginPath();
    const l2 = Math.max(2, 1.5 * s.pe) * i;
    t.arc(h2, a2, l2, 0, 2 * Math.PI, false), t.fill(), t.fillStyle = s.ve, t.beginPath(), t.arc(h2, a2, s.ft * i, 0, 2 * Math.PI, false), t.fill(), t.lineWidth = e2, t.strokeStyle = s.me, t.beginPath(), t.arc(h2, a2, s.ft * i + e2 / 2, 0, 2 * Math.PI, false), t.stroke();
  }
};
var ft = [{ we: 0, Me: 0.25, ge: 4, be: 10, Se: 0.25, xe: 0, Ce: 0.4, ye: 0.8 }, { we: 0.25, Me: 0.525, ge: 10, be: 14, Se: 0, xe: 0, Ce: 0.8, ye: 0 }, { we: 0.525, Me: 1, ge: 14, be: 14, Se: 0, xe: 0, Ce: 0, ye: 0 }];
var pt = class {
  constructor(t) {
    this.Xt = new dt(), this.xt = true, this.Pe = true, this.ke = performance.now(), this.Te = this.ke - 1, this.Re = t;
  }
  De() {
    this.Te = this.ke - 1, this.Pt();
  }
  Ve() {
    if (this.Pt(), 2 === this.Re.N().lastPriceAnimation) {
      const t = performance.now(), i = this.Te - t;
      if (i > 0) return void (i < 650 && (this.Te += 2600));
      this.ke = t, this.Te = t + 2600;
    }
  }
  Pt() {
    this.xt = true;
  }
  Ie() {
    this.Pe = true;
  }
  Vt() {
    return 0 !== this.Re.N().lastPriceAnimation;
  }
  Be() {
    switch (this.Re.N().lastPriceAnimation) {
      case 0:
        return false;
      case 1:
        return true;
      case 2:
        return performance.now() <= this.Te;
    }
  }
  Tt() {
    return this.xt ? (this.Rt(), this.xt = false, this.Pe = false) : this.Pe && (this.Ae(), this.Pe = false), this.Xt;
  }
  Rt() {
    this.Xt.ht(null);
    const t = this.Re.Qt().At(), i = t.Ee(), n = this.Re.Lt();
    if (null === i || null === n) return;
    const s = this.Re.Le(true);
    if (s.Oe || !i.ze(s.$n)) return;
    const e2 = { x: t.jt(s.$n), y: this.Re.Ft().Nt(s.Mt, n.Wt) }, r2 = s.R, h2 = this.Re.N().lineWidth, a2 = this.Ne(this.Fe(), r2);
    this.Xt.ht({ fe: r2, pe: h2, ve: a2.ve, me: a2.me, ft: a2.ft, de: e2 });
  }
  Ae() {
    const t = this.Xt.ce();
    if (null !== t) {
      const i = this.Ne(this.Fe(), t.fe);
      t.ve = i.ve, t.me = i.me, t.ft = i.ft;
    }
  }
  Fe() {
    return this.Be() ? performance.now() - this.ke : 2599;
  }
  We(t, i, n, s) {
    const e2 = n + (s - n) * i;
    return this.Re.Qt().Xi().Y(t, e2);
  }
  Ne(t, i) {
    const n = t % 2600 / 2600;
    let s;
    for (const t2 of ft) if (n >= t2.we && n <= t2.Me) {
      s = t2;
      break;
    }
    o(void 0 !== s, "Last price animation internal logic error");
    const e2 = (n - s.we) / (s.Me - s.we);
    return { ve: this.We(i, e2, s.Se, s.xe), me: this.We(i, e2, s.Ce, s.ye), ft: (r2 = e2, h2 = s.ge, a2 = s.be, h2 + (a2 - h2) * r2) };
    var r2, h2, a2;
  }
};
var vt = class extends ut {
  constructor(t) {
    super(t);
  }
  _e() {
    const t = this.he;
    t.Vt = false;
    const i = this.le.N();
    if (!i.priceLineVisible || !this.le.Vt()) return;
    const n = this.le.Le(0 === i.priceLineSource);
    n.Oe || (t.Vt = true, t.ut = n.Ai, t.R = this.le.He(n.R), t.ct = i.priceLineWidth, t.Zt = i.priceLineStyle);
  }
};
var mt = class extends U {
  constructor(t) {
    super(), this.Jt = t;
  }
  Yi(t, i, n) {
    t.Vt = false, i.Vt = false;
    const s = this.Jt;
    if (!s.Vt()) return;
    const e2 = s.N(), r2 = e2.lastValueVisible, h2 = "" !== s.Ue(), a2 = 0 === e2.seriesLastValueMode, l2 = s.Le(false);
    if (l2.Oe) return;
    r2 && (t.ri = this.$e(l2, r2, a2), t.Vt = 0 !== t.ri.length), (h2 || a2) && (i.ri = this.je(l2, r2, h2, a2), i.Vt = i.ri.length > 0);
    const o2 = s.He(l2.R), _2 = this.Jt.Qt().Xi().Z(o2);
    n.G = _2.G, n.Ai = l2.Ai, i.Ht = s.Qt().Ut(l2.Ai / s.Ft().$t()), t.Ht = o2, t.R = _2.X, i.R = _2.X;
  }
  je(t, i, n, s) {
    let e2 = "";
    const r2 = this.Jt.Ue();
    return n && 0 !== r2.length && (e2 += `${r2} `), i && s && (e2 += this.Jt.Ft().qe() ? t.Ye : t.Ke), e2.trim();
  }
  $e(t, i, n) {
    return i ? n ? this.Jt.Ft().qe() ? t.Ke : t.Ye : t.ri : "";
  }
};
function wt(t, i, n, s) {
  const e2 = Number.isFinite(i), r2 = Number.isFinite(n);
  return e2 && r2 ? t(i, n) : e2 || r2 ? e2 ? i : n : s;
}
var Mt = class _Mt {
  constructor(t, i) {
    this.Ze = t, this.Ge = i;
  }
  Xe(t) {
    return null !== t && (this.Ze === t.Ze && this.Ge === t.Ge);
  }
  Je() {
    return new _Mt(this.Ze, this.Ge);
  }
  Qe() {
    return this.Ze;
  }
  tr() {
    return this.Ge;
  }
  ir() {
    return this.Ge - this.Ze;
  }
  Gi() {
    return this.Ge === this.Ze || Number.isNaN(this.Ge) || Number.isNaN(this.Ze);
  }
  Ss(t) {
    return null === t ? this : new _Mt(wt(Math.min, this.Qe(), t.Qe(), -1 / 0), wt(Math.max, this.tr(), t.tr(), 1 / 0));
  }
  nr(t) {
    if (!v(t)) return;
    if (0 === this.Ge - this.Ze) return;
    const i = 0.5 * (this.Ge + this.Ze);
    let n = this.Ge - i, s = this.Ze - i;
    n *= t, s *= t, this.Ge = i + n, this.Ze = i + s;
  }
  sr(t) {
    v(t) && (this.Ge += t, this.Ze += t);
  }
  er() {
    return { minValue: this.Ze, maxValue: this.Ge };
  }
  static rr(t) {
    return null === t ? null : new _Mt(t.minValue, t.maxValue);
  }
};
var gt = class _gt {
  constructor(t, i) {
    this.hr = t, this.ar = i || null;
  }
  lr() {
    return this.hr;
  }
  _r() {
    return this.ar;
  }
  er() {
    return { priceRange: null === this.hr ? null : this.hr.er(), margins: this.ar || void 0 };
  }
  static rr(t) {
    return null === t ? null : new _gt(Mt.rr(t.priceRange), t.margins);
  }
};
var bt = [2, 4, 8, 16, 32, 64, 128, 256, 512];
var St = "Custom series with conflation reducer must have a priceValueBuilder method";
var xt = class extends ut {
  constructor(t, i) {
    super(t), this.ur = i;
  }
  _e() {
    const t = this.he;
    t.Vt = false;
    const i = this.ur.N();
    if (!this.le.Vt() || !i.lineVisible) return;
    const n = this.ur.cr();
    null !== n && (t.Vt = true, t.ut = n, t.R = i.color, t.ct = i.lineWidth, t.Zt = i.lineStyle, t.te = i.hitTestTolerance, t.ie = this.ur.N().id);
  }
};
var Ct = class extends U {
  constructor(t, i) {
    super(), this.Re = t, this.ur = i;
  }
  Yi(t, i, n) {
    t.Vt = false, i.Vt = false;
    const s = this.ur.N(), e2 = s.axisLabelVisible, r2 = "" !== s.title, h2 = this.Re;
    if (!e2 || !h2.Vt()) return;
    const a2 = this.ur.cr();
    if (null === a2) return;
    r2 && (i.ri = s.title, i.Vt = true), i.Ht = h2.Qt().Ut(a2 / h2.Ft().$t()), t.ri = this.dr(s.price), t.Vt = true;
    const l2 = this.Re.Qt().Xi().Z(s.axisLabelColor || s.color);
    n.G = l2.G;
    const o2 = s.axisLabelTextColor || l2.X;
    t.R = o2, i.R = o2, n.Ai = a2;
  }
  dr(t) {
    const i = this.Re.Lt();
    return null === i ? "" : this.Re.Ft().Ji(t, i.Wt);
  }
};
var yt = class {
  constructor(t, i) {
    this.Re = t, this.yn = i, this.pr = new xt(t, this), this.qs = new Ct(t, this), this.vr = new lt(this.qs, t, t.Qt());
  }
  mr(t) {
    p(this.yn, t), this.Pt(), this.Re.Qt().wr();
  }
  N() {
    return this.yn;
  }
  Mr() {
    return this.pr;
  }
  gr() {
    return this.vr;
  }
  br() {
    return this.qs;
  }
  Pt() {
    this.pr.Pt(), this.qs.Pt();
  }
  cr() {
    const t = this.Re, i = t.Ft();
    if (t.Qt().At().Gi() || i.Gi()) return null;
    const n = t.Lt();
    return null === n ? null : i.Nt(this.yn.price, n.Wt);
  }
};
var Pt = class {
  constructor() {
    this.Sr = /* @__PURE__ */ new WeakMap();
  }
  Cr(t, i, n) {
    const s = 1 / i * n;
    if (t >= s) return 1;
    const e2 = s / t, r2 = Math.pow(2, Math.floor(Math.log2(e2)));
    return Math.min(r2, 512);
  }
  yr(t, i, n, s = false, e2) {
    if (0 === t.length || i <= 1) return t;
    const r2 = this.Pr(i);
    if (r2 <= 1) return t;
    const h2 = this.kr(t);
    let a2 = h2.Tr.get(r2);
    return void 0 !== a2 || (a2 = this.Rr(t, r2, n, s, e2, h2.Tr), h2.Tr.set(r2, a2)), a2;
  }
  Dr(t, i, n, s, e2 = false, r2) {
    if (n < 1 || 0 === t.length) return t;
    const h2 = this.kr(t), a2 = h2.Tr.get(n);
    if (!a2) return this.yr(t, n, s, e2, r2);
    const l2 = this.Vr(t, i, n, a2, e2, s, r2);
    return h2.Tr.set(n, l2), l2;
  }
  Pr(t) {
    if (t <= 2) return 2;
    for (const i of bt) if (t <= i) return i;
    return 512;
  }
  Ir(t) {
    if (0 === t.length) return 0;
    const i = t[0], n = t[t.length - 1];
    return 31 * t.length + 17 * i.$n + 13 * n.$n;
  }
  Rr(t, i, n, s = false, e2, r2 = /* @__PURE__ */ new Map()) {
    if (2 === i) return this.Br(t, 2, n, s, e2);
    const h2 = i / 2;
    let a2 = r2.get(h2);
    return a2 || (a2 = this.Rr(t, h2, n, s, e2, r2), r2.set(h2, a2)), this.Ar(a2, n, s, e2);
  }
  Br(t, i, n, s = false, e2) {
    const r2 = this.Er(t, i, n, s, e2);
    return this.Lr(r2, s);
  }
  Ar(t, i, n = false, s) {
    const e2 = this.Er(t, 2, i, n, s);
    return this.Lr(e2, n);
  }
  Er(t, i, n, s = false, e2) {
    const r2 = [];
    for (let h2 = 0; h2 < t.length; h2 += i) {
      if (t.length - h2 >= i) {
        const i2 = this.Or(t[h2], t[h2 + 1], n, s, e2);
        i2.zr = false, r2.push(i2);
      } else if (0 === r2.length) r2.push(this.Nr(t[h2], true));
      else {
        const i2 = r2[r2.length - 1];
        r2[r2.length - 1] = this.Fr(i2, t[h2], n, s, e2);
      }
    }
    return r2;
  }
  Wr(t, i) {
    return (t ?? 1) + (i ?? 1);
  }
  Or(t, i, n, s = false, e2) {
    if (!s || !n || !e2) {
      const n2 = t.Wt[1] > i.Wt[1] ? t.Wt[1] : i.Wt[1], s2 = t.Wt[2] < i.Wt[2] ? t.Wt[2] : i.Wt[2];
      return { Hr: t.$n, Ur: i.$n, $r: t.wt, jr: i.wt, qr: t.Wt[0], Yr: n2, Kr: s2, Zr: i.Wt[3], Gr: this.Wr(t.Gr, i.Gr), Xr: void 0, zr: false };
    }
    const r2 = n(this.Jr(t, e2), this.Jr(i, e2)), h2 = e2(r2), a2 = h2.length ? h2[h2.length - 1] : 0;
    return { Hr: t.$n, Ur: i.$n, $r: t.wt, jr: i.wt, qr: t.Wt[0], Yr: Math.max(t.Wt[1], a2), Kr: Math.min(t.Wt[2], a2), Zr: a2, Gr: this.Wr(t.Gr, i.Gr), Xr: r2, zr: false };
  }
  Fr(t, i, n, s = false, e2) {
    if (!s || !n || !e2) return { Hr: t.Hr, Ur: i.$n, $r: t.$r, jr: i.wt, qr: t.qr, Yr: t.Yr > i.Wt[1] ? t.Yr : i.Wt[1], Kr: t.Kr < i.Wt[2] ? t.Kr : i.Wt[2], Zr: i.Wt[3], Gr: t.Gr + (i.Gr ?? 1), Xr: t.Xr, zr: false };
    const r2 = t.Xr, h2 = this.Jr(i, e2), a2 = r2 ? { data: r2, index: t.Hr, originalTime: t.$r, time: t.$r, priceValues: e2(r2) } : null, l2 = a2 ? n(a2, h2) : h2.data, o2 = a2 ? e2(l2) : h2.priceValues, _2 = o2.length ? o2[o2.length - 1] : 0;
    return { Hr: t.Hr, Ur: i.$n, $r: t.$r, jr: i.wt, qr: t.qr, Yr: Math.max(t.Yr, _2), Kr: Math.min(t.Kr, _2), Zr: _2, Gr: t.Gr + (i.Gr ?? 1), Xr: l2, zr: false };
  }
  Qr(t, i, n, s, e2, r2, h2 = false, a2) {
    const l2 = i === s ? e2 : t[i];
    if (n - i === 1) return this.Nr(l2, true);
    const o2 = i + 1 === s ? e2 : t[i + 1];
    let _2 = this.Or(l2, o2, r2, h2, a2);
    for (let l3 = i + 2; l3 < n; l3++) {
      const i2 = l3 === s ? e2 : t[l3];
      _2 = this.Fr(_2, i2, r2, h2, a2);
    }
    return _2;
  }
  Jr(t, i) {
    const n = t.ce ?? {};
    return { data: t.ce, index: t.$n, originalTime: t.th, time: t.wt, priceValues: i(n) };
  }
  ih(t, i = false) {
    const n = true === i, s = !!t.Xr;
    return { ...{ $n: t.Hr, wt: t.$r, th: t.$r, Wt: [n ? t.Zr : t.qr, t.Yr, t.Kr, t.Zr], Gr: t.Gr }, ce: n ? s ? t.Xr : { wt: t.$r } : void 0 };
  }
  Lr(t, i = false) {
    return t.map((t2) => this.ih(t2, i));
  }
  Vr(t, i, n, s, e2 = false, r2, h2) {
    if (0 === s.length) return s;
    const a2 = t.length - 1, l2 = Math.floor(a2 / n) * n;
    if (Math.min(l2 + n, t.length) - l2 < n && t.length > n) {
      const s2 = t.slice();
      return s2[s2.length - 1] = i, this.yr(s2, n, r2, e2, h2);
    }
    if (Math.floor((a2 - 1) / n) === Math.floor(a2 / n) || 1 === s.length) {
      const o2 = Math.min(l2 + n, t.length), _2 = o2 - l2;
      if (_2 <= 0) return s;
      const u2 = 1 === _2 ? this.Nr(l2 === a2 ? i : t[l2], true) : this.Qr(t, l2, o2, a2, i, r2, e2, h2);
      return s[s.length - 1] = this.ih(u2, e2), s;
    }
    {
      const s2 = t.slice();
      return s2[s2.length - 1] = i, this.yr(s2, n, r2, e2, h2);
    }
  }
  Nr(t, i = false) {
    return { Hr: t.$n, Ur: t.$n, $r: t.wt, jr: t.wt, qr: t.Wt[0], Yr: t.Wt[1], Kr: t.Wt[2], Zr: t.Wt[3], Gr: t.Gr ?? 1, Xr: t.ce, zr: i };
  }
  kr(t) {
    const i = this.nh(t), n = this.Ir(t);
    return i.sh !== n && (i.Tr.clear(), i.sh = n), i;
  }
  nh(t) {
    let i = this.Sr.get(t);
    return void 0 === i && (i = { sh: this.Ir(t), Tr: /* @__PURE__ */ new Map() }, this.Sr.set(t, i)), i;
  }
};
var kt = class extends K {
  constructor(t) {
    super(), this.sn = t;
  }
  Qt() {
    return this.sn;
  }
};
var Tt = { Bar: (t, i, n, s) => {
  const e2 = i.upColor, r2 = i.downColor, h2 = u(t(n, s)), a2 = c(h2.Wt[0]) <= c(h2.Wt[3]);
  return { eh: h2.R ?? (a2 ? e2 : r2) };
}, Candlestick: (t, i, n, s) => {
  const e2 = i.upColor, r2 = i.downColor, h2 = i.borderUpColor, a2 = i.borderDownColor, l2 = i.wickUpColor, o2 = i.wickDownColor, _2 = u(t(n, s)), d2 = c(_2.Wt[0]) <= c(_2.Wt[3]);
  return { eh: _2.R ?? (d2 ? e2 : r2), rh: _2.Ht ?? (d2 ? h2 : a2), hh: _2.ah ?? (d2 ? l2 : o2) };
}, Custom: (t, i, n, s) => ({ eh: u(t(n, s)).R ?? i.color }), Area: (t, i, n, s) => {
  const e2 = u(t(n, s));
  return { eh: e2.vt ?? i.lineColor, vt: e2.vt ?? i.lineColor, oh: e2.oh ?? i.topColor, _h: e2._h ?? i.bottomColor };
}, Baseline: (t, i, n, s) => {
  const e2 = u(t(n, s));
  return { eh: e2.Wt[3] >= i.baseValue.price ? i.topLineColor : i.bottomLineColor, uh: e2.uh ?? i.topLineColor, dh: e2.dh ?? i.bottomLineColor, fh: e2.fh ?? i.topFillColor1, ph: e2.ph ?? i.topFillColor2, mh: e2.mh ?? i.bottomFillColor1, wh: e2.wh ?? i.bottomFillColor2 };
}, Line: (t, i, n, s) => {
  const e2 = u(t(n, s));
  return { eh: e2.R ?? i.color, vt: e2.R ?? i.color };
}, Histogram: (t, i, n, s) => ({ eh: u(t(n, s)).R ?? i.color }) };
var Rt = class {
  constructor(t) {
    this.Mh = (t2, i) => void 0 !== i ? i.Wt : this.Re.Un().gh(t2), this.Re = t, this.bh = Tt[t.Sh()];
  }
  xh(t, i) {
    return this.bh(this.Mh, this.Re.N(), t, i);
  }
};
function Dt(t, i, n, s, e2 = 0, r2 = i.length) {
  let h2 = r2 - e2;
  for (; 0 < h2; ) {
    const r3 = h2 >> 1, a2 = e2 + r3;
    s(i[a2], n) === t ? (e2 = a2 + 1, h2 -= r3 + 1) : h2 = r3;
  }
  return e2;
}
var Vt = Dt.bind(null, true);
var It = Dt.bind(null, false);
var Bt;
!(function(t) {
  t[t.NearestLeft = -1] = "NearestLeft", t[t.None = 0] = "None", t[t.NearestRight = 1] = "NearestRight";
})(Bt || (Bt = {}));
var At = 30;
var Et = class {
  constructor() {
    this.Ch = [], this.yh = /* @__PURE__ */ new Map(), this.Ph = /* @__PURE__ */ new Map(), this.kh = [];
  }
  Th() {
    return this.Rh() > 0 ? this.Ch[this.Ch.length - 1] : null;
  }
  Dh() {
    return this.Rh() > 0 ? this.Vh(0) : null;
  }
  Qn() {
    return this.Rh() > 0 ? this.Vh(this.Ch.length - 1) : null;
  }
  Rh() {
    return this.Ch.length;
  }
  Gi() {
    return 0 === this.Rh();
  }
  ze(t) {
    return null !== this.Ih(t, 0);
  }
  gh(t) {
    return this.Hn(t);
  }
  Hn(t, i = 0) {
    const n = this.Ih(t, i);
    return null === n ? null : { ...this.Bh(n), $n: this.Vh(n) };
  }
  Ah() {
    return this.Ch;
  }
  Eh(t, i, n) {
    if (this.Gi()) return null;
    let s = null;
    for (const e2 of n) {
      s = Lt(s, this.Lh(t, i, e2));
    }
    return s;
  }
  ht(t) {
    this.Ph.clear(), this.yh.clear(), this.Ch = t, this.kh = t.map((t2) => t2.$n);
  }
  Oh() {
    return this.kh;
  }
  Vh(t) {
    return this.Ch[t].$n;
  }
  Bh(t) {
    return this.Ch[t];
  }
  Ih(t, i) {
    const n = this.zh(t);
    if (null === n && 0 !== i) switch (i) {
      case -1:
        return this.Nh(t);
      case 1:
        return this.Fh(t);
      default:
        throw new TypeError("Unknown search mode");
    }
    return n;
  }
  Nh(t) {
    let i = this.Wh(t);
    return i > 0 && (i -= 1), i !== this.Ch.length && this.Vh(i) < t ? i : null;
  }
  Fh(t) {
    const i = this.Hh(t);
    return i !== this.Ch.length && t < this.Vh(i) ? i : null;
  }
  zh(t) {
    const i = this.Wh(t);
    return i === this.Ch.length || t < this.Ch[i].$n ? null : i;
  }
  Wh(t) {
    return Vt(this.Ch, t, (t2, i) => t2.$n < i);
  }
  Hh(t) {
    return It(this.Ch, t, (t2, i) => t2.$n > i);
  }
  Uh(t, i, n) {
    let s = null;
    for (let e2 = t; e2 < i; e2++) {
      const t2 = this.Ch[e2].Wt[n];
      Number.isNaN(t2) || (null === s ? s = { $h: t2, jh: t2 } : (t2 < s.$h && (s.$h = t2), t2 > s.jh && (s.jh = t2)));
    }
    return s;
  }
  Lh(t, i, n) {
    if (this.Gi()) return null;
    let s = null;
    const e2 = u(this.Dh()), r2 = u(this.Qn()), h2 = Math.max(t, e2), a2 = Math.min(i, r2), l2 = Math.ceil(h2 / At) * At, o2 = Math.max(l2, Math.floor(a2 / At) * At);
    {
      const t2 = this.Wh(h2), e3 = this.Hh(Math.min(a2, l2, i));
      s = Lt(s, this.Uh(t2, e3, n));
    }
    let _2 = this.yh.get(n);
    void 0 === _2 && (_2 = /* @__PURE__ */ new Map(), this.yh.set(n, _2));
    for (let t2 = Math.max(l2 + 1, h2); t2 < o2; t2 += At) {
      const i2 = Math.floor(t2 / At);
      let e3 = _2.get(i2);
      if (void 0 === e3) {
        const t3 = this.Wh(i2 * At), s2 = this.Hh((i2 + 1) * At - 1);
        e3 = this.Uh(t3, s2, n), _2.set(i2, e3);
      }
      s = Lt(s, e3);
    }
    {
      const t2 = this.Wh(o2), i2 = this.Hh(a2);
      s = Lt(s, this.Uh(t2, i2, n));
    }
    return s;
  }
};
function Lt(t, i) {
  if (null === t) return i;
  if (null === i) return t;
  return { $h: Math.min(t.$h, i.$h), jh: Math.max(t.jh, i.jh) };
}
function Ot() {
  return new Et();
}
var zt = { setLineStyle: a };
var Nt = class {
  constructor(t) {
    this.qh = t;
  }
  st(t, i, n) {
    this.qh.draw(t, zt);
  }
  Yh(t, i, n) {
    this.qh.drawBackground?.(t, zt);
  }
};
var Ft = class {
  constructor(t) {
    this.Ls = null, this.Kh = t;
  }
  Tt() {
    const t = this.Kh.renderer();
    if (null === t) return null;
    if (this.Ls?.Zh === t) return this.Ls.Gh;
    const i = new Nt(t);
    return this.Ls = { Zh: t, Gh: i }, i;
  }
  Xh() {
    return this.Kh.zOrder?.() ?? "normal";
  }
};
var Wt = class {
  constructor(t) {
    this.Jh = null, this.Qh = t;
  }
  ta() {
    return this.Qh;
  }
  Nn() {
    this.Qh.updateAllViews?.();
  }
  ia() {
    const t = this.Qh.paneViews?.() ?? [];
    if (this.Jh?.Zh === t) return this.Jh.Gh;
    const i = t.map((t2) => new Ft(t2));
    return this.Jh = { Zh: t, Gh: i }, i;
  }
  Qs(t, i) {
    return this.Qh.hitTest?.(t, i) ?? null;
  }
};
var Ht = class extends Wt {
  cn() {
    return [];
  }
  jn() {
    return this.na("normal");
  }
  sa() {
    return this.na("top");
  }
  ea() {
    return this.na("bottom");
  }
  na(t) {
    return this.ia().filter((i) => i.Xh() === t);
  }
};
var Ut = class {
  constructor(t) {
    this.qh = t;
  }
  st(t, i, n) {
    this.qh.draw(t, zt);
  }
  Yh(t, i, n) {
    this.qh.drawBackground?.(t, zt);
  }
};
var $t = class {
  constructor(t) {
    this.Ls = null, this.Kh = t;
  }
  Tt() {
    const t = this.Kh.renderer();
    if (null === t) return null;
    if (this.Ls?.Zh === t) return this.Ls.Gh;
    const i = new Ut(t);
    return this.Ls = { Zh: t, Gh: i }, i;
  }
  Xh() {
    return this.Kh.zOrder?.() ?? "normal";
  }
};
function jt(t) {
  return { ri: t.text(), Ai: t.coordinate(), Ii: t.fixedCoordinate?.(), R: t.textColor(), G: t.backColor(), Vt: t.visible?.() ?? true, pi: t.tickVisible?.() ?? true };
}
var qt = class {
  constructor(t, i) {
    this.Xt = new q(), this.ra = t, this.ha = i;
  }
  Tt() {
    return this.Xt.ht({ nn: this.ha.nn(), ...jt(this.ra) }), this.Xt;
  }
};
var Yt = class extends U {
  constructor(t, i) {
    super(), this.ra = t, this.Ki = i;
  }
  Yi(t, i, n) {
    const s = jt(this.ra);
    n.G = s.G, t.R = s.R;
    const e2 = 2 / 12 * this.Ki.P();
    n.Ti = e2, n.Ri = e2, n.Ai = s.Ai, n.Ii = s.Ii, t.ri = s.ri, t.Vt = s.Vt, t.pi = s.pi;
  }
};
var Kt = class extends Wt {
  constructor(t, i) {
    super(t), this.aa = null, this.la = null, this.oa = null, this._a = null, this.Re = i;
  }
  dn() {
    const t = this.Qh.timeAxisViews?.() ?? [];
    if (this.aa?.Zh === t) return this.aa.Gh;
    const i = this.Re.Qt().At(), n = t.map((t2) => new qt(t2, i));
    return this.aa = { Zh: t, Gh: n }, n;
  }
  qn() {
    const t = this.Qh.priceAxisViews?.() ?? [];
    if (this.la?.Zh === t) return this.la.Gh;
    const i = this.Re.Ft(), n = t.map((t2) => new Yt(t2, i));
    return this.la = { Zh: t, Gh: n }, n;
  }
  ua() {
    const t = this.Qh.priceAxisPaneViews?.() ?? [];
    if (this.oa?.Zh === t) return this.oa.Gh;
    const i = t.map((t2) => new $t(t2));
    return this.oa = { Zh: t, Gh: i }, i;
  }
  ca() {
    const t = this.Qh.timeAxisPaneViews?.() ?? [];
    if (this._a?.Zh === t) return this._a.Gh;
    const i = t.map((t2) => new $t(t2));
    return this._a = { Zh: t, Gh: i }, i;
  }
  da(t, i) {
    return this.Qh.autoscaleInfo?.(t, i) ?? null;
  }
};
function Zt(t, i, n, s) {
  t.forEach((t2) => {
    i(t2).forEach((t3) => {
      t3.Xh() === n && s.push(t3);
    });
  });
}
function Gt(t) {
  return t.ia();
}
function Xt(t) {
  return t.ua();
}
function Jt(t) {
  return t.ca();
}
var Qt = ["Area", "Line", "Baseline"];
var ti = class extends kt {
  constructor(t, i, n, s, e2) {
    super(t), this.qt = Ot(), this.pr = new vt(this), this.fa = [], this.pa = new ct(this), this.va = null, this.ma = null, this.wa = null, this.Ma = [], this.ga = new Pt(), this.ba = /* @__PURE__ */ new Map(), this.Sa = null, this.yn = n, this.xa = i;
    const r2 = new mt(this);
    if (this.mn = [r2], this.vr = new lt(r2, this, t), Qt.includes(this.xa) && (this.va = new pt(this)), this.Ca(), this.Kh = s(this, this.Qt(), e2), "Custom" === this.xa) {
      const t2 = this.Kh;
      t2.ya && this.Pa(t2.ya);
    }
  }
  m() {
    null !== this.wa && clearTimeout(this.wa);
  }
  He(t) {
    return this.yn.priceLineColor || t;
  }
  Le(t) {
    const i = { Oe: true }, n = this.Ft();
    if (this.Qt().At().Gi() || n.Gi() || this.qt.Gi()) return i;
    const s = this.Qt().At().Ee(), e2 = this.Lt();
    if (null === s || null === e2) return i;
    let r2, h2;
    if (t) {
      const t2 = this.qt.Th();
      if (null === t2) return i;
      r2 = t2, h2 = t2.$n;
    } else {
      const t2 = this.qt.Hn(s.bi(), -1);
      if (null === t2) return i;
      if (r2 = this.qt.gh(t2.$n), null === r2) return i;
      h2 = t2.$n;
    }
    const a2 = r2.Wt[3], l2 = this.ka().xh(h2, { Wt: r2 }), o2 = n.Nt(a2, e2.Wt);
    return { Oe: false, Mt: a2, ri: n.Ji(a2, e2.Wt), Ye: n.Ta(a2), Ke: n.Ra(a2, e2.Wt), R: l2.eh, Ai: o2, $n: h2 };
  }
  ka() {
    return null !== this.ma || (this.ma = new Rt(this)), this.ma;
  }
  N() {
    return this.yn;
  }
  mr(t) {
    const i = this.Qt(), { priceScaleId: n, visible: s, priceFormat: e2 } = t;
    void 0 !== n && n !== this.yn.priceScaleId && i.Da(this, n), void 0 !== s && s !== this.yn.visible && i.Va();
    const r2 = void 0 !== t.conflationThresholdFactor;
    p(this.yn, t), Object.prototype.hasOwnProperty.call(t, "autoscaleInfoProvider") && void 0 === t.autoscaleInfoProvider && (this.yn.autoscaleInfoProvider = void 0), r2 && (this.ba.clear(), this.Qt().wr()), void 0 !== e2 && (this.Ca(), i.Ia()), i.Ba(this), i.Aa(), this.Kh.Pt("options");
  }
  ht(t, i) {
    this.qt.ht(t), this.ba.clear();
    const n = this.Qt().At().N();
    n.enableConflation && n.precomputeConflationOnInit && this.Ea(n.precomputeConflationPriority), this.La(), null !== this.va && (i && i.Oa ? this.va.Ve() : 0 === t.length && this.va.De());
    const s = this.Qt().Ks(this);
    this.Qt().za(s), this.Qt().Ba(this), this.Qt().Aa(), this.Qt().wr();
  }
  La() {
    this.Kh.Pt("data");
  }
  Na(t) {
    const i = new yt(this, t);
    return this.fa.push(i), this.Qt().Ba(this), i;
  }
  Fa(t) {
    const i = this.fa.indexOf(t);
    -1 !== i && this.fa.splice(i, 1), this.Qt().Ba(this);
  }
  Wa() {
    return this.fa;
  }
  Sh() {
    return this.xa;
  }
  Lt() {
    const t = this.Ha();
    return null === t ? null : { Wt: t.Wt[3], Ua: t.wt };
  }
  Ha() {
    const t = this.Qt().At().Ee();
    if (null === t) return null;
    const i = t.$a();
    return this.qt.Hn(i, 1);
  }
  Un() {
    return this.qt;
  }
  Pa(t) {
    this.Sa = t, this.ba.clear();
  }
  ja() {
    return !!this.Qt().At().N().enableConflation && this.qa() > 1;
  }
  Dr(t) {
    if (!this.ja()) return;
    const i = this.qa();
    if (!this.ba.has(i)) return;
    const n = "Custom" === this.xa, s = n && this.Sa || void 0, e2 = n && this.Kh.Ya ? (t2) => {
      const i2 = t2, n2 = this.Kh.Ya(i2);
      return Array.isArray(n2) ? n2 : ["number" == typeof n2 ? n2 : 0];
    } : void 0, r2 = this.ga.Dr(this.qt.Ah(), t, i, s, n, e2), h2 = Ot();
    h2.ht(r2), this.ba.set(i, h2);
  }
  Ka() {
    const t = this.Qt().At().N().enableConflation;
    if ("Custom" === this.xa && null === this.Sa) return this.qt;
    if (!t) return this.qt;
    const i = this.qa(), n = this.ba.get(i);
    if (n) return n;
    this.Za(i);
    return this.ba.get(i) ?? this.qt;
  }
  Ga(t) {
    const i = this.qt.gh(t);
    return null === i ? null : "Bar" === this.xa || "Candlestick" === this.xa || "Custom" === this.xa ? { qr: i.Wt[0], Yr: i.Wt[1], Kr: i.Wt[2], Zr: i.Wt[3] } : i.Wt[3];
  }
  sa(t) {
    const i = [];
    Zt(this.Ma, Gt, "top", i);
    const n = this.va;
    return null !== n && n.Vt() ? (null === this.wa && n.Be() && (this.wa = setTimeout(() => {
      this.wa = null, this.Qt().Xa();
    }, 0)), n.Ie(), i.unshift(n), i) : i;
  }
  jn() {
    const t = [];
    this.Ja() || t.push(this.pa), t.push(this.Kh, this.pr);
    const i = this.fa.map((t2) => t2.Mr());
    return t.push(...i), Zt(this.Ma, Gt, "normal", t), t;
  }
  Qa() {
    const t = this.Kh.Qa?.() ?? null;
    if (null === t) return null;
    const i = [];
    this.Ja() || i.push(this.pa), i.push(...t.tl), Zt(this.Ma, Gt, "normal", i);
    const n = [];
    n.push(...t.sa, this.pr);
    const s = this.fa.map((t2) => t2.Mr());
    return n.push(...s), { tl: i, sa: n };
  }
  ea() {
    return this.il(Gt, "bottom");
  }
  nl(t) {
    return this.il(Xt, t);
  }
  sl(t) {
    return this.il(Jt, t);
  }
  el(t, i) {
    return this.Ma.map((n) => n.Qs(t, i)).filter((t2) => null !== t2);
  }
  cn() {
    return [this.vr, ...this.fa.map((t) => t.gr())];
  }
  qn(t, i) {
    if (i !== this.hn && !this.Ja()) return [];
    const n = [...this.mn];
    for (const t2 of this.fa) n.push(t2.br());
    return this.Ma.forEach((t2) => {
      n.push(...t2.qn());
    }), n;
  }
  dn() {
    const t = [];
    return this.Ma.forEach((i) => {
      t.push(...i.dn());
    }), t;
  }
  da(t, i) {
    if (null != this.yn.autoscaleInfoProvider) {
      const n = this.yn.autoscaleInfoProvider(() => {
        const n2 = this.rl(t, i);
        return null === n2 ? null : n2.er();
      });
      return gt.rr(n);
    }
    return this.rl(t, i);
  }
  Zh() {
    const t = this.yn.priceFormat;
    return t.base ?? 1 / t.minMove;
  }
  hl() {
    return this.al;
  }
  Nn() {
    this.Kh.Pt();
    for (const t of this.mn) t.Pt();
    for (const t of this.fa) t.Pt();
    this.pr.Pt(), this.pa.Pt(), this.va?.Pt(), this.Ma.forEach((t) => t.Nn());
  }
  Ft() {
    return u(super.Ft());
  }
  Et(t) {
    if (!(("Line" === this.xa || "Area" === this.xa || "Baseline" === this.xa) && this.yn.crosshairMarkerVisible)) return null;
    const i = this.qt.gh(t);
    if (null === i) return null;
    return { Mt: i.Wt[3], ft: this.ll(), Ht: this.ol(), zt: this._l(), Ot: this.ul(t) };
  }
  Ue() {
    return this.yn.title;
  }
  Vt() {
    return this.yn.visible;
  }
  cl(t) {
    this.Ma.push(new Kt(t, this));
  }
  dl(t) {
    this.Ma = this.Ma.filter((i) => i.ta() !== t);
  }
  fl() {
    if ("Custom" === this.xa) return (t) => this.Kh.Ya(t);
  }
  pl() {
    if ("Custom" === this.xa) return (t) => this.Kh.vl(t);
  }
  ml() {
    return this.qt.Oh();
  }
  Ja() {
    return !X2(this.Ft().wl());
  }
  rl(t, i) {
    if (!m(t) || !m(i) || this.qt.Gi()) return null;
    const n = "Line" === this.xa || "Area" === this.xa || "Baseline" === this.xa || "Histogram" === this.xa ? [3] : [2, 1], s = this.qt.Eh(t, i, n);
    let e2 = null !== s ? new Mt(s.$h, s.jh) : null, r2 = null;
    if ("Histogram" === this.Sh()) {
      const t2 = this.yn.base, i2 = new Mt(t2, t2);
      e2 = null !== e2 ? e2.Ss(i2) : i2;
    }
    return this.Ma.forEach((n2) => {
      const s2 = n2.da(t, i);
      if (s2?.priceRange) {
        const t2 = new Mt(s2.priceRange.minValue, s2.priceRange.maxValue);
        e2 = null !== e2 ? e2.Ss(t2) : t2;
      }
      s2?.margins && (r2 = s2.margins);
    }), new gt(e2, r2);
  }
  ll() {
    switch (this.xa) {
      case "Line":
      case "Area":
      case "Baseline":
        return this.yn.crosshairMarkerRadius;
    }
    return 0;
  }
  ol() {
    switch (this.xa) {
      case "Line":
      case "Area":
      case "Baseline": {
        const t = this.yn.crosshairMarkerBorderColor;
        if (0 !== t.length) return t;
      }
    }
    return null;
  }
  _l() {
    switch (this.xa) {
      case "Line":
      case "Area":
      case "Baseline":
        return this.yn.crosshairMarkerBorderWidth;
    }
    return 0;
  }
  ul(t) {
    switch (this.xa) {
      case "Line":
      case "Area":
      case "Baseline": {
        const t2 = this.yn.crosshairMarkerBackgroundColor;
        if (0 !== t2.length) return t2;
      }
    }
    return this.ka().xh(t).eh;
  }
  Ca() {
    switch (this.yn.priceFormat.type) {
      case "custom": {
        const t = this.yn.priceFormat.formatter;
        this.al = { format: t, formatTickmarks: this.yn.priceFormat.tickmarksFormatter ?? ((i) => i.map(t)) };
        break;
      }
      case "volume":
        this.al = new et(this.yn.priceFormat.precision);
        break;
      case "percent":
        this.al = new st(Math.pow(10, this.yn.priceFormat.precision));
        break;
      default: {
        const t = Math.pow(10, this.yn.priceFormat.precision);
        this.al = new nt(t, this.yn.priceFormat.minMove * t);
      }
    }
    null !== this.hn && this.hn.Ml();
  }
  il(t, i) {
    const n = [];
    return Zt(this.Ma, t, i, n), n;
  }
  qa() {
    const { gl: t, bl: i, Sl: n } = this.xl();
    return this.ga.Cr(t, i, n);
  }
  xl() {
    const t = this.Qt().At(), i = t.gl(), n = window.devicePixelRatio || 1, s = t.N().conflationThresholdFactor;
    return { gl: i, bl: n, Sl: this.yn.conflationThresholdFactor ?? s ?? 1 };
  }
  Cl(t) {
    const i = this.qt.Ah();
    let n;
    if ("Custom" === this.xa && null !== this.Sa) {
      const s2 = this.fl();
      if (!s2) throw new Error(St);
      n = this.ga.yr(i, t, this.Sa, true, (t2) => s2(t2));
    } else n = this.ga.yr(i, t);
    const s = Ot();
    return s.ht(n), s;
  }
  Za(t) {
    const i = this.Cl(t);
    this.ba.set(t, i);
  }
  Ea(t) {
    if ("Custom" === this.xa && (null === this.Sa || !this.fl())) return;
    this.ba.clear();
    const i = this.Qt().At().yl();
    for (const n of i) {
      const i2 = () => {
        this.Pl(n);
      }, s = "object" == typeof window && window || "object" == typeof self && self || void 0;
      s?.scheduler?.postTask ? s.scheduler.postTask(() => {
        i2();
      }, { priority: t }) : Promise.resolve().then(() => i2());
    }
  }
  Pl(t) {
    if (this.ba.has(t)) return;
    if (0 === this.qt.Ah().length) return;
    const i = this.Cl(t);
    this.ba.set(t, i);
  }
};
var ii = [3];
var ni = [0, 1, 2, 3];
var si = class {
  constructor(t) {
    this.yn = t;
  }
  kl(t, i, n) {
    let s = t;
    if (0 === this.yn.mode) return s;
    const e2 = n.kn(), r2 = e2.Lt();
    if (null === r2) return s;
    const h2 = e2.Nt(t, r2), a2 = n.Tl().filter((t2) => t2 instanceof ti).reduce((t2, s2) => {
      if (n.Zs(s2) || !s2.Vt()) return t2;
      const e3 = s2.Ft(), r3 = s2.Un();
      if (e3.Gi() || !r3.ze(i)) return t2;
      const h3 = r3.gh(i);
      if (null === h3) return t2;
      const a3 = c(s2.Lt()), l3 = 3 === this.yn.mode ? ni : ii;
      return t2.concat(l3.map((t3) => e3.Nt(h3.Wt[t3], a3.Wt)));
    }, []);
    if (0 === a2.length) return s;
    a2.sort((t2, i2) => Math.abs(t2 - h2) - Math.abs(i2 - h2));
    const l2 = a2[0];
    return s = e2.Tn(l2, r2), s;
  }
};
function ei(t, i, n) {
  return Math.min(Math.max(t, i), n);
}
function ri(t, i, n) {
  return i - t <= n;
}
function hi(t) {
  const i = Math.ceil(t);
  return i % 2 == 0 ? i - 1 : i;
}
var ai = class extends D {
  constructor() {
    super(...arguments), this.qt = null;
  }
  ht(t) {
    this.qt = t;
  }
  et({ context: t, bitmapSize: i, horizontalPixelRatio: n, verticalPixelRatio: s }) {
    if (null === this.qt) return;
    const e2 = Math.max(1, Math.floor(n));
    t.lineWidth = e2, (function(t2, i2) {
      t2.save(), t2.lineWidth % 2 && t2.translate(0.5, 0.5), i2(), t2.restore();
    })(t, () => {
      const r2 = u(this.qt);
      if (r2.Rl) {
        t.strokeStyle = r2.Dl, a(t, r2.Vl), t.beginPath();
        for (const s2 of r2.Il) {
          const r3 = Math.round(s2.Bl * n);
          t.moveTo(r3, -e2), t.lineTo(r3, i.height + e2);
        }
        t.stroke();
      }
      if (r2.Al) {
        t.strokeStyle = r2.El, a(t, r2.Ll), t.beginPath();
        for (const n2 of r2.Ol) {
          const r3 = Math.round(n2.Bl * s);
          t.moveTo(-e2, r3), t.lineTo(i.width + e2, r3);
        }
        t.stroke();
      }
    });
  }
};
var li = class {
  constructor(t) {
    this.Xt = new ai(), this.xt = true, this.yt = t;
  }
  Pt() {
    this.xt = true;
  }
  Tt() {
    if (this.xt) {
      const t = this.yt.Qt().N().grid, i = { Al: t.horzLines.visible, Rl: t.vertLines.visible, El: t.horzLines.color, Dl: t.vertLines.color, Ll: t.horzLines.style, Vl: t.vertLines.style, Ol: this.yt.kn().zl(), Il: (this.yt.Qt().At().zl() || []).map((t2) => ({ Bl: t2.coord })) };
      this.Xt.ht(i), this.xt = false;
    }
    return this.Xt;
  }
};
var oi = class {
  constructor(t) {
    this.Kh = new li(t);
  }
  Mr() {
    return this.Kh;
  }
};
var _i = { Nl: 4, Fl: 1e-4 };
function ui(t, i) {
  const n = 100 * (t - i) / i;
  return i < 0 ? -n : n;
}
function ci(t, i) {
  const n = ui(t.Qe(), i), s = ui(t.tr(), i);
  return new Mt(n, s);
}
function di(t, i) {
  const n = 100 * (t - i) / i + 100;
  return i < 0 ? -n : n;
}
function fi(t, i) {
  const n = di(t.Qe(), i), s = di(t.tr(), i);
  return new Mt(n, s);
}
function pi(t, i) {
  const n = Math.abs(t);
  if (n < 1e-15) return 0;
  const s = Math.log10(n + i.Fl) + i.Nl;
  return t < 0 ? -s : s;
}
function vi(t, i) {
  const n = Math.abs(t);
  if (n < 1e-15) return 0;
  const s = Math.pow(10, n - i.Nl) - i.Fl;
  return t < 0 ? -s : s;
}
function mi(t, i) {
  if (null === t) return null;
  const n = pi(t.Qe(), i), s = pi(t.tr(), i);
  return new Mt(n, s);
}
function wi(t, i) {
  if (null === t) return null;
  const n = vi(t.Qe(), i), s = vi(t.tr(), i);
  return new Mt(n, s);
}
function Mi(t) {
  if (null === t) return _i;
  const i = Math.abs(t.tr() - t.Qe());
  if (i >= 1 || i < 1e-15) return _i;
  const n = Math.ceil(Math.abs(Math.log10(i))), s = _i.Nl + n;
  return { Nl: s, Fl: 1 / Math.pow(10, s) };
}
var gi = class {
  constructor(t, i) {
    if (this.Wl = t, this.Hl = i, (function(t2) {
      if (t2 < 0) return false;
      if (t2 > 1e18) return true;
      for (let i2 = t2; i2 > 1; i2 /= 10) if (i2 % 10 != 0) return false;
      return true;
    })(this.Wl)) this.Ul = [2, 2.5, 2];
    else {
      this.Ul = [];
      for (let t2 = this.Wl; 1 !== t2; ) {
        if (t2 % 2 == 0) this.Ul.push(2), t2 /= 2;
        else {
          if (t2 % 5 != 0) throw new Error("unexpected base");
          this.Ul.push(2, 2.5), t2 /= 5;
        }
        if (this.Ul.length > 100) throw new Error("something wrong with base");
      }
    }
  }
  $l(t, i, n) {
    const s = 0 === this.Wl ? 0 : 1 / this.Wl;
    let e2 = Math.pow(10, Math.max(0, Math.ceil(Math.log10(t - i)))), r2 = 0, h2 = this.Hl[0];
    for (; ; ) {
      const t2 = ri(e2, s, 1e-14) && e2 > s + 1e-14, i2 = ri(e2, n * h2, 1e-14), a3 = ri(e2, 1, 1e-14);
      if (!(t2 && i2 && a3)) break;
      e2 /= h2, h2 = this.Hl[++r2 % this.Hl.length];
    }
    if (e2 <= s + 1e-14 && (e2 = s), e2 = Math.max(1, e2), this.Ul.length > 0 && (a2 = e2, l2 = 1, o2 = 1e-14, Math.abs(a2 - l2) < o2)) for (r2 = 0, h2 = this.Ul[0]; ri(e2, n * h2, 1e-14) && e2 > s + 1e-14; ) e2 /= h2, h2 = this.Ul[++r2 % this.Ul.length];
    var a2, l2, o2;
    return e2;
  }
};
var bi = class {
  constructor(t, i, n, s) {
    this.jl = [], this.Ki = t, this.Wl = i, this.ql = n, this.Yl = s;
  }
  $l(t, i) {
    if (t < i) throw new Error("high < low");
    const n = this.Ki.$t(), s = (t - i) * this.Kl() / n, e2 = new gi(this.Wl, [2, 2.5, 2]), r2 = new gi(this.Wl, [2, 2, 2.5]), h2 = new gi(this.Wl, [2.5, 2, 2]), a2 = [];
    return a2.push(e2.$l(t, i, s), r2.$l(t, i, s), h2.$l(t, i, s)), (function(t2) {
      if (t2.length < 1) throw Error("array is empty");
      let i2 = t2[0];
      for (let n2 = 1; n2 < t2.length; ++n2) t2[n2] < i2 && (i2 = t2[n2]);
      return i2;
    })(a2);
  }
  Zl() {
    const t = this.Ki, i = t.Lt();
    if (null === i) return void (this.jl = []);
    const n = t.$t(), s = this.ql(n - 1, i), e2 = this.ql(0, i), r2 = this.Ki.N().entireTextOnly ? this.Gl() / 2 : 0, h2 = r2, a2 = n - 1 - r2, l2 = Math.max(s, e2), o2 = Math.min(s, e2);
    if (l2 === o2) return void (this.jl = []);
    const _2 = this.$l(l2, o2);
    if (this.Xl(i, _2, l2, o2, h2, a2), t.Jl() && this.Ql(_2, o2, l2)) {
      const t2 = this.Ki.io();
      this.no(i, _2, h2, a2, t2, 2 * t2);
    }
    const u2 = this.jl.map((t2) => t2.so), c2 = this.Ki.eo(u2);
    for (let t2 = 0; t2 < this.jl.length; t2++) this.jl[t2].ro = c2[t2];
  }
  zl() {
    return this.jl;
  }
  Gl() {
    return this.Ki.P();
  }
  Kl() {
    return Math.ceil(this.Gl() * this.Ki.N().tickMarkDensity);
  }
  Xl(t, i, n, s, e2, r2) {
    const h2 = this.jl, a2 = this.Ki;
    let l2 = n % i;
    l2 += l2 < 0 ? i : 0;
    const o2 = n >= s ? 1 : -1;
    let _2 = null, u2 = 0;
    for (let c2 = n - l2; c2 > s; c2 -= i) {
      const n2 = this.Yl(c2, t, true);
      null !== _2 && Math.abs(n2 - _2) < this.Kl() || (n2 < e2 || n2 > r2 || (u2 < h2.length ? (h2[u2].Bl = n2, h2[u2].ro = a2.ho(c2), h2[u2].so = c2) : h2.push({ Bl: n2, ro: a2.ho(c2), so: c2 }), u2++, _2 = n2, a2.ao() && (i = this.$l(c2 * o2, s))));
    }
    h2.length = u2;
  }
  no(t, i, n, s, e2, r2) {
    const h2 = this.jl, a2 = this.lo(t, n, e2, r2), l2 = this.lo(t, s, -r2, -e2), o2 = this.Yl(0, t, true) - this.Yl(i, t, true);
    h2.length > 0 && h2[0].Bl - a2.Bl < o2 / 2 && h2.shift(), h2.length > 0 && l2.Bl - h2[h2.length - 1].Bl < o2 / 2 && h2.pop(), h2.unshift(a2), h2.push(l2);
  }
  lo(t, i, n, s) {
    const e2 = (n + s) / 2, r2 = this.ql(i + n, t), h2 = this.ql(i + s, t), a2 = Math.min(r2, h2), l2 = Math.max(r2, h2), o2 = Math.max(0.1, this.$l(l2, a2)), _2 = this.ql(i + e2, t), u2 = _2 - _2 % o2, c2 = this.Yl(u2, t, true);
    return { ro: this.Ki.ho(u2), Bl: c2, so: u2 };
  }
  Ql(t, i, n) {
    let s = c(this.Ki.lr());
    return this.Ki.ao() && (s = wi(s, this.Ki.oo())), s.Qe() - i < t && n - s.tr() < t;
  }
};
function Si(t) {
  return t.slice().sort((t2, i) => u(t2.ln()) - u(i.ln()));
}
var xi;
!(function(t) {
  t[t.Normal = 0] = "Normal", t[t.Logarithmic = 1] = "Logarithmic", t[t.Percentage = 2] = "Percentage", t[t.IndexedTo100 = 3] = "IndexedTo100";
})(xi || (xi = {}));
var Ci = new st();
var yi = new nt(100, 1);
function Pi(t) {
  return { visible: true, autoScale: true, ...g(t) };
}
var ki = class {
  constructor(t, i, n, s, e2) {
    this._o = 0, this.uo = null, this.hr = null, this.co = null, this.do = { fo: false, po: null }, this.vo = false, this.mo = 0, this.wo = 0, this.Mo = new d(), this.bo = new d(), this.So = [], this.xo = null, this.Co = null, this.yo = null, this.Po = null, this.ko = null, this.al = yi, this.To = Mi(null), this.Ro = t, this.yn = i, this.Do = n, this.Vo = s, this.Io = e2, this.Bo = new bi(this, 100, this.Ao.bind(this), this.Eo.bind(this));
  }
  wl() {
    return this.Ro;
  }
  N() {
    return this.yn;
  }
  mr(t) {
    if (p(this.yn, t), this.Ml(), void 0 !== t.mode && this.Lo({ ue: t.mode }), void 0 !== t.scaleMargins) {
      const i = _(t.scaleMargins.top), n = _(t.scaleMargins.bottom);
      if (i < 0 || i > 1) throw new Error(`Invalid top margin - expect value between 0 and 1, given=${i}`);
      if (n < 0 || n > 1) throw new Error(`Invalid bottom margin - expect value between 0 and 1, given=${n}`);
      if (i + n > 1) throw new Error(`Invalid margins - sum of margins must be less than 1, given=${i + n}`);
      this.Oo(), this.yo = null;
    }
  }
  zo() {
    return this.yn.autoScale;
  }
  No() {
    return this.vo;
  }
  ao() {
    return 1 === this.yn.mode;
  }
  qe() {
    return 2 === this.yn.mode;
  }
  Fo() {
    return 3 === this.yn.mode;
  }
  oo() {
    return this.To;
  }
  ue() {
    return { hs: this.yn.autoScale, Wo: this.yn.invertScale, ue: this.yn.mode };
  }
  Lo(t) {
    const i = this.ue();
    let n = null;
    void 0 !== t.hs && (this.yn.autoScale = t.hs), void 0 !== t.ue && (this.yn.mode = t.ue, 2 !== t.ue && 3 !== t.ue || (this.yn.autoScale = true), this.do.fo = false), 1 === i.ue && t.ue !== i.ue && (!(function(t2, i2) {
      if (null === t2) return false;
      const n2 = vi(t2.Qe(), i2), s2 = vi(t2.tr(), i2);
      return isFinite(n2) && isFinite(s2);
    })(this.hr, this.To) ? this.yn.autoScale = true : (n = wi(this.hr, this.To), null !== n && this.Ho(n))), 1 === t.ue && t.ue !== i.ue && (n = mi(this.hr, this.To), null !== n && this.Ho(n));
    const s = i.ue !== this.yn.mode;
    s && (2 === i.ue || this.qe()) && this.Ml(), s && (3 === i.ue || this.Fo()) && this.Ml(), void 0 !== t.Wo && i.Wo !== t.Wo && (this.yn.invertScale = t.Wo, this.Uo()), this.bo.p(i, this.ue());
  }
  $o() {
    return this.bo;
  }
  P() {
    return this.Do.fontSize;
  }
  $t() {
    return this._o;
  }
  jo(t) {
    this._o !== t && (this._o = t, this.Oo(), this.yo = null);
  }
  qo() {
    if (this.uo) return this.uo;
    const t = this.$t() - this.Yo() - this.Ko();
    return this.uo = t, t;
  }
  lr() {
    return this.Zo(), this.hr;
  }
  Ho(t, i) {
    const n = this.hr;
    (i || null === n && null !== t || null !== n && !n.Xe(t)) && (this.yo = null, this.hr = t);
  }
  Go(t) {
    this.Ho(t), this.Xo(null !== t);
  }
  Gi() {
    return this.Zo(), 0 === this._o || !this.hr || this.hr.Gi();
  }
  Jo(t) {
    return this.Wo() ? t : this.$t() - 1 - t;
  }
  Nt(t, i) {
    return this.qe() ? t = ui(t, i) : this.Fo() && (t = di(t, i)), this.Eo(t, i);
  }
  Qo(t, i, n) {
    this.Zo();
    const s = this.Ko(), e2 = u(this.lr()), r2 = e2.Qe(), h2 = e2.tr(), a2 = this.qo() - 1, l2 = this.Wo(), o2 = a2 / (h2 - r2), _2 = void 0 === n ? 0 : n.from, c2 = void 0 === n ? t.length : n.to, d2 = this.t_();
    for (let n2 = _2; n2 < c2; n2++) {
      const e3 = t[n2], h3 = e3.Mt;
      if (isNaN(h3)) continue;
      let a3 = h3;
      null !== d2 && (a3 = d2(e3.Mt, i));
      const _3 = s + o2 * (a3 - r2), u2 = l2 ? _3 : this._o - 1 - _3;
      e3.ut = u2;
    }
  }
  i_(t, i, n) {
    this.Zo();
    const s = this.Ko(), e2 = u(this.lr()), r2 = e2.Qe(), h2 = e2.tr(), a2 = this.qo() - 1, l2 = this.Wo(), o2 = a2 / (h2 - r2), _2 = void 0 === n ? 0 : n.from, c2 = void 0 === n ? t.length : n.to, d2 = this.t_();
    for (let n2 = _2; n2 < c2; n2++) {
      const e3 = t[n2];
      let h3 = e3.qr, a3 = e3.Yr, _3 = e3.Kr, u2 = e3.Zr;
      null !== d2 && (h3 = d2(e3.qr, i), a3 = d2(e3.Yr, i), _3 = d2(e3.Kr, i), u2 = d2(e3.Zr, i));
      let c3 = s + o2 * (h3 - r2), f2 = l2 ? c3 : this._o - 1 - c3;
      e3.n_ = f2, c3 = s + o2 * (a3 - r2), f2 = l2 ? c3 : this._o - 1 - c3, e3.s_ = f2, c3 = s + o2 * (_3 - r2), f2 = l2 ? c3 : this._o - 1 - c3, e3.e_ = f2, c3 = s + o2 * (u2 - r2), f2 = l2 ? c3 : this._o - 1 - c3, e3.r_ = f2;
    }
  }
  Tn(t, i) {
    const n = this.Ao(t, i);
    return this.h_(n, i);
  }
  h_(t, i) {
    let n = t;
    return this.qe() ? n = (function(t2, i2) {
      return i2 < 0 && (t2 = -t2), t2 / 100 * i2 + i2;
    })(n, i) : this.Fo() && (n = (function(t2, i2) {
      return t2 -= 100, i2 < 0 && (t2 = -t2), t2 / 100 * i2 + i2;
    })(n, i)), n;
  }
  Tl() {
    return this.So;
  }
  Dt() {
    return this.Co || (this.Co = Si(this.So)), this.Co;
  }
  a_(t) {
    -1 === this.So.indexOf(t) && (this.So.push(t), this.Ml(), this.l_());
  }
  o_(t) {
    const i = this.So.indexOf(t);
    if (-1 === i) throw new Error("source is not attached to scale");
    this.So.splice(i, 1), 0 === this.So.length && (this.Lo({ hs: true }), this.Ho(null)), this.Ml(), this.l_();
  }
  Lt() {
    let t = null;
    for (const i of this.So) {
      const n = i.Lt();
      null !== n && ((null === t || n.Ua < t.Ua) && (t = n));
    }
    return null === t ? null : t.Wt;
  }
  Wo() {
    return this.yn.invertScale;
  }
  zl() {
    const t = null === this.Lt();
    if (null !== this.yo && (t || this.yo.__ === t)) return this.yo.zl;
    this.Bo.Zl();
    const i = this.Bo.zl();
    return this.yo = { zl: i, __: t }, this.Mo.p(), i;
  }
  u_() {
    return this.Mo;
  }
  c_(t) {
    this.qe() || this.Fo() || null === this.Po && null === this.co && (this.Gi() || (this.Po = this._o - t, this.co = u(this.lr()).Je()));
  }
  d_(t) {
    if (this.qe() || this.Fo()) return;
    if (null === this.Po) return;
    this.Lo({ hs: false }), (t = this._o - t) < 0 && (t = 0);
    let i = (this.Po + 0.2 * (this._o - 1)) / (t + 0.2 * (this._o - 1));
    const n = u(this.co).Je();
    i = Math.max(i, 0.1), n.nr(i), this.Ho(n);
  }
  f_() {
    this.qe() || this.Fo() || (this.Po = null, this.co = null);
  }
  p_(t) {
    this.zo() || null === this.ko && null === this.co && (this.Gi() || (this.ko = t, this.co = u(this.lr()).Je()));
  }
  v_(t) {
    if (this.zo()) return;
    if (null === this.ko) return;
    const i = u(this.lr()).ir() / (this.qo() - 1);
    let n = t - this.ko;
    this.Wo() && (n *= -1);
    const s = n * i, e2 = u(this.co).Je();
    e2.sr(s), this.Ho(e2, true), this.yo = null;
  }
  m_() {
    this.zo() || null !== this.ko && (this.ko = null, this.co = null);
  }
  hl() {
    return this.al || this.Ml(), this.al;
  }
  Ji(t, i) {
    switch (this.yn.mode) {
      case 2:
        return this.w_(ui(t, i));
      case 3:
        return this.hl().format(di(t, i));
      default:
        return this.dr(t);
    }
  }
  ho(t) {
    switch (this.yn.mode) {
      case 2:
        return this.w_(t);
      case 3:
        return this.hl().format(t);
      default:
        return this.dr(t);
    }
  }
  eo(t) {
    switch (this.yn.mode) {
      case 2:
        return this.M_(t);
      case 3:
        return this.hl().formatTickmarks(t);
      default:
        return this.g_(t);
    }
  }
  Ta(t) {
    return this.dr(t, u(this.xo).hl());
  }
  Ra(t, i) {
    return t = ui(t, i), this.w_(t, Ci);
  }
  b_() {
    return this.So;
  }
  S_(t) {
    this.do = { po: t, fo: false };
  }
  Nn() {
    this.So.forEach((t) => t.Nn());
  }
  Jl() {
    return this.yn.ensureEdgeTickMarksVisible && this.zo();
  }
  io() {
    return this.P() / 2;
  }
  Ml() {
    this.yo = null;
    let t = 1 / 0;
    this.xo = null;
    for (const i2 of this.So) i2.ln() < t && (t = i2.ln(), this.xo = i2);
    let i = 100;
    null !== this.xo && (i = Math.round(this.xo.Zh())), this.al = yi, this.qe() ? (this.al = Ci, i = 100) : this.Fo() ? (this.al = new nt(100, 1), i = 100) : null !== this.xo && (this.al = this.xo.hl()), this.Bo = new bi(this, i, this.Ao.bind(this), this.Eo.bind(this)), this.Bo.Zl();
  }
  l_() {
    this.Co = null;
  }
  x_() {
    return null === this.xo || this.qe() || this.Fo() ? 1 : 1 / this.xo.Zh();
  }
  Xi() {
    return this.Io;
  }
  Xo(t) {
    this.vo = t;
  }
  Yo() {
    return this.Wo() ? this.yn.scaleMargins.bottom * this.$t() + this.wo : this.yn.scaleMargins.top * this.$t() + this.mo;
  }
  Ko() {
    return this.Wo() ? this.yn.scaleMargins.top * this.$t() + this.mo : this.yn.scaleMargins.bottom * this.$t() + this.wo;
  }
  Zo() {
    this.do.fo || (this.do.fo = true, this.C_());
  }
  Oo() {
    this.uo = null;
  }
  Eo(t, i) {
    if (this.Zo(), this.Gi()) return 0;
    t = this.ao() && t ? pi(t, this.To) : t;
    const n = u(this.lr()), s = this.Ko() + (this.qo() - 1) * (t - n.Qe()) / n.ir();
    return this.Jo(s);
  }
  Ao(t, i) {
    if (this.Zo(), this.Gi()) return 0;
    const n = this.Jo(t), s = u(this.lr()), e2 = s.Qe() + s.ir() * ((n - this.Ko()) / (this.qo() - 1));
    return this.ao() ? vi(e2, this.To) : e2;
  }
  Uo() {
    this.yo = null, this.Bo.Zl();
  }
  C_() {
    if (this.No() && !this.zo()) return;
    const t = this.do.po;
    if (null === t) return;
    let i = null;
    const n = this.b_();
    let s = 0, e2 = 0;
    for (const r3 of n) {
      if (!r3.Vt()) continue;
      const n2 = r3.Lt();
      if (null === n2) continue;
      const h3 = r3.da(t.$a(), t.bi());
      let a2 = h3 && h3.lr();
      if (null !== a2) {
        switch (this.yn.mode) {
          case 1:
            a2 = mi(a2, this.To);
            break;
          case 2:
            a2 = ci(a2, n2.Wt);
            break;
          case 3:
            a2 = fi(a2, n2.Wt);
        }
        if (i = null === i ? a2 : i.Ss(u(a2)), null !== h3) {
          const t2 = h3._r();
          null !== t2 && (s = Math.max(s, t2.above), e2 = Math.max(e2, t2.below));
        }
      }
    }
    if (this.Jl() && (s = Math.max(s, this.io()), e2 = Math.max(e2, this.io())), s === this.mo && e2 === this.wo || (this.mo = s, this.wo = e2, this.yo = null, this.Oo()), null !== i) {
      if (i.Qe() === i.tr()) {
        this.ao() && (i = wi(i, this.To));
        const t2 = this.ao() ? 1e-8 : 1e-14, n2 = Math.max(5 * this.x_(), Math.abs(i.Qe()) * t2);
        i = new Mt(i.Qe() - n2, i.tr() + n2), this.ao() && (i = mi(i, this.To));
      }
      if (this.ao()) {
        const t2 = wi(i, this.To), n2 = Mi(t2);
        if (r2 = n2, h2 = this.To, r2.Nl !== h2.Nl || r2.Fl !== h2.Fl) {
          const s2 = null !== this.co ? wi(this.co, this.To) : null;
          this.To = n2, i = mi(t2, n2), null !== s2 && (this.co = mi(s2, n2));
        }
      }
      this.Ho(i);
    } else null === this.hr && (this.Ho(new Mt(-0.5, 0.5)), this.To = Mi(null));
    var r2, h2;
  }
  t_() {
    return this.qe() ? ui : this.Fo() ? di : this.ao() ? (t) => pi(t, this.To) : null;
  }
  y_(t, i, n) {
    return null == i ? (void 0 === n && (n = this.hl()), n.format(t)) : i(t);
  }
  P_(t, i, n) {
    return null == i ? (void 0 === n && (n = this.hl()), n.formatTickmarks(t)) : i(t);
  }
  dr(t, i) {
    return this.y_(t, this.Vo.priceFormatter, i);
  }
  g_(t, i) {
    const n = this.Vo.priceFormatter;
    return this.P_(t, this.Vo.tickmarksPriceFormatter ?? (n ? (t2) => t2.map(n) : void 0), i);
  }
  w_(t, i) {
    return this.y_(t, this.Vo.percentageFormatter, i);
  }
  M_(t, i) {
    const n = this.Vo.percentageFormatter;
    return this.P_(t, this.Vo.tickmarksPercentageFormatter ?? (n ? (t2) => t2.map(n) : void 0), i);
  }
};
function Ti(t) {
  return t instanceof ti;
}
var Ri = class {
  constructor(t, i) {
    this.So = [], this.k_ = /* @__PURE__ */ new Map(), this._o = 0, this.T_ = 0, this.R_ = 1, this.Co = null, this.D_ = null, this.V_ = false, this.vn = true, this.I_ = new d(), this.Ma = [], this.ha = t, this.sn = i, this.B_ = new oi(this);
    const n = i.N();
    this.A_ = this.E_("left", n.leftPriceScale), this.L_ = this.E_("right", n.rightPriceScale), this.A_.$o().i(this.O_.bind(this, this.A_), this), this.L_.$o().i(this.O_.bind(this, this.L_), this), this.z_(n);
  }
  z_(t) {
    if (t.leftPriceScale && this.A_.mr(t.leftPriceScale), t.rightPriceScale && this.L_.mr(t.rightPriceScale), t.localization && (this.A_.Ml(), this.L_.Ml()), t.overlayPriceScales) {
      const i = Array.from(this.k_.values());
      for (const n of i) {
        const i2 = u(n[0].Ft());
        i2.mr(t.overlayPriceScales), t.localization && i2.Ml();
      }
    }
  }
  N_(t) {
    switch (t) {
      case "left":
        return this.A_;
      case "right":
        return this.L_;
    }
    return this.k_.has(t) ? _(this.k_.get(t))[0].Ft() : null;
  }
  m() {
    this.Qt().F_().u(this), this.A_.$o().u(this), this.L_.$o().u(this), this.So.forEach((t) => {
      t.m && t.m();
    }), this.Ma = this.Ma.filter((t) => {
      const i = t.ta();
      return i.detached && i.detached(), false;
    }), this.I_.p();
  }
  W_() {
    return this.R_;
  }
  H_(t) {
    this.R_ = t;
  }
  Qt() {
    return this.sn;
  }
  nn() {
    return this.T_;
  }
  $t() {
    return this._o;
  }
  U_(t) {
    this.T_ = t, this.j_();
  }
  jo(t) {
    this._o = t, this.A_.jo(t), this.L_.jo(t), this.So.forEach((i) => {
      if (this.Zs(i)) {
        const n = i.Ft();
        null !== n && n.jo(t);
      }
    }), this.j_();
  }
  q_(t) {
    this.V_ = t;
  }
  Y_() {
    return this.V_;
  }
  K_(t) {
    this.vn = t;
  }
  Vt() {
    return this.vn;
  }
  Z_() {
    return this.So.filter(Ti);
  }
  Tl() {
    return this.So;
  }
  Zs(t) {
    const i = t.Ft();
    return null === i || this.A_ !== i && this.L_ !== i;
  }
  a_(t, i, n) {
    this.G_(t, i, n ? t.ln() : this.So.length);
  }
  o_(t, i) {
    const n = this.So.indexOf(t);
    o(-1 !== n, "removeDataSource: invalid data source"), this.So.splice(n, 1), i || this.So.forEach((t2, i2) => t2._n(i2));
    const s = u(t.Ft()).wl();
    if (this.k_.has(s)) {
      const i2 = _(this.k_.get(s)), n2 = i2.indexOf(t);
      -1 !== n2 && (i2.splice(n2, 1), 0 === i2.length && this.k_.delete(s));
    }
    const e2 = t.Ft();
    e2 && e2.Tl().indexOf(t) >= 0 && (e2.o_(t), this.X_(e2)), this.J_();
  }
  Xs(t) {
    return t === this.A_ ? "left" : t === this.L_ ? "right" : "overlay";
  }
  Q_() {
    return this.A_;
  }
  tu() {
    return this.L_;
  }
  iu(t, i) {
    t.c_(i);
  }
  nu(t, i) {
    t.d_(i), this.j_();
  }
  su(t) {
    t.f_();
  }
  eu(t, i) {
    t.p_(i);
  }
  ru(t, i) {
    t.v_(i), this.j_();
  }
  hu(t) {
    t.m_();
  }
  j_() {
    this.So.forEach((t) => {
      t.Nn();
    });
  }
  kn() {
    const [t, i] = this.au();
    let n = null;
    return t.N().visible && 0 !== t.Tl().length ? n = t : i.N().visible && 0 !== i.Tl().length ? n = i : 0 !== this.So.length && (n = this.So[0].Ft()), null === n && (n = this.Gs() ?? t), n;
  }
  Gs() {
    const [t, i] = this.au();
    return t.N().visible ? t : i.N().visible ? i : null;
  }
  X_(t) {
    null !== t && t.zo() && this.lu(t);
  }
  ou(t) {
    const i = this.ha.Ee();
    t.Lo({ hs: true }), null !== i && t.S_(i), this.j_();
  }
  _u() {
    this.lu(this.A_), this.lu(this.L_);
  }
  uu() {
    this.X_(this.A_), this.X_(this.L_), this.So.forEach((t) => {
      this.Zs(t) && this.X_(t.Ft());
    }), this.j_(), this.sn.wr();
  }
  Dt() {
    return null === this.Co && (this.Co = Si(this.So)), this.Co;
  }
  cu() {
    const t = this.Dt(), i = this.sn.fu()?.du, n = this.sn.N().hoveredSeriesOnTop, s = this.D_;
    if (null !== s && s.Zh === t && s.pu === i && s.vu === n) return s.mu;
    const e2 = (function(t2, i2, n2) {
      if (!n2) return t2;
      const s2 = t2.indexOf(i2);
      if (-1 === s2 || s2 === t2.length - 1) return t2;
      const e3 = [];
      for (let i3 = 0; i3 < t2.length; i3++) i3 !== s2 && e3.push(t2[i3]);
      return e3.push(t2[s2]), e3;
    })(t, i, n);
    return this.D_ = { Zh: t, pu: i, vu: n, mu: e2 }, e2;
  }
  wu(t, i) {
    i = ei(i, 0, this.So.length - 1);
    const n = this.So.indexOf(t);
    o(-1 !== n, "setSeriesOrder: invalid data source"), this.So.splice(n, 1), this.So.splice(i, 0, t), this.So.forEach((t2, i2) => t2._n(i2)), this.J_();
    for (const t2 of [this.A_, this.L_]) t2.l_(), t2.Ml();
    this.sn.wr();
  }
  It() {
    return this.Dt().filter(Ti);
  }
  Mu() {
    return this.I_;
  }
  gu() {
    return this.B_;
  }
  cl(t) {
    this.Ma.push(new Ht(t));
  }
  dl(t) {
    this.Ma = this.Ma.filter((i) => i.ta() !== t), t.detached && t.detached(), this.sn.wr();
  }
  bu() {
    return this.Ma;
  }
  el(t, i) {
    return this.Ma.map((n) => n.Qs(t, i)).filter((t2) => null !== t2);
  }
  lu(t) {
    const i = t.b_();
    if (i && i.length > 0 && !this.ha.Gi()) {
      const i2 = this.ha.Ee();
      null !== i2 && t.S_(i2);
    }
    t.Nn();
  }
  G_(t, i, n) {
    let s = this.N_(i);
    if (null === s && (s = this.E_(i, this.sn.N().overlayPriceScales)), this.So.splice(n, 0, t), !X2(i)) {
      const n2 = this.k_.get(i) || [];
      n2.push(t), this.k_.set(i, n2);
    }
    t._n(n), s.a_(t), t.un(s), this.X_(s), this.J_();
  }
  J_() {
    this.Co = null, this.D_ = null;
  }
  au() {
    return "left" === this.sn.N().defaultVisiblePriceScaleId ? [this.A_, this.L_] : [this.L_, this.A_];
  }
  O_(t, i, n) {
    i.ue !== n.ue && this.lu(t);
  }
  E_(t, i) {
    const n = new ki(t, Pi(i), this.sn.N().layout, this.sn.N().localization, this.sn.Xi());
    return n.jo(this.$t()), n;
  }
};
function Di(t, i) {
  return null === i || (2 === t.ee && 2 !== i.ee || (2 !== i.ee || 2 === t.ee) && (t.se !== i.se && t.se < i.se));
}
function Vi(t) {
  return { ie: t.ie, ne: t.ne };
}
function Ii(t, i) {
  return !i || "top" === t && "top" !== i || "normal" === t && "bottom" === i;
}
function Bi(t) {
  return { se: t.distance ?? 0, ee: t.hitTestPriority ?? ("marker" === t.itemType ? 2 : 0), re: t.itemType ?? "primitive", Su: t.cursorStyle, ie: t.externalId };
}
function Ai(t) {
  return { du: t.du, xu: Vi(t.Cu), Su: t.Cu.Su, re: t.Cu.re ?? "primitive" };
}
function Ei(t, i, n, s) {
  let e2 = null;
  for (const r2 of t) {
    let t2 = r2.Qs?.(i, n, s) ?? null;
    if (null === t2) {
      const e3 = r2.Tt(s);
      t2 = null !== e3 && e3.Qs ? e3.Qs(i, n) : null;
    }
    if (null !== t2) {
      const i2 = { yu: r2, Cu: t2 };
      (null === e2 || Di(i2.Cu, e2.Cu)) && (e2 = i2);
    }
  }
  return e2;
}
function Li(t) {
  return void 0 !== t.jn;
}
function Oi(t, i, n) {
  const s = [t, ...t.Dt()].reverse(), e2 = (function(t2, i2, n2) {
    let s2, e3, r3;
    for (const h3 of t2) {
      const t3 = h3.el?.(i2, n2) ?? [];
      for (const i3 of t3) {
        const t4 = Bi(i3);
        (Ii(i3.zOrder, s2?.zOrder) || i3.zOrder === s2?.zOrder && void 0 !== e3 && Di(t4, e3) || i3.zOrder === s2?.zOrder && void 0 === e3) && (s2 = i3, e3 = t4, r3 = h3);
      }
    }
    return s2 && r3 && e3 ? { Cu: e3, Pu: s2, du: r3 } : null;
  })(s, i, n);
  if ("top" === e2?.Pu.zOrder) return Ai(e2);
  let r2 = null, h2 = null;
  for (const a2 of s) {
    if (e2 && e2.du === a2 && "bottom" !== e2.Pu.zOrder && !e2.Pu.isBackground) return r2 ?? Ai(e2);
    if (Li(a2)) {
      const s2 = Ei(a2.jn(t), i, n, t);
      if (null !== s2) {
        const t2 = { du: a2, yu: s2.yu, xu: Vi(s2.Cu), Su: s2.Cu.Su, re: s2.Cu.re ?? "primitive" };
        (null === r2 || Di(s2.Cu, h2)) && (r2 = t2, h2 = s2.Cu);
      }
    }
    if (e2 && e2.du === a2 && "bottom" !== e2.Pu.zOrder && e2.Pu.isBackground) return r2 ?? Ai(e2);
  }
  return null !== r2 ? r2 : e2?.Pu ? Ai(e2) : null;
}
var zi = class {
  constructor(t, i, n = 50) {
    this.Is = 0, this.Bs = 1, this.As = 1, this.Ls = /* @__PURE__ */ new Map(), this.Es = /* @__PURE__ */ new Map(), this.ku = t, this.Tu = i, this.Os = n;
  }
  Ru(t) {
    const i = t.time, n = this.Tu.cacheKey(i), s = this.Ls.get(n);
    if (void 0 !== s) return s.Du;
    if (this.Is === this.Os) {
      const t2 = this.Es.get(this.As);
      this.Es.delete(this.As), this.Ls.delete(_(t2)), this.As++, this.Is--;
    }
    const e2 = this.ku(t);
    return this.Ls.set(n, { Du: e2, Ws: this.Bs }), this.Es.set(this.Bs, n), this.Is++, this.Bs++, e2;
  }
};
var Ni = class {
  constructor(t, i) {
    o(t <= i, "right should be >= left"), this.Vu = t, this.Iu = i;
  }
  $a() {
    return this.Vu;
  }
  bi() {
    return this.Iu;
  }
  Bu() {
    return this.Iu - this.Vu + 1;
  }
  ze(t) {
    return this.Vu <= t && t <= this.Iu;
  }
  Xe(t) {
    return this.Vu === t.$a() && this.Iu === t.bi();
  }
};
function Fi(t, i) {
  return null === t || null === i ? t === i : t.Xe(i);
}
var Wi = class {
  constructor() {
    this.Au = /* @__PURE__ */ new Map(), this.Ls = null, this.Eu = false;
  }
  Lu(t) {
    this.Eu = t, this.Ls = null;
  }
  Ou(t, i) {
    this.zu(i), this.Ls = null;
    for (let n = i; n < t.length; ++n) {
      const i2 = t[n];
      let s = this.Au.get(i2.timeWeight);
      void 0 === s && (s = [], this.Au.set(i2.timeWeight, s)), s.push({ index: n, time: i2.time, weight: i2.timeWeight, originalTime: i2.originalTime });
    }
  }
  Nu(t, i, n, s, e2) {
    const r2 = Math.ceil(i / t);
    return null !== this.Ls && this.Ls.Fu === r2 && e2 === this.Ls.Wu && n === this.Ls.Hu || (this.Ls = { Wu: e2, Hu: n, zl: this.Uu(r2, n, s), Fu: r2 }), this.Ls.zl;
  }
  zu(t) {
    if (0 === t) return void this.Au.clear();
    const i = [];
    this.Au.forEach((n, s) => {
      t <= n[0].index ? i.push(s) : n.splice(Vt(n, t, (i2) => i2.index < t), 1 / 0);
    });
    for (const t2 of i) this.Au.delete(t2);
  }
  Uu(t, i, n) {
    let s = [];
    const e2 = (t2) => !i || n.has(t2.index);
    for (const i2 of Array.from(this.Au.keys()).sort((t2, i3) => i3 - t2)) {
      if (!this.Au.get(i2)) continue;
      const n2 = s;
      s = [];
      const r2 = n2.length;
      let h2 = 0;
      const a2 = _(this.Au.get(i2)), l2 = a2.length;
      let o2 = 1 / 0, u2 = -1 / 0;
      for (let i3 = 0; i3 < l2; i3++) {
        const l3 = a2[i3], _2 = l3.index;
        for (; h2 < r2; ) {
          const t2 = n2[h2], i4 = t2.index;
          if (!(i4 < _2 && e2(t2))) {
            o2 = i4;
            break;
          }
          h2++, s.push(t2), u2 = i4, o2 = 1 / 0;
        }
        if (o2 - _2 >= t && _2 - u2 >= t && e2(l3)) s.push(l3), u2 = _2;
        else if (this.Eu) return n2;
      }
      for (; h2 < r2; h2++) e2(n2[h2]) && s.push(n2[h2]);
    }
    return s;
  }
};
var Hi = class _Hi {
  constructor(t) {
    this.$u = t;
  }
  ju() {
    return null === this.$u ? null : new Ni(Math.floor(this.$u.$a()), Math.ceil(this.$u.bi()));
  }
  qu() {
    return this.$u;
  }
  static Yu() {
    return new _Hi(null);
  }
};
function Ui(t, i) {
  return t.weight > i.weight ? t : i;
}
var $i = class {
  constructor(t, i, n, s) {
    this.T_ = 0, this.Ku = null, this.Zu = [], this.ko = null, this.Po = null, this.Gu = new Wi(), this.Xu = /* @__PURE__ */ new Map(), this.Ju = Hi.Yu(), this.Qu = true, this.tc = new d(), this.nc = new d(), this.sc = new d(), this.ec = null, this.rc = 0, this.hc = null, this.ac = /* @__PURE__ */ new Map(), this.lc = -1, this.oc = [], this._c = 1, this.yn = i, this.Vo = n, this.uc = i.rightOffset, this.cc = i.barSpacing, this.sn = t, this.dc(i), this.Tu = s, this.fc(), this.Gu.Lu(i.uniformDistribution), this.vc(), this.mc();
  }
  N() {
    return this.yn;
  }
  wc(t) {
    p(this.Vo, t), this.Mc(), this.fc();
  }
  mr(t) {
    p(this.yn, t), this.yn.fixLeftEdge && this.gc(), this.yn.fixRightEdge && this.bc(), void 0 !== t.barSpacing && this.sn.Ms(t.barSpacing), void 0 !== t.rightOffset && this.sn.gs(t.rightOffset), this.dc(t), void 0 === t.minBarSpacing && void 0 === t.maxBarSpacing || this.sn.Ms(t.barSpacing ?? this.cc), void 0 !== t.ignoreWhitespaceIndices && t.ignoreWhitespaceIndices !== this.yn.ignoreWhitespaceIndices && this.mc(), this.Mc(), this.fc(), void 0 === t.enableConflation && void 0 === t.conflationThresholdFactor || this.vc(), this.sc.p();
  }
  Rn(t) {
    return this.Zu[t]?.time ?? null;
  }
  en(t) {
    return this.Zu[t] ?? null;
  }
  Sc(t, i) {
    if (this.Zu.length < 1) return null;
    if (this.Tu.key(t) > this.Tu.key(this.Zu[this.Zu.length - 1].time)) return i ? this.Zu.length - 1 : null;
    const n = Vt(this.Zu, this.Tu.key(t), (t2, i2) => this.Tu.key(t2.time) < i2);
    return this.Tu.key(t) < this.Tu.key(this.Zu[n].time) ? i ? n : null : n;
  }
  Gi() {
    return 0 === this.T_ || 0 === this.Zu.length || null === this.Ku;
  }
  xc() {
    return this.Zu.length > 0;
  }
  Ee() {
    return this.Cc(), this.Ju.ju();
  }
  yc() {
    return this.Cc(), this.Ju.qu();
  }
  Pc() {
    const t = this.Ee();
    if (null === t) return null;
    const i = { from: t.$a(), to: t.bi() };
    return this.kc(i);
  }
  kc(t) {
    const i = Math.round(t.from), n = Math.round(t.to), s = u(this.Tc()), e2 = u(this.Rc());
    return { from: u(this.en(Math.max(s, i))), to: u(this.en(Math.min(e2, n))) };
  }
  Dc(t) {
    return { from: u(this.Sc(t.from, true)), to: u(this.Sc(t.to, true)) };
  }
  nn() {
    return this.T_;
  }
  U_(t) {
    if (!isFinite(t) || t <= 0) return;
    if (this.T_ === t) return;
    const i = this.yc(), n = this.T_;
    if (this.T_ = t, this.Qu = true, this.yn.lockVisibleTimeRangeOnResize && 0 !== n) {
      const i2 = this.cc * t / n;
      this.cc = i2;
    }
    if (this.yn.fixLeftEdge && null !== i && i.$a() <= 0) {
      const i2 = n - t;
      this.uc -= Math.round(i2 / this.cc) + 1, this.Qu = true;
    }
    this.Vc(), this.Ic();
  }
  jt(t) {
    if (this.Gi() || !m(t)) return 0;
    const i = this.Bc() + this.uc - t;
    return this.T_ - (i + 0.5) * this.cc - 1;
  }
  Ac(t, i) {
    const n = this.Bc(), s = void 0 === i ? 0 : i.from, e2 = void 0 === i ? t.length : i.to;
    for (let i2 = s; i2 < e2; i2++) {
      const s2 = t[i2].wt, e3 = n + this.uc - s2, r2 = this.T_ - (e3 + 0.5) * this.cc - 1;
      t[i2]._t = r2;
    }
  }
  Ec(t, i) {
    const n = Math.ceil(this.Lc(t));
    return i && this.yn.ignoreWhitespaceIndices && !this.Oc(n) ? this.zc(n) : n;
  }
  gs(t) {
    this.Qu = true, this.uc = t, this.Ic(), this.sn.Nc(), this.sn.wr();
  }
  Fc(t) {
    null !== this.ec && (this.ec.Wc -= t);
    const i = this.uc;
    this.gs(i - t), this.rc += i - this.uc;
  }
  Hc() {
    return this.uc + this.rc;
  }
  gl() {
    return this.cc;
  }
  Ms(t) {
    const i = this.cc;
    if (this.Uc(t), void 0 !== this.yn.rightOffsetPixels && 0 !== i) {
      const t2 = this.uc * i / this.cc;
      this.uc = t2;
    }
    this.Ic(), this.sn.Nc(), this.sn.wr();
  }
  Wc() {
    return this.uc;
  }
  zl() {
    if (this.Gi()) return null;
    if (null !== this.hc) return this.hc;
    const t = this.cc, i = 5 * (this.sn.N().layout.fontSize + 4) / 8 * (this.yn.tickMarkMaxCharacterLength || 8), n = Math.round(i / t), s = u(this.Ee()), e2 = Math.max(s.$a(), s.$a() - n), r2 = Math.max(s.bi(), s.bi() - n), h2 = this.Gu.Nu(t, i, this.yn.ignoreWhitespaceIndices, this.ac, this.lc), a2 = this.Tc() + n, l2 = this.Rc() - n, o2 = this.$c(), _2 = this.yn.fixLeftEdge || o2, c2 = this.yn.fixRightEdge || o2;
    let d2 = 0;
    for (const t2 of h2) {
      if (!(e2 <= t2.index && t2.index <= r2)) continue;
      let n2;
      d2 < this.oc.length ? (n2 = this.oc[d2], n2.coord = this.jt(t2.index), n2.label = this.jc(t2), n2.weight = t2.weight) : (n2 = { needAlignCoordinate: false, coord: this.jt(t2.index), label: this.jc(t2), weight: t2.weight }, this.oc.push(n2)), this.cc > i / 2 && !o2 ? n2.needAlignCoordinate = false : n2.needAlignCoordinate = _2 && t2.index <= a2 || c2 && t2.index >= l2, d2++;
    }
    return this.oc.length = d2, this.hc = this.oc, this.oc;
  }
  qc() {
    let t;
    this.Qu = true, this.Ms(this.yn.barSpacing), t = void 0 !== this.yn.rightOffsetPixels ? this.yn.rightOffsetPixels / this.gl() : this.yn.rightOffset, this.gs(t);
  }
  Yc(t) {
    this.Qu = true, this.Ku = t, this.Ic(), this.gc();
  }
  Kc(t, i) {
    const n = this.Lc(t), s = this.gl(), e2 = s + i * (s / 10);
    this.Ms(e2), this.yn.rightBarStaysOnScroll || this.gs(this.Wc() + (n - this.Lc(t)));
  }
  c_(t) {
    this.ko && this.m_(), null === this.Po && null === this.ec && (this.Gi() || (this.Po = t, this.Zc()));
  }
  d_(t) {
    if (null === this.ec) return;
    const i = ei(this.T_ - t, 0, this.T_), n = ei(this.T_ - u(this.Po), 0, this.T_);
    0 !== i && 0 !== n && this.Ms(this.ec.gl * i / n);
  }
  f_() {
    null !== this.Po && (this.Po = null, this.Gc());
  }
  p_(t) {
    null === this.ko && null === this.ec && (this.Gi() || (this.ko = t, this.Zc()));
  }
  v_(t) {
    if (null === this.ko) return;
    const i = (this.ko - t) / this.gl();
    this.uc = u(this.ec).Wc + i, this.Qu = true, this.Ic();
  }
  m_() {
    null !== this.ko && (this.ko = null, this.Gc());
  }
  Xc() {
    this.Jc(this.yn.rightOffset);
  }
  Jc(t, i = 400) {
    if (!isFinite(t)) throw new RangeError("offset is required and must be finite number");
    if (!isFinite(i) || i <= 0) throw new RangeError("animationDuration (optional) must be finite positive number");
    let n = this.uc;
    const s = performance.now();
    this.sn.ps({ Qc: (t2) => (t2 - s) / i >= 1, td: (e2) => {
      const r2 = Math.max(0, (e2 - s) / i);
      return r2 >= 1 ? t : n + (t - n) * r2;
    }, sr: (t2) => {
      const e2 = (performance.now() - s) / i;
      e2 < 1 && (n -= t2 / (1 - e2));
    } });
  }
  Pt(t, i) {
    this.Qu = true, this.Zu = t, this.Gu.Ou(t, i), this.Ic();
  }
  nd() {
    return this.tc;
  }
  sd() {
    return this.nc;
  }
  ed() {
    return this.sc;
  }
  Bc() {
    return this.Ku || 0;
  }
  rd(t, i) {
    const n = t.Bu(), s = i && this.yn.rightOffsetPixels || 0;
    this.Uc((this.T_ - s) / n), this.uc = t.bi() - this.Bc(), i && (this.uc = s ? s / this.gl() : this.yn.rightOffset), this.Ic(), this.Qu = true, this.sn.Nc(), this.sn.wr();
  }
  hd() {
    const t = this.Tc(), i = this.Rc();
    if (null === t || null === i) return;
    const n = !this.yn.rightOffsetPixels && this.yn.rightOffset || 0;
    this.rd(new Ni(t, i + n), true);
  }
  ad(t) {
    const i = new Ni(t.from, t.to);
    this.rd(i);
  }
  rn(t) {
    return null != this.Vo.timeFormatter ? this.Vo.timeFormatter(t.originalTime) : this.Tu.formatHorzItem(t.time);
  }
  mc() {
    if (!this.yn.ignoreWhitespaceIndices) return;
    this.ac.clear();
    const t = this.sn.Jn();
    for (const i of t) for (const t2 of i.ml()) this.ac.set(t2, true);
    this.lc++;
  }
  ld() {
    return this._c;
  }
  yl() {
    const t = 1 / (window.devicePixelRatio || 1), i = this.yn.minBarSpacing;
    if (i >= t) return [1];
    const n = [1];
    let s = 2;
    for (; s <= 512; ) {
      i < t / s && n.push(s), s *= 2;
    }
    return n;
  }
  $c() {
    const t = this.sn.N().handleScroll, i = this.sn.N().handleScale;
    return !(t.horzTouchDrag || t.mouseWheel || t.pressedMouseMove || t.vertTouchDrag || i.axisDoubleClickReset.time || i.axisPressedMouseMove.time || i.mouseWheel || i.pinch);
  }
  Tc() {
    return 0 === this.Zu.length ? null : 0;
  }
  Rc() {
    return 0 === this.Zu.length ? null : this.Zu.length - 1;
  }
  od(t) {
    return (this.T_ - 1 - t) / this.cc;
  }
  Lc(t) {
    const i = this.od(t), n = this.Bc() + this.uc - i;
    return Math.round(1e6 * n) / 1e6;
  }
  Uc(t) {
    const i = this.cc;
    this.cc = t, this.Vc(), i !== this.cc && (this.Qu = true, this._d(), this.vc());
  }
  Cc() {
    if (!this.Qu) return;
    if (this.Qu = false, this.Gi()) return void this.ud(Hi.Yu());
    const t = this.Bc(), i = this.T_ / this.cc, n = this.uc + t, s = new Ni(n - i + 1, n);
    this.ud(new Hi(s));
  }
  Vc() {
    const t = ei(this.cc, this.dd(), this.fd());
    this.cc !== t && (this.cc = t, this.Qu = true);
  }
  fd() {
    return this.yn.maxBarSpacing > 0 ? this.yn.maxBarSpacing : 0.5 * this.T_;
  }
  dd() {
    return this.yn.fixLeftEdge && this.yn.fixRightEdge && 0 !== this.Zu.length ? this.T_ / this.Zu.length : this.yn.minBarSpacing;
  }
  vc() {
    if (!this.yn.enableConflation) return void (this._c = 1);
    const t = 1 / (window.devicePixelRatio || 1) * (this.yn.conflationThresholdFactor ?? 1);
    if (this.cc >= t) return void (this._c = 1);
    const i = t / this.cc, n = Math.pow(2, Math.floor(Math.log2(i)));
    this._c = Math.min(n, 512);
  }
  Ic() {
    const t = this.pd();
    null !== t && this.uc < t && (this.uc = t, this.Qu = true);
    const i = this.vd();
    this.uc > i && (this.uc = i, this.Qu = true);
  }
  pd() {
    const t = this.Tc(), i = this.Ku;
    if (null === t || null === i) return null;
    return t - i - 1 + (this.yn.fixLeftEdge ? this.T_ / this.cc : Math.min(2, this.Zu.length, this.T_ / this.cc));
  }
  vd() {
    return this.yn.fixRightEdge ? 0 : this.T_ / this.cc - Math.min(2, this.Zu.length, this.T_ / this.cc);
  }
  Zc() {
    this.ec = { gl: this.gl(), Wc: this.Wc() };
  }
  Gc() {
    this.ec = null;
  }
  jc(t) {
    let i = this.Xu.get(t.weight);
    return void 0 === i && (i = new zi((t2) => this.md(t2), this.Tu), this.Xu.set(t.weight, i)), i.Ru(t);
  }
  md(t) {
    return this.Tu.formatTickmark(t, this.Vo);
  }
  ud(t) {
    const i = this.Ju;
    this.Ju = t, Fi(i.ju(), this.Ju.ju()) || this.tc.p(), Fi(i.qu(), this.Ju.qu()) || this.nc.p(), this._d();
  }
  _d() {
    this.hc = null;
  }
  Mc() {
    this._d(), this.Xu.clear();
  }
  fc() {
    this.Tu.updateFormatter(this.Vo);
  }
  gc() {
    if (!this.yn.fixLeftEdge) return;
    const t = this.Tc();
    if (null === t) return;
    const i = this.Ee();
    if (null === i) return;
    const n = i.$a() - t;
    if (n < 0) {
      const t2 = this.uc - n - 1;
      this.gs(t2);
    }
    this.Vc();
  }
  bc() {
    this.Ic(), this.Vc();
  }
  Oc(t) {
    return !this.yn.ignoreWhitespaceIndices || (this.ac.get(t) || false);
  }
  zc(t) {
    const i = (function* (t2) {
      const i2 = Math.round(t2), n2 = i2 < t2;
      let s = 1;
      for (; ; ) n2 ? (yield i2 + s, yield i2 - s) : (yield i2 - s, yield i2 + s), s++;
    })(t), n = this.Rc();
    for (; n; ) {
      const t2 = i.next().value;
      if (this.ac.get(t2)) return t2;
      if (t2 < 0 || t2 > n) break;
    }
    return t;
  }
  dc(t) {
    if (void 0 !== t.rightOffsetPixels) {
      const i = t.rightOffsetPixels / (t.barSpacing || this.cc);
      this.sn.gs(i);
    }
  }
};
var ji;
var qi;
var Yi;
var Ki;
var Zi;
!(function(t) {
  t[t.OnTouchEnd = 0] = "OnTouchEnd", t[t.OnNextTap = 1] = "OnNextTap";
})(ji || (ji = {}));
var Gi = class {
  constructor(t, i, n) {
    this.wd = null, this.Md = [], this.gd = [], this.bd = null, this.T_ = 0, this.Sd = null, this.xd = new d(), this.Cd = new d(), this.yd = null, this.Pd = t, this.yn = i, this.Tu = n, this.Io = new T(this.yn.layout.colorParsers), this.kd = new y(this), this.ha = new $i(this, i.timeScale, this.yn.localization, n), this.Ct = new G(this, i.crosshair), this.Td = new si(i.crosshair), i.addDefaultPane && (this.Rd(0), this.Md[0].H_(2)), this.Dd = this.Vd(0), this.Id = this.Vd(1);
  }
  Ia() {
    this.Bd(J.ys());
  }
  wr() {
    this.Bd(J.Cs());
  }
  Xa() {
    this.Bd(new J(1));
  }
  Ba(t) {
    const i = this.Ad(t);
    this.Bd(i);
  }
  fu() {
    return this.Sd;
  }
  Ed(t) {
    if (this.Sd?.du === t?.du && this.Sd?.xu?.ie === t?.xu?.ie && this.Sd?.xu?.ne === t?.xu?.ne && this.Sd?.Su === t?.Su && this.Sd?.re === t?.re) return;
    const i = this.Sd;
    this.Sd = t, null !== i && this.Ba(i.du), null !== t && t.du !== i?.du && this.Ba(t.du);
  }
  N() {
    return this.yn;
  }
  mr(t) {
    p(this.yn, t), this.Md.forEach((i) => i.z_(t)), void 0 !== t.timeScale && this.ha.mr(t.timeScale), void 0 !== t.localization && this.ha.wc(t.localization), (t.leftPriceScale || t.rightPriceScale) && this.xd.p(), this.Dd = this.Vd(0), this.Id = this.Vd(1), this.Ia();
  }
  Ld(t, i, n = 0) {
    const s = this.Md[n];
    if (void 0 === s) return;
    if ("left" === t) return p(this.yn, { leftPriceScale: i }), s.z_({ leftPriceScale: i }), this.xd.p(), void this.Ia();
    if ("right" === t) return p(this.yn, { rightPriceScale: i }), s.z_({ rightPriceScale: i }), this.xd.p(), void this.Ia();
    const e2 = this.Od(t, n);
    null !== e2 && (e2.Ft.mr(i), this.xd.p());
  }
  Od(t, i) {
    const n = this.Md[i];
    if (void 0 === n) return null;
    const s = n.N_(t);
    return null !== s ? { Kn: n, Ft: s } : null;
  }
  At() {
    return this.ha;
  }
  Zn() {
    return this.Md;
  }
  zd() {
    return this.Ct;
  }
  Nd() {
    return this.Cd;
  }
  Fd(t, i) {
    t.jo(i), this.Nc();
  }
  U_(t) {
    this.T_ = t, this.ha.U_(this.T_), this.Md.forEach((i) => i.U_(t)), this.Nc();
  }
  Wd(t) {
    1 !== this.Md.length && (o(t >= 0 && t < this.Md.length, "Invalid pane index"), this.Hd(this.Md[t]) || (this.Md.splice(t, 1), this.Ia()));
  }
  Hd(t) {
    return t.Vt() && this.Md.every((i) => i === t || !i.Vt());
  }
  Ud(t, i) {
    const n = this.Md.filter((t2) => t2.Vt());
    if (n.length < 2) return;
    o(t >= 0 && t < this.Md.length, "Invalid pane index");
    const s = this.Md[t];
    if (!s.Vt()) return;
    const e2 = n.reduce((t2, i2) => t2 + i2.W_(), 0), r2 = n.reduce((t2, i2) => t2 + i2.$t(), 0), h2 = r2 - 30 * (n.length - 1);
    i = Math.min(h2, Math.max(30, i));
    const a2 = e2 / r2, l2 = s.$t();
    s.H_(i * a2);
    let _2 = i - l2, u2 = n.length - 1;
    for (const t2 of n) if (t2 !== s) {
      const i2 = Math.min(h2, Math.max(30, t2.$t() - _2 / u2));
      _2 -= t2.$t() - i2, u2 -= 1;
      const n2 = i2 * a2;
      t2.H_(n2);
    }
    this.Ia();
  }
  $d(t, i) {
    o(t >= 0 && t < this.Md.length && i >= 0 && i < this.Md.length, "Invalid pane index");
    const n = this.Md[t], s = this.Md[i];
    this.Md[t] = s, this.Md[i] = n, this.Ia();
  }
  jd(t, i) {
    if (o(t >= 0 && t < this.Md.length && i >= 0 && i < this.Md.length, "Invalid pane index"), t === i) return;
    const [n] = this.Md.splice(t, 1);
    this.Md.splice(i, 0, n), this.Ia();
  }
  iu(t, i, n) {
    t.iu(i, n);
  }
  nu(t, i, n) {
    t.nu(i, n), this.Aa(), this.Bd(this.qd(t, 2));
  }
  su(t, i) {
    t.su(i), this.Bd(this.qd(t, 2));
  }
  eu(t, i, n) {
    i.zo() || t.eu(i, n);
  }
  ru(t, i, n) {
    i.zo() || (t.ru(i, n), this.Aa(), this.Bd(this.qd(t, 2)));
  }
  hu(t, i) {
    i.zo() || (t.hu(i), this.Bd(this.qd(t, 2)));
  }
  ou(t, i) {
    t.ou(i), this.Bd(this.qd(t, 2));
  }
  Yd(t) {
    this.ha.c_(t);
  }
  Kd(t, i) {
    const n = this.At();
    if (n.Gi() || 0 === i) return;
    const s = n.nn();
    t = Math.max(1, Math.min(t, s)), n.Kc(t, i), this.Nc();
  }
  Zd(t) {
    this.Gd(0), this.Xd(t), this.Jd();
  }
  Qd(t) {
    this.ha.d_(t), this.Nc();
  }
  tf() {
    this.ha.f_(), this.wr();
  }
  Gd(t) {
    this.ha.p_(t);
  }
  Xd(t) {
    this.ha.v_(t), this.Nc();
  }
  Jd() {
    this.ha.m_(), this.wr();
  }
  Jn() {
    return this.gd;
  }
  Wn() {
    return null === this.bd && (this.bd = this.gd.filter((t) => t.Vt())), this.bd;
  }
  Va() {
    this.bd = null;
  }
  if(t, i, n, s, e2) {
    this.Ct.Vn(t, i);
    let r2 = NaN, h2 = this.ha.Ec(t, true);
    const a2 = this.ha.Ee();
    null !== a2 && (h2 = Math.min(Math.max(a2.$a(), h2), a2.bi())), h2 = this.Ct.Fn(h2);
    const l2 = s.kn(), o2 = l2.Lt();
    if (null !== o2 && (r2 = l2.Tn(i, o2)), r2 = this.Td.kl(r2, h2, s), this.Ct.En(h2, r2, s), this.Xa(), !e2) {
      const e3 = Oi(s, t, i);
      this.Ed(e3 && { du: e3.du, xu: e3.xu, Su: e3.Su || null, re: e3.re }), this.Cd.p(this.Ct.Bt(), { x: t, y: i }, n);
    }
  }
  nf(t, i, n) {
    const s = n.kn(), e2 = s.Lt(), r2 = s.Nt(t, u(e2)), h2 = this.ha.Sc(i, true), a2 = this.ha.jt(u(h2));
    this.if(a2, r2, null, n, true);
  }
  sf(t) {
    this.zd().On(), this.Xa(), t || this.Cd.p(null, null, null);
  }
  Aa() {
    const t = this.Ct.Kn();
    if (null !== t) {
      const i = this.Ct.Bn(), n = this.Ct.An();
      this.if(i, n, null, t);
    }
    this.Ct.Nn();
  }
  ef(t, i, n) {
    const s = this.ha.Rn(0);
    void 0 !== i && void 0 !== n && this.ha.Pt(i, n);
    const e2 = this.ha.Rn(0), r2 = this.ha.Bc(), h2 = this.ha.Ee();
    if (null !== h2 && null !== s && null !== e2) {
      const i2 = h2.ze(r2), a2 = this.Tu.key(s) > this.Tu.key(e2), l2 = null !== t && t > r2 && !a2, o2 = this.ha.N().allowShiftVisibleRangeOnWhitespaceReplacement, _2 = i2 && (!(void 0 === n) || o2) && this.ha.N().shiftVisibleRangeOnNewBar;
      if (l2 && !_2) {
        const i3 = t - r2;
        return this.ha.Yc(t), this.ha.Fc(i3), void this.rf(i3);
      }
    }
    this.ha.Yc(t);
  }
  za(t) {
    null !== t && t.uu();
  }
  Ks(t) {
    if ((function(t2) {
      return t2 instanceof Ri;
    })(t)) return t;
    const i = this.Md.find((i2) => i2.Dt().includes(t));
    return void 0 === i ? null : i;
  }
  Nc() {
    this.Md.forEach((t) => t.uu()), this.Aa();
  }
  m() {
    this.Md.forEach((t) => t.m()), this.Md.length = 0, this.yn.localization.priceFormatter = void 0, this.yn.localization.percentageFormatter = void 0, this.yn.localization.timeFormatter = void 0;
  }
  hf() {
    return this.kd;
  }
  Js() {
    return this.kd.N();
  }
  F_() {
    return this.xd;
  }
  af(t, i) {
    const n = this.Rd(i);
    this.lf(t, n), this.gd.push(t), this.Va(), 1 === this.gd.length ? this.Ia() : this.wr();
  }
  _f(t) {
    const i = this.Ks(t), n = this.gd.indexOf(t);
    o(-1 !== n, "Series not found");
    const s = u(i);
    this.gd.splice(n, 1), s.o_(t), t.m && t.m(), this.Va(), this.ha.mc(), this.uf(s);
  }
  Da(t, i) {
    const n = u(this.Ks(t));
    n.o_(t, true), n.a_(t, i, true);
  }
  hd() {
    const t = J.Cs();
    t.us(), this.Bd(t);
  }
  cf(t) {
    const i = J.Cs();
    i.fs(t), this.Bd(i);
  }
  ws() {
    const t = J.Cs();
    t.ws(), this.Bd(t);
  }
  Ms(t) {
    const i = J.Cs();
    i.Ms(t), this.Bd(i);
  }
  gs(t) {
    const i = J.Cs();
    i.gs(t), this.Bd(i);
  }
  ps(t) {
    this.wd = t;
    const i = J.Cs();
    i.ps(t), this.Bd(i);
  }
  cs() {
    this.wd = null;
    const t = J.Cs();
    t.cs(), this.Bd(t);
  }
  df() {
    const t = this.yn.defaultVisiblePriceScaleId, i = this.yn.leftPriceScale.visible;
    return i !== this.yn.rightPriceScale.visible ? i ? "left" : "right" : t;
  }
  ff(t, i) {
    o(i >= 0, "Index should be greater or equal to 0");
    if (i === this.pf(t)) return;
    const n = u(this.Ks(t));
    n.o_(t);
    const s = this.Rd(i);
    this.lf(t, s);
    let e2 = false;
    0 === n.Tl().length && (e2 = this.uf(n)), e2 || this.Ia();
  }
  vf() {
    return this.Id;
  }
  $() {
    return this.Dd;
  }
  Ut(t) {
    const i = this.Id, n = this.Dd;
    if (i === n) return i;
    if (t = Math.max(0, Math.min(100, Math.round(100 * t))), null === this.yd || this.yd.oh !== n || this.yd._h !== i) this.yd = { oh: n, _h: i, mf: /* @__PURE__ */ new Map() };
    else {
      const i2 = this.yd.mf.get(t);
      if (void 0 !== i2) return i2;
    }
    const s = this.Io.tt(n, i, t / 100);
    return this.yd.mf.set(t, s), s;
  }
  wf(t) {
    return this.Md.indexOf(t);
  }
  Xi() {
    return this.Io;
  }
  Mf() {
    return this.gf();
  }
  gf(t) {
    const i = new Ri(this.ha, this);
    this.Md.push(i);
    const n = t ?? this.Md.length - 1, s = J.ys();
    return s.es(n, { rs: 0, hs: true }), this.Bd(s), i;
  }
  Rd(t) {
    return o(t >= 0, "Index should be greater or equal to 0"), (t = Math.min(this.Md.length, t)) < this.Md.length ? this.Md[t] : this.gf(t);
  }
  pf(t) {
    return this.Md.findIndex((i) => i.Z_().includes(t));
  }
  qd(t, i) {
    const n = new J(i);
    if (null !== t) {
      const s = this.Md.indexOf(t);
      n.es(s, { rs: i });
    }
    return n;
  }
  Ad(t, i) {
    return void 0 === i && (i = 2), this.qd(this.Ks(t), i);
  }
  Bd(t) {
    this.Pd && this.Pd(t), this.Md.forEach((t2) => t2.gu().Mr().Pt());
  }
  lf(t, i) {
    const n = t.N().priceScaleId, s = void 0 !== n ? n : this.df();
    i.a_(t, s), X2(s) || t.mr(t.N());
  }
  Vd(t) {
    const i = this.yn.layout;
    return "gradient" === i.background.type ? 0 === t ? i.background.topColor : i.background.bottomColor : i.background.color;
  }
  uf(t) {
    return !t.Y_() && 0 === t.Tl().length && this.Md.length > 1 && !this.Hd(t) && (this.Md.splice(this.wf(t), 1), this.Ia(), true);
  }
  rf(t) {
    null !== this.wd && this.wd.sr(t);
  }
};
function Xi(t) {
  if (t >= 1) return 0;
  let i = 0;
  for (; i < 8; i++) {
    const n = Math.round(t);
    if (Math.abs(n - t) < 1e-8) return i;
    t *= 10;
  }
  return i;
}
function Ji(t) {
  return !v(t) && !w(t);
}
function Qi(t) {
  return v(t);
}
!(function(t) {
  t[t.Disabled = 0] = "Disabled", t[t.Continuous = 1] = "Continuous", t[t.OnDataUpdate = 2] = "OnDataUpdate";
})(qi || (qi = {})), (function(t) {
  t[t.LastBar = 0] = "LastBar", t[t.LastVisible = 1] = "LastVisible";
})(Yi || (Yi = {})), (function(t) {
  t.Solid = "solid", t.VerticalGradient = "gradient";
})(Ki || (Ki = {})), (function(t) {
  t[t.Year = 0] = "Year", t[t.Month = 1] = "Month", t[t.DayOfMonth = 2] = "DayOfMonth", t[t.Time = 3] = "Time", t[t.TimeWithSeconds = 4] = "TimeWithSeconds";
})(Zi || (Zi = {}));
var tn = (t) => t.getUTCFullYear();
function nn(t, i, n) {
  return i.replace(/yyyy/g, ((t2) => it(tn(t2), 4))(t)).replace(/yy/g, ((t2) => it(tn(t2) % 100, 2))(t)).replace(/MMMM/g, ((t2, i2) => new Date(t2.getUTCFullYear(), t2.getUTCMonth(), 1).toLocaleString(i2, { month: "long" }))(t, n)).replace(/MMM/g, ((t2, i2) => new Date(t2.getUTCFullYear(), t2.getUTCMonth(), 1).toLocaleString(i2, { month: "short" }))(t, n)).replace(/MM/g, ((t2) => it(((t3) => t3.getUTCMonth() + 1)(t2), 2))(t)).replace(/dd/g, ((t2) => it(((t3) => t3.getUTCDate())(t2), 2))(t));
}
var sn = class {
  constructor(t = "yyyy-MM-dd", i = "default") {
    this.bf = t, this.Sf = i;
  }
  Ru(t) {
    return nn(t, this.bf, this.Sf);
  }
};
var en = class {
  constructor(t) {
    this.xf = t || "%h:%m:%s";
  }
  Ru(t) {
    return this.xf.replace("%h", it(t.getUTCHours(), 2)).replace("%m", it(t.getUTCMinutes(), 2)).replace("%s", it(t.getUTCSeconds(), 2));
  }
};
var rn = { Cf: "yyyy-MM-dd", yf: "%h:%m:%s", Pf: " ", kf: "default" };
var hn = class {
  constructor(t = {}) {
    const i = { ...rn, ...t };
    this.Tf = new sn(i.Cf, i.kf), this.Rf = new en(i.yf), this.Df = i.Pf;
  }
  Ru(t) {
    return `${this.Tf.Ru(t)}${this.Df}${this.Rf.Ru(t)}`;
  }
};
function an(t) {
  return 60 * t * 60 * 1e3;
}
function ln2(t) {
  return 60 * t * 1e3;
}
var on = [{ Vf: (_n = 1, 1e3 * _n), If: 10 }, { Vf: ln2(1), If: 20 }, { Vf: ln2(5), If: 21 }, { Vf: ln2(30), If: 22 }, { Vf: an(1), If: 30 }, { Vf: an(3), If: 31 }, { Vf: an(6), If: 32 }, { Vf: an(12), If: 33 }];
var _n;
function un(t, i) {
  if (t.getUTCFullYear() !== i.getUTCFullYear()) return 70;
  if (t.getUTCMonth() !== i.getUTCMonth()) return 60;
  if (t.getUTCDate() !== i.getUTCDate()) return 50;
  for (let n = on.length - 1; n >= 0; --n) if (Math.floor(i.getTime() / on[n].Vf) !== Math.floor(t.getTime() / on[n].Vf)) return on[n].If;
  return 0;
}
function cn(t) {
  return t;
}
function dn(t) {
  let i = t;
  if (w(t) && (i = vn(t)), !Ji(i)) throw new Error("time must be of type BusinessDay");
  const n = new Date(Date.UTC(i.year, i.month - 1, i.day, 0, 0, 0, 0));
  return { Bf: Math.round(n.getTime() / 1e3), Af: i };
}
function fn(t) {
  if (!Qi(t)) throw new Error("time must be of type isUTCTimestamp");
  return { Bf: t };
}
var pn = /^\d\d\d\d-\d\d-\d\d$/;
function vn(t) {
  if (!pn.test(t)) throw new Error(`Invalid date string=${t}, expected format=yyyy-mm-dd`);
  const i = new Date(t);
  if (isNaN(i.getTime())) throw new Error(`Invalid date string=${t}, expected format=yyyy-mm-dd`);
  return { day: i.getUTCDate(), month: i.getUTCMonth() + 1, year: i.getUTCFullYear() };
}
function mn(t) {
  w(t.time) && (t.time = vn(t.time));
}
var wn = class {
  options() {
    return this.yn;
  }
  setOptions(t) {
    this.yn = t, this.updateFormatter(t.localization);
  }
  preprocessData(t) {
    Array.isArray(t) ? (function(t2) {
      t2.forEach(mn);
    })(t) : mn(t);
  }
  createConverterToInternalObj(t) {
    return u((function(t2) {
      return 0 === t2.length ? null : Ji(t2[0].time) || w(t2[0].time) ? dn : fn;
    })(t));
  }
  key(t) {
    return "object" == typeof t && "Bf" in t ? t.Bf : this.key(this.convertHorzItemToInternal(t));
  }
  cacheKey(t) {
    const i = t;
    return void 0 === i.Af ? new Date(1e3 * i.Bf).getTime() : new Date(Date.UTC(i.Af.year, i.Af.month - 1, i.Af.day)).getTime();
  }
  convertHorzItemToInternal(t) {
    return Qi(i = t) ? fn(i) : Ji(i) ? dn(i) : dn(vn(i));
    var i;
  }
  updateFormatter(t) {
    if (!this.yn) return;
    const i = t.dateFormat;
    this.yn.timeScale.timeVisible ? this.Ef = new hn({ Cf: i, yf: this.yn.timeScale.secondsVisible ? "%h:%m:%s" : "%h:%m", Pf: "   ", kf: t.locale }) : this.Ef = new sn(i, t.locale);
  }
  formatHorzItem(t) {
    const i = t;
    return this.Ef.Ru(new Date(1e3 * i.Bf));
  }
  formatTickmark(t, i) {
    const n = (function(t2, i2, n2) {
      switch (t2) {
        case 0:
        case 10:
          return i2 ? n2 ? 4 : 3 : 2;
        case 20:
        case 21:
        case 22:
        case 30:
        case 31:
        case 32:
        case 33:
          return i2 ? 3 : 2;
        case 50:
          return 2;
        case 60:
          return 1;
        case 70:
          return 0;
      }
    })(t.weight, this.yn.timeScale.timeVisible, this.yn.timeScale.secondsVisible), s = this.yn.timeScale;
    if (void 0 !== s.tickMarkFormatter) {
      const e2 = s.tickMarkFormatter(t.originalTime, n, i.locale);
      if (null !== e2) return e2;
    }
    return (function(t2, i2, n2) {
      const s2 = { timeZone: "UTC" };
      switch (i2) {
        case 0:
          s2.year = "numeric";
          break;
        case 1:
          s2.month = "short";
          break;
        case 2:
          s2.day = "numeric";
          break;
        case 3:
          s2.hour12 = false, s2.hour = "2-digit", s2.minute = "2-digit";
          break;
        case 4:
          s2.hour12 = false, s2.hour = "2-digit", s2.minute = "2-digit", s2.second = "2-digit";
      }
      return (void 0 === t2.Af ? new Date(1e3 * t2.Bf) : new Date(Date.UTC(t2.Af.year, t2.Af.month - 1, t2.Af.day))).toLocaleString(n2, s2);
    })(t.time, n, i.locale);
  }
  maxTickMarkWeight(t) {
    let i = t.reduce(Ui, t[0]).weight;
    return i > 30 && i < 50 && (i = 30), i;
  }
  fillWeightsForPoints(t, i) {
    !(function(t2, i2 = 0) {
      if (0 === t2.length) return;
      let n = 0 === i2 ? null : t2[i2 - 1].time.Bf, s = null !== n ? new Date(1e3 * n) : null, e2 = 0;
      for (let r2 = i2; r2 < t2.length; ++r2) {
        const i3 = t2[r2], h2 = new Date(1e3 * cn(i3.time).Bf);
        null !== s && (i3.timeWeight = un(h2, s)), e2 += cn(i3.time).Bf - (n || cn(i3.time).Bf), n = cn(i3.time).Bf, s = h2;
      }
      if (0 === i2 && t2.length > 1) {
        const i3 = Math.ceil(e2 / (t2.length - 1)), n2 = new Date(1e3 * (t2[0].time.Bf - i3));
        t2[0].timeWeight = un(new Date(1e3 * t2[0].time.Bf), n2);
      }
    })(t, i);
  }
  static Lf(t) {
    return p({ localization: { dateFormat: "dd MMM 'yy" } }, t ?? {});
  }
};
var Mn = "undefined" != typeof window;
function gn() {
  return !!Mn && window.navigator.userAgent.toLowerCase().indexOf("firefox") > -1;
}
function bn() {
  return !!Mn && /iPhone|iPad|iPod/.test(window.navigator.platform);
}
function Sn(t, i) {
  switch (t) {
    case "custom":
      return void 0 !== i ? "custom-object" : "series";
    case "price-line":
      return "custom-price-line";
    case "marker":
      return "series-marker";
    case "primitive":
      return "primitive";
    default:
      return "series";
  }
}
function xn(t) {
  return t + t % 2;
}
function Cn(t) {
  Mn && void 0 !== window.chrome && t.addEventListener("mousedown", (t2) => {
    if (1 === t2.button) return t2.preventDefault(), false;
  });
}
var yn = class {
  constructor(t, i, n) {
    this.Of = 0, this.zf = null, this.Nf = { _t: Number.NEGATIVE_INFINITY, ut: Number.POSITIVE_INFINITY }, this.Ff = 0, this.Wf = null, this.Hf = { _t: Number.NEGATIVE_INFINITY, ut: Number.POSITIVE_INFINITY }, this.Uf = null, this.$f = false, this.jf = null, this.qf = null, this.Yf = false, this.Kf = false, this.Zf = false, this.Gf = null, this.Xf = null, this.Jf = null, this.Qf = null, this.tp = null, this.ip = null, this.np = null, this.sp = 0, this.ep = false, this.rp = false, this.hp = false, this.ap = 0, this.lp = null, this.op = !bn(), this._p = (t2) => {
      this.up(t2);
    }, this.cp = (t2) => {
      if (this.dp(t2)) {
        const i2 = this.fp(t2);
        if (++this.Ff, this.Wf && this.Ff > 1) {
          const { pp: n2 } = this.vp(Tn(t2), this.Hf);
          n2 < 30 && !this.Zf && this.mp(i2, this.Mp.wp), this.gp();
        }
      } else {
        const i2 = this.fp(t2);
        if (++this.Of, this.zf && this.Of > 1) {
          const { pp: n2 } = this.vp(Tn(t2), this.Nf);
          n2 < 5 && !this.Kf && this.bp(i2, this.Mp.Sp), this.xp();
        }
      }
    }, this.Cp = t, this.Mp = i, this.yn = n, this.yp();
  }
  m() {
    null !== this.Gf && (this.Gf(), this.Gf = null), null !== this.Xf && (this.Xf(), this.Xf = null), null !== this.Qf && (this.Qf(), this.Qf = null), null !== this.tp && (this.tp(), this.tp = null), null !== this.ip && (this.ip(), this.ip = null), null !== this.Jf && (this.Jf(), this.Jf = null), this.Pp(), this.xp();
  }
  kp(t) {
    this.Qf && this.Qf();
    const i = this.Tp.bind(this);
    if (this.Qf = () => {
      this.Cp.removeEventListener("mousemove", i);
    }, this.Cp.addEventListener("mousemove", i), this.dp(t)) return;
    const n = this.fp(t);
    this.bp(n, this.Mp.Rp), this.op = true;
  }
  xp() {
    null !== this.zf && clearTimeout(this.zf), this.Of = 0, this.zf = null, this.Nf = { _t: Number.NEGATIVE_INFINITY, ut: Number.POSITIVE_INFINITY };
  }
  gp() {
    null !== this.Wf && clearTimeout(this.Wf), this.Ff = 0, this.Wf = null, this.Hf = { _t: Number.NEGATIVE_INFINITY, ut: Number.POSITIVE_INFINITY };
  }
  Tp(t) {
    if (this.hp || null !== this.qf) return;
    if (this.dp(t)) return;
    const i = this.fp(t);
    this.bp(i, this.Mp.Dp), this.op = true;
  }
  Vp(t) {
    const i = Dn(t.changedTouches, u(this.lp));
    if (null === i) return;
    if (this.ap = Rn(t), null !== this.np) return;
    if (this.rp) return;
    this.ep = true;
    const n = this.vp(Tn(i), u(this.qf)), { Ip: s, Bp: e2, pp: r2 } = n;
    if (this.Yf || !(r2 < 5)) {
      if (!this.Yf) {
        const t2 = 0.5 * s, i2 = e2 >= t2 && !this.yn.Ap(), n2 = t2 > e2 && !this.yn.Ep();
        i2 || n2 || (this.rp = true), this.Yf = true, this.Zf = true, this.Pp(), this.gp();
      }
      if (!this.rp) {
        const n2 = this.fp(t, i);
        this.mp(n2, this.Mp.Lp), kn(t);
      }
    }
  }
  Op(t) {
    if (0 !== t.button) return;
    const i = this.vp(Tn(t), u(this.jf)), { pp: n } = i;
    if (n >= 5 && (this.Kf = true, this.xp()), this.Kf) {
      const i2 = this.fp(t);
      this.bp(i2, this.Mp.zp);
    }
  }
  vp(t, i) {
    const n = Math.abs(i._t - t._t), s = Math.abs(i.ut - t.ut);
    return { Ip: n, Bp: s, pp: n + s };
  }
  Np(t) {
    let i = Dn(t.changedTouches, u(this.lp));
    if (null === i && 0 === t.touches.length && (i = t.changedTouches[0]), null === i) return;
    this.lp = null, this.ap = Rn(t), this.Pp(), this.qf = null, this.ip && (this.ip(), this.ip = null);
    const n = this.fp(t, i);
    if (this.mp(n, this.Mp.Fp), ++this.Ff, this.Wf && this.Ff > 1) {
      const { pp: t2 } = this.vp(Tn(i), this.Hf);
      t2 < 30 && !this.Zf && this.mp(n, this.Mp.wp), this.gp();
    } else this.Zf || (this.mp(n, this.Mp.Wp), this.Mp.Wp && kn(t));
    0 === this.Ff && kn(t), 0 === t.touches.length && this.$f && (this.$f = false, kn(t));
  }
  up(t) {
    if (0 !== t.button) return;
    const i = this.fp(t);
    if (this.jf = null, this.hp = false, this.tp && (this.tp(), this.tp = null), gn()) {
      this.Cp.ownerDocument.documentElement.removeEventListener("mouseleave", this._p);
    }
    if (!this.dp(t)) if (this.bp(i, this.Mp.Hp), ++this.Of, this.zf && this.Of > 1) {
      const { pp: n } = this.vp(Tn(t), this.Nf);
      n < 5 && !this.Kf && this.bp(i, this.Mp.Sp), this.xp();
    } else this.Kf || this.bp(i, this.Mp.Up);
  }
  Pp() {
    null !== this.Uf && (clearTimeout(this.Uf), this.Uf = null);
  }
  $p(t) {
    if (null !== this.lp) return;
    const i = t.changedTouches[0];
    this.lp = i.identifier, this.ap = Rn(t);
    const n = this.Cp.ownerDocument.documentElement;
    this.Zf = false, this.Yf = false, this.rp = false, this.qf = Tn(i), this.ip && (this.ip(), this.ip = null);
    {
      const i2 = this.Vp.bind(this), s2 = this.Np.bind(this);
      this.ip = () => {
        n.removeEventListener("touchmove", i2), n.removeEventListener("touchend", s2);
      }, n.addEventListener("touchmove", i2, { passive: false }), n.addEventListener("touchend", s2, { passive: false }), this.Pp(), this.Uf = setTimeout(this.jp.bind(this, t), 240);
    }
    const s = this.fp(t, i);
    this.mp(s, this.Mp.qp), this.Wf || (this.Ff = 0, this.Wf = setTimeout(this.gp.bind(this), 500), this.Hf = Tn(i));
  }
  Yp(t) {
    if (0 !== t.button) return;
    const i = this.Cp.ownerDocument.documentElement;
    gn() && i.addEventListener("mouseleave", this._p), this.Kf = false, this.jf = Tn(t), this.tp && (this.tp(), this.tp = null);
    {
      const t2 = this.Op.bind(this), n2 = this.up.bind(this);
      this.tp = () => {
        i.removeEventListener("mousemove", t2), i.removeEventListener("mouseup", n2);
      }, i.addEventListener("mousemove", t2), i.addEventListener("mouseup", n2);
    }
    if (this.hp = true, this.dp(t)) return;
    const n = this.fp(t);
    this.bp(n, this.Mp.Kp), this.zf || (this.Of = 0, this.zf = setTimeout(this.xp.bind(this), 500), this.Nf = Tn(t));
  }
  yp() {
    this.Cp.addEventListener("mouseenter", this.kp.bind(this)), this.Cp.addEventListener("touchcancel", this.Pp.bind(this));
    {
      const t = this.Cp.ownerDocument, i = (t2) => {
        this.Mp.Zp && (t2.composed && this.Cp.contains(t2.composedPath()[0]) || t2.target && this.Cp.contains(t2.target) || this.Mp.Zp());
      };
      this.Xf = () => {
        t.removeEventListener("touchstart", i);
      }, this.Gf = () => {
        t.removeEventListener("mousedown", i);
      }, t.addEventListener("mousedown", i), t.addEventListener("touchstart", i, { passive: true });
    }
    bn() && (this.Jf = () => {
      this.Cp.removeEventListener("dblclick", this.cp);
    }, this.Cp.addEventListener("dblclick", this.cp)), this.Cp.addEventListener("mouseleave", this.Gp.bind(this)), this.Cp.addEventListener("touchstart", this.$p.bind(this), { passive: true }), Cn(this.Cp), this.Cp.addEventListener("mousedown", this.Yp.bind(this)), this.Xp(), this.Cp.addEventListener("touchmove", () => {
    }, { passive: false });
  }
  Xp() {
    void 0 === this.Mp.Jp && void 0 === this.Mp.Qp && void 0 === this.Mp.tv || (this.Cp.addEventListener("touchstart", (t) => this.iv(t.touches), { passive: true }), this.Cp.addEventListener("touchmove", (t) => {
      if (2 === t.touches.length && null !== this.np && void 0 !== this.Mp.Qp) {
        const i = Pn(t.touches[0], t.touches[1]) / this.sp;
        this.Mp.Qp(this.np, i), kn(t);
      }
    }, { passive: false }), this.Cp.addEventListener("touchend", (t) => {
      this.iv(t.touches);
    }));
  }
  iv(t) {
    1 === t.length && (this.ep = false), 2 !== t.length || this.ep || this.$f ? this.nv() : this.sv(t);
  }
  sv(t) {
    const i = this.Cp.getBoundingClientRect() || { left: 0, top: 0 };
    this.np = { _t: (t[0].clientX - i.left + (t[1].clientX - i.left)) / 2, ut: (t[0].clientY - i.top + (t[1].clientY - i.top)) / 2 }, this.sp = Pn(t[0], t[1]), void 0 !== this.Mp.Jp && this.Mp.Jp(), this.Pp();
  }
  nv() {
    null !== this.np && (this.np = null, void 0 !== this.Mp.tv && this.Mp.tv());
  }
  Gp(t) {
    if (this.Qf && this.Qf(), this.dp(t)) return;
    if (!this.op) return;
    const i = this.fp(t);
    this.bp(i, this.Mp.ev), this.op = !bn();
  }
  jp(t) {
    const i = Dn(t.touches, u(this.lp));
    if (null === i) return;
    const n = this.fp(t, i);
    this.mp(n, this.Mp.rv), this.Zf = true, this.$f = true;
  }
  dp(t) {
    return t.sourceCapabilities && void 0 !== t.sourceCapabilities.firesTouchEvents ? t.sourceCapabilities.firesTouchEvents : Rn(t) < this.ap + 500;
  }
  mp(t, i) {
    i && i.call(this.Mp, t);
  }
  bp(t, i) {
    i && i.call(this.Mp, t);
  }
  fp(t, i) {
    const n = i || t, s = this.Cp.getBoundingClientRect() || { left: 0, top: 0 };
    return { clientX: n.clientX, clientY: n.clientY, pageX: n.pageX, pageY: n.pageY, screenX: n.screenX, screenY: n.screenY, localX: n.clientX - s.left, localY: n.clientY - s.top, ctrlKey: t.ctrlKey, altKey: t.altKey, shiftKey: t.shiftKey, metaKey: t.metaKey, hv: !t.type.startsWith("mouse") && "contextmenu" !== t.type && "click" !== t.type, av: t.type, lv: n.target, yu: t.view, ov: () => {
      "touchstart" !== t.type && kn(t);
    } };
  }
};
function Pn(t, i) {
  const n = t.clientX - i.clientX, s = t.clientY - i.clientY;
  return Math.sqrt(n * n + s * s);
}
function kn(t) {
  t.cancelable && t.preventDefault();
}
function Tn(t) {
  return { _t: t.pageX, ut: t.pageY };
}
function Rn(t) {
  return t.timeStamp || performance.now();
}
function Dn(t, i) {
  for (let n = 0; n < t.length; ++n) if (t[n].identifier === i) return t[n];
  return null;
}
var Vn = class {
  constructor(t, i, n) {
    this.vn = true, this._v = null, this.uv = null, this.cv = true, this.dv = null, this.fv = t, this.pv = t.vv()[i], this.mv = t.vv()[n], this.wv = document.createElement("tr"), this.wv.style.height = "1px", this.Mv = document.createElement("td"), this.Mv.style.position = "relative", this.Mv.style.padding = "0", this.Mv.style.margin = "0", this.Mv.setAttribute("colspan", "3"), this.gv(), this.wv.appendChild(this.Mv), this.cv = this.fv.N().layout.panes.enableResize, this.cv ? this.bv() : (this._v = null, this.uv = null);
  }
  m() {
    null !== this.uv && this.uv.m();
  }
  Sv() {
    return this.wv;
  }
  K_(t) {
    this.vn = t, this.wv.style.display = t ? "" : "none";
  }
  Vt() {
    return this.vn;
  }
  xv() {
    return size({ width: this.mv.xv().width, height: 1 });
  }
  Cv() {
    return size({ width: this.mv.Cv().width, height: 1 * window.devicePixelRatio });
  }
  yv(t, i, n) {
    const s = this.Cv();
    t.fillStyle = this.fv.N().layout.panes.separatorColor, t.fillRect(i, n, s.width, s.height);
  }
  Pt() {
    this.gv(), this.fv.N().layout.panes.enableResize !== this.cv && (this.cv = this.fv.N().layout.panes.enableResize, this.cv ? this.bv() : (null !== this._v && (this.Mv.removeChild(this._v.Pv), this.Mv.removeChild(this._v.kv), this._v = null), null !== this.uv && (this.uv.m(), this.uv = null)));
  }
  bv() {
    const t = document.createElement("div"), i = t.style;
    i.position = "fixed", i.display = "none", i.zIndex = "49", i.top = "0", i.left = "0", i.width = "100%", i.height = "100%", i.cursor = "row-resize", this.Mv.appendChild(t);
    const n = document.createElement("div"), s = n.style;
    s.position = "absolute", s.zIndex = "50", s.top = "-4px", s.height = "9px", s.width = "100%", s.backgroundColor = "", s.cursor = "row-resize", this.Mv.appendChild(n);
    const e2 = { Rp: this.Tv.bind(this), ev: this.Rv.bind(this), Kp: this.Dv.bind(this), qp: this.Dv.bind(this), zp: this.Vv.bind(this), Lp: this.Vv.bind(this), Hp: this.Iv.bind(this), Fp: this.Iv.bind(this) };
    this.uv = new yn(n, e2, { Ap: () => false, Ep: () => true }), this._v = { kv: n, Pv: t };
  }
  Bv() {
    const t = this.fv.vv();
    let i = t.indexOf(this.pv);
    for (; i >= 0 && !t[i].Av().Vt(); ) i--;
    return i >= 0 ? t[i] : null;
  }
  gv() {
    this.Mv.style.backgroundColor = this.fv.N().layout.panes.separatorColor;
  }
  Tv(t) {
    null !== this._v && (this._v.kv.style.backgroundColor = this.fv.N().layout.panes.separatorHoverColor);
  }
  Rv(t) {
    null !== this._v && null === this.dv && (this._v.kv.style.backgroundColor = "");
  }
  Dv(t) {
    if (null === this._v) return;
    const i = this.Bv();
    if (null === i || !this.mv.Av().Vt()) return;
    const n = i.Av().W_() + this.mv.Av().W_(), s = n / (i.xv().height + this.mv.xv().height), e2 = 30 * s;
    n <= 2 * e2 || (this.dv = { Ev: t.pageY, Lv: i.Av().W_(), Ov: n - e2, zv: n, Nv: s, Fv: e2, Wv: i }, this._v.Pv.style.display = "block");
  }
  Vv(t) {
    const i = this.dv;
    if (null === i) return;
    const n = (t.pageY - i.Ev) * i.Nv, s = ei(i.Lv + n, i.Fv, i.Ov);
    i.Wv.Av().H_(s), this.mv.Av().H_(i.zv - s), this.fv.Qt().Ia();
  }
  Iv(t) {
    null !== this.dv && null !== this._v && (this.dv = null, this._v.Pv.style.display = "none");
  }
};
function In(t, i) {
  return t.Hv - i.Hv;
}
function Bn(t, i, n) {
  const s = (t.Hv - i.Hv) / (t.wt - i.wt);
  return Math.sign(s) * Math.min(Math.abs(s), n);
}
var An = class {
  constructor(t, i, n, s) {
    this.Uv = null, this.$v = null, this.jv = null, this.qv = null, this.Yv = null, this.Kv = 0, this.Zv = 0, this.Gv = t, this.Xv = i, this.Jv = n, this.Ps = s;
  }
  Qv(t, i) {
    if (null !== this.Uv) {
      if (this.Uv.wt === i) return void (this.Uv.Hv = t);
      if (Math.abs(this.Uv.Hv - t) < this.Ps) return;
    }
    this.qv = this.jv, this.jv = this.$v, this.$v = this.Uv, this.Uv = { wt: i, Hv: t };
  }
  we(t, i) {
    if (null === this.Uv || null === this.$v) return;
    if (i - this.Uv.wt > 50) return;
    let n = 0;
    const s = Bn(this.Uv, this.$v, this.Xv), e2 = In(this.Uv, this.$v), r2 = [s], h2 = [e2];
    if (n += e2, null !== this.jv) {
      const t2 = Bn(this.$v, this.jv, this.Xv);
      if (Math.sign(t2) === Math.sign(s)) {
        const i2 = In(this.$v, this.jv);
        if (r2.push(t2), h2.push(i2), n += i2, null !== this.qv) {
          const t3 = Bn(this.jv, this.qv, this.Xv);
          if (Math.sign(t3) === Math.sign(s)) {
            const i3 = In(this.jv, this.qv);
            r2.push(t3), h2.push(i3), n += i3;
          }
        }
      }
    }
    let a2 = 0;
    for (let t2 = 0; t2 < r2.length; ++t2) a2 += h2[t2] / n * r2[t2];
    Math.abs(a2) < this.Gv || (this.Yv = { Hv: t, wt: i }, this.Zv = a2, this.Kv = (function(t2, i2) {
      const n2 = Math.log(i2);
      return Math.log(1 * n2 / -t2) / n2;
    })(Math.abs(a2), this.Jv));
  }
  td(t) {
    const i = u(this.Yv), n = this.tm(t);
    return i.Hv + this.Zv * (Math.pow(this.Jv, n) - 1) / Math.log(this.Jv);
  }
  sr(t) {
    null !== this.Yv && (this.Yv.Hv = this.Yv.Hv - t);
  }
  Qc(t) {
    return null === this.Yv || this.tm(t) === this.Kv;
  }
  tm(t) {
    const i = u(this.Yv), n = Math.max(0, t - i.wt);
    return Math.min(n, this.Kv);
  }
};
var En = class {
  constructor(t, i) {
    this.im = void 0, this.nm = void 0, this.sm = void 0, this.vn = false, this.rm = t, this.hm = i, this.am();
  }
  Pt() {
    this.am();
  }
  lm() {
    this.im && this.rm.removeChild(this.im), this.nm && this.rm.removeChild(this.nm), this.im = void 0, this.nm = void 0;
  }
  om() {
    return this.vn !== this._m() || this.sm !== this.um();
  }
  um() {
    return this.hm.Qt().Xi().J(this.hm.N().layout.textColor) > 160 ? "dark" : "light";
  }
  _m() {
    return this.hm.N().layout.attributionLogo;
  }
  dm() {
    const t = new URL(location.href);
    return t.hostname ? "&utm_source=" + t.hostname + t.pathname : "";
  }
  am() {
    this.om() && (this.lm(), this.vn = this._m(), this.vn && (this.sm = this.um(), this.nm = document.createElement("style"), this.nm.innerText = "a#tv-attr-logo{--fill:#131722;--stroke:#fff;position:absolute;left:10px;bottom:10px;height:19px;width:35px;margin:0;padding:0;border:0;z-index:3;}a#tv-attr-logo[data-dark]{--fill:#D1D4DC;--stroke:#131722;}", this.im = document.createElement("a"), this.im.href = `https://www.tradingview.com/?utm_medium=lwc-link&utm_campaign=lwc-chart${this.dm()}&utm_content=lwc-5.4.0`, this.im.title = "Charting by TradingView", this.im.id = "tv-attr-logo", this.im.target = "_blank", this.im.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="35" height="19" fill="none"><g fill-rule="evenodd" clip-path="url(#a)" clip-rule="evenodd"><path fill="var(--stroke)" d="M2 0H0v10h6v9h21.4l.5-1.3 6-15 1-2.7H23.7l-.5 1.3-.2.6a5 5 0 0 0-7-.9V0H2Zm20 17h4l5.2-13 .8-2h-7l-1 2.5-.2.5-1.5 3.8-.3.7V17Zm-.8-10a3 3 0 0 0 .7-2.7A3 3 0 1 0 16.8 7h4.4ZM14 7V2H2v6h6v9h4V7h2Z"/><path fill="var(--fill)" d="M14 2H2v6h6v9h6V2Zm12 15h-7l6-15h7l-6 15Zm-7-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></g><defs><clipPath id="a"><path fill="var(--stroke)" d="M0 0h35v19H0z"/></clipPath></defs></svg>', this.im.toggleAttribute("data-dark", "dark" === this.sm), this.rm.appendChild(this.nm), this.rm.appendChild(this.im)));
  }
};
function Ln(n, s) {
  const e2 = u(n.ownerDocument).createElement("canvas");
  n.appendChild(e2);
  const r2 = bindTo(e2, { type: "device-pixel-content-box", options: { allowResizeObserver: true }, transform: (i, n2) => (function(i2, n3, s2) {
    const e3 = 0 === i2.width && 0 === i2.height ? size({ width: Math.round(n3.width * s2), height: Math.round(n3.height * s2) }) : i2;
    return size({ width: Math.max(e3.width, n3.width), height: Math.max(e3.height, n3.height) });
  })(i, n2, window.devicePixelRatio) });
  return r2.resizeCanvasElement(s), r2;
}
function On(t) {
  t.width = 1, t.height = 1, t.getContext("2d")?.clearRect(0, 0, 1, 1);
}
function zn(t, i, n, s) {
  t.Yh && t.Yh(i, n, s);
}
function Nn(t, i, n, s) {
  t.st(i, n, s);
}
function Fn(t, i, n, s) {
  Wn(t(n, s), i, s);
}
function Wn(t, i, n) {
  for (const s of t) {
    const t2 = s.Tt(n);
    null !== t2 && i(t2);
  }
}
function Hn(t, i) {
  return (n) => {
    if (!(function(t2) {
      return void 0 !== t2.Ft;
    })(n)) return [];
    return (n.Ft()?.wl() ?? "") !== i ? [] : n.nl?.(t) ?? [];
  };
}
function Un(t, i, n, s) {
  if (!t.length) return;
  let e2 = 0;
  const r2 = t[0].$t(s, true);
  let h2 = 1 === i ? n / 2 - (t[0].Hi() - r2 / 2) : t[0].Hi() - r2 / 2 - n / 2;
  h2 = Math.max(0, h2);
  for (let r3 = 1; r3 < t.length; r3++) {
    const a2 = t[r3], l2 = t[r3 - 1], o2 = l2.$t(s, false), _2 = a2.Hi(), u2 = l2.Hi();
    if (1 === i ? _2 > u2 - o2 : _2 < u2 + o2) {
      const s2 = u2 - o2 * i;
      a2.Ui(s2);
      const r4 = s2 - i * o2 / 2;
      if ((1 === i ? r4 < 0 : r4 > n) && h2 > 0) {
        const s3 = 1 === i ? -1 - r4 : r4 - n, a3 = Math.min(s3, h2);
        for (let n2 = e2; n2 < t.length; n2++) t[n2].Ui(t[n2].Hi() + i * a3);
        h2 -= a3;
      }
    } else e2 = r3, h2 = 1 === i ? u2 - o2 - _2 : _2 - (u2 + o2);
  }
}
var $n = class {
  constructor(i, n, s, e2) {
    this.Ki = null, this.fm = null, this.pm = false, this.vm = new ht(200), this.wm = null, this.Mm = 0, this.gm = false, this.bm = () => {
      this.gm || this.yt.Sm().Qt().wr();
    }, this.xm = () => {
      this.gm || this.yt.Sm().Qt().wr();
    }, this.yt = i, this.yn = n, this.Do = n.layout, this.kd = s, this.Cm = "left" === e2, this.ym = Hn("normal", e2), this.Pm = Hn("top", e2), this.km = Hn("bottom", e2), this.Mv = document.createElement("div"), this.Mv.style.height = "100%", this.Mv.style.overflow = "hidden", this.Mv.style.width = "25px", this.Mv.style.left = "0", this.Mv.style.position = "relative", this.Tm = Ln(this.Mv, size({ width: 16, height: 16 })), this.Tm.subscribeSuggestedBitmapSizeChanged(this.bm);
    const r2 = this.Tm.canvasElement;
    r2.style.position = "absolute", r2.style.zIndex = "1", r2.style.left = "0", r2.style.top = "0", this.Rm = Ln(this.Mv, size({ width: 16, height: 16 })), this.Rm.subscribeSuggestedBitmapSizeChanged(this.xm);
    const h2 = this.Rm.canvasElement;
    h2.style.position = "absolute", h2.style.zIndex = "2", h2.style.left = "0", h2.style.top = "0";
    const a2 = { Kp: this.Dv.bind(this), qp: this.Dv.bind(this), zp: this.Vv.bind(this), Lp: this.Vv.bind(this), Zp: this.Dm.bind(this), Hp: this.Iv.bind(this), Fp: this.Iv.bind(this), Sp: this.Vm.bind(this), wp: this.Vm.bind(this), Rp: this.Im.bind(this), ev: this.Rv.bind(this) };
    this.uv = new yn(this.Rm.canvasElement, a2, { Ap: () => !this.yn.handleScroll.vertTouchDrag, Ep: () => true });
  }
  m() {
    this.uv.m(), this.Rm.unsubscribeSuggestedBitmapSizeChanged(this.xm), On(this.Rm.canvasElement), this.Rm.dispose(), this.Tm.unsubscribeSuggestedBitmapSizeChanged(this.bm), On(this.Tm.canvasElement), this.Tm.dispose(), null !== this.Ki && this.Ki.u_().u(this), this.Ki = null;
  }
  Sv() {
    return this.Mv;
  }
  P() {
    return this.Do.fontSize;
  }
  Bm() {
    const t = this.kd.N();
    return this.wm !== t.k && (this.vm.zs(), this.wm = t.k), t;
  }
  Am() {
    if (null === this.Ki) return 0;
    let t = 0;
    const i = this.Bm(), n = u(this.Tm.canvasElement.getContext("2d", { colorSpace: this.yt.Sm().N().layout.colorSpace }));
    n.save();
    const s = this.Ki.zl();
    n.font = this.Em(), s.length > 0 && (t = Math.max(this.vm.Vi(n, s[0].ro), this.vm.Vi(n, s[s.length - 1].ro)));
    const e2 = this.Lm();
    for (let i2 = e2.length; i2--; ) {
      const s2 = this.vm.Vi(n, e2[i2].ri());
      s2 > t && (t = s2);
    }
    const r2 = this.Ki.Lt();
    if (null !== r2 && null !== this.fm && (2 !== (h2 = this.yn.crosshair).mode && h2.horzLine.visible && h2.horzLine.labelVisible)) {
      const i2 = this.Ki.Tn(1, r2), s2 = this.Ki.Tn(this.fm.height - 2, r2);
      t = Math.max(t, this.vm.Vi(n, this.Ki.Ji(Math.floor(Math.min(i2, s2)) + 0.11111111111111, r2)), this.vm.Vi(n, this.Ki.Ji(Math.ceil(Math.max(i2, s2)) - 0.11111111111111, r2)));
    }
    var h2;
    n.restore();
    const a2 = t || 34;
    return xn(Math.ceil(i.S + i.C + i.I + i.B + 5 + a2));
  }
  Om(t) {
    null !== this.fm && equalSizes(this.fm, t) || (this.fm = t, this.gm = true, this.Tm.resizeCanvasElement(t), this.Rm.resizeCanvasElement(t), this.gm = false, this.Mv.style.width = `${t.width}px`, this.Mv.style.height = `${t.height}px`);
  }
  zm() {
    return u(this.fm).width;
  }
  un(t) {
    this.Ki !== t && (null !== this.Ki && this.Ki.u_().u(this), this.Ki = t, t.u_().i(this.Mo.bind(this), this));
  }
  Ft() {
    return this.Ki;
  }
  zs() {
    const t = this.yt.Av();
    this.yt.Sm().Qt().ou(t, u(this.Ft()));
  }
  Nm(t) {
    if (null === this.fm) return;
    const i = { colorSpace: this.yt.Sm().N().layout.colorSpace };
    if (1 !== t) {
      this.Fm(), this.Tm.applySuggestedBitmapSize();
      const t2 = tryCreateCanvasRenderingTarget2D(this.Tm, i);
      null !== t2 && (t2.useBitmapCoordinateSpace((t3) => {
        this.Wm(t3), this.Hm(t3);
      }), this.yt.Um(t2, this.km), this.$m(t2), this.yt.Um(t2, this.ym), this.jm(t2));
    }
    this.Rm.applySuggestedBitmapSize();
    const n = tryCreateCanvasRenderingTarget2D(this.Rm, i);
    null !== n && (n.useBitmapCoordinateSpace(({ context: t2, bitmapSize: i2 }) => {
      t2.clearRect(0, 0, i2.width, i2.height);
    }), this.qm(n), this.yt.Um(n, this.Pm));
  }
  Cv() {
    return this.Tm.bitmapSize;
  }
  yv(t, i, n, s) {
    const e2 = this.Cv();
    if (e2.width > 0 && e2.height > 0 && (t.drawImage(this.Tm.canvasElement, i, n), s)) {
      const s2 = this.Rm.canvasElement;
      t.drawImage(s2, i, n);
    }
  }
  Pt() {
    this.Ki?.zl();
  }
  Dv(t) {
    if (null === this.Ki || this.Ki.Gi() || !this.yn.handleScale.axisPressedMouseMove.price) return;
    const i = this.yt.Sm().Qt(), n = this.yt.Av();
    this.pm = true, i.iu(n, this.Ki, t.localY);
  }
  Vv(t) {
    if (null === this.Ki || !this.yn.handleScale.axisPressedMouseMove.price) return;
    const i = this.yt.Sm().Qt(), n = this.yt.Av(), s = this.Ki;
    i.nu(n, s, t.localY);
  }
  Dm() {
    if (null === this.Ki || !this.yn.handleScale.axisPressedMouseMove.price) return;
    const t = this.yt.Sm().Qt(), i = this.yt.Av(), n = this.Ki;
    this.pm && (this.pm = false, t.su(i, n));
  }
  Iv(t) {
    if (null === this.Ki || !this.yn.handleScale.axisPressedMouseMove.price) return;
    const i = this.yt.Sm().Qt(), n = this.yt.Av();
    this.pm = false, i.su(n, this.Ki);
  }
  Vm(t) {
    this.yn.handleScale.axisDoubleClickReset.price && this.zs();
  }
  Im(t) {
    if (null === this.Ki) return;
    !this.yt.Sm().Qt().N().handleScale.axisPressedMouseMove.price || this.Ki.qe() || this.Ki.Fo() || this.Ym(1);
  }
  Rv(t) {
    this.Ym(0);
  }
  Lm() {
    const t = [], i = null === this.Ki ? void 0 : this.Ki;
    return ((n) => {
      for (let s = 0; s < n.length; ++s) {
        const e2 = n[s].qn(this.yt.Av(), i);
        for (let i2 = 0; i2 < e2.length; i2++) t.push(e2[i2]);
      }
    })(this.yt.Av().Dt()), t;
  }
  Wm({ context: t, bitmapSize: i }) {
    const { width: n, height: s } = i, e2 = this.yt.Av().Qt(), r2 = e2.$(), h2 = e2.vf();
    r2 === h2 ? z(t, 0, 0, n, s, r2) : W(t, 0, 0, n, s, r2, h2);
  }
  Hm({ context: t, bitmapSize: i, horizontalPixelRatio: n }) {
    if (null === this.fm || null === this.Ki || !this.Ki.N().borderVisible) return;
    t.fillStyle = this.Ki.N().borderColor;
    const s = Math.max(1, Math.floor(this.Bm().S * n));
    let e2;
    e2 = this.Cm ? i.width - s : 0, t.fillRect(e2, 0, s, i.height);
  }
  $m(t) {
    if (null === this.fm || null === this.Ki) return;
    const i = this.Ki.zl(), n = this.Ki.N(), s = this.Bm(), e2 = this.Cm ? this.fm.width - s.C : 0;
    n.borderVisible && n.ticksVisible && t.useBitmapCoordinateSpace(({ context: t2, horizontalPixelRatio: r2, verticalPixelRatio: h2 }) => {
      t2.fillStyle = n.borderColor;
      const a2 = Math.max(1, Math.floor(h2)), l2 = Math.floor(0.5 * h2), o2 = Math.round(s.C * r2);
      t2.beginPath();
      for (const n2 of i) t2.rect(Math.floor(e2 * r2), Math.round(n2.Bl * h2) - l2, o2, a2);
      t2.fill();
    }), t.useMediaCoordinateSpace(({ context: t2 }) => {
      t2.font = this.Em(), t2.fillStyle = n.textColor ?? this.Do.textColor, t2.textAlign = this.Cm ? "right" : "left", t2.textBaseline = "middle";
      const r2 = this.Cm ? Math.round(e2 - s.I) : Math.round(e2 + s.C + s.I), h2 = i.map((i2) => this.vm.Di(t2, i2.ro));
      for (let n2 = i.length; n2--; ) {
        const s2 = i[n2];
        t2.fillText(s2.ro, r2, s2.Bl + h2[n2]);
      }
    });
  }
  Fm() {
    if (null === this.fm || null === this.Ki) return;
    let t = this.fm.height / 2;
    const i = [], n = this.Ki.Dt().slice(), s = this.yt.Av(), e2 = this.Bm();
    this.Ki === s.Gs() && this.yt.Av().Dt().forEach((t2) => {
      s.Zs(t2) && n.push(t2);
    });
    const r2 = this.Ki.Tl()[0], h2 = this.Ki;
    n.forEach((n2) => {
      const e3 = n2.qn(s, h2);
      e3.forEach((t2) => {
        t2.$i() && null === t2.Wi() && (t2.Ui(null), i.push(t2));
      }), r2 === n2 && e3.length > 0 && (t = e3[0].Ai());
    });
    this.Ki.N().alignLabels && this.Km(i, e2, t);
  }
  Km(t, i, n) {
    if (null === this.fm) return;
    const s = t.filter((t2) => t2.Ai() <= n), e2 = t.filter((t2) => t2.Ai() > n);
    s.sort((t2, i2) => i2.Ai() - t2.Ai()), s.length && e2.length && e2.push(s[0]), e2.sort((t2, i2) => t2.Ai() - i2.Ai());
    for (const n2 of t) {
      const t2 = Math.floor(n2.$t(i) / 2), s2 = n2.Ai();
      s2 > -t2 && s2 < t2 && n2.Ui(t2), s2 > this.fm.height - t2 && s2 < this.fm.height + t2 && n2.Ui(this.fm.height - t2);
    }
    Un(s, 1, this.fm.height, i), Un(e2, -1, this.fm.height, i);
  }
  jm(t) {
    if (null === this.fm) return;
    const i = this.Lm(), n = this.Bm(), s = this.Cm ? "right" : "left";
    i.forEach((i2) => {
      if (i2.ji()) {
        i2.Tt(u(this.Ki)).st(t, n, this.vm, s);
      }
    });
  }
  qm(t) {
    if (null === this.fm || null === this.Ki) return;
    const i = this.yt.Sm().Qt(), n = [], s = this.yt.Av(), e2 = i.zd().qn(s, this.Ki);
    e2.length && n.push(e2);
    const r2 = this.Bm(), h2 = this.Cm ? "right" : "left";
    n.forEach((i2) => {
      i2.forEach((i3) => {
        i3.Tt(u(this.Ki)).st(t, r2, this.vm, h2);
      });
    });
  }
  Ym(t) {
    this.Mv.style.cursor = 1 === t ? "ns-resize" : "default";
  }
  Mo() {
    const t = this.Am();
    this.Mm < t && this.yt.Sm().Qt().Ia(), this.Mm = t;
  }
  Em() {
    return C(this.Do.fontSize, this.Do.fontFamily);
  }
};
function jn(t, i) {
  return t.ea?.(i) ?? [];
}
function qn(t, i) {
  return t.jn?.(i) ?? [];
}
function Yn(t, i) {
  return t.cn?.(i) ?? [];
}
function Kn(t, i) {
  return t.sa?.(i) ?? [];
}
var Zn = class _Zn {
  constructor(i, n) {
    this.fm = size({ width: 0, height: 0 }), this.Zm = null, this.Gm = null, this.Xm = null, this.Jm = null, this.Qm = false, this.tw = new d(), this.iw = new d(), this.nw = 0, this.sw = false, this.ew = null, this.rw = false, this.hw = null, this.aw = null, this.gm = false, this.bm = () => {
      this.gm || null === this.lw || this.sn().wr();
    }, this.xm = () => {
      this.gm || null === this.lw || this.sn().wr();
    }, this.hm = i, this.lw = n, this.lw.Mu().i(this.ow.bind(this), this, true), this._w = document.createElement("td"), this._w.style.padding = "0", this._w.style.position = "relative";
    const s = document.createElement("div");
    s.style.width = "100%", s.style.height = "100%", s.style.position = "relative", s.style.overflow = "hidden", this.uw = document.createElement("td"), this.uw.style.padding = "0", this.cw = document.createElement("td"), this.cw.style.padding = "0", this._w.appendChild(s), this.Tm = Ln(s, size({ width: 16, height: 16 })), this.Tm.subscribeSuggestedBitmapSizeChanged(this.bm);
    const e2 = this.Tm.canvasElement;
    e2.style.position = "absolute", e2.style.zIndex = "1", e2.style.left = "0", e2.style.top = "0", this.Rm = Ln(s, size({ width: 16, height: 16 })), this.Rm.subscribeSuggestedBitmapSizeChanged(this.xm);
    const r2 = this.Rm.canvasElement;
    r2.style.position = "absolute", r2.style.zIndex = "2", r2.style.left = "0", r2.style.top = "0", this.wv = document.createElement("tr"), this.wv.appendChild(this.uw), this.wv.appendChild(this._w), this.wv.appendChild(this.cw), this.dw(), this.uv = new yn(this.Rm.canvasElement, this, { Ap: () => null === this.ew && !this.hm.N().handleScroll.vertTouchDrag, Ep: () => null === this.ew && !this.hm.N().handleScroll.horzTouchDrag });
  }
  m() {
    null !== this.Zm && this.Zm.m(), null !== this.Gm && this.Gm.m(), this.Xm = null, this.Rm.unsubscribeSuggestedBitmapSizeChanged(this.xm), On(this.Rm.canvasElement), this.Rm.dispose(), this.Tm.unsubscribeSuggestedBitmapSizeChanged(this.bm), On(this.Tm.canvasElement), this.Tm.dispose(), null !== this.lw && (this.lw.Mu().u(this), this.lw.m()), this.uv.m();
  }
  Av() {
    return u(this.lw);
  }
  fw(t) {
    null !== this.lw && this.lw.Mu().u(this), this.lw = t, null !== this.lw && this.lw.Mu().i(_Zn.prototype.ow.bind(this), this, true), this.dw();
  }
  pw(t) {
    t ? (this.Xm = this.Xm ?? new En(this._w, this.hm), this.Xm.Pt()) : (this.Xm?.lm(), this.Xm = null);
  }
  Sm() {
    return this.hm;
  }
  Sv() {
    return this.wv;
  }
  dw() {
    if (null !== this.lw && (this.mw(), 0 !== this.sn().Jn().length)) {
      if (null !== this.Zm) {
        const t = this.lw.Q_();
        this.Zm.un(u(t));
      }
      if (null !== this.Gm) {
        const t = this.lw.tu();
        this.Gm.un(u(t));
      }
    }
  }
  ww() {
    null !== this.Zm && this.Zm.Pt(), null !== this.Gm && this.Gm.Pt();
  }
  W_() {
    return null !== this.lw ? this.lw.W_() : 0;
  }
  H_(t) {
    this.lw && this.lw.H_(t);
  }
  Rp(t) {
    if (!this.lw) return;
    this.Mw();
    const i = t.localX, n = t.localY;
    this.gw(i, n, t);
  }
  Kp(t) {
    this.Mw(), this.bw(), this.gw(t.localX, t.localY, t);
  }
  Dp(t) {
    if (!this.lw) return;
    this.Mw();
    const i = t.localX, n = t.localY;
    this.gw(i, n, t);
  }
  Up(t) {
    null !== this.lw && (this.Mw(), this.gw(t.localX, t.localY, t), this.Sw(t));
  }
  Sp(t) {
    null !== this.lw && this.xw(this.iw, t);
  }
  wp(t) {
    this.Sp(t);
  }
  zp(t) {
    this.Mw(), this.Cw(t), this.gw(t.localX, t.localY, t);
  }
  Hp(t) {
    null !== this.lw && (this.Mw(), this.sw = false, this.yw(t));
  }
  Wp(t) {
    null !== this.lw && this.Sw(t);
  }
  rv(t) {
    if (this.sw = true, null === this.ew) {
      const i = { x: t.localX, y: t.localY };
      this.Pw(i, i, t);
    }
  }
  ev(t) {
    null !== this.lw && (this.Mw(), this.lw.Qt().Ed(null), this.kw());
  }
  Tw() {
    return this.tw;
  }
  Rw() {
    return this.iw;
  }
  Jp() {
    this.nw = 1, this.sn().cs();
  }
  Qp(t, i) {
    if (!this.hm.N().handleScale.pinch) return;
    const n = 5 * (i - this.nw);
    this.nw = i, this.sn().Kd(t._t, n);
  }
  qp(t) {
    this.sw = false, this.rw = null !== this.ew, this.bw();
    const i = this.sn().zd();
    null !== this.ew && i.Vt() && (this.hw = { x: i.ni(), y: i.si() }, this.ew = { x: t.localX, y: t.localY });
  }
  Lp(t) {
    if (null === this.lw) return;
    const i = t.localX, n = t.localY;
    if (null !== this.ew) {
      this.rw = false;
      const s = u(this.hw), e2 = s.x + (i - this.ew.x), r2 = s.y + (n - this.ew.y);
      return void this.gw(e2, r2, t);
    }
    this.Cw(t);
  }
  Fp(t) {
    0 === this.Sm().N().trackingMode.exitMode && (this.rw = true), this.Dw(), this.yw(t);
  }
  Qs(t, i) {
    const n = this.lw;
    return null === n ? null : Oi(n, t, i);
  }
  Vw(i, n) {
    u("left" === n ? this.Zm : this.Gm).Om(size({ width: i, height: this.fm.height }));
  }
  xv() {
    return this.fm;
  }
  Om(t) {
    equalSizes(this.fm, t) || (this.fm = t, this.gm = true, this.Tm.resizeCanvasElement(t), this.Rm.resizeCanvasElement(t), this.gm = false, this._w.style.width = t.width + "px", this._w.style.height = t.height + "px");
  }
  Iw() {
    const t = u(this.lw);
    t.X_(t.Q_()), t.X_(t.tu());
    for (const i of t.Tl()) if (t.Zs(i)) {
      const n = i.Ft();
      null !== n && t.X_(n), i.Nn();
    }
    for (const i of t.bu()) i.Nn();
  }
  Cv() {
    return this.Tm.bitmapSize;
  }
  yv(t, i, n, s) {
    const e2 = this.Cv();
    if (e2.width > 0 && e2.height > 0 && (t.drawImage(this.Tm.canvasElement, i, n), s)) {
      const s2 = this.Rm.canvasElement;
      null !== t && t.drawImage(s2, i, n);
    }
  }
  Nm(t) {
    if (0 === t) return;
    if (null === this.lw) return;
    if (t > 1 && this.Iw(), !this.lw.Vt()) return;
    null !== this.Zm && this.Zm.Nm(t), null !== this.Gm && this.Gm.Nm(t);
    const i = { colorSpace: this.hm.N().layout.colorSpace };
    if (1 !== t) {
      this.Tm.applySuggestedBitmapSize();
      const t2 = tryCreateCanvasRenderingTarget2D(this.Tm, i);
      null !== t2 && (t2.useBitmapCoordinateSpace((t3) => {
        this.Wm(t3);
      }), this.lw && (this.Bw(t2, jn), this.Aw(t2), this.Bw(t2, qn), this.Bw(t2, Yn)));
    }
    this.Rm.applySuggestedBitmapSize();
    const n = tryCreateCanvasRenderingTarget2D(this.Rm, i);
    null !== n && (n.useBitmapCoordinateSpace(({ context: t2, bitmapSize: i2 }) => {
      t2.clearRect(0, 0, i2.width, i2.height);
    }), this.Ew(n), this.Bw(n, Kn), this.Bw(n, Yn));
  }
  Lw() {
    return this.Zm;
  }
  Ow() {
    return this.Gm;
  }
  Um(t, i) {
    this.Bw(t, i);
  }
  ow() {
    null !== this.lw && this.lw.Mu().u(this), this.lw = null;
  }
  Sw(t) {
    this.xw(this.tw, t);
  }
  xw(t, i) {
    const n = i.localX, s = i.localY;
    t.v() && t.p(this.sn().At().Ec(n), { x: n, y: s }, i);
  }
  Wm({ context: t, bitmapSize: i }) {
    const { width: n, height: s } = i, e2 = this.sn(), r2 = e2.$(), h2 = e2.vf();
    r2 === h2 ? z(t, 0, 0, n, s, h2) : W(t, 0, 0, n, s, r2, h2);
  }
  Aw(t) {
    const i = u(this.lw), n = i.gu().Mr().Tt(i);
    null !== n && n.st(t, false);
  }
  Ew(t) {
    this.zw(t, qn, Nn, this.sn().zd());
  }
  Bw(t, i) {
    const n = u(this.lw), s = i === qn ? this.Nw() : null, e2 = null === s ? null : this.Fw(s, n), r2 = n.bu();
    if (null === e2 || null === s) {
      const s2 = n.cu();
      return this.Ww(t, i, zn, r2, s2), void this.Ww(t, i, Nn, r2, s2);
    }
    const h2 = n.Dt(), a2 = (t2) => t2 === s ? e2.tl : void 0;
    this.Ww(t, i, zn, r2, h2, a2), this.Ww(t, i, Nn, r2, h2, a2), this.zw(t, i, zn, s, e2.sa), this.zw(t, i, Nn, s, e2.sa);
  }
  Ww(t, i, n, s, e2, r2) {
    for (const e3 of s) this.zw(t, i, n, e3);
    if (void 0 !== r2) for (const s2 of e2) this.zw(t, i, n, s2, r2(s2));
    else for (const s2 of e2) this.zw(t, i, n, s2);
  }
  Nw() {
    const t = u(this.lw), i = t.Qt().fu()?.du;
    if (!t.Qt().N().hoveredSeriesOnTop || void 0 === i) return null;
    for (const n of t.Dt()) if (n === i) return n;
    return null;
  }
  Fw(t, i) {
    const n = t.Qa?.(i) ?? null;
    return null === n || 0 === n.sa.length ? null : n;
  }
  zw(t, i, n, s, e2) {
    const r2 = u(this.lw), h2 = r2.Qt().fu(), a2 = null !== h2 && h2.du === s, l2 = null !== h2 && a2 && void 0 !== h2.xu ? h2.xu.ne : void 0, o2 = (i2) => n(i2, t, a2, l2);
    void 0 === e2 ? Fn(i, o2, s, r2) : Wn(e2, o2, r2);
  }
  mw() {
    if (null === this.lw) return;
    const t = this.hm, i = this.lw.Q_().N().visible, n = this.lw.tu().N().visible;
    i || null === this.Zm || (this.uw.removeChild(this.Zm.Sv()), this.Zm.m(), this.Zm = null), n || null === this.Gm || (this.cw.removeChild(this.Gm.Sv()), this.Gm.m(), this.Gm = null);
    const s = t.Qt().hf();
    i && null === this.Zm && (this.Zm = new $n(this, t.N(), s, "left"), this.uw.appendChild(this.Zm.Sv())), n && null === this.Gm && (this.Gm = new $n(this, t.N(), s, "right"), this.cw.appendChild(this.Gm.Sv()));
  }
  Hw(t) {
    return t.hv && this.sw || null !== this.ew;
  }
  gw(t, i, n) {
    t = Math.max(0, Math.min(t, this.fm.width - 1)), i = Math.max(0, Math.min(i, this.fm.height - 1)), this.sn().if(t, i, n, u(this.lw));
  }
  kw() {
    this.sn().sf();
  }
  Dw() {
    this.rw && (this.ew = null, this.kw());
  }
  Pw(t, i, n) {
    this.ew = t, this.rw = false, this.gw(i.x, i.y, n);
    const s = this.sn().zd();
    this.hw = { x: s.ni(), y: s.si() };
  }
  sn() {
    return this.hm.Qt();
  }
  yw(t) {
    if (!this.Qm) return;
    const i = this.sn(), n = this.Av();
    if (i.hu(n, n.kn()), this.Jm = null, this.Qm = false, i.Jd(), null !== this.aw) {
      const t2 = performance.now(), n2 = i.At();
      this.aw.we(n2.Wc(), t2), this.aw.Qc(t2) || i.ps(this.aw);
    }
  }
  Mw() {
    this.ew = null;
  }
  bw() {
    if (!this.lw) return;
    if (this.sn().cs(), document.activeElement !== document.body && document.activeElement !== document.documentElement) u(document.activeElement).blur();
    else {
      const t = document.getSelection();
      null !== t && t.removeAllRanges();
    }
    !this.lw.kn().Gi() && this.sn().At().Gi();
  }
  Cw(t) {
    if (null === this.lw) return;
    const i = this.sn(), n = i.At();
    if (n.Gi()) return;
    const s = this.hm.N(), e2 = s.handleScroll, r2 = s.kineticScroll;
    if ((!e2.pressedMouseMove || t.hv) && (!e2.horzTouchDrag && !e2.vertTouchDrag || !t.hv)) return;
    const h2 = this.lw.kn(), a2 = performance.now();
    if (null !== this.Jm || this.Hw(t) || (this.Jm = { x: t.clientX, y: t.clientY, Bf: a2, Uw: t.localX, $w: t.localY }), null !== this.Jm && !this.Qm && (this.Jm.x !== t.clientX || this.Jm.y !== t.clientY)) {
      if (t.hv && r2.touch || !t.hv && r2.mouse) {
        const t2 = n.gl();
        this.aw = new An(0.2 / t2, 7 / t2, 0.997, 15 / t2), this.aw.Qv(n.Hc(), this.Jm.Bf);
      } else this.aw = null;
      h2.Gi() || i.eu(this.lw, h2, t.localY), i.Gd(t.localX), this.Qm = true;
    }
    this.Qm && (h2.Gi() || i.ru(this.lw, h2, t.localY), i.Xd(t.localX), null !== this.aw && this.aw.Qv(n.Hc(), a2));
  }
};
var Gn = class {
  constructor(i, n, s, e2, r2) {
    this.xt = true, this.fm = size({ width: 0, height: 0 }), this.bm = () => this.Nm(3), this.Cm = "left" === i, this.kd = s.hf, this.yn = n, this.jw = e2, this.qw = r2, this.Mv = document.createElement("div"), this.Mv.style.width = "25px", this.Mv.style.height = "100%", this.Mv.style.overflow = "hidden", this.Tm = Ln(this.Mv, size({ width: 16, height: 16 })), this.Tm.subscribeSuggestedBitmapSizeChanged(this.bm);
  }
  m() {
    this.Tm.unsubscribeSuggestedBitmapSizeChanged(this.bm), On(this.Tm.canvasElement), this.Tm.dispose();
  }
  Sv() {
    return this.Mv;
  }
  xv() {
    return this.fm;
  }
  Om(t) {
    equalSizes(this.fm, t) || (this.fm = t, this.Tm.resizeCanvasElement(t), this.Mv.style.width = `${t.width}px`, this.Mv.style.height = `${t.height}px`, this.xt = true);
  }
  Nm(t) {
    if (t < 3 && !this.xt) return;
    if (0 === this.fm.width || 0 === this.fm.height) return;
    this.xt = false, this.Tm.applySuggestedBitmapSize();
    const i = tryCreateCanvasRenderingTarget2D(this.Tm, { colorSpace: this.yn.layout.colorSpace });
    null !== i && i.useBitmapCoordinateSpace((t2) => {
      this.Wm(t2), this.Hm(t2);
    });
  }
  Cv() {
    return this.Tm.bitmapSize;
  }
  yv(t, i, n) {
    const s = this.Cv();
    s.width > 0 && s.height > 0 && t.drawImage(this.Tm.canvasElement, i, n);
  }
  Hm({ context: t, bitmapSize: i, horizontalPixelRatio: n, verticalPixelRatio: s }) {
    if (!this.jw()) return;
    t.fillStyle = this.yn.timeScale.borderColor;
    const e2 = Math.floor(this.kd.N().S * n), r2 = Math.floor(this.kd.N().S * s), h2 = this.Cm ? i.width - e2 : 0;
    t.fillRect(h2, 0, e2, r2);
  }
  Wm({ context: t, bitmapSize: i }) {
    z(t, 0, 0, i.width, i.height, this.qw());
  }
};
function Xn(t) {
  return (i) => i.sl?.(t) ?? [];
}
var Jn = Xn("normal");
var Qn = Xn("top");
var ts = Xn("bottom");
var is = class {
  constructor(i, n) {
    this.Yw = null, this.Kw = null, this.M = null, this.Zw = false, this.fm = size({ width: 0, height: 0 }), this.Gw = new d(), this.vm = new ht(5), this.gm = false, this.bm = () => {
      this.gm || this.hm.Qt().wr();
    }, this.xm = () => {
      this.gm || this.hm.Qt().wr();
    }, this.hm = i, this.Tu = n, this.yn = i.N().layout, this.im = document.createElement("tr"), this.Xw = document.createElement("td"), this.Xw.style.padding = "0", this.Jw = document.createElement("td"), this.Jw.style.padding = "0", this.Mv = document.createElement("td"), this.Mv.style.height = "25px", this.Mv.style.padding = "0", this.Qw = document.createElement("div"), this.Qw.style.width = "100%", this.Qw.style.height = "100%", this.Qw.style.position = "relative", this.Qw.style.overflow = "hidden", this.Mv.appendChild(this.Qw), this.Tm = Ln(this.Qw, size({ width: 16, height: 16 })), this.Tm.subscribeSuggestedBitmapSizeChanged(this.bm);
    const s = this.Tm.canvasElement;
    s.style.position = "absolute", s.style.zIndex = "1", s.style.left = "0", s.style.top = "0", this.Rm = Ln(this.Qw, size({ width: 16, height: 16 })), this.Rm.subscribeSuggestedBitmapSizeChanged(this.xm);
    const e2 = this.Rm.canvasElement;
    e2.style.position = "absolute", e2.style.zIndex = "2", e2.style.left = "0", e2.style.top = "0", this.im.appendChild(this.Xw), this.im.appendChild(this.Mv), this.im.appendChild(this.Jw), this.tM(), this.hm.Qt().F_().i(this.tM.bind(this), this), this.uv = new yn(this.Rm.canvasElement, this, { Ap: () => true, Ep: () => !this.hm.N().handleScroll.horzTouchDrag });
  }
  m() {
    this.uv.m(), null !== this.Yw && this.Yw.m(), null !== this.Kw && this.Kw.m(), this.Rm.unsubscribeSuggestedBitmapSizeChanged(this.xm), On(this.Rm.canvasElement), this.Rm.dispose(), this.Tm.unsubscribeSuggestedBitmapSizeChanged(this.bm), On(this.Tm.canvasElement), this.Tm.dispose();
  }
  Sv() {
    return this.im;
  }
  iM() {
    return this.Yw;
  }
  nM() {
    return this.Kw;
  }
  Kp(t) {
    if (this.Zw) return;
    this.Zw = true;
    const i = this.hm.Qt();
    !i.At().Gi() && this.hm.N().handleScale.axisPressedMouseMove.time && i.Yd(t.localX);
  }
  qp(t) {
    this.Kp(t);
  }
  Zp() {
    const t = this.hm.Qt();
    !t.At().Gi() && this.Zw && (this.Zw = false, this.hm.N().handleScale.axisPressedMouseMove.time && t.tf());
  }
  zp(t) {
    const i = this.hm.Qt();
    !i.At().Gi() && this.hm.N().handleScale.axisPressedMouseMove.time && i.Qd(t.localX);
  }
  Lp(t) {
    this.zp(t);
  }
  Hp() {
    this.Zw = false;
    const t = this.hm.Qt();
    t.At().Gi() && !this.hm.N().handleScale.axisPressedMouseMove.time || t.tf();
  }
  Fp() {
    this.Hp();
  }
  Sp() {
    this.hm.N().handleScale.axisDoubleClickReset.time && this.hm.Qt().ws();
  }
  wp() {
    this.Sp();
  }
  Rp() {
    this.hm.Qt().N().handleScale.axisPressedMouseMove.time && this.Ym(1);
  }
  ev() {
    this.Ym(0);
  }
  xv() {
    return this.fm;
  }
  sM() {
    return this.Gw;
  }
  eM(i, s, e2) {
    equalSizes(this.fm, i) || (this.fm = i, this.gm = true, this.Tm.resizeCanvasElement(i), this.Rm.resizeCanvasElement(i), this.gm = false, this.Mv.style.width = `${i.width}px`, this.Mv.style.height = `${i.height}px`, this.Gw.p(i)), null !== this.Yw && this.Yw.Om(size({ width: s, height: i.height })), null !== this.Kw && this.Kw.Om(size({ width: e2, height: i.height }));
  }
  rM() {
    const t = this.hM();
    return Math.ceil(t.S + t.C + t.P + t.A + t.V + t.aM);
  }
  Pt() {
    this.hm.Qt().At().zl();
  }
  Cv() {
    return this.Tm.bitmapSize;
  }
  yv(t, i, n, s) {
    const e2 = this.Cv();
    if (e2.width > 0 && e2.height > 0 && (t.drawImage(this.Tm.canvasElement, i, n), s)) {
      const s2 = this.Rm.canvasElement;
      t.drawImage(s2, i, n);
    }
  }
  Nm(t) {
    if (0 === t) return;
    const i = { colorSpace: this.yn.colorSpace };
    if (1 !== t) {
      this.Tm.applySuggestedBitmapSize();
      const n2 = tryCreateCanvasRenderingTarget2D(this.Tm, i);
      null !== n2 && (n2.useBitmapCoordinateSpace((t2) => {
        this.Wm(t2), this.Hm(t2), this.lM(n2, ts);
      }), this.$m(n2), this.lM(n2, Jn)), null !== this.Yw && this.Yw.Nm(t), null !== this.Kw && this.Kw.Nm(t);
    }
    this.Rm.applySuggestedBitmapSize();
    const n = tryCreateCanvasRenderingTarget2D(this.Rm, i);
    null !== n && (n.useBitmapCoordinateSpace(({ context: t2, bitmapSize: i2 }) => {
      t2.clearRect(0, 0, i2.width, i2.height);
    }), this.oM([...this.hm.Qt().Jn(), this.hm.Qt().zd()], n), this.lM(n, Qn));
  }
  lM(t, i) {
    const n = this.hm.Qt().Jn();
    for (const s of n) Fn(i, (i2) => zn(i2, t, false, void 0), s, void 0);
    for (const s of n) Fn(i, (i2) => Nn(i2, t, false, void 0), s, void 0);
  }
  Wm({ context: t, bitmapSize: i }) {
    z(t, 0, 0, i.width, i.height, this.hm.Qt().vf());
  }
  Hm({ context: t, bitmapSize: i, verticalPixelRatio: n }) {
    if (this.hm.N().timeScale.borderVisible) {
      t.fillStyle = this._M();
      const s = Math.max(1, Math.floor(this.hM().S * n));
      t.fillRect(0, 0, i.width, s);
    }
  }
  $m(t) {
    const i = this.hm.Qt().At(), n = i.zl();
    if (!n || 0 === n.length) return;
    const s = this.Tu.maxTickMarkWeight(n), e2 = this.hM(), r2 = i.N();
    r2.borderVisible && r2.ticksVisible && t.useBitmapCoordinateSpace(({ context: t2, horizontalPixelRatio: i2, verticalPixelRatio: s2 }) => {
      t2.strokeStyle = this._M(), t2.fillStyle = this._M();
      const r3 = Math.max(1, Math.floor(i2)), h2 = Math.floor(0.5 * i2);
      t2.beginPath();
      const a2 = Math.round(e2.C * s2);
      for (let s3 = n.length; s3--; ) {
        const e3 = Math.round(n[s3].coord * i2);
        t2.rect(e3 - h2, 0, r3, a2);
      }
      t2.fill();
    }), t.useMediaCoordinateSpace(({ context: t2 }) => {
      const i2 = e2.S + e2.C + e2.A + e2.P / 2;
      t2.textAlign = "center", t2.textBaseline = "middle", t2.fillStyle = this.H(), t2.font = this.Em();
      for (const e3 of n) if (e3.weight < s) {
        const n2 = e3.needAlignCoordinate ? this.uM(t2, e3.coord, e3.label) : e3.coord;
        t2.fillText(e3.label, n2, i2);
      }
      this.hm.N().timeScale.allowBoldLabels && (t2.font = this.cM());
      for (const e3 of n) if (e3.weight >= s) {
        const n2 = e3.needAlignCoordinate ? this.uM(t2, e3.coord, e3.label) : e3.coord;
        t2.fillText(e3.label, n2, i2);
      }
    });
  }
  uM(t, i, n) {
    const s = this.vm.Vi(t, n), e2 = s / 2, r2 = Math.floor(i - e2) + 0.5;
    return r2 < 0 ? i += Math.abs(0 - r2) : r2 + s > this.fm.width && (i -= Math.abs(this.fm.width - (r2 + s))), i;
  }
  oM(t, i) {
    const n = this.hM();
    for (const s of t) for (const t2 of s.dn()) t2.Tt().st(i, n);
  }
  _M() {
    return this.hm.N().timeScale.borderColor;
  }
  H() {
    return this.yn.textColor;
  }
  F() {
    return this.yn.fontSize;
  }
  Em() {
    return C(this.F(), this.yn.fontFamily);
  }
  cM() {
    return C(this.F(), this.yn.fontFamily, "bold");
  }
  hM() {
    null === this.M && (this.M = { S: 1, L: NaN, A: NaN, V: NaN, tn: NaN, C: 5, P: NaN, k: "", Qi: new ht(), aM: 0 });
    const t = this.M, i = this.Em();
    if (t.k !== i) {
      const n = this.F();
      t.P = n, t.k = i, t.A = 3 * n / 12, t.V = 3 * n / 12, t.tn = 9 * n / 12, t.L = 0, t.aM = 4 * n / 12, t.Qi.zs();
    }
    return this.M;
  }
  Ym(t) {
    this.Mv.style.cursor = 1 === t ? "ew-resize" : "default";
  }
  tM() {
    const t = this.hm.Qt(), i = t.N();
    i.leftPriceScale.visible || null === this.Yw || (this.Xw.removeChild(this.Yw.Sv()), this.Yw.m(), this.Yw = null), i.rightPriceScale.visible || null === this.Kw || (this.Jw.removeChild(this.Kw.Sv()), this.Kw.m(), this.Kw = null);
    const n = { hf: this.hm.Qt().hf() }, s = () => i.leftPriceScale.borderVisible && t.At().N().borderVisible, e2 = () => t.vf();
    i.leftPriceScale.visible && null === this.Yw && (this.Yw = new Gn("left", i, n, s, e2), this.Xw.appendChild(this.Yw.Sv())), i.rightPriceScale.visible && null === this.Kw && (this.Kw = new Gn("right", i, n, s, e2), this.Jw.appendChild(this.Kw.Sv()));
  }
};
var ns = !!Mn && !(!navigator.userAgentData || !Array.isArray(navigator.userAgentData.brands)) && navigator.userAgentData.brands.some((t) => t.brand.includes("Chromium")) && !!Mn && (navigator?.userAgentData?.platform ? "Windows" === navigator.userAgentData.platform : navigator.userAgent.toLowerCase().indexOf("win") >= 0);
var ss = class {
  constructor(t, i, n) {
    var s;
    this.dM = [], this.fM = [], this.pM = 0, this._o = 0, this.T_ = 0, this.vM = 0, this.mM = 0, this.wM = null, this.MM = false, this.tw = new d(), this.iw = new d(), this.Cd = new d(), this.gM = null, this.bM = null, this.rm = t, this.yn = i, this.Tu = n, this.im = document.createElement("div"), this.im.classList.add("tv-lightweight-charts"), this.im.style.overflow = "hidden", this.im.style.direction = "ltr", this.im.style.width = "100%", this.im.style.height = "100%", (s = this.im).style.userSelect = "none", s.style.webkitUserSelect = "none", s.style.msUserSelect = "none", s.style.MozUserSelect = "none", s.style.webkitTapHighlightColor = "transparent", this.SM = document.createElement("table"), this.SM.setAttribute("cellspacing", "0"), this.im.appendChild(this.SM), this.xM = this.CM.bind(this), es(this.yn) && this.yM(true), this.sn = new Gi(this.Pd.bind(this), this.yn, n), this.Qt().Nd().i(this.PM.bind(this), this), this.kM = new is(this, this.Tu), this.SM.appendChild(this.kM.Sv());
    const e2 = i.autoSize && this.TM();
    let r2 = this.yn.width, h2 = this.yn.height;
    if (e2 || 0 === r2 || 0 === h2) {
      const i2 = t.getBoundingClientRect();
      r2 = r2 || i2.width, h2 = h2 || i2.height;
    }
    this.RM(r2, h2), this.DM(), t.appendChild(this.im), this.VM(), this.sn.At().ed().i(this.sn.Ia.bind(this.sn), this), this.sn.F_().i(this.sn.Ia.bind(this.sn), this);
  }
  Qt() {
    return this.sn;
  }
  N() {
    return this.yn;
  }
  vv() {
    return this.dM;
  }
  IM() {
    return this.kM;
  }
  m() {
    this.yM(false), 0 !== this.pM && window.cancelAnimationFrame(this.pM), this.sn.Nd().u(this), this.sn.At().ed().u(this), this.sn.F_().u(this), this.sn.m();
    for (const t of this.dM) this.SM.removeChild(t.Sv()), t.Tw().u(this), t.Rw().u(this), t.m();
    this.dM = [];
    for (const t of this.fM) this.BM(t);
    this.fM = [], u(this.kM).m(), null !== this.im.parentElement && this.im.parentElement.removeChild(this.im), this.Cd.m(), this.tw.m(), this.iw.m(), this.AM();
  }
  RM(i, n, s = false) {
    if (this._o === n && this.T_ === i) return;
    const e2 = (function(i2) {
      const n2 = Math.floor(i2.width), s2 = Math.floor(i2.height);
      return size({ width: n2 - n2 % 2, height: s2 - s2 % 2 });
    })(size({ width: i, height: n }));
    this._o = e2.height, this.T_ = e2.width;
    const r2 = this._o + "px", h2 = this.T_ + "px";
    if (this.EM() || (u(this.im).style.height = r2, u(this.im).style.width = h2), this.SM.style.height = r2, this.SM.style.width = h2, s) {
      0 !== this.pM && (window.cancelAnimationFrame(this.pM), this.pM = 0), this.MM = false;
      const t = J.ys();
      null !== this.wM && (t.Ss(this.wM), this.wM = null), this.LM(t, performance.now());
    } else this.sn.Ia();
  }
  Nm(t) {
    void 0 === t && (t = J.ys());
    for (let i = 0; i < this.dM.length; i++) this.dM[i].Nm(t._s(i).rs);
    this.yn.timeScale.visible && this.kM.Nm(t.ls());
  }
  mr(t) {
    const i = es(this.yn);
    this.sn.mr(t);
    const n = es(this.yn);
    n !== i && this.yM(n), t.layout?.panes && this.OM(), this.VM(), this.zM(t);
  }
  Tw() {
    return this.tw;
  }
  Rw() {
    return this.iw;
  }
  Nd() {
    return this.Cd;
  }
  NM(t = false) {
    null !== this.wM && (this.LM(this.wM, performance.now()), this.wM = null);
    const i = this.FM(null), n = document.createElement("canvas");
    n.width = i.width, n.height = i.height;
    const s = u(n.getContext("2d"));
    return this.FM(s, t), n;
  }
  WM(t) {
    return ("left" !== t || this.HM()) && ("right" !== t || this.UM()) ? "left" === t ? this.vM : this.mM : 0;
  }
  EM() {
    return this.yn.autoSize && null !== this.gM;
  }
  kv() {
    return this.im;
  }
  $M(t) {
    this.bM = t, this.bM ? this.kv().style.setProperty("cursor", t) : this.kv().style.removeProperty("cursor");
  }
  jM() {
    return this.bM;
  }
  qM(i) {
    const n = _(this.dM[i]);
    return n.Av().Vt() ? n.xv() : size({ width: this.YM().xv().width, height: 0 });
  }
  OM() {
    this.fM.forEach((t) => {
      t.Pt();
    });
  }
  zM(t) {
    (void 0 !== t.autoSize || !this.gM || void 0 === t.width && void 0 === t.height) && (t.autoSize && !this.gM && this.TM(), false === t.autoSize && null !== this.gM && this.AM(), t.autoSize || void 0 === t.width && void 0 === t.height || this.RM(t.width || this.T_, t.height || this._o));
  }
  FM(i, n) {
    let s = 0, e2 = 0;
    const r2 = this.YM(), h2 = (t, s2) => {
      let e3 = 0;
      for (let r3 = 0; r3 < this.dM.length; r3++) {
        const h3 = this.dM[r3];
        if (h3.Av().Vt()) {
          const r4 = u("left" === t ? h3.Lw() : h3.Ow()), a3 = r4.Cv();
          null !== i && r4.yv(i, s2, e3, n), e3 += a3.height;
        }
        if (r3 < this.dM.length - 1 && this.fM[r3].Vt()) {
          const t2 = this.fM[r3], n2 = t2.Cv();
          null !== i && t2.yv(i, s2, e3), e3 += n2.height;
        }
      }
    };
    if (this.HM()) {
      h2("left", 0);
      s += u(r2.Lw()).Cv().width;
    }
    for (let t = 0; t < this.dM.length; t++) {
      const r3 = this.dM[t];
      if (r3.Av().Vt()) {
        const t2 = r3.Cv();
        null !== i && r3.yv(i, s, e2, n), e2 += t2.height;
      }
      if (t < this.dM.length - 1 && this.fM[t].Vt()) {
        const n2 = this.fM[t], r4 = n2.Cv();
        null !== i && n2.yv(i, s, e2), e2 += r4.height;
      }
    }
    if (s += r2.Cv().width, this.UM()) {
      h2("right", s);
      s += u(r2.Ow()).Cv().width;
    }
    const a2 = (t, n2, s2) => {
      u("left" === t ? this.kM.iM() : this.kM.nM()).yv(u(i), n2, s2);
    };
    if (this.yn.timeScale.visible) {
      const t = this.kM.Cv();
      if (null !== i) {
        let s2 = 0;
        this.HM() && (a2("left", s2, e2), s2 = u(r2.Lw()).Cv().width), this.kM.yv(i, s2, e2, n), s2 += t.width, this.UM() && a2("right", s2, e2);
      }
      e2 += t.height;
    }
    return size({ width: s, height: e2 });
  }
  KM() {
    let i = 0, n = 0;
    for (const t of this.dM) t.Av().Vt() && (this.HM() && (i = Math.max(i, u(t.Lw()).Am(), this.yn.leftPriceScale.minimumWidth)), this.UM() && (n = Math.max(n, u(t.Ow()).Am(), this.yn.rightPriceScale.minimumWidth)));
    i = xn(i), n = xn(n);
    const s = this.T_, e2 = this._o, r2 = Math.max(s - i - n, 0), h2 = this.sn.Zn(), a2 = h2.map((t) => t.Vt()).lastIndexOf(true);
    let l2 = 0, o2 = false;
    this.fM.forEach((t, i2) => {
      o2 = o2 || h2[i2].Vt(), t.K_(o2 && h2[i2 + 1].Vt()), l2 += t.Vt() ? 1 : 0;
    });
    const _2 = 1 * l2, c2 = this.yn.timeScale.visible;
    let d2 = c2 ? Math.max(this.kM.rM(), this.yn.timeScale.minimumHeight) : 0;
    var f2;
    d2 = (f2 = d2) + f2 % 2;
    const p2 = _2 + d2, v2 = e2 < p2 ? 0 : e2 - p2, m2 = v2 / h2.reduce((t, i2) => t + (i2.Vt() ? i2.W_() : 0), 0);
    let w2 = 0;
    const M2 = window.devicePixelRatio || 1;
    for (let s2 = 0; s2 < this.dM.length; ++s2) {
      const e3 = this.dM[s2];
      if (e3.fw(this.sn.Zn()[s2]), e3.pw(s2 === a2), e3.Sv().style.display = h2[s2].Vt() ? "" : "none", !h2[s2].Vt()) continue;
      let l3 = 0, o3 = 0;
      o3 = s2 === a2 ? v2 - w2 : Math.round(e3.W_() * m2 * M2) / M2, l3 = Math.max(o3, 2), w2 += l3, e3.Om(size({ width: r2, height: l3 })), this.HM() && e3.Vw(i, "left"), this.UM() && e3.Vw(n, "right"), e3.Av() && this.sn.Fd(e3.Av(), l3);
    }
    this.kM.eM(size({ width: c2 ? r2 : 0, height: d2 }), c2 ? i : 0, c2 ? n : 0), this.sn.U_(r2), this.vM !== i && (this.vM = i), this.mM !== n && (this.mM = n);
  }
  yM(t) {
    t ? this.im.addEventListener("wheel", this.xM, { passive: false }) : this.im.removeEventListener("wheel", this.xM);
  }
  ZM(t) {
    switch (t.deltaMode) {
      case t.DOM_DELTA_PAGE:
        return 120;
      case t.DOM_DELTA_LINE:
        return 32;
    }
    return ns ? 1 / window.devicePixelRatio : 1;
  }
  CM(t) {
    if (!(0 !== t.deltaX && this.yn.handleScroll.mouseWheel || 0 !== t.deltaY && this.yn.handleScale.mouseWheel)) return;
    const i = this.ZM(t), n = i * t.deltaX / 100, s = -i * t.deltaY / 100;
    if (t.cancelable && t.preventDefault(), 0 !== s && this.yn.handleScale.mouseWheel) {
      const i2 = Math.sign(s) * Math.min(1, Math.abs(s)), n2 = t.clientX - this.im.getBoundingClientRect().left;
      this.Qt().Kd(n2, i2);
    }
    0 !== n && this.yn.handleScroll.mouseWheel && this.Qt().Zd(-80 * n);
  }
  LM(t, i) {
    const n = t.ls();
    3 === n && this.GM(), 3 !== n && 2 !== n || (this.XM(t), this.JM(t, i), this.kM.Pt(), this.dM.forEach((t2) => {
      t2.ww();
    }), 3 === this.wM?.ls() && (this.wM.Ss(t), this.GM(), this.XM(this.wM), this.JM(this.wM, i), t = this.wM, this.wM = null)), this.Nm(t);
  }
  JM(t, i) {
    for (const n of t.bs()) this.xs(n, i);
  }
  XM(t) {
    const i = this.sn.Zn();
    for (let n = 0; n < i.length; n++) t._s(n).hs && i[n]._u();
  }
  xs(t, i) {
    const n = this.sn.At();
    switch (t.ds) {
      case 0:
        n.hd();
        break;
      case 1:
        n.ad(t.Wt);
        break;
      case 2:
        n.Ms(t.Wt);
        break;
      case 3:
        n.gs(t.Wt);
        break;
      case 4:
        n.qc();
        break;
      case 5:
        n.gs(t.Wt.td(i));
    }
  }
  Pd(t) {
    null !== this.wM ? this.wM.Ss(t) : this.wM = t, this.MM || (this.MM = true, this.pM = window.requestAnimationFrame((t2) => {
      if (this.MM = false, this.pM = 0, null !== this.wM) {
        const i = this.wM;
        this.wM = null, this.LM(i, t2);
        for (const n of i.bs()) if (5 === n.ds && !n.Wt.Qc(t2)) {
          this.Qt().ps(n.Wt);
          break;
        }
      }
    }));
  }
  GM() {
    this.DM();
  }
  BM(t) {
    this.SM.removeChild(t.Sv()), t.m();
  }
  DM() {
    const t = this.sn.Zn(), i = t.length, n = this.dM.length;
    for (let t2 = i; t2 < n; t2++) {
      const t3 = _(this.dM.pop());
      this.SM.removeChild(t3.Sv()), t3.Tw().u(this), t3.Rw().u(this), t3.m();
      const i2 = this.fM.pop();
      void 0 !== i2 && this.BM(i2);
    }
    for (let s = n; s < i; s++) {
      const i2 = new Zn(this, t[s]);
      if (i2.Tw().i(this.QM.bind(this, i2), this), i2.Rw().i(this.tg.bind(this, i2), this), this.dM.push(i2), s > 0) {
        const t2 = new Vn(this, s - 1, s);
        this.fM.push(t2), this.SM.insertBefore(t2.Sv(), this.kM.Sv());
      }
      this.SM.insertBefore(i2.Sv(), this.kM.Sv());
    }
    for (let n2 = 0; n2 < i; n2++) {
      const i2 = t[n2], s = this.dM[n2];
      s.Av() !== i2 ? s.fw(i2) : s.dw();
    }
    this.VM(), this.KM();
  }
  ig(t, i, n, s) {
    const e2 = /* @__PURE__ */ new Map();
    if (null !== t) {
      this.sn.Jn().forEach((i2) => {
        const n2 = i2.Un().Hn(t);
        null !== n2 && e2.set(i2, n2);
      });
    }
    let r2;
    if (null !== t) {
      const i2 = this.sn.At().en(t)?.originalTime;
      void 0 !== i2 && (r2 = i2);
    }
    const h2 = this.Qt().fu(), a2 = this.ng(s), l2 = (function(t2, i2) {
      const n2 = null !== t2 && t2.du instanceof ti ? t2.du : void 0, s2 = t2?.xu?.ie, e3 = void 0 !== i2 && -1 !== i2 ? i2 : void 0;
      return null === t2 || void 0 === t2.re ? { sg: n2, eg: s2 } : { sg: n2, eg: s2, rg: { ds: t2.re, hg: (r3 = t2.du, h3 = t2.re, r3 instanceof Ri ? "pane-primitive" : "marker" === h3 || "primitive" === h3 ? "series-primitive" : "series"), ag: Sn(t2.re, s2), Z_: n2, lg: s2, og: e3 } };
      var r3, h3;
    })(h2, a2);
    return { th: r2, $n: t ?? void 0, _g: i ?? void 0, og: -1 !== a2 ? a2 : void 0, sg: l2.sg, ug: e2, eg: l2.eg, rg: l2.rg, cg: n ?? void 0 };
  }
  ng(t) {
    let i = -1;
    if (t) i = this.dM.indexOf(t);
    else {
      const t2 = this.Qt().zd().Kn();
      null !== t2 && (i = this.Qt().Zn().indexOf(t2));
    }
    return i;
  }
  QM(t, i, n, s) {
    this.tw.p(() => this.ig(i, n, s, t));
  }
  tg(t, i, n, s) {
    this.iw.p(() => this.ig(i, n, s, t));
  }
  PM(t, i, n) {
    this.$M(this.Qt().fu()?.Su ?? null), this.Cd.p(() => this.ig(t, i, n));
  }
  VM() {
    const t = this.yn.timeScale.visible ? "" : "none";
    this.kM.Sv().style.display = t;
  }
  YM() {
    return this.dM.find((t) => t.Av().Vt()) ?? this.dM[0];
  }
  HM() {
    return this.dM[0].Av().Q_().N().visible;
  }
  UM() {
    return this.dM[0].Av().tu().N().visible;
  }
  TM() {
    return "ResizeObserver" in window && (this.gM = new ResizeObserver((t) => {
      const i = t[t.length - 1];
      if (!i) return;
      const n = i.contentRect.width, s = i.contentRect.height;
      this.RM(n, s, true);
    }), this.gM.observe(this.rm, { box: "border-box" }), true);
  }
  AM() {
    null !== this.gM && this.gM.disconnect(), this.gM = null;
  }
};
function es(t) {
  return Boolean(t.handleScroll.mouseWheel || t.handleScale.mouseWheel);
}
function rs(t) {
  return void 0 === t.open && void 0 === t.value;
}
function hs(t) {
  return (function(t2) {
    return void 0 !== t2.open;
  })(t) || (function(t2) {
    return void 0 !== t2.value;
  })(t);
}
function as(t, i, n, s) {
  const e2 = n.value, r2 = { $n: i, wt: t, Wt: [e2, e2, e2, e2], th: s };
  return void 0 !== n.color && (r2.R = n.color), r2;
}
function ls(t, i, n, s) {
  const e2 = n.value, r2 = { $n: i, wt: t, Wt: [e2, e2, e2, e2], th: s };
  return void 0 !== n.lineColor && (r2.vt = n.lineColor), void 0 !== n.topColor && (r2.oh = n.topColor), void 0 !== n.bottomColor && (r2._h = n.bottomColor), r2;
}
function os(t, i, n, s) {
  const e2 = n.value, r2 = { $n: i, wt: t, Wt: [e2, e2, e2, e2], th: s };
  return void 0 !== n.topLineColor && (r2.uh = n.topLineColor), void 0 !== n.bottomLineColor && (r2.dh = n.bottomLineColor), void 0 !== n.topFillColor1 && (r2.fh = n.topFillColor1), void 0 !== n.topFillColor2 && (r2.ph = n.topFillColor2), void 0 !== n.bottomFillColor1 && (r2.mh = n.bottomFillColor1), void 0 !== n.bottomFillColor2 && (r2.wh = n.bottomFillColor2), r2;
}
function _s(t, i, n, s) {
  const e2 = { $n: i, wt: t, Wt: [n.open, n.high, n.low, n.close], th: s };
  return void 0 !== n.color && (e2.R = n.color), e2;
}
function us(t, i, n, s) {
  const e2 = { $n: i, wt: t, Wt: [n.open, n.high, n.low, n.close], th: s };
  return void 0 !== n.color && (e2.R = n.color), void 0 !== n.borderColor && (e2.Ht = n.borderColor), void 0 !== n.wickColor && (e2.ah = n.wickColor), e2;
}
function cs(t, i, n, s, e2) {
  const r2 = _(e2)(n), h2 = Math.max(...r2), a2 = Math.min(...r2), l2 = r2[r2.length - 1], o2 = [l2, h2, a2, l2], { time: u2, color: c2, ...d2 } = n;
  return { $n: i, wt: t, Wt: o2, th: s, ce: d2, R: c2 };
}
function ds(t) {
  return void 0 !== t.Wt;
}
function fs(t, i) {
  return void 0 !== i.customValues && (t.dg = i.customValues), t;
}
function ps(t) {
  return (i, n, s, e2, r2, h2) => (function(t2, i2) {
    return i2 ? i2(t2) : rs(t2);
  })(s, h2) ? fs({ wt: i, $n: n, th: e2 }, s) : fs(t(i, n, s, e2, r2), s);
}
function vs(t) {
  return { Candlestick: ps(us), Bar: ps(_s), Area: ps(ls), Baseline: ps(os), Histogram: ps(as), Line: ps(as), Custom: ps(cs) }[t];
}
function ms(t) {
  return { $n: 0, fg: /* @__PURE__ */ new Map(), Ua: t };
}
function ws(t, i) {
  if (void 0 !== t && 0 !== t.length) return { pg: i.key(t[0].wt), vg: i.key(t[t.length - 1].wt) };
}
function Ms(t) {
  let i;
  return t.forEach((t2) => {
    void 0 === i && (i = t2.th);
  }), _(i);
}
var gs = class {
  constructor(t) {
    this.mg = /* @__PURE__ */ new Map(), this.wg = /* @__PURE__ */ new Map(), this.Mg = /* @__PURE__ */ new Map(), this.gg = [], this.Tu = t;
  }
  m() {
    this.mg.clear(), this.wg.clear(), this.Mg.clear(), this.gg = [];
  }
  bg(t, i) {
    let n = 0 !== this.mg.size, s = false;
    const e2 = this.wg.get(t);
    if (void 0 !== e2) if (1 === this.wg.size) n = false, s = true, this.mg.clear();
    else for (const i2 of this.gg) i2.pointData.fg.delete(t) && (s = true);
    let r2 = [];
    if (0 !== i.length) {
      const n2 = i.map((t2) => t2.time), e3 = this.Tu.createConverterToInternalObj(i), h3 = vs(t.Sh()), a2 = t.fl(), l2 = t.pl();
      r2 = i.map((i2, r3) => {
        const o2 = e3(i2.time), _2 = this.Tu.key(o2);
        let u2 = this.mg.get(_2);
        void 0 === u2 && (u2 = ms(o2), this.mg.set(_2, u2), s = true);
        const c2 = h3(o2, u2.$n, i2, n2[r3], a2, l2);
        return u2.fg.set(t, c2), c2;
      });
    }
    n && this.Sg(), this.xg(t, r2);
    let h2 = -1;
    if (s) {
      const t2 = [];
      this.mg.forEach((i2) => {
        t2.push({ timeWeight: 0, time: i2.Ua, pointData: i2, originalTime: Ms(i2.fg) });
      }), t2.sort((t3, i2) => this.Tu.key(t3.time) - this.Tu.key(i2.time)), h2 = this.Cg(t2);
    }
    return this.yg(t, h2, (function(t2, i2, n2) {
      const s2 = ws(t2, n2), e3 = ws(i2, n2);
      if (void 0 !== s2 && void 0 !== e3) return { Pg: false, Oa: s2.vg >= e3.vg && s2.pg >= e3.pg };
    })(this.wg.get(t), e2, this.Tu));
  }
  _f(t) {
    return this.bg(t, []);
  }
  kg(t, i, n) {
    if (n && t.ja()) throw new Error("Historical updates are not supported when conflation is enabled. Conflation requires data to be processed in order.");
    const s = i;
    !(function(t2) {
      void 0 === t2.th && (t2.th = t2.time);
    })(s), this.Tu.preprocessData(i);
    const e2 = this.Tu.createConverterToInternalObj([i])(i.time), r2 = this.Mg.get(t);
    if (!n && void 0 !== r2 && this.Tu.key(e2) < this.Tu.key(r2)) throw new Error(`Cannot update oldest data, last time=${r2}, new time=${e2}`);
    let h2 = this.mg.get(this.Tu.key(e2));
    if (n && void 0 === h2) throw new Error("Cannot update non-existing data point when historicalUpdate is true");
    const a2 = void 0 === h2;
    void 0 === h2 && (h2 = ms(e2), this.mg.set(this.Tu.key(e2), h2));
    const l2 = vs(t.Sh()), o2 = t.fl(), _2 = t.pl(), u2 = l2(e2, h2.$n, i, s.th, o2, _2), c2 = !n && !a2 && void 0 !== r2 && this.Tu.key(e2) === this.Tu.key(r2);
    h2.fg.set(t, u2), n ? this.Tg(t, u2, h2.$n) : c2 && t.ja() && ds(u2) ? (t.Dr(u2), this.Rg(t, u2)) : this.Rg(t, u2);
    const d2 = { Oa: ds(u2), Pg: n };
    if (!a2) return this.yg(t, -1, d2);
    const f2 = { timeWeight: 0, time: h2.Ua, pointData: h2, originalTime: Ms(h2.fg) }, p2 = Vt(this.gg, this.Tu.key(f2.time), (t2, i2) => this.Tu.key(t2.time) < i2);
    this.gg.splice(p2, 0, f2);
    for (let t2 = p2; t2 < this.gg.length; ++t2) bs(this.gg[t2].pointData, t2);
    return this.Tu.fillWeightsForPoints(this.gg, p2), this.yg(t, p2, d2);
  }
  Dg(t, i) {
    const n = this.wg.get(t);
    if (void 0 === n || i <= 0) return [[], this.Vg()];
    i = Math.min(i, n.length);
    const s = n.splice(-i).reverse();
    0 === n.length ? this.Mg.delete(t) : this.Mg.set(t, n[n.length - 1].wt);
    for (const i2 of s) {
      const n2 = this.mg.get(this.Tu.key(i2.wt));
      if (n2 && (n2.fg.delete(t), 0 === n2.fg.size)) {
        this.mg.delete(this.Tu.key(n2.Ua)), this.gg.splice(n2.$n, 1);
        for (let t2 = n2.$n; t2 < this.gg.length; ++t2) bs(this.gg[t2].pointData, t2);
      }
    }
    return [s, this.yg(t, this.gg.length - 1, { Pg: false, Oa: false })];
  }
  Rg(t, i) {
    let n = this.wg.get(t);
    void 0 === n && (n = [], this.wg.set(t, n));
    const s = 0 !== n.length ? n[n.length - 1] : null;
    null === s || this.Tu.key(i.wt) > this.Tu.key(s.wt) ? ds(i) && n.push(i) : ds(i) ? n[n.length - 1] = i : n.splice(-1, 1), this.Mg.set(t, i.wt);
  }
  Tg(t, i, n) {
    let s = this.wg.get(t);
    void 0 === s && (s = [], this.wg.set(t, s));
    const e2 = Vt(s, n, (t2, i2) => t2.$n < i2), r2 = e2 < s.length && s[e2].$n === n, h2 = this.Mg.get(t);
    (void 0 === h2 || this.Tu.key(i.wt) > this.Tu.key(h2)) && this.Mg.set(t, i.wt), ds(i) ? r2 ? s[e2] = i : s.splice(e2, 0, i) : r2 && s.splice(e2, 1);
  }
  xg(t, i) {
    0 !== i.length ? (this.wg.set(t, i.filter(ds)), this.Mg.set(t, i[i.length - 1].wt)) : (this.wg.delete(t), this.Mg.delete(t));
  }
  Sg() {
    for (const t of this.gg) 0 === t.pointData.fg.size && this.mg.delete(this.Tu.key(t.time));
  }
  Cg(t) {
    let i = -1;
    for (let n = 0; n < this.gg.length && n < t.length; ++n) {
      const s = this.gg[n], e2 = t[n];
      if (this.Tu.key(s.time) !== this.Tu.key(e2.time)) {
        i = n;
        break;
      }
      e2.timeWeight = s.timeWeight, bs(e2.pointData, n);
    }
    if (-1 === i && this.gg.length !== t.length && (i = Math.min(this.gg.length, t.length)), -1 === i) return this.gg = t, -1;
    for (let n = i; n < t.length; ++n) bs(t[n].pointData, n);
    return this.Tu.fillWeightsForPoints(t, i), this.gg = t, i;
  }
  Ig() {
    if (0 === this.wg.size) return null;
    let t = 0;
    return this.wg.forEach((i) => {
      0 !== i.length && (t = Math.max(t, i[i.length - 1].$n));
    }), t;
  }
  yg(t, i, n) {
    const s = this.Vg();
    if (-1 !== i) this.wg.forEach((i2, e2) => {
      s.Z_.set(e2, { ce: i2, Bg: e2 === t ? n : void 0 });
    }), this.wg.has(t) || s.Z_.set(t, { ce: [], Bg: n }), s.At.Ag = this.gg, s.At.Eg = i;
    else {
      const i2 = this.wg.get(t);
      s.Z_.set(t, { ce: i2 || [], Bg: n });
    }
    return s;
  }
  Vg() {
    return { Z_: /* @__PURE__ */ new Map(), At: { Bc: this.Ig() } };
  }
};
function bs(t, i) {
  t.$n = i, t.fg.forEach((t2) => {
    t2.$n = i;
  });
}
function Ss(t, i) {
  return t._t < i;
}
function xs(t, i) {
  return i < t._t;
}
function Cs(t, i, n, s) {
  return Vt(t, i, Ss, n, s);
}
function ys(t, i, n, s) {
  return It(t, i, xs, n, s);
}
function Ps(t, i, n) {
  return { se: t, ee: i, re: n };
}
function ks(t, i, n, s) {
  return t >= i - s && t <= n + s;
}
function Ts(t, i, n, s, e2, r2) {
  const h2 = e2 - n, a2 = r2 - s;
  if (0 === h2 && 0 === a2) return Math.hypot(t - n, i - s);
  const l2 = ((t - n) * h2 + (i - s) * a2) / (h2 * h2 + a2 * a2), o2 = Math.max(0, Math.min(1, l2)), _2 = n + h2 * o2, u2 = s + a2 * o2;
  return Math.hypot(t - _2, i - u2);
}
var Rs = [0, 0];
function Ds(t, i, n) {
  return void 0 === i || i.wt !== t.wt - 1 ? t._t - n / 2 : (i._t + t._t) / 2;
}
function Vs(t, i, n) {
  return void 0 === i || i.wt !== t.wt + 1 ? t._t + n / 2 : (t._t + i._t) / 2;
}
function Is(t, i, n, s, e2, r2, h2) {
  if (null === i || i.from >= i.to || 0 === t.length) return null;
  const a2 = e2 / 2 + r2, l2 = Cs(t, n - a2, i.from, i.to), o2 = ys(t, n + a2, l2, i.to);
  if (l2 >= o2) return null;
  let _2 = Number.POSITIVE_INFINITY;
  for (let a3 = l2; a3 < o2; a3++) {
    const l3 = t[a3], o3 = a3 > i.from ? t[a3 - 1] : void 0, u2 = a3 < i.to - 1 ? t[a3 + 1] : void 0, c2 = Ds(l3, o3, e2) - r2, d2 = Vs(l3, u2, e2) + r2;
    if (n < c2 || n > d2) continue;
    h2(l3, Rs);
    const f2 = Rs[0], p2 = Rs[1], v2 = Math.min(f2, p2), m2 = Math.max(f2, p2), w2 = v2 - r2, M2 = m2 + r2;
    if (s >= v2 && s <= m2) _2 = Math.min(_2, 0);
    else if (s >= w2 && s <= M2) {
      const t2 = Math.min(Math.abs(s - v2), Math.abs(m2 - s));
      _2 = Math.min(_2, t2);
    }
  }
  return Number.isFinite(_2) ? Ps(_2, 0, "series-range") : null;
}
function Bs(t, i) {
  return t.wt < i;
}
function As(t, i) {
  return i < t.wt;
}
function Es(t, i, n) {
  const s = i.$a(), e2 = i.bi(), r2 = Vt(t, s, Bs), h2 = It(t, e2, As);
  if (!n) return { from: r2, to: h2 };
  let a2 = r2, l2 = h2;
  return r2 > 0 && r2 < t.length && t[r2].wt >= s && (a2 = r2 - 1), h2 > 0 && h2 < t.length && t[h2 - 1].wt <= e2 && (l2 = h2 + 1), { from: a2, to: l2 };
}
var Ls = class {
  constructor(t, i, n) {
    this.Lg = true, this.Og = true, this.zg = true, this.Ng = [], this.Fg = null, this.Wg = -1, this.le = t, this.oe = i, this.Hg = n;
  }
  Pt(t) {
    this.Lg = true, "data" === t && (this.Og = true), "options" === t && (this.zg = true);
  }
  Tt() {
    return this.le.Vt() ? (this.Ug(), null === this.Fg ? null : this.$g) : null;
  }
  Qs(t, i) {
    return this.le.Vt() ? (this.Ug(), null === this.Fg ? null : this.jg(t, i)) : null;
  }
  jg(t, i) {
    return null;
  }
  qg() {
    this.Ng = this.Ng.map((t) => ({ ...t, ...this.le.ka().xh(t.wt) }));
  }
  Yg() {
    this.Fg = null;
  }
  Ug() {
    const t = this.oe.At(), i = t.N().enableConflation ? t.ld() : 0;
    i !== this.Wg && (this.Og = true, this.Wg = i), this.Og && (this.Kg(), this.Og = false), this.zg && (this.qg(), this.zg = false), this.Lg && (this.Zg(), this.Lg = false);
  }
  Zg() {
    const t = this.le.Ft(), i = this.oe.At();
    if (this.Yg(), i.Gi() || t.Gi()) return;
    const n = i.Ee();
    if (null === n) return;
    if (0 === this.le.Un().Rh()) return;
    const s = this.le.Lt();
    null !== s && (this.Fg = Es(this.Ng, n, this.Hg), this.Gg(t, i, s.Wt), this.Xg());
  }
};
var Os = class {
  constructor(t, i) {
    this.Jg = t, this.Ki = i;
  }
  st(t, i, n) {
    this.Jg.draw(t, this.Ki, i, n);
  }
};
function zs(t) {
  switch (t) {
    case "point":
      return 2;
    case "range":
      return 0;
    default:
      return 1;
  }
}
var Ns = class extends Ls {
  constructor(t, i, n) {
    super(t, i, false), this.Kh = n, this.Jg = this.Kh.renderer(), this.$g = new Os(this.Jg, (t2) => this.Qg(t2));
  }
  get ya() {
    return this.Kh.conflationReducer;
  }
  Ya(t) {
    return this.Kh.priceValueBuilder(t);
  }
  vl(t) {
    return this.Kh.isWhitespace(t);
  }
  jg(t, i) {
    const n = this.Jg.hitTest?.(t, i, (t2) => this.Qg(t2));
    if (null != n) return { se: (s = n).distance, ee: zs(s.type), re: "custom", Su: s.cursorStyle, ie: s.objectId, ne: s.hitTestData };
    var s;
    const e2 = Is(this.Ng, this.Fg, t, i, this.oe.At().gl(), this.le.N().hitTestTolerance, (t2, i2) => {
      const n2 = t2.tb;
      let s2 = NaN, e3 = NaN;
      if (void 0 !== n2 && !this.Kh.isWhitespace(n2)) for (const t3 of this.Kh.priceValueBuilder(n2)) {
        const i3 = this.Qg(t3);
        null !== i3 && (s2 = Number.isNaN(s2) ? i3 : Math.min(s2, i3), e3 = Number.isNaN(e3) ? i3 : Math.max(e3, i3));
      }
      i2[0] = s2, i2[1] = e3;
    });
    return null === e2 ? null : { ...e2, re: "custom" };
  }
  Kg() {
    const t = this.le.ka();
    this.Ng = this.le.Ka().Ah().map((i) => ({ wt: i.$n, _t: NaN, ...t.xh(i.$n), tb: i.ce }));
  }
  Gg(t, i) {
    i.Ac(this.Ng, S(this.Fg));
  }
  Xg() {
    this.Kh.update({ bars: this.Ng.map(Fs), barSpacing: this.oe.At().gl(), visibleRange: this.Fg, conflationFactor: this.oe.At().ld() }, this.le.N());
  }
  Qg(t) {
    const i = this.le.Lt();
    return null === i ? null : this.le.Ft().Nt(t, i.Wt);
  }
};
function Fs(t) {
  return { x: t._t, time: t.wt, originalData: t.tb, barColor: t.eh };
}
var Ws = { color: "#2196f3" };
var Hs = (t, i, n) => {
  const s = c(n);
  return new Ns(t, i, s);
};
function Us(t) {
  const i = { value: t.Wt[3], time: t.th };
  return void 0 !== t.dg && (i.customValues = t.dg), i;
}
function $s(t) {
  const i = Us(t);
  return void 0 !== t.R && (i.color = t.R), i;
}
function js(t) {
  const i = Us(t);
  return void 0 !== t.vt && (i.lineColor = t.vt), void 0 !== t.oh && (i.topColor = t.oh), void 0 !== t._h && (i.bottomColor = t._h), i;
}
function qs(t) {
  const i = Us(t);
  return void 0 !== t.uh && (i.topLineColor = t.uh), void 0 !== t.dh && (i.bottomLineColor = t.dh), void 0 !== t.fh && (i.topFillColor1 = t.fh), void 0 !== t.ph && (i.topFillColor2 = t.ph), void 0 !== t.mh && (i.bottomFillColor1 = t.mh), void 0 !== t.wh && (i.bottomFillColor2 = t.wh), i;
}
function Ys(t) {
  const i = { open: t.Wt[0], high: t.Wt[1], low: t.Wt[2], close: t.Wt[3], time: t.th };
  return void 0 !== t.dg && (i.customValues = t.dg), i;
}
function Ks(t) {
  const i = Ys(t);
  return void 0 !== t.R && (i.color = t.R), i;
}
function Zs(t) {
  const i = Ys(t), { R: n, Ht: s, ah: e2 } = t;
  return void 0 !== n && (i.color = n), void 0 !== s && (i.borderColor = s), void 0 !== e2 && (i.wickColor = e2), i;
}
function Gs(t) {
  return { Area: js, Line: $s, Baseline: qs, Histogram: $s, Bar: Ks, Candlestick: Zs, Custom: Xs }[t];
}
function Xs(t) {
  const i = t.th;
  return { ...t.ce, time: i };
}
var Js = { vertLine: { color: "#9598A1", width: 1, style: 3, visible: true, labelVisible: true, labelBackgroundColor: "#131722" }, horzLine: { color: "#9598A1", width: 1, style: 3, visible: true, labelVisible: true, labelBackgroundColor: "#131722" }, mode: 1, doNotSnapToHiddenSeriesIndices: false };
var Qs = { vertLines: { color: "#D6DCDE", style: 0, visible: true }, horzLines: { color: "#D6DCDE", style: 0, visible: true } };
var te = { background: { type: "solid", color: "#FFFFFF" }, textColor: "#191919", fontSize: 12, fontFamily: x, panes: { enableResize: true, separatorColor: "#E0E3EB", separatorHoverColor: "rgba(178, 181, 189, 0.2)" }, attributionLogo: true, colorSpace: "srgb", colorParsers: [] };
var ie = { autoScale: true, mode: 0, invertScale: false, alignLabels: true, borderVisible: true, borderColor: "#2B2B43", entireTextOnly: false, visible: false, ticksVisible: false, scaleMargins: { bottom: 0.1, top: 0.2 }, minimumWidth: 0, ensureEdgeTickMarksVisible: false, tickMarkDensity: 2.5 };
var ne = { rightOffset: 0, barSpacing: 6, minBarSpacing: 0.5, maxBarSpacing: 0, fixLeftEdge: false, fixRightEdge: false, lockVisibleTimeRangeOnResize: false, rightBarStaysOnScroll: false, borderVisible: true, borderColor: "#2B2B43", visible: true, timeVisible: false, secondsVisible: true, shiftVisibleRangeOnNewBar: true, allowShiftVisibleRangeOnWhitespaceReplacement: false, ticksVisible: false, uniformDistribution: false, minimumHeight: 0, allowBoldLabels: true, ignoreWhitespaceIndices: false, enableConflation: false, conflationThresholdFactor: 1, precomputeConflationOnInit: false, precomputeConflationPriority: "background" };
function se() {
  return { addDefaultPane: true, hoveredSeriesOnTop: true, width: 0, height: 0, autoSize: false, layout: te, crosshair: Js, grid: Qs, overlayPriceScales: { ...ie }, leftPriceScale: { ...ie, visible: false }, rightPriceScale: { ...ie, visible: true }, defaultVisiblePriceScaleId: "right", timeScale: ne, localization: { locale: Mn ? navigator.language : "", dateFormat: "dd MMM 'yy" }, handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true }, handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true }, kineticScroll: { mouse: false, touch: true }, trackingMode: { exitMode: 1 } };
}
var ee = class {
  constructor(t, i, n) {
    this.fv = t, this.ib = i, this.nb = n ?? 0;
  }
  applyOptions(t) {
    this.fv.Qt().Ld(this.ib, t, this.nb);
  }
  options() {
    const t = this.fv.Qt(), i = t.Od(this.ib, this.nb);
    return null == i ? Pi(t.N().overlayPriceScales) : i.Ft.N();
  }
  width() {
    return X2(this.ib) ? this.fv.WM(this.ib) : 0;
  }
  setVisibleRange(t) {
    this.setAutoScale(false), this.Ki().Go(new Mt(t.from, t.to));
  }
  getVisibleRange() {
    let t, i, n = this.Ki().lr();
    if (null === n) return null;
    if (this.Ki().ao()) {
      const s = this.Ki().x_(), e2 = Xi(s);
      n = wi(n, this.Ki().oo()), t = Number((Math.round(n.Qe() / s) * s).toFixed(e2)), i = Number((Math.round(n.tr() / s) * s).toFixed(e2));
    } else t = n.Qe(), i = n.tr();
    return { from: t, to: i };
  }
  setAutoScale(t) {
    this.applyOptions({ autoScale: t });
  }
  Ki() {
    return u(this.fv.Qt().Od(this.ib, this.nb)).Ft;
  }
};
var re = class {
  constructor(t, i, n, s) {
    this.fv = t, this.yt = n, this.sb = i, this.eb = s;
  }
  getHeight() {
    return this.yt.Vt() ? this.yt.$t() : 0;
  }
  setHeight(t) {
    const i = this.fv.Qt(), n = i.wf(this.yt);
    i.Ud(n, t);
  }
  getStretchFactor() {
    return this.yt.W_();
  }
  setStretchFactor(t) {
    this.yt.H_(t), this.fv.Qt().Ia();
  }
  paneIndex() {
    return this.fv.Qt().wf(this.yt);
  }
  moveTo(t) {
    const i = this.paneIndex();
    i !== t && (o(t >= 0 && t < this.fv.vv().length, "Invalid pane index"), this.fv.Qt().jd(i, t));
  }
  getSeries() {
    return this.yt.Z_().map((t) => this.sb(t)) ?? [];
  }
  getHTMLElement() {
    const t = this.fv.vv();
    return t && 0 !== t.length && t[this.paneIndex()] ? t[this.paneIndex()].Sv() : null;
  }
  attachPrimitive(t) {
    this.yt.cl(t), t.attached && t.attached({ chart: this.eb, requestUpdate: () => this.yt.Qt().Ia() });
  }
  detachPrimitive(t) {
    this.yt.dl(t);
  }
  priceScale(t) {
    if (null === this.yt.N_(t)) throw new Error(`Cannot find price scale with id: ${t}`);
    return new ee(this.fv, t, this.paneIndex());
  }
  setPreserveEmptyPane(t) {
    this.yt.q_(t);
  }
  preserveEmptyPane() {
    return this.yt.Y_();
  }
  setVisible(t) {
    if (t === this.yt.Vt()) return;
    const i = this.fv.Qt();
    !t && i.Hd(this.yt) || (t || i.zd().Kn() !== this.yt || (i.Ed(null), i.sf()), this.yt.K_(t), i.Ia());
  }
  visible() {
    return this.yt.Vt();
  }
  addCustomSeries(t, i = {}, n = 0) {
    return this.eb.addCustomSeries(t, i, n);
  }
  addSeries(t, i = {}) {
    return this.eb.addSeries(t, i, this.paneIndex());
  }
};
var he = { color: "#FF0000", price: 0, lineStyle: 2, lineWidth: 1, hitTestTolerance: 7, lineVisible: true, axisLabelVisible: true, title: "", axisLabelColor: "", axisLabelTextColor: "" };
var ae = class {
  constructor(t) {
    this.ur = t;
  }
  applyOptions(t) {
    this.ur.mr(t);
  }
  options() {
    return this.ur.N();
  }
  rb() {
    return this.ur;
  }
};
var le = class {
  constructor(t, i, n, s, e2, r2) {
    this.hb = new d(), this.le = t, this.ab = i, this.lb = n, this.Tu = e2, this.eb = s, this.ob = r2;
  }
  m() {
    this.hb.m();
  }
  priceFormatter() {
    return this.le.hl();
  }
  priceToCoordinate(t) {
    const i = this.le.Lt();
    return null === i ? null : this.le.Ft().Nt(t, i.Wt);
  }
  coordinateToPrice(t) {
    const i = this.le.Lt();
    return null === i ? null : this.le.Ft().Tn(t, i.Wt);
  }
  barsInLogicalRange(t) {
    if (null === t) return null;
    const i = new Hi(new Ni(t.from, t.to)).ju(), n = this.le.Un();
    if (n.Gi()) return null;
    const s = n.Hn(i.$a(), 1), e2 = n.Hn(i.bi(), -1), r2 = u(n.Dh()), h2 = u(n.Qn());
    if (null !== s && null !== e2 && s.$n > e2.$n) return { barsBefore: t.from - r2, barsAfter: h2 - t.to };
    const a2 = { barsBefore: null === s || s.$n === r2 ? t.from - r2 : s.$n - r2, barsAfter: null === e2 || e2.$n === h2 ? h2 - t.to : h2 - e2.$n };
    return null !== s && null !== e2 && (a2.from = s.th, a2.to = e2.th), a2;
  }
  setData(t) {
    this.Tu, this.le.Sh(), this.ab._b(this.le, t), this.ub("full");
  }
  update(t, i = false) {
    this.le.Sh(), this.ab.cb(this.le, t, i), this.ub("update");
  }
  pop(t = 1) {
    const i = this.ab.fb(this.le, t);
    0 !== i.length && this.ub("update");
    const n = Gs(this.seriesType());
    return i.map((t2) => n(t2));
  }
  dataByIndex(t, i) {
    const n = this.le.Un().Hn(t, i);
    if (null === n) return null;
    return Gs(this.seriesType())(n);
  }
  data() {
    const t = Gs(this.seriesType());
    return this.le.Un().Ah().map((i) => t(i));
  }
  subscribeDataChanged(t) {
    this.hb.i(t);
  }
  unsubscribeDataChanged(t) {
    this.hb._(t);
  }
  applyOptions(t) {
    this.le.mr(t);
  }
  options() {
    return g(this.le.N());
  }
  priceScale() {
    return this.lb.priceScale(this.le.Ft().wl(), this.getPane().paneIndex());
  }
  createPriceLine(t) {
    const i = p(g(he), t), n = this.le.Na(i);
    return new ae(n);
  }
  removePriceLine(t) {
    this.le.Fa(t.rb());
  }
  priceLines() {
    return this.le.Wa().map((t) => new ae(t));
  }
  seriesType() {
    return this.le.Sh();
  }
  lastValueData(t) {
    const i = this.le.Le(t);
    return i.Oe ? { noData: true } : { noData: false, price: i.Mt, color: i.R };
  }
  attachPrimitive(t) {
    this.le.cl(t), t.attached && t.attached({ chart: this.eb, series: this, requestUpdate: () => this.le.Qt().Ia(), horzScaleBehavior: this.Tu });
  }
  detachPrimitive(t) {
    this.le.dl(t), t.detached && t.detached(), this.le.Qt().Ia();
  }
  getPane() {
    const t = this.le, i = u(this.le.Qt().Ks(t));
    return this.ob(i);
  }
  moveToPane(t) {
    this.le.Qt().ff(this.le, t);
  }
  seriesOrder() {
    const t = this.le.Qt().Ks(this.le);
    return null === t ? -1 : t.Z_().indexOf(this.le);
  }
  setSeriesOrder(t) {
    const i = this.le.Qt().Ks(this.le);
    null !== i && i.wu(this.le, t);
  }
  ub(t) {
    this.hb.v() && this.hb.p(t);
  }
};
var oe = class {
  constructor(t, i, n) {
    this.pb = new d(), this.nc = new d(), this.Gw = new d(), this.sn = t, this.ha = t.At(), this.kM = i, this.ha.nd().i(this.mb.bind(this)), this.ha.sd().i(this.wb.bind(this)), this.kM.sM().i(this.Mb.bind(this)), this.Tu = n;
  }
  m() {
    this.ha.nd().u(this), this.ha.sd().u(this), this.kM.sM().u(this), this.pb.m(), this.nc.m(), this.Gw.m();
  }
  scrollPosition() {
    return this.ha.Wc();
  }
  scrollToPosition(t, i) {
    i ? this.ha.Jc(t, 1e3) : this.sn.gs(t);
  }
  scrollToRealTime() {
    this.ha.Xc();
  }
  getVisibleRange() {
    const t = this.ha.Pc();
    return null === t ? null : { from: t.from.originalTime, to: t.to.originalTime };
  }
  setVisibleRange(t) {
    const i = { from: this.Tu.convertHorzItemToInternal(t.from), to: this.Tu.convertHorzItemToInternal(t.to) }, n = this.ha.Dc(i);
    this.sn.cf(n);
  }
  getVisibleLogicalRange() {
    const t = this.ha.yc();
    return null === t ? null : { from: t.$a(), to: t.bi() };
  }
  setVisibleLogicalRange(t) {
    o(t.from <= t.to, "The from index cannot be after the to index."), this.sn.cf(t);
  }
  resetTimeScale() {
    this.sn.ws();
  }
  fitContent() {
    this.sn.hd();
  }
  logicalToCoordinate(t) {
    const i = this.sn.At();
    return i.Gi() ? null : i.jt(t);
  }
  coordinateToLogical(t) {
    return this.ha.Gi() ? null : this.ha.Ec(t);
  }
  timeToIndex(t, i) {
    const n = this.Tu.convertHorzItemToInternal(t);
    return this.ha.Sc(n, i);
  }
  timeToCoordinate(t) {
    const i = this.timeToIndex(t, false);
    return null === i ? null : this.ha.jt(i);
  }
  coordinateToTime(t) {
    const i = this.sn.At(), n = i.Ec(t), s = i.en(n);
    return null === s ? null : s.originalTime;
  }
  width() {
    return this.kM.xv().width;
  }
  height() {
    return this.kM.xv().height;
  }
  subscribeVisibleTimeRangeChange(t) {
    this.pb.i(t);
  }
  unsubscribeVisibleTimeRangeChange(t) {
    this.pb._(t);
  }
  subscribeVisibleLogicalRangeChange(t) {
    this.nc.i(t);
  }
  unsubscribeVisibleLogicalRangeChange(t) {
    this.nc._(t);
  }
  subscribeSizeChange(t) {
    this.Gw.i(t);
  }
  unsubscribeSizeChange(t) {
    this.Gw._(t);
  }
  applyOptions(t) {
    this.ha.mr(t);
  }
  options() {
    return { ...g(this.ha.N()), barSpacing: this.ha.gl() };
  }
  mb() {
    this.pb.v() && this.pb.p(this.getVisibleRange());
  }
  wb() {
    this.nc.v() && this.nc.p(this.getVisibleLogicalRange());
  }
  Mb(t) {
    this.Gw.p(t.width, t.height);
  }
};
function _e(t) {
  return (function(t2) {
    if (M(t2.handleScale)) {
      const i2 = t2.handleScale;
      t2.handleScale = { axisDoubleClickReset: { time: i2, price: i2 }, axisPressedMouseMove: { time: i2, price: i2 }, mouseWheel: i2, pinch: i2 };
    } else if (void 0 !== t2.handleScale) {
      const { axisPressedMouseMove: i2, axisDoubleClickReset: n } = t2.handleScale;
      M(i2) && (t2.handleScale.axisPressedMouseMove = { time: i2, price: i2 }), M(n) && (t2.handleScale.axisDoubleClickReset = { time: n, price: n });
    }
    const i = t2.handleScroll;
    M(i) && (t2.handleScroll = { horzTouchDrag: i, vertTouchDrag: i, mouseWheel: i, pressedMouseMove: i });
  })(t), t;
}
var ue = class {
  constructor(t, i, n) {
    this.gb = /* @__PURE__ */ new Map(), this.bb = /* @__PURE__ */ new Map(), this.Sb = new d(), this.xb = new d(), this.Cb = new d(), this.Md = /* @__PURE__ */ new WeakMap(), this.yb = new gs(i);
    const s = void 0 === n ? g(se()) : p(g(se()), _e(n));
    this.Pb = i, this.fv = new ss(t, s, i), this.fv.Tw().i((t2) => {
      this.Sb.v() && this.Sb.p(this.kb(t2()));
    }, this), this.fv.Rw().i((t2) => {
      this.xb.v() && this.xb.p(this.kb(t2()));
    }, this), this.fv.Nd().i((t2) => {
      this.Cb.v() && this.Cb.p(this.kb(t2()));
    }, this);
    const e2 = this.fv.Qt();
    this.Tb = new oe(e2, this.fv.IM(), this.Pb);
  }
  remove() {
    this.fv.Tw().u(this), this.fv.Rw().u(this), this.fv.Nd().u(this), this.Tb.m(), this.fv.m(), this.gb.clear(), this.bb.clear(), this.Sb.m(), this.xb.m(), this.Cb.m(), this.yb.m();
  }
  resize(t, i, n) {
    this.autoSizeActive() || this.fv.RM(t, i, n);
  }
  addCustomSeries(t, i = {}, n = 0) {
    const s = ((t2) => ({ type: "Custom", isBuiltIn: false, defaultOptions: { ...Ws, ...t2.defaultOptions() }, Rb: Hs, Db: t2 }))(c(t));
    return this.Vb(s, i, n);
  }
  addSeries(t, i = {}, n = 0) {
    return this.Vb(t, i, n);
  }
  removeSeries(t) {
    const i = _(this.gb.get(t)), n = this.yb._f(i);
    this.fv.Qt()._f(i), this.Ib(n), this.gb.delete(t), this.bb.delete(i);
  }
  _b(t, i) {
    this.Ib(this.yb.bg(t, i));
  }
  cb(t, i, n) {
    this.Ib(this.yb.kg(t, i, n));
  }
  fb(t, i) {
    const [n, s] = this.yb.Dg(t, i);
    return 0 !== n.length && this.Ib(s), n;
  }
  subscribeClick(t) {
    this.Sb.i(t);
  }
  unsubscribeClick(t) {
    this.Sb._(t);
  }
  subscribeCrosshairMove(t) {
    this.Cb.i(t);
  }
  unsubscribeCrosshairMove(t) {
    this.Cb._(t);
  }
  subscribeDblClick(t) {
    this.xb.i(t);
  }
  unsubscribeDblClick(t) {
    this.xb._(t);
  }
  priceScale(t, i = 0) {
    return new ee(this.fv, t, i);
  }
  timeScale() {
    return this.Tb;
  }
  applyOptions(t) {
    this.fv.mr(_e(t));
  }
  options() {
    return this.fv.N();
  }
  takeScreenshot(t = false, i = false) {
    let n, s;
    try {
      i || (n = this.fv.Qt().N().crosshair.mode, this.fv.mr({ crosshair: { mode: 2 } })), s = this.fv.NM(t);
    } finally {
      i || void 0 === n || this.fv.Qt().mr({ crosshair: { mode: n } });
    }
    return s;
  }
  addPane(t = false) {
    const i = this.fv.Qt().Mf();
    return i.q_(t), this.Bb(i);
  }
  removePane(t) {
    this.fv.Qt().Wd(t);
  }
  swapPanes(t, i) {
    this.fv.Qt().$d(t, i);
  }
  autoSizeActive() {
    return this.fv.EM();
  }
  chartElement() {
    return this.fv.kv();
  }
  panes() {
    return this.fv.Qt().Zn().map((t) => this.Bb(t));
  }
  paneSize(t = 0) {
    const i = this.fv.qM(t);
    return { height: i.height, width: i.width };
  }
  setCrosshairPosition(t, i, n) {
    const s = this.gb.get(n);
    if (void 0 === s) return;
    const e2 = this.fv.Qt().Ks(s);
    null !== e2 && this.fv.Qt().nf(t, i, e2);
  }
  clearCrosshairPosition() {
    this.fv.Qt().sf(true);
  }
  horzBehaviour() {
    return this.Pb;
  }
  Vb(t, i = {}, n = 0) {
    o(void 0 !== t.Rb), (function(t2) {
      if (void 0 === t2 || "custom" === t2.type) return;
      const i2 = t2;
      void 0 !== i2.minMove && void 0 === i2.precision && (i2.precision = Xi(i2.minMove));
    })(i.priceFormat), "Candlestick" === t.type && (function(t2) {
      void 0 !== t2.borderColor && (t2.borderUpColor = t2.borderColor, t2.borderDownColor = t2.borderColor), void 0 !== t2.wickColor && (t2.wickUpColor = t2.wickColor, t2.wickDownColor = t2.wickColor);
    })(i);
    const s = p(g(e), g(t.defaultOptions), i), r2 = t.Rb, h2 = new ti(this.fv.Qt(), t.type, s, r2, t.Db);
    this.fv.Qt().af(h2, n);
    const a2 = new le(h2, this, this, this, this.Pb, (t2) => this.Bb(t2));
    return this.gb.set(a2, h2), this.bb.set(h2, a2), a2;
  }
  Ib(t) {
    const i = this.fv.Qt();
    for (const i2 of t.Z_.keys()) i2.La();
    i.ef(t.At.Bc, t.At.Ag, t.At.Eg), t.Z_.forEach((t2, i2) => i2.ht(t2.ce, t2.Bg)), i.At().mc(), i.Nc();
  }
  Ab(t) {
    return _(this.bb.get(t));
  }
  Eb(t) {
    return void 0 !== t && this.bb.has(t) ? this.Ab(t) : void 0;
  }
  kb(t) {
    const i = /* @__PURE__ */ new Map();
    t.ug.forEach((t2, n2) => {
      const s2 = n2.Sh(), e2 = Gs(s2)(t2);
      if ("Custom" !== s2) o(hs(e2));
      else {
        const t3 = n2.pl();
        o(!t3 || false === t3(e2));
      }
      i.set(this.Ab(n2), e2);
    });
    const n = this.Eb(t.sg), s = void 0 === t.rg ? void 0 : { type: t.rg.ds, sourceKind: t.rg.hg, objectKind: t.rg.ag, series: this.Eb(t.rg.Z_), objectId: t.rg.lg, paneIndex: t.rg.og };
    return { time: t.th, logical: t.$n, point: t._g, paneIndex: t.og, hoveredInfo: s, hoveredSeries: n, hoveredObjectId: t.eg, seriesData: i, sourceEvent: t.cg };
  }
  Bb(t) {
    let i = this.Md.get(t);
    return i || (i = new re(this.fv, (t2) => this.Ab(t2), t, this), this.Md.set(t, i)), i;
  }
};
function ce(t) {
  if (w(t)) {
    const i = document.getElementById(t);
    return o(null !== i, `Cannot find element in DOM with id=${t}`), i;
  }
  return t;
}
function de(t, i, n) {
  const s = ce(t), e2 = new ue(s, i, n);
  return i.setOptions(e2.options()), e2;
}
function fe(t, i) {
  return de(t, new wn(), wn.Lf(i));
}
function ve(t, i, n, s) {
  return Math.hypot(n - t, s - i);
}
function me(t, i, n, s, e2, r2, h2, a2 = 0) {
  if (0 === i.length || s.from >= i.length || s.to <= 0) return;
  const { context: l2, horizontalPixelRatio: o2, verticalPixelRatio: _2 } = t, u2 = i[s.from];
  let c2 = r2(t, u2), d2 = u2;
  if (s.to - s.from < 2) {
    const i2 = e2 / 2;
    l2.beginPath();
    const n2 = { _t: u2._t - i2, ut: u2.ut }, s2 = { _t: u2._t + i2, ut: u2.ut };
    l2.moveTo(n2._t * o2, n2.ut * _2), l2.lineTo(s2._t * o2, s2.ut * _2), h2(t, c2, n2, s2);
  } else {
    const e3 = a2 > 0;
    let f2 = 0;
    const p2 = (i2, n2) => {
      if (h2(t, c2, d2, n2), l2.beginPath(), c2 = i2, d2 = n2, e3) {
        const t2 = f2 % a2;
        l2.lineDashOffset = t2, f2 = t2;
      }
    };
    let v2 = d2;
    l2.beginPath(), l2.moveTo(u2._t * o2, u2.ut * _2);
    for (let h3 = s.from + 1; h3 < s.to; ++h3) {
      v2 = i[h3];
      const s2 = v2._t * o2, a3 = v2.ut * _2, u3 = r2(t, v2);
      switch (n) {
        case 0:
          if (l2.lineTo(s2, a3), e3) {
            const t2 = i[h3 - 1], n2 = t2._t * o2, e4 = t2.ut * _2;
            f2 += ve(n2, e4, s2, a3);
          }
          break;
        case 1: {
          const t2 = i[h3 - 1], n2 = t2.ut * _2;
          l2.lineTo(s2, n2), e3 && (f2 += Math.abs(v2._t - t2._t) * o2), u3 !== c2 && (p2(u3, v2), l2.lineTo(s2, n2)), l2.lineTo(s2, a3), e3 && (f2 += Math.abs(v2.ut - t2.ut) * _2);
          break;
        }
        case 2: {
          const [t2, n2] = be(i, h3), r3 = t2._t * o2, u4 = t2.ut * _2, c3 = n2._t * o2, d3 = n2.ut * _2;
          if (l2.bezierCurveTo(r3, u4, c3, d3, s2, a3), e3) {
            const t3 = i[h3 - 1], n3 = t3._t * o2, e4 = t3.ut * _2, l3 = ve(n3, e4, s2, a3), p3 = ve(n3, e4, r3, u4) + ve(r3, u4, c3, d3) + ve(c3, d3, s2, a3);
            f2 += (l3 + p3) / 2;
          }
          break;
        }
      }
      1 !== n && u3 !== c2 && (p2(u3, v2), l2.moveTo(s2, a3));
    }
    (d2 !== v2 || d2 === v2 && 1 === n) && h2(t, c2, d2, v2), e3 && (l2.lineDashOffset = 0);
  }
}
function we(t, i) {
  const n = i._t - t._t;
  return 0 !== n ? (i.ut - t.ut) / n : 0;
}
function Me(t, i, n, s) {
  return null === i ? s : (function(t2, i2, n2, s2) {
    if (t2 <= 0 || n2 <= 0) return 0;
    const e2 = (i2 * n2 + s2 * t2) / (t2 + n2);
    return (Math.sign(i2) + Math.sign(s2)) * Math.min(Math.abs(i2), Math.abs(s2), 0.5 * Math.abs(e2));
  })(Math.abs(i._t - t._t), we(t, i), n, s);
}
function ge(t, i, n) {
  return { _t: t._t + i, ut: t.ut + i * n };
}
function be(t, i) {
  const n = t[i - 1], s = t[i], e2 = s._t - n._t, r2 = we(n, s), h2 = i > 1 ? t[i - 2] : null, a2 = i < t.length - 1 ? t[i + 1] : null, l2 = e2 / 3;
  return [ge(n, l2, Me(n, h2, e2, r2)), ge(s, -l2, Me(s, a2, e2, r2))];
}
function Se(t, i) {
  const n = t.context;
  n.strokeStyle = i, n.stroke();
}
var xe = class extends D {
  constructor() {
    super(...arguments), this.rt = null;
  }
  ht(t) {
    this.rt = t;
  }
  et(t) {
    if (null === this.rt) return;
    const { ot: i, lt: n, Lb: s, Ob: e2, ct: r2, Zt: h2, zb: l2 } = this.rt;
    if (null === n) return;
    const o2 = t.context;
    o2.lineCap = "butt", o2.lineWidth = r2 * t.verticalPixelRatio;
    const _2 = a(o2, h2);
    o2.lineJoin = "round";
    const u2 = this.Nb.bind(this), c2 = (function(t2) {
      return t2.reduce((t3, i2) => t3 + i2, 0);
    })(_2);
    void 0 !== e2 && me(t, i, e2, n, s, u2, Se, c2), l2 && (function(t2, i2, n2, s2, e3) {
      if (s2.to - s2.from <= 0) return;
      const { horizontalPixelRatio: r3, verticalPixelRatio: h3, context: a2 } = t2;
      let l3 = null;
      const o3 = Math.max(1, Math.floor(r3)) % 2 / 2, _3 = n2 * h3 + o3;
      for (let n3 = s2.to - 1; n3 >= s2.from; --n3) {
        const s3 = i2[n3];
        if (s3) {
          const i3 = e3(t2, s3);
          i3 !== l3 && (null !== l3 && a2.fill(), a2.beginPath(), a2.fillStyle = i3, l3 = i3);
          const n4 = Math.round(s3._t * r3) + o3, u3 = s3.ut * h3;
          a2.moveTo(n4, u3), a2.arc(n4, u3, _3, 0, 2 * Math.PI);
        }
      }
      a2.fill();
    })(t, i, l2, n, u2);
  }
};
var Ce = class extends xe {
  Nb(t, i) {
    return i.vt;
  }
};
function ye(t, i, n, s, e2) {
  const r2 = 1 - e2;
  return r2 * r2 * r2 * t + 3 * r2 * r2 * e2 * i + 3 * r2 * e2 * e2 * n + e2 * e2 * e2 * s;
}
function Pe(t, i, n, s, e2, r2, h2, a2) {
  switch (e2) {
    case 1: {
      const e3 = Ts(t, i, n._t, n.ut, s._t, n.ut), r3 = Ts(t, i, s._t, n.ut, s._t, s.ut), h3 = Math.min(e3, r3);
      return h3 <= a2 ? h3 : null;
    }
    case 2: {
      const [e3, l2] = be(r2, h2), o2 = (function(t2, i2, n2) {
        let s2 = Number.POSITIVE_INFINITY, e4 = n2[0];
        for (let r3 = 1; r3 <= 12; r3++) {
          const h3 = r3 / 12, a3 = { _t: ye(n2[0]._t, n2[1]._t, n2[2]._t, n2[3]._t, h3), ut: ye(n2[0].ut, n2[1].ut, n2[2].ut, n2[3].ut, h3) };
          s2 = Math.min(s2, Ts(t2, i2, e4._t, e4.ut, a3._t, a3.ut)), e4 = a3;
        }
        return s2;
      })(t, i, [n, e3, l2, s]);
      return o2 <= a2 ? o2 : null;
    }
    default: {
      const e3 = Ts(t, i, n._t, n.ut, s._t, s.ut);
      return e3 <= a2 ? e3 : null;
    }
  }
}
var ke = class extends Ls {
  constructor(t, i) {
    super(t, i, true);
  }
  Gg(t, i, n) {
    const s = this.Fb();
    i.Ac(this.Ng, s), t.Qo(this.Ng, n, s);
  }
  Wb(t, i) {
    return { wt: t, Mt: i, _t: NaN, ut: NaN };
  }
  Kg() {
    const t = this.le.ka();
    this.Ng = this.le.Ka().Ah().map((i) => {
      let n;
      if ((i.Gr ?? 1) > 1) {
        const t2 = i.Wt[1], s = i.Wt[2], e2 = i.Wt[3];
        n = Math.abs(t2 - e2) > Math.abs(s - e2) ? t2 : s;
      } else n = i.Wt[3];
      return this.Hb(i.$n, n, t);
    });
  }
  Fb() {
    const t = this.Fg;
    if (null !== t) return { from: Math.max(0, t.from - 1), to: Math.min(this.Ng.length, t.to + 1) };
  }
};
var Te = class extends ke {
  jg(t, i) {
    const n = this.le.N();
    return (function(t2, i2, n2, s, e2, r2, h2, a2 = 0, l2 = 0) {
      if (null === i2 || i2.from >= i2.to || 0 === t2.length) return null;
      const o2 = Math.max(r2 / 2, h2 ?? 0) + l2;
      let _2 = Number.POSITIVE_INFINITY;
      if (void 0 !== h2) {
        const e3 = h2 + l2, r3 = Cs(t2, n2 - e3, i2.from, i2.to), a3 = ys(t2, n2 + e3, r3, i2.to);
        for (let i3 = r3; i3 < a3; i3++) {
          const e4 = t2[i3];
          if (!ks(n2, e4._t, e4._t, h2 + l2)) continue;
          const r4 = Math.hypot(n2 - e4._t, s - e4.ut);
          r4 <= h2 + l2 && (_2 = Math.min(_2, r4));
        }
      }
      if (i2.to - i2.from < 2) {
        const e3 = t2[i2.from], r3 = Math.max(a2 / 2, o2), h3 = Ts(n2, s, e3._t - r3, e3.ut, e3._t + r3, e3.ut);
        return h3 <= o2 && (_2 = Math.min(_2, h3)), Number.isFinite(_2) ? Ps(_2, 2, "series-point") : null;
      }
      let u2 = Number.POSITIVE_INFINITY;
      const c2 = Cs(t2, n2 - o2, i2.from, i2.to), d2 = ys(t2, n2 + o2, c2, i2.to), f2 = Math.max(i2.from + 1, c2), p2 = Math.min(i2.to, d2 + 1);
      for (let i3 = f2; i3 < p2; i3++) {
        const r3 = t2[i3 - 1], h3 = t2[i3];
        if (!ks(n2, r3._t, h3._t, o2)) continue;
        const a3 = Pe(n2, s, r3, h3, e2, t2, i3, o2);
        null !== a3 && (u2 = Math.min(u2, a3));
      }
      return Number.isFinite(_2) ? Ps(_2, 2, "series-point") : Number.isFinite(u2) ? Ps(u2, 1, "series-line") : null;
    })(this.Ng, this.Fg, t, i, n.lineType, n.lineVisible ? n.lineWidth : 1, n.pointMarkersVisible ? n.pointMarkersRadius || n.lineWidth / 2 + 2 : void 0, this.oe.At().gl(), n.hitTestTolerance);
  }
};
var Re = class extends Te {
  constructor() {
    super(...arguments), this.$g = new Ce();
  }
  Hb(t, i, n) {
    return { ...this.Wb(t, i), ...n.xh(t) };
  }
  Xg() {
    const t = this.le.N(), i = { ot: this.Ng, Zt: t.lineStyle, Ob: t.lineVisible ? t.lineType : void 0, ct: t.lineWidth, zb: t.pointMarkersVisible ? t.pointMarkersRadius || t.lineWidth / 2 + 2 : void 0, lt: this.Fg, Lb: this.oe.At().gl() };
    this.$g.ht(i);
  }
};
var De = { type: "Line", isBuiltIn: true, defaultOptions: { color: "#2196f3", lineStyle: 0, lineWidth: 3, lineType: 0, lineVisible: true, crosshairMarkerVisible: true, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: "", crosshairMarkerBorderWidth: 2, crosshairMarkerBackgroundColor: "", lastPriceAnimation: 0, pointMarkersVisible: false }, Rb: (t, i) => new Re(t, i) };
var ir = class extends Ls {
  constructor(t, i) {
    super(t, i, false);
  }
  jg(t, i) {
    return Is(this.Ng, this.Fg, t, i, this.oe.At().gl(), this.le.N().hitTestTolerance, (t2, i2) => {
      i2[0] = t2.s_, i2[1] = t2.e_;
    });
  }
  Gg(t, i, n) {
    i.Ac(this.Ng, S(this.Fg)), t.i_(this.Ng, n, S(this.Fg));
  }
  kS(t, i, n) {
    return { wt: t, qr: i.Wt[0], Yr: i.Wt[1], Kr: i.Wt[2], Zr: i.Wt[3], _t: NaN, n_: NaN, s_: NaN, e_: NaN, r_: NaN };
  }
  Kg() {
    const t = this.le.ka();
    this.Ng = this.le.Ka().Ah().map((i) => this.Hb(i.$n, i, t));
  }
};
var er = class extends D {
  constructor() {
    super(...arguments), this.qt = null, this.SS = 0;
  }
  ht(t) {
    this.qt = t;
  }
  et(t) {
    if (null === this.qt || 0 === this.qt.Un.length || null === this.qt.lt) return;
    const { horizontalPixelRatio: i } = t;
    if (this.SS = (function(t2, i2) {
      if (t2 >= 2.5 && t2 <= 4) return Math.floor(3 * i2);
      const n2 = 1 - 0.2 * Math.atan(Math.max(4, t2) - 4) / (0.5 * Math.PI), s2 = Math.floor(t2 * n2 * i2), e2 = Math.floor(t2 * i2), r2 = Math.min(s2, e2);
      return Math.max(Math.floor(i2), r2);
    })(this.qt.gl, i), this.SS >= 2) {
      Math.floor(i) % 2 != this.SS % 2 && this.SS--;
    }
    const n = this.qt.Un;
    this.qt.TS && this.RS(t, n, this.qt.lt), this.qt.gi && this.Hm(t, n, this.qt.lt);
    const s = this.DS(i);
    (!this.qt.gi || this.SS > 2 * s) && this.VS(t, n, this.qt.lt);
  }
  RS(t, i, n) {
    if (null === this.qt) return;
    const { context: s, horizontalPixelRatio: e2, verticalPixelRatio: r2 } = t;
    let h2 = "", a2 = Math.min(Math.floor(e2), Math.floor(this.qt.gl * e2));
    a2 = Math.max(Math.floor(e2), Math.min(a2, this.SS));
    const l2 = Math.floor(0.5 * a2);
    let o2 = null;
    for (let t2 = n.from; t2 < n.to; t2++) {
      const n2 = i[t2];
      n2.hh !== h2 && (s.fillStyle = n2.hh, h2 = n2.hh);
      const _2 = Math.round(Math.min(n2.n_, n2.r_) * r2), u2 = Math.round(Math.max(n2.n_, n2.r_) * r2), c2 = Math.round(n2.s_ * r2), d2 = Math.round(n2.e_ * r2);
      let f2 = Math.round(e2 * n2._t) - l2;
      const p2 = f2 + a2 - 1;
      null !== o2 && (f2 = Math.max(o2 + 1, f2), f2 = Math.min(f2, p2));
      const v2 = p2 - f2 + 1;
      s.fillRect(f2, c2, v2, _2 - c2), s.fillRect(f2, u2 + 1, v2, d2 - u2), o2 = p2;
    }
  }
  DS(t) {
    let i = Math.floor(1 * t);
    this.SS <= 2 * i && (i = Math.floor(0.5 * (this.SS - 1)));
    const n = Math.max(Math.floor(t), i);
    return this.SS <= 2 * n ? Math.max(Math.floor(t), Math.floor(1 * t)) : n;
  }
  Hm(t, i, n) {
    if (null === this.qt) return;
    const { context: s, horizontalPixelRatio: e2, verticalPixelRatio: r2 } = t;
    let h2 = "";
    const a2 = this.DS(e2);
    let l2 = null;
    for (let t2 = n.from; t2 < n.to; t2++) {
      const n2 = i[t2];
      n2.rh !== h2 && (s.fillStyle = n2.rh, h2 = n2.rh);
      let o2 = Math.round(n2._t * e2) - Math.floor(0.5 * this.SS);
      const _2 = o2 + this.SS - 1, u2 = Math.round(Math.min(n2.n_, n2.r_) * r2), c2 = Math.round(Math.max(n2.n_, n2.r_) * r2);
      if (null !== l2 && (o2 = Math.max(l2 + 1, o2), o2 = Math.min(o2, _2)), this.qt.gl * e2 > 2 * a2) O(s, o2, u2, _2 - o2 + 1, c2 - u2 + 1, a2);
      else {
        const t3 = _2 - o2 + 1;
        s.fillRect(o2, u2, t3, c2 - u2 + 1);
      }
      l2 = _2;
    }
  }
  VS(t, i, n) {
    if (null === this.qt) return;
    const { context: s, horizontalPixelRatio: e2, verticalPixelRatio: r2 } = t;
    let h2 = "";
    const a2 = this.DS(e2);
    for (let t2 = n.from; t2 < n.to; t2++) {
      const n2 = i[t2];
      let l2 = Math.round(Math.min(n2.n_, n2.r_) * r2), o2 = Math.round(Math.max(n2.n_, n2.r_) * r2), _2 = Math.round(n2._t * e2) - Math.floor(0.5 * this.SS), u2 = _2 + this.SS - 1;
      if (n2.eh !== h2) {
        const t3 = n2.eh;
        s.fillStyle = t3, h2 = t3;
      }
      this.qt.gi && (_2 += a2, l2 += a2, u2 -= a2, o2 -= a2), l2 > o2 || s.fillRect(_2, l2, u2 - _2 + 1, o2 - l2 + 1);
    }
  }
};
var rr = class extends ir {
  constructor() {
    super(...arguments), this.$g = new er();
  }
  Hb(t, i, n) {
    return { ...this.kS(t, i, n), ...n.xh(t) };
  }
  Xg() {
    const t = this.le.N();
    this.$g.ht({ Un: this.Ng, gl: this.oe.At().gl(), TS: t.wickVisible, gi: t.borderVisible, lt: this.Fg });
  }
};
var hr = { type: "Candlestick", isBuiltIn: true, defaultOptions: { upColor: "#26a69a", downColor: "#ef5350", wickVisible: true, borderVisible: true, borderColor: "#378658", borderUpColor: "#26a69a", borderDownColor: "#ef5350", wickColor: "#737375", wickUpColor: "#26a69a", wickDownColor: "#ef5350" }, Rb: (t, i) => new rr(t, i) };
var ar = class extends D {
  constructor() {
    super(...arguments), this.qt = null, this.IS = [];
  }
  ht(t) {
    this.qt = t, this.IS = [];
  }
  et({ context: t, horizontalPixelRatio: i, verticalPixelRatio: n }) {
    if (null === this.qt || 0 === this.qt.ot.length || null === this.qt.lt) return;
    this.IS.length || this.BS(i);
    const s = Math.max(1, Math.floor(n)), e2 = Math.round(this.qt.AS * n) - Math.floor(s / 2), r2 = e2 + s;
    for (let i2 = this.qt.lt.from; i2 < this.qt.lt.to; i2++) {
      const h2 = this.qt.ot[i2], a2 = this.IS[i2 - this.qt.lt.from], l2 = Math.round(h2.ut * n);
      let o2, _2;
      t.fillStyle = h2.eh, l2 <= e2 ? (o2 = l2, _2 = r2) : (o2 = e2, _2 = l2 - Math.floor(s / 2) + s), t.fillRect(a2.$a, o2, a2.bi - a2.$a + 1, _2 - o2);
    }
  }
  BS(t) {
    if (null === this.qt || 0 === this.qt.ot.length || null === this.qt.lt) return void (this.IS = []);
    const i = Math.ceil(this.qt.gl * t) <= 1 ? 0 : Math.max(1, Math.floor(t)), n = Math.round(this.qt.gl * t) - i;
    this.IS = new Array(this.qt.lt.to - this.qt.lt.from);
    for (let i2 = this.qt.lt.from; i2 < this.qt.lt.to; i2++) {
      const s2 = this.qt.ot[i2], e2 = Math.round(s2._t * t);
      let r2, h2;
      if (n % 2) {
        const t2 = (n - 1) / 2;
        r2 = e2 - t2, h2 = e2 + t2;
      } else {
        const t2 = n / 2;
        r2 = e2 - t2, h2 = e2 + t2 - 1;
      }
      this.IS[i2 - this.qt.lt.from] = { $a: r2, bi: h2, ES: e2, de: s2._t * t, wt: s2.wt };
    }
    for (let t2 = this.qt.lt.from + 1; t2 < this.qt.lt.to; t2++) {
      const n2 = this.IS[t2 - this.qt.lt.from], s2 = this.IS[t2 - this.qt.lt.from - 1];
      n2.wt === s2.wt + 1 && (n2.$a - s2.bi !== i + 1 && (s2.ES > s2.de ? s2.bi = n2.$a - i - 1 : n2.$a = s2.bi + i + 1));
    }
    let s = Math.ceil(this.qt.gl * t);
    for (let t2 = this.qt.lt.from; t2 < this.qt.lt.to; t2++) {
      const i2 = this.IS[t2 - this.qt.lt.from];
      i2.bi < i2.$a && (i2.bi = i2.$a);
      const n2 = i2.bi - i2.$a + 1;
      s = Math.min(n2, s);
    }
    if (i > 0 && s < 4) for (let t2 = this.qt.lt.from; t2 < this.qt.lt.to; t2++) {
      const i2 = this.IS[t2 - this.qt.lt.from];
      i2.bi - i2.$a + 1 > s && (i2.ES > i2.de ? i2.bi -= 1 : i2.$a += 1);
    }
  }
};
var lr = class extends ke {
  constructor() {
    super(...arguments), this.$g = new ar();
  }
  jg(t, i) {
    const n = this.le.Ft().Nt(this.le.N().base, u(this.le.Lt()).Wt);
    return null === n ? null : Is(this.Ng, this.Fg, t, i, this.oe.At().gl(), this.le.N().hitTestTolerance, (t2, i2) => {
      i2[0] = t2.ut, i2[1] = n;
    });
  }
  Hb(t, i, n) {
    return { ...this.Wb(t, i), ...n.xh(t) };
  }
  Xg() {
    const t = { ot: this.Ng, gl: this.oe.At().gl(), lt: this.Fg, AS: this.le.Ft().Nt(this.le.N().base, u(this.le.Lt()).Wt) };
    this.$g.ht(t);
  }
};
var or = { type: "Histogram", isBuiltIn: true, defaultOptions: { color: "#26a69a", base: 0 }, Rb: (t, i) => new lr(t, i) };
var Tr = class {
  constructor(t, i) {
    this.le = t, this.Qh = i, this.OS();
  }
  detach() {
    this.le.detachPrimitive(this.Qh);
  }
  getSeries() {
    return this.le;
  }
  applyOptions(t) {
    this.Qh && this.Qh.mr && this.Qh.mr(t);
  }
  OS() {
    this.le.attachPrimitive(this.Qh);
  }
};
var Rr = { autoScale: true, zOrder: "normal" };
function Dr(t, i) {
  return hi(Math.min(Math.max(t, 12), 30) * i);
}
function Vr(t, i) {
  const n = "circle" === t ? 0.8 : "square" === t ? 0.7 : 1;
  return hi(Math.max(i, 12) * n);
}
function Ir(t) {
  return (function(t2) {
    const i = Math.ceil(t2);
    return i % 2 != 0 ? i - 1 : i;
  })(Dr(t, 1));
}
function Br(t) {
  return Math.max(Dr(t, 0.1), 3);
}
function Ar(t, i, n) {
  return i ? t : n ? Math.ceil(t / 2) : 0;
}
function Er(t, i, n, s) {
  const e2 = (Vr("arrowUp", s) - 1) / 2 * n.ox, r2 = (hi(s / 2) - 1) / 2 * n.ox;
  i.beginPath(), t ? (i.moveTo(n._t - e2, n.ut), i.lineTo(n._t, n.ut - e2), i.lineTo(n._t + e2, n.ut), i.lineTo(n._t + r2, n.ut), i.lineTo(n._t + r2, n.ut + e2), i.lineTo(n._t - r2, n.ut + e2), i.lineTo(n._t - r2, n.ut)) : (i.moveTo(n._t - e2, n.ut), i.lineTo(n._t, n.ut + e2), i.lineTo(n._t + e2, n.ut), i.lineTo(n._t + r2, n.ut), i.lineTo(n._t + r2, n.ut - e2), i.lineTo(n._t - r2, n.ut - e2), i.lineTo(n._t - r2, n.ut)), i.fill();
}
function Lr(t, i, n, s, e2, r2) {
  const h2 = (Vr("arrowUp", s) - 1) / 2, a2 = (hi(s / 2) - 1) / 2;
  if (e2 >= i - a2 - 2 && e2 <= i + a2 + 2 && r2 >= (t ? n : n - h2) - 2 && r2 <= (t ? n + h2 : n) + 2) return true;
  return (() => {
    if (e2 < i - h2 - 3 || e2 > i + h2 + 3 || r2 < (t ? n - h2 - 3 : n) || r2 > (t ? n : n + h2 + 3)) return false;
    const s2 = Math.abs(e2 - i);
    return Math.abs(r2 - n) + 3 >= s2 / 2;
  })();
}
var Or = class {
  constructor() {
    this.qt = null, this.$s = new ht(), this.F = -1, this.W = "", this.wm = "", this._x = "normal";
  }
  ht(t) {
    this.qt = t;
  }
  js(t, i, n) {
    this.F === t && this.W === i || (this.F = t, this.W = i, this.wm = C(t, i), this.$s.zs()), this._x = n;
  }
  Qs(t, i) {
    if (null === this.qt || null === this.qt.lt) return null;
    for (let n = this.qt.lt.from; n < this.qt.lt.to; n++) {
      const s = this.qt.ot[n];
      if (s && Nr(s, t, i)) return { zOrder: "normal", externalId: s.ie ?? "", itemType: "marker" };
    }
    return null;
  }
  draw(t) {
    "aboveSeries" !== this._x && t.useBitmapCoordinateSpace((t2) => {
      this.et(t2);
    });
  }
  drawBackground(t) {
    "aboveSeries" === this._x && t.useBitmapCoordinateSpace((t2) => {
      this.et(t2);
    });
  }
  et({ context: t, horizontalPixelRatio: i, verticalPixelRatio: n }) {
    if (null !== this.qt && null !== this.qt.lt) {
      t.textBaseline = "middle", t.font = this.wm;
      for (let s = this.qt.lt.from; s < this.qt.lt.to; s++) {
        const e2 = this.qt.ot[s];
        void 0 !== e2.ri && (e2.ri.nn = this.$s.Vi(t, e2.ri.ux), e2.ri.$t = this.F, e2.ri._t = e2._t - e2.ri.nn / 2), zr(e2, t, i, n);
      }
    }
  }
};
function zr(t, i, n, s) {
  i.fillStyle = t.R, void 0 !== t.ri && (function(t2, i2, n2, s2, e2, r2) {
    t2.save(), t2.scale(e2, r2), t2.fillText(i2, n2, s2), t2.restore();
  })(i, t.ri.ux, t.ri._t, t.ri.ut, n, s), (function(t2, i2, n2) {
    if (0 === t2.Rh) return;
    switch (t2.vx) {
      case "arrowDown":
        return void Er(false, i2, n2, t2.Rh);
      case "arrowUp":
        return void Er(true, i2, n2, t2.Rh);
      case "circle":
        return void (function(t3, i3, n3) {
          const s2 = (Vr("circle", n3) - 1) / 2;
          t3.beginPath(), t3.arc(i3._t, i3.ut, s2 * i3.ox, 0, 2 * Math.PI, false), t3.fill();
        })(i2, n2, t2.Rh);
      case "square":
        return void (function(t3, i3, n3) {
          const s2 = Vr("square", n3), e2 = (s2 - 1) * i3.ox / 2, r2 = i3._t - e2, h2 = i3.ut - e2;
          t3.fillRect(r2, h2, s2 * i3.ox, s2 * i3.ox);
        })(i2, n2, t2.Rh);
    }
    t2.vx;
  })(t, i, (function(t2, i2, n2) {
    const s2 = Math.max(1, Math.floor(i2)) % 2 / 2;
    return { _t: Math.round(t2._t * i2) + s2, ut: t2.ut * n2, ox: i2 };
  })(t, n, s));
}
function Nr(t, i, n) {
  return !(void 0 === t.ri || !(function(t2, i2, n2, s, e2, r2) {
    const h2 = s / 2;
    return e2 >= t2 && e2 <= t2 + n2 && r2 >= i2 - h2 && r2 <= i2 + h2;
  })(t.ri._t, t.ri.ut, t.ri.nn, t.ri.$t, i, n)) || (function(t2, i2, n2) {
    if (0 === t2.Rh) return false;
    switch (t2.vx) {
      case "arrowDown":
        return Lr(true, t2._t, t2.ut, t2.Rh, i2, n2);
      case "arrowUp":
        return Lr(false, t2._t, t2.ut, t2.Rh, i2, n2);
      case "circle":
        return (function(t3, i3, n3, s, e2) {
          const r2 = 2 + Vr("circle", n3) / 2, h2 = t3 - s, a2 = i3 - e2;
          return Math.sqrt(h2 * h2 + a2 * a2) <= r2;
        })(t2._t, t2.ut, t2.Rh, i2, n2);
      case "square":
        return (function(t3, i3, n3, s, e2) {
          const r2 = Vr("square", n3), h2 = (r2 - 1) / 2, a2 = t3 - h2, l2 = i3 - h2;
          return s >= a2 && s <= a2 + r2 && e2 >= l2 && e2 <= l2 + r2;
        })(t2._t, t2.ut, t2.Rh, i2, n2);
    }
  })(t, i, n);
}
function Fr(t) {
  return "atPriceTop" === t || "atPriceBottom" === t || "atPriceMiddle" === t;
}
function Wr(t, i, n, s, e2, r2, h2, a2) {
  const l2 = (function(t2, i2, n2) {
    if (Fr(i2.position) && void 0 !== i2.price) return i2.price;
    if ("value" in (s2 = t2) && "number" == typeof s2.value) return t2.value;
    var s2;
    if ((function(t3) {
      return "open" in t3 && "high" in t3 && "low" in t3 && "close" in t3;
    })(t2)) {
      if ("inBar" === i2.position) return t2.close;
      if ("aboveBar" === i2.position) return n2 ? t2.low : t2.high;
      if ("belowBar" === i2.position) return n2 ? t2.high : t2.low;
    }
  })(n, i, h2.priceScale().options().invertScale);
  if (void 0 === l2) return;
  const o2 = Fr(i.position), _2 = a2.timeScale(), c2 = v(i.size) ? Math.max(i.size, 0) : 1, d2 = Ir(_2.options().barSpacing) * c2, f2 = d2 / 2;
  t.Rh = d2;
  switch (i.position) {
    case "inBar":
    case "atPriceMiddle":
      return t.ut = u(h2.priceToCoordinate(l2)), void (void 0 !== t.ri && (t.ri.ut = t.ut + f2 + r2 + 0.6 * e2));
    case "aboveBar":
    case "atPriceTop": {
      const i2 = o2 ? 0 : s.mx;
      return t.ut = u(h2.priceToCoordinate(l2)) - f2 - i2, void 0 !== t.ri && (t.ri.ut = t.ut - f2 - 0.6 * e2, s.mx += 1.2 * e2), void (o2 || (s.mx += d2 + r2));
    }
    case "belowBar":
    case "atPriceBottom": {
      const i2 = o2 ? 0 : s.wx;
      return t.ut = u(h2.priceToCoordinate(l2)) + f2 + i2, void 0 !== t.ri && (t.ri.ut = t.ut + f2 + r2 + 0.6 * e2, s.wx += 1.2 * e2), void (o2 || (s.wx += d2 + r2));
    }
  }
}
var Hr = class {
  constructor(t, i, n) {
    this.Mx = [], this.xt = true, this.gx = true, this.Xt = new Or(), this.Re = t, this.hm = i, this.qt = { ot: [], lt: null }, this.yn = n;
  }
  renderer() {
    if (!this.Re.options().visible) return null;
    this.xt && this.Ug();
    const t = this.hm.options().layout;
    return this.Xt.js(t.fontSize, t.fontFamily, this.yn.zOrder), this.Xt.ht(this.qt), this.Xt;
  }
  bx(t) {
    this.Mx = t, this.Pt("data");
  }
  Pt(t) {
    this.xt = true, "data" === t && (this.gx = true);
  }
  Sx(t) {
    this.xt = true, this.yn = t;
  }
  zOrder() {
    return "aboveSeries" === this.yn.zOrder ? "top" : this.yn.zOrder;
  }
  Ug() {
    const t = this.hm.timeScale(), i = this.Mx;
    this.gx && (this.qt.ot = i.map((t2) => ({ wt: t2.time, _t: 0, ut: 0, Rh: 0, vx: t2.shape, R: t2.color, ie: t2.id, xx: t2.xx, ri: void 0 })), this.gx = false);
    const n = this.hm.options().layout;
    this.qt.lt = null;
    const s = t.getVisibleLogicalRange();
    if (null === s) return;
    const e2 = new Ni(Math.floor(s.from), Math.ceil(s.to));
    if (null === this.Re.dataByIndex(0, 1)) return;
    if (0 === this.qt.ot.length) return;
    let r2 = NaN;
    const h2 = Br(t.options().barSpacing), a2 = { mx: h2, wx: h2 };
    this.qt.lt = Es(this.qt.ot, e2, true);
    for (let s2 = this.qt.lt.from; s2 < this.qt.lt.to; s2++) {
      const e3 = i[s2];
      e3.time !== r2 && (a2.mx = h2, a2.wx = h2, r2 = e3.time);
      const l2 = this.qt.ot[s2];
      l2._t = u(t.logicalToCoordinate(e3.time)), void 0 !== e3.text && e3.text.length > 0 && (l2.ri = { ux: e3.text, _t: 0, ut: 0, nn: 0, $t: 0 });
      const o2 = this.Re.dataByIndex(e3.time, 0);
      null !== o2 && Wr(l2, e3, o2, a2, n.fontSize, h2, this.Re, this.hm);
    }
    this.xt = false;
  }
};
function Ur(t) {
  return { ...Rr, ...t };
}
var $r = class {
  constructor(t) {
    this.Kh = null, this.Mx = [], this.Cx = [], this.yx = null, this.Re = null, this.hm = null, this.Px = true, this.kx = null, this.Tx = null, this.Rx = null, this.Dx = true, this.yn = Ur(t);
  }
  attached(t) {
    this.Vx(), this.hm = t.chart, this.Re = t.series, this.Kh = new Hr(this.Re, u(this.hm), this.yn), this.hx = t.requestUpdate, this.Re.subscribeDataChanged((t2) => this.ub(t2)), this.Dx = true, this.US();
  }
  US() {
    this.hx && this.hx();
  }
  detached() {
    this.Re && this.yx && this.Re.unsubscribeDataChanged(this.yx), this.hm = null, this.Re = null, this.Kh = null, this.yx = null;
  }
  bx(t) {
    this.Dx = true, this.Mx = t, this.Vx(), this.Px = true, this.Tx = null, this.US();
  }
  Ix() {
    return this.Mx;
  }
  paneViews() {
    return this.Kh ? [this.Kh] : [];
  }
  updateAllViews() {
    this.Bx();
  }
  hitTest(t, i) {
    return this.Kh ? this.Kh.renderer()?.Qs(t, i) ?? null : null;
  }
  autoscaleInfo(t, i) {
    if (this.yn.autoScale && this.Kh) {
      const t2 = this.Ax();
      if (t2) return { priceRange: null, margins: t2 };
    }
    return null;
  }
  mr(t) {
    this.yn = Ur({ ...this.yn, ...t }), this.US && this.US();
  }
  Ax() {
    const t = u(this.hm).timeScale().options().barSpacing;
    if (this.Px || t !== this.Rx) {
      if (this.Rx = t, this.Mx.length > 0) {
        const i = Br(t), n = 1.5 * Ir(t) + 2 * i, s = this.Ex();
        this.kx = { above: Ar(n, s.aboveBar, s.inBar), below: Ar(n, s.belowBar, s.inBar) };
      } else this.kx = null;
      this.Px = false;
    }
    return this.kx;
  }
  Ex() {
    return null === this.Tx && (this.Tx = this.Mx.reduce((t, i) => (t[i.position] || (t[i.position] = true), t), { inBar: false, aboveBar: false, belowBar: false, atPriceTop: false, atPriceBottom: false, atPriceMiddle: false })), this.Tx;
  }
  Vx() {
    if (!this.Dx || !this.hm || !this.Re) return;
    const t = this.hm.timeScale(), i = this.Re?.data();
    if (null == t.getVisibleLogicalRange() || !this.Re || 0 === i.length) return void (this.Cx = []);
    const n = t.timeToIndex(u(i[0].time), true);
    this.Cx = this.Mx.map((i2, s) => {
      const e2 = t.timeToIndex(i2.time, true), r2 = e2 < n ? 1 : -1, h2 = u(this.Re).dataByIndex(e2, r2), a2 = { time: t.timeToIndex(u(h2).time, false), position: i2.position, shape: i2.shape, color: i2.color, id: i2.id, xx: s, text: i2.text, size: i2.size, price: i2.price, th: i2.time };
      if ("atPriceTop" === i2.position || "atPriceBottom" === i2.position || "atPriceMiddle" === i2.position) {
        if (void 0 === i2.price) throw new Error(`Price is required for position ${i2.position}`);
        return { ...a2, position: i2.position, price: i2.price };
      }
      return { ...a2, position: i2.position, price: i2.price };
    }), this.Dx = false;
  }
  Bx(t) {
    this.Kh && (this.Vx(), this.Kh.bx(this.Cx), this.Kh.Sx(this.yn), this.Kh.Pt(t));
  }
  ub(t) {
    this.Dx = true, this.US();
  }
};
var jr = class extends Tr {
  constructor(t, i, n) {
    super(t, i), n && this.setMarkers(n);
  }
  setMarkers(t) {
    this.Qh.bx(t);
  }
  markers() {
    return this.Qh.Ix();
  }
};
function qr(t, i, n) {
  const s = new jr(t, new $r(n ?? {}));
  return i && s.setMarkers(i), s;
}
var nh = { ...e, color: "#2196f3" };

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
  return values.length ? values.reduce((sum2, x2) => sum2 + x2, 0) / values.length : 0;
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

// node_modules/trading-signals/dist/util/math/getStandardDeviation.js
function getStandardDeviation(values, average) {
  const middle = average || getAverage(values);
  const squaredDifferences = values.map((value) => value - middle).map((value) => value * value);
  const averageDifference = getAverage(squaredDifferences);
  return Math.sqrt(averageDifference);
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

// node_modules/trading-signals/dist/momentum/STOCH/StochasticOscillator.js
var StochasticOscillator = class extends TrendIndicator {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  candles = [];
  #smoothK;
  #smoothD;
  kPeriod;
  kSlowingPeriod;
  dPeriod;
  #overbought;
  #oversold;
  constructor({ dPeriod, kPeriod, kSlowingPeriod }, { overbought = 80, oversold = 20 } = {}) {
    super();
    this.kPeriod = kPeriod;
    this.kSlowingPeriod = kSlowingPeriod;
    this.dPeriod = dPeriod;
    this.#smoothK = new SMA(kSlowingPeriod);
    this.#smoothD = new SMA(dPeriod);
    this.#overbought = overbought;
    this.#oversold = oversold;
  }
  getRequiredInputs() {
    return this.kPeriod + this.dPeriod + 1;
  }
  update(candle, replace) {
    pushUpdate({ array: this.candles, item: candle, maxLength: this.kPeriod, replace });
    if (this.candles.length === this.kPeriod) {
      const highest = Math.max(...this.candles.map((candle2) => candle2.high));
      const lowest = Math.min(...this.candles.map((candle2) => candle2.low));
      const divisor = highest - lowest;
      let fastK = (candle.close - lowest) * 100;
      fastK = fastK / (divisor === 0 ? 1 : divisor);
      const stochK = this.#smoothK.update(fastK, replace);
      const stochD = stochK !== null ? this.#smoothD.update(stochK, replace) : null;
      if (stochK !== null && stochD !== null) {
        return this.setResult({
          stochD,
          stochJ: 3 * stochK - 2 * stochD,
          stochK
        }, replace);
      }
    }
    return null;
  }
  calculateSignalState(result) {
    const hasResult = result !== null && result !== void 0;
    const isOversold = hasResult && result.stochK <= this.#oversold;
    const isOverbought = hasResult && result.stochK >= this.#overbought;
    switch (true) {
      case !hasResult:
        return TradingSignal.UNKNOWN;
      case isOversold:
        return TradingSignal.BEARISH;
      case isOverbought:
        return TradingSignal.BULLISH;
      default:
        return TradingSignal.SIDEWAYS;
    }
  }
};

// node_modules/trading-signals/dist/volatility/BBANDS/BollingerBands.js
var BollingerBands = class extends TechnicalIndicator {
  inputShape = IndicatorInputShape.PRICE;
  prices = [];
  #previousResult;
  #twoPreviousResult;
  #lastPrice;
  #previousPrice;
  interval;
  deviationMultiplier;
  constructor(interval, deviationMultiplier = 2) {
    super();
    this.interval = interval;
    this.deviationMultiplier = deviationMultiplier;
  }
  getRequiredInputs() {
    return this.interval;
  }
  update(price, replace) {
    pushUpdate({ array: this.prices, item: price, maxLength: this.interval, replace });
    if (replace) {
      this.result = this.#previousResult;
      this.#previousResult = this.#twoPreviousResult;
      this.#lastPrice = this.#previousPrice;
    }
    this.#twoPreviousResult = this.#previousResult;
    this.#previousResult = this.result;
    this.#previousPrice = this.#lastPrice;
    this.#lastPrice = price;
    if (this.prices.length === this.interval) {
      const middle = getAverage(this.prices);
      const standardDeviation = getStandardDeviation(this.prices, middle);
      return this.result = {
        lower: middle - standardDeviation * this.deviationMultiplier,
        middle,
        upper: middle + standardDeviation * this.deviationMultiplier
      };
    }
    return null;
  }
  calculateSignal(result, price) {
    if (!result || price === void 0) {
      return TradingSignal.UNKNOWN;
    }
    if (price > result.upper) {
      return TradingSignal.BULLISH;
    }
    if (price < result.lower) {
      return TradingSignal.BEARISH;
    }
    return TradingSignal.SIDEWAYS;
  }
  getSignal() {
    const previousState = this.calculateSignal(this.#twoPreviousResult, this.#previousPrice);
    const state = this.calculateSignal(this.#previousResult, this.#lastPrice);
    const hasChanged = previousState !== state;
    return {
      hasChanged,
      state
    };
  }
};

// node_modules/trading-signals/dist/trend/DX/DX.js
var DX = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #movesUp;
  #movesDown;
  #previousCandle;
  #secondLastCandle;
  #atr;
  mdi;
  pdi;
  interval;
  constructor(interval, SmoothingIndicator = WSMA) {
    super();
    this.interval = interval;
    this.#atr = new ATR(this.interval, SmoothingIndicator);
    this.#movesDown = new SmoothingIndicator(this.interval);
    this.#movesUp = new SmoothingIndicator(this.interval);
  }
  #updateState(candle, pdm, mdm, replace) {
    this.#atr.update(candle, replace);
    this.#movesUp.update(pdm, replace);
    this.#movesDown.update(mdm, replace);
    if (this.#previousCandle) {
      this.#secondLastCandle = this.#previousCandle;
    }
    this.#previousCandle = candle;
  }
  getRequiredInputs() {
    return this.#movesUp.getRequiredInputs();
  }
  update(candle, replace) {
    if (!this.#previousCandle) {
      this.#updateState(candle, 0, 0, replace);
      return null;
    }
    if (this.#secondLastCandle && replace) {
      this.#previousCandle = this.#secondLastCandle;
    }
    const currentHigh = candle.high;
    const previousHigh = this.#previousCandle.high;
    const currentLow = candle.low;
    const previousLow = this.#previousCandle.low;
    const higherHigh = currentHigh - previousHigh;
    const lowerLow = previousLow - currentLow;
    const noHigherHighs = higherHigh < 0;
    const lowsRise = higherHigh < lowerLow;
    const pdm = noHigherHighs || lowsRise ? 0 : higherHigh;
    const noLowerLows = lowerLow < 0;
    const highsRise = lowerLow < higherHigh;
    const mdm = noLowerLows || highsRise ? 0 : lowerLow;
    this.#updateState(candle, pdm, mdm, replace);
    if (this.#movesUp.isStable) {
      const atr = this.#atr.getResultOrThrow();
      if (atr === 0) {
        this.pdi = 0;
        this.mdi = 0;
        return this.setResult(0, replace);
      }
      this.pdi = this.#movesUp.getResultOrThrow() / atr;
      this.mdi = this.#movesDown.getResultOrThrow() / atr;
      const dmDiff = Math.abs(this.pdi - this.mdi);
      const dmSum = this.pdi + this.mdi;
      if (dmSum === 0) {
        return this.setResult(0, replace);
      }
      return this.setResult(dmDiff / dmSum * 100, replace);
    }
    return null;
  }
};

// node_modules/trading-signals/dist/trend/ADX/ADX.js
var ADX = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #dx;
  #smoothed;
  interval;
  constructor(interval, SmoothingIndicator = WSMA) {
    super();
    this.interval = interval;
    this.#smoothed = new SmoothingIndicator(this.interval);
    this.#dx = new DX(interval, SmoothingIndicator);
  }
  get mdi() {
    return this.#dx.mdi;
  }
  get pdi() {
    return this.#dx.pdi;
  }
  getRequiredInputs() {
    return this.interval * 2 - 1;
  }
  update(candle, replace) {
    const result = this.#dx.update(candle, replace);
    if (result !== null) {
      this.#smoothed.update(result, replace);
    }
    if (this.#smoothed.isStable) {
      return this.setResult(this.#smoothed.getResultOrThrow(), replace);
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

// node_modules/trading-signals/dist/volatility/CHOP/CHOP.js
var CHOP = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #window = [];
  #previousClose;
  #twoPreviousClose;
  interval;
  constructor(interval = 14) {
    super();
    if (interval < 2) {
      throw new Error(`The interval has to be at least 2, but "${interval}" was given.`);
    }
    this.interval = interval;
  }
  getRequiredInputs() {
    return this.interval + 1;
  }
  update(candle, replace) {
    if (replace) {
      this.#previousClose = this.#twoPreviousClose;
    }
    if (this.#previousClose === void 0) {
      this.#previousClose = candle.close;
      return null;
    }
    const trueHigh = Math.max(candle.high, this.#previousClose);
    const trueLow = Math.min(candle.low, this.#previousClose);
    this.#twoPreviousClose = this.#previousClose;
    this.#previousClose = candle.close;
    pushUpdate({ array: this.#window, item: { trueHigh, trueLow }, maxLength: this.interval, replace });
    if (this.#window.length < this.interval) {
      return null;
    }
    let trueRangeSum = 0;
    let highest = this.#window[0].trueHigh;
    let lowest = this.#window[0].trueLow;
    for (const { trueHigh: trueHigh2, trueLow: trueLow2 } of this.#window) {
      trueRangeSum += trueHigh2 - trueLow2;
      highest = Math.max(highest, trueHigh2);
      lowest = Math.min(lowest, trueLow2);
    }
    const range2 = highest - lowest;
    if (range2 === 0) {
      return this.setResult(100, replace);
    }
    return this.setResult(100 * Math.log10(trueRangeSum / range2) / Math.log10(this.interval), replace);
  }
};

// node_modules/trading-signals/dist/volatility/NATR/NATR.js
var NATR = class extends IndicatorSeries {
  inputShape = IndicatorInputShape.HIGH_LOW_CLOSE;
  #atr;
  interval;
  constructor(interval, SmoothingIndicator = WSMA) {
    super();
    this.interval = interval;
    this.#atr = new ATR(interval, SmoothingIndicator);
  }
  getRequiredInputs() {
    return this.#atr.getRequiredInputs();
  }
  update(candle, replace) {
    const atr = this.#atr.update(candle, replace);
    if (atr === null) {
      return null;
    }
    return this.setResult(100 * atr / candle.close, replace);
  }
};

// src/market/indicators.ts
var DEFAULT_INDICATORS = {
  ma: [20, 50, 200],
  macd: { fast: 12, slow: 26, signal: 9 },
  volume: true
};
var MA_COLORS = { 20: "#f5a623", 50: "#4a90d9", 200: "#b06bd6" };
var MACD_COLOR = "#4a90d9";
var SIGNAL_COLOR = "#f5a623";
var RSI_COLOR = "#b06bd6";
var UP_COLOR = "rgba(38, 166, 154, 0.7)";
var DOWN_COLOR = "rgba(239, 83, 80, 0.7)";
var VOLUME_UP_COLOR = "rgba(38, 166, 154, 0.5)";
var VOLUME_DOWN_COLOR = "rgba(239, 83, 80, 0.5)";
function toLinePoints(candles, values) {
  const out = [];
  for (let i = 0; i < candles.length; i += 1) {
    const value = values[i];
    if (value === null || value === void 0 || !Number.isFinite(value)) continue;
    out.push({ time: candles[i].time, value });
  }
  return out;
}
function computeIndicators(candles, config2 = DEFAULT_INDICATORS) {
  const closes = candles.map((candle) => candle.close);
  const series = [];
  if (config2.volume) {
    const data = [];
    for (const candle of candles) {
      if (candle.volume !== void 0 && Number.isFinite(candle.volume)) {
        data.push({
          time: candle.time,
          value: candle.volume,
          color: candle.close >= candle.open ? VOLUME_UP_COLOR : VOLUME_DOWN_COLOR
        });
      }
    }
    series.push({
      id: "volume",
      type: "histogram",
      pane: "volume",
      data,
      label: "VOL",
      options: { priceFormat: { type: "volume" } }
    });
  }
  for (const period2 of config2.ma) {
    const sma = new SMA(period2);
    series.push({
      id: `ma${period2}`,
      type: "line",
      pane: "price",
      data: toLinePoints(candles, sma.updates(closes)),
      label: `MA${period2}`,
      options: { color: MA_COLORS[period2] ?? "#9aa0aa", lineWidth: 1 }
    });
  }
  const macd = new MACD(new EMA(config2.macd.fast), new EMA(config2.macd.slow), new EMA(config2.macd.signal));
  const macdResults = macd.updates(closes);
  const macdLine = [];
  const signalLine = [];
  const histogram = [];
  for (let i = 0; i < candles.length; i += 1) {
    const result = macdResults[i];
    if (result === null || result === void 0) continue;
    const time3 = candles[i].time;
    macdLine.push({ time: time3, value: result.macd });
    signalLine.push({ time: time3, value: result.signal });
    histogram.push({ time: time3, value: result.histogram, color: result.histogram >= 0 ? UP_COLOR : DOWN_COLOR });
  }
  series.push({
    id: "macd",
    type: "line",
    pane: "macd",
    data: macdLine,
    label: "DIF",
    options: { color: MACD_COLOR, lineWidth: 1 }
  });
  series.push({
    id: "macdSignal",
    type: "line",
    pane: "macd",
    data: signalLine,
    label: "DEA",
    options: { color: SIGNAL_COLOR, lineWidth: 1 }
  });
  series.push({ id: "macdHist", type: "histogram", pane: "macd", data: histogram, label: "Hist" });
  if (config2.rsi !== void 0) {
    const rsi = new RSI(config2.rsi);
    series.push({
      id: `rsi${config2.rsi}`,
      type: "line",
      pane: "rsi",
      data: toLinePoints(candles, rsi.updates(closes)),
      label: `RSI(${config2.rsi})`,
      options: { color: RSI_COLOR, lineWidth: 1 }
    });
  }
  if (config2.bollinger !== void 0) {
    const bb = new BollingerBands(config2.bollinger.period, config2.bollinger.deviation);
    const results = bb.updates(closes);
    const upper = [];
    const middle = [];
    const lower = [];
    for (let i = 0; i < candles.length; i += 1) {
      const result = results[i];
      if (result === null || result === void 0) continue;
      const time3 = candles[i].time;
      upper.push({ time: time3, value: result.upper });
      middle.push({ time: time3, value: result.middle });
      lower.push({ time: time3, value: result.lower });
    }
    series.push({
      id: "bbUpper",
      type: "line",
      pane: "price",
      data: upper,
      label: `BOLL\u4E0A(${config2.bollinger.period})`,
      options: { color: "#7e8b9b", lineWidth: 1 }
    });
    series.push({
      id: "bbMiddle",
      type: "line",
      pane: "price",
      data: middle,
      label: "BOLL\u4E2D",
      options: { color: "#e0a23c", lineWidth: 1 }
    });
    series.push({
      id: "bbLower",
      type: "line",
      pane: "price",
      data: lower,
      label: "BOLL\u4E0B",
      options: { color: "#7e8b9b", lineWidth: 1 }
    });
  }
  if (config2.kdj !== void 0) {
    const kdj = new StochasticOscillator({
      kPeriod: config2.kdj.kPeriod,
      dPeriod: config2.kdj.dPeriod,
      kSlowingPeriod: config2.kdj.kSlowingPeriod
    });
    const results = kdj.updates(candles.map((c2) => ({ high: c2.high, low: c2.low, close: c2.close })));
    const kLine = [];
    const dLine = [];
    const jLine = [];
    for (let i = 0; i < candles.length; i += 1) {
      const result = results[i];
      if (result === null || result === void 0) continue;
      const time3 = candles[i].time;
      kLine.push({ time: time3, value: result.stochK });
      dLine.push({ time: time3, value: result.stochD });
      jLine.push({ time: time3, value: result.stochJ });
    }
    series.push({
      id: "kdjK",
      type: "line",
      pane: "kdj",
      data: kLine,
      label: "K",
      options: { color: "#4a90d9", lineWidth: 1 }
    });
    series.push({
      id: "kdjD",
      type: "line",
      pane: "kdj",
      data: dLine,
      label: "D",
      options: { color: "#f5a623", lineWidth: 1 }
    });
    series.push({
      id: "kdjJ",
      type: "line",
      pane: "kdj",
      data: jLine,
      label: "J",
      options: { color: "#b06bd6", lineWidth: 1 }
    });
  }
  if (config2.atr !== void 0) {
    const atr = new ATR(config2.atr);
    const highs = candles.map((c2) => ({ high: c2.high, low: c2.low, close: c2.close }));
    series.push({
      id: `atr${config2.atr}`,
      type: "line",
      pane: "atr",
      data: toLinePoints(candles, atr.updates(highs)),
      label: `ATR(${config2.atr})`,
      options: { color: "#9aa0aa", lineWidth: 1 }
    });
  }
  return series;
}

// src/market/candidates.ts
var DEFAULT_PIVOT_OPTIONS = { left: 2, right: 2 };
function findSwingPivots(candles, options2 = DEFAULT_PIVOT_OPTIONS) {
  const { left, right } = options2;
  const pivots = [];
  for (let i = left; i < candles.length - right; i += 1) {
    const candle = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j2 = i - left; j2 <= i + right; j2 += 1) {
      if (j2 === i) continue;
      const other = candles[j2];
      if (candle.high <= other.high) isHigh = false;
      if (candle.low >= other.low) isLow = false;
    }
    if (isHigh) pivots.push({ time: candle.time, price: candle.high, kind: "high" });
    else if (isLow) pivots.push({ time: candle.time, price: candle.low, kind: "low" });
  }
  return pivots;
}
function findSupportResistance(pivots, lastClose, tolerance = 0.01) {
  const sorted = [...pivots].sort((a2, b2) => a2.price - b2.price);
  const clusters = [];
  for (const pivot of sorted) {
    const current = clusters[clusters.length - 1];
    const anchor = current?.[0]?.price;
    if (current !== void 0 && anchor !== void 0 && Math.abs(pivot.price - anchor) / anchor <= tolerance) {
      current.push(pivot);
      continue;
    }
    clusters.push([pivot]);
  }
  return clusters.map((cluster) => {
    const price = cluster.reduce((sum2, pivot) => sum2 + pivot.price, 0) / cluster.length;
    const kind = price < lastClose ? "support" : "resistance";
    return {
      kind,
      price,
      label: kind === "support" ? "S" : "R",
      touches: cluster.length,
      distancePct: lastClose === 0 ? 0 : (price - lastClose) / lastClose * 100,
      pivotTimes: cluster.map((pivot) => pivot.time).sort((a2, b2) => a2 - b2)
    };
  });
}
function nearestPerSide(levels, _lastClose, n) {
  const byDistance = (kind, compare) => levels.filter((level) => level.kind === kind).sort((a2, b2) => compare(a2.price, b2.price)).slice(0, n);
  return [...byDistance("support", (a2, b2) => b2 - a2), ...byDistance("resistance", (a2, b2) => a2 - b2)];
}

// src/market/analysis.ts
var REGIME_HYSTERESIS = {
  adxTrendOn: 25,
  adxRangeOff: 19,
  chopTrendOn: 46,
  chopRangeOff: 53
};
function mergeBars(...sets) {
  const byTime = /* @__PURE__ */ new Map();
  for (const list of sets) for (const bar of list) if (Number.isFinite(bar.time)) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a2, b2) => a2.time - b2.time);
}
function analysis(bars, now = Date.now()) {
  const closed = bars.filter((b2) => b2.end < now && !b2.forming);
  const series = computeIndicators(closed, {
    ...DEFAULT_INDICATORS,
    rsi: 14,
    bollinger: { period: 20, deviation: 2 },
    kdj: { kPeriod: 9, kSlowingPeriod: 3, dPeriod: 3 },
    atr: 14
  });
  const ema = new EMA(20).updates(closed.map((x2) => x2.close));
  series.push({
    id: "ema20",
    pane: "price",
    type: "line",
    label: "EMA20",
    options: { color: "#9684ff", lineWidth: 1 },
    data: ema.flatMap((v2, i) => v2 == null ? [] : [{ time: closed[i].time, value: v2 }])
  });
  const last = closed.at(-1);
  const levels = last ? nearestPerSide(findSupportResistance(findSwingPivots(closed), last.close, 3e-3), last.close, 2) : [];
  const values = Object.fromEntries(
    series.map((s) => [s.label, s.data.at(-1)?.value ?? null])
  );
  const hlc = closed.map((c2) => ({ high: c2.high, low: c2.low, close: c2.close }));
  const chopSeries = hlc.length ? new CHOP(14).updates(hlc) : [];
  const adxInd = new ADX(14);
  let adxVal = null;
  let trendState = "transition";
  for (let idx = 0; idx < hlc.length; idx += 1) {
    adxVal = adxInd.update(hlc[idx], false);
    const adxAt = adxVal !== null && Number.isFinite(adxVal) ? adxVal : null;
    const rawChopAt = chopSeries[idx];
    const chopAt = rawChopAt !== null && rawChopAt !== void 0 && Number.isFinite(rawChopAt) ? rawChopAt : null;
    if (adxAt !== null && adxAt >= REGIME_HYSTERESIS.adxTrendOn && (chopAt === null || chopAt <= REGIME_HYSTERESIS.chopTrendOn)) {
      trendState = "trending";
    } else if (adxAt !== null && adxAt <= REGIME_HYSTERESIS.adxRangeOff || chopAt !== null && chopAt >= REGIME_HYSTERESIS.chopRangeOff) {
      trendState = "ranging";
    }
  }
  const pdiVal = adxVal !== null && typeof adxInd.pdi === "number" && Number.isFinite(adxInd.pdi) ? adxInd.pdi * 100 : null;
  const mdiVal = adxVal !== null && typeof adxInd.mdi === "number" && Number.isFinite(adxInd.mdi) ? adxInd.mdi * 100 : null;
  const chopRaw = chopSeries.at(-1) ?? null;
  const chopVal = chopRaw !== null && Number.isFinite(chopRaw) ? chopRaw : null;
  const natrRaw = hlc.length ? new NATR(14).updates(hlc).at(-1) ?? null : null;
  const atrVal = typeof values["ATR(14)"] === "number" && Number.isFinite(values["ATR(14)"]) ? values["ATR(14)"] : null;
  const atrPctVal = natrRaw !== null && Number.isFinite(natrRaw) ? natrRaw : atrVal !== null && last && last.close > 0 ? atrVal / last.close * 100 : null;
  values["NATR%(14)"] = atrPctVal;
  values["ADX(14)"] = adxVal !== null && Number.isFinite(adxVal) ? adxVal : null;
  values["+DI(14)"] = pdiVal;
  values["-DI(14)"] = mdiVal;
  values["CHOP(14)"] = chopVal;
  const cleanAdx = values["ADX(14)"];
  let trendDir = "flat";
  if (pdiVal !== null && mdiVal !== null && Math.abs(pdiVal - mdiVal) >= 3) {
    trendDir = pdiVal > mdiVal ? "up" : "down";
  }
  const priorRef24 = closed.length >= 2 ? closed.slice(-25, -1) : closed;
  let boxHigh = null;
  let boxLow = null;
  let boxWidthPct = null;
  let boxPosPct = null;
  let nearEdge = null;
  if (priorRef24.length > 0 && last) {
    boxHigh = Math.max(...priorRef24.map((b2) => b2.high));
    boxLow = Math.min(...priorRef24.map((b2) => b2.low));
    if (boxLow > 0) {
      boxWidthPct = Number(((boxHigh - boxLow) / boxLow * 100).toFixed(4));
    }
    boxPosPct = boxHigh > boxLow ? Number(((last.close - boxLow) / (boxHigh - boxLow) * 100).toFixed(2)) : 50;
    nearEdge = boxPosPct > 100 ? "breakout_above" : boxPosPct < 0 ? "breakdown_below" : boxPosPct <= 20 ? "bottom_20pct" : boxPosPct >= 80 ? "top_20pct" : "middle";
  }
  const regime = {
    trend: {
      adx: cleanAdx,
      pdi: pdiVal,
      mdi: mdiVal,
      chop: chopVal,
      state: trendState,
      direction: trendDir
    },
    volatility: {
      atr: atrVal,
      atrPct: atrPctVal,
      stopBufferHint: atrVal !== null ? Number((atrVal * 0.4).toPrecision(6)) : null,
      minSwingStopHint: atrVal !== null ? Number((atrVal * 1).toPrecision(6)) : null
    },
    box24: {
      high: boxHigh,
      low: boxLow,
      widthPct: boxWidthPct,
      posPct: boxPosPct,
      nearEdge
    }
  };
  return { series, levels, values, regime, last, forming: bars.length - closed.length };
}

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
function range(n, lo, hi2, k2, int = false) {
  requireOK(
    typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi2 && (!int || Number.isInteger(n)),
    k2 + " \u8D85\u51FA\u8303\u56F4 " + lo + "\u2026" + hi2
  );
}
function fields2(v2, keys) {
  requireOK(v2 && typeof v2 === "object" && !Array.isArray(v2), "\u9700\u8981\u914D\u7F6E\u5BF9\u8C61");
  for (const k2 of Object.keys(v2)) requireOK(keys.includes(k2), "\u4E0D\u652F\u6301\u7684\u914D\u7F6E\u9879 " + k2);
}
function options(v2 = {}) {
  fields2(v2, Object.keys(defaultsSMC));
  const o2 = { ...defaultsSMC, ...v2 };
  for (const k2 of ["left", "right", "obLookback"]) range(o2[k2], 1, 100, k2, true);
  range(o2.expiry, 1, 1e5, "expiry", true);
  range(o2.gapBps, 0, 1e4, "gapBps");
  requireOK(["close", "wick"].includes(o2.breakBy) && typeof o2.useBody === "boolean", "\u7ED3\u6784\u53C2\u6570\u65E0\u6548");
  return o2;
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
  step(b2) {
    const { left, right, expiry, obLookback, breakBy, gapBps, useBody } = this.cfg;
    const index = ++this.index;
    const add2 = (kind, direction, price, from) => {
      const event = { kind, price, direction, time: b2.time, confirmed: b2.end + 1, origin: from, index };
      this.events.push(event);
      this.last[kind + direction] = event;
      return event;
    };
    this.active = this.active.filter((z2) => {
      const up = z2.direction === 1;
      if (index - z2.index > expiry) z2.status = "expired";
      else if (up ? b2.close < z2.low : b2.close > z2.high) z2.status = "invalid";
      else if (b2.low <= z2.high && b2.high >= z2.low) {
        if (z2.status === "fresh")
          add2(z2.kind === "fvg" ? "touchFvg" : "touchOb", z2.direction, up ? z2.high : z2.low, z2.time);
        z2.status = (up ? b2.low <= z2.low : b2.high >= z2.high) ? "filled" : "partial";
      }
      if (z2.status === "fresh" || z2.status === "partial") return true;
      z2.until = b2.time;
      return false;
    });
    const zone = (kind, d2, low, high, t) => {
      if (high <= low) return;
      const z2 = { kind, direction: d2, time: t, index, confirmed: b2.end + 1, low, high, status: "fresh" };
      this.zones.push(z2);
      this.active.push(z2);
      add2(kind, d2, low, t);
    };
    const w2 = this.window;
    const a2 = w2.at(-2);
    if (a2 && b2.low > a2.high * (1 + gapBps / 1e4)) zone("fvg", 1, a2.high, b2.low, a2.time);
    if (a2 && b2.high < a2.low * (1 - gapBps / 1e4)) zone("fvg", -1, b2.high, a2.low, a2.time);
    const check = (d2, p2) => {
      if (!p2 || this.used.has(p2.index)) return;
      const extreme = d2 > 0 ? b2.high : b2.low;
      if ((extreme - p2.price) * d2 <= 0) return;
      if (breakBy === "close" && (b2.close - p2.price) * d2 <= 0) {
        if ((b2.close - p2.price) * d2 < 0) add2("sweep", d2 > 0 ? -1 : 1, p2.price, p2.origin);
        return;
      }
      this.used.add(p2.index);
      add2(!this.direction ? "break" : this.direction === d2 ? "bos" : "choch", d2, p2.price, p2.origin);
      this.direction = d2;
      const source = w2.slice(-obLookback).reverse().find((x2) => (x2.close - x2.open) * d2 < 0);
      if (source)
        zone(
          "ob",
          d2,
          useBody ? Math.min(source.open, source.close) : source.low,
          useBody ? Math.max(source.open, source.close) : source.high,
          source.time
        );
    };
    if (breakBy === "wick" && this.high && this.low && b2.high > this.high.price && b2.low < this.low.price) {
      if (b2.close > b2.open) check(1, this.high);
      else if (b2.close < b2.open) check(-1, this.low);
    } else {
      check(1, this.high);
      check(-1, this.low);
    }
    w2.push(b2);
    if (w2.length >= left + right + 1) {
      const section = w2.slice(-left - right - 1), p2 = section[left];
      if (section.every((x2) => x2 === p2 || x2.high < p2.high)) {
        const k2 = this.high ? p2.high > this.high.price ? "HH" : p2.high < this.high.price ? "LH" : "EQH" : "H";
        if (this.high) this.used.delete(this.high.index);
        this.high = add2(k2, 1, p2.high, p2.time);
      } else if (section.every((x2) => x2 === p2 || x2.low > p2.low)) {
        const k2 = this.low ? p2.low > this.low.price ? "HL" : p2.low < this.low.price ? "LL" : "EQL" : "L";
        if (this.low) this.used.delete(this.low.index);
        this.low = add2(k2, -1, p2.low, p2.time);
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
  recent(key, d2, within) {
    return (this.last[key + d2]?.index ?? -Infinity) > this.index - within;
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
  for (const b2 of bars) if (b2.end < now) smc.step(b2);
  return smc.view();
}

// src/client/formColors.ts
var FORMING_UP_COLOR = "rgba(38, 166, 154, 0.45)";
var FORMING_DOWN_COLOR = "rgba(239, 83, 80, 0.45)";
function muteFormingBars(data, formingBars) {
  if (formingBars <= 0 || data.length === 0) return data;
  const from = Math.max(0, data.length - formingBars);
  return data.map((candle, index) => {
    if (index < from) return candle;
    const color = candle.close >= candle.open ? FORMING_UP_COLOR : FORMING_DOWN_COLOR;
    return { ...candle, color, borderColor: color, wickColor: color };
  });
}

// src/client/quotes.tsx
function priceFormat(bars) {
  let precision = 2;
  for (const { open, high, low, close } of bars) {
    for (const price of [open, high, low, close])
      precision = Math.max(precision, new Decimal(price).decimalPlaces());
  }
  return { type: "price", precision, minMove: 10 ** -precision };
}
function Plot({
  smc,
  layers = ["structure", "ob", "fvg", "sweep"],
  bars,
  sub: sub2,
  over,
  levels,
  positions,
  orders,
  trades
}) {
  const box = (0, import_react9.useRef)(null), values = (0, import_react9.useRef)(null);
  const a2 = (0, import_react9.useMemo)(() => analysis(bars), [bars]);
  const format = (0, import_react9.useMemo)(() => priceFormat(bars), [bars]);
  const cursor = (0, import_react9.useRef)(null);
  (0, import_react9.useEffect)(() => {
    const el = box.current, css = getComputedStyle(el);
    const color = (k2) => css.getPropertyValue("--" + k2).trim();
    const chart = fe(el, {
      autoSize: true,
      layout: {
        background: { type: Ki.Solid, color: "transparent" },
        textColor: color("dim"),
        fontSize: 11,
        attributionLogo: true
      },
      grid: { vertLines: { visible: false }, horzLines: { color: color("line") } },
      rightPriceScale: { borderVisible: false },
      timeScale: { timeVisible: true, borderColor: color("line"), rightOffset: 3 },
      localization: { timeFormatter: (t) => time(+t * 1e3, true) }
    });
    const main = chart.addSeries(hr, {
      upColor: color("green"),
      downColor: color("red"),
      borderVisible: false,
      wickUpColor: color("green"),
      wickDownColor: color("red")
    });
    const series = /* @__PURE__ */ new Map();
    for (const line of a2.series) {
      if (line.pane === "price" ? !over.some((k2) => line.id.startsWith(k2)) : line.pane !== sub2) continue;
      const c2 = chart.addSeries(
        line.type === "histogram" ? or : De,
        { ...line.options, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false },
        line.pane === "price" ? 0 : 1
      );
      series.set(line.id, c2);
    }
    chart.panes()[1]?.setStretchFactor(0.35);
    const markers = qr(main, []);
    chart.subscribeCrosshairMove((p2) => {
      const c2 = p2.seriesData.get(main);
      if (cursor.current)
        cursor.current.textContent = c2 ? "\u5F00 " + fmt(c2.open) + "\u3000\u9AD8 " + fmt(c2.high) + "\u3000\u4F4E " + fmt(c2.low) + "\u3000\u6536 " + fmt(c2.close) : "";
    });
    values.current = { main, chart, series, markers, lines: [], first: true };
    return () => {
      chart.remove();
      values.current = null;
    };
  }, [sub2, over.join()]);
  (0, import_react9.useEffect)(() => {
    const { chart, main, series, markers, lines, first } = values.current;
    const range2 = chart.timeScale().getVisibleRange();
    if (values.current.precision !== format.precision) {
      main.applyOptions({ priceFormat: format });
      values.current.precision = format.precision;
    }
    main.setData(muteFormingBars(bars, a2.forming));
    for (const l2 of a2.series) series.get(l2.id)?.setData(l2.data);
    for (const l2 of lines) main.removePriceLine(l2);
    lines.length = 0;
    function line(price, title, color) {
      if (price > 0)
        lines.push(
          main.createPriceLine({
            price,
            title,
            color,
            lineWidth: 1,
            lineStyle: h.Dashed,
            axisLabelVisible: true
          })
        );
    }
    if (levels) for (const l2 of a2.levels) line(l2.price, l2.label, l2.kind === "support" ? "#159b79" : "#d86a58");
    for (const p2 of positions) line(+p2.entryPrice, "\u6301\u4ED3", "#d39d22");
    for (const o2 of orders) line(+o2.triggerPrice, "\u89E6\u53D1", "#be78c6");
    const labels2 = (smc?.events ?? []).filter(
      (e2) => layers.includes(e2.kind === "sweep" ? "sweep" : "structure") && !["fvg", "ob", "touchFvg", "touchOb"].includes(e2.kind)
    ).map((e2) => ({
      time: e2.time,
      position: e2.direction === 1 ? "aboveBar" : "belowBar",
      color: e2.direction === 1 ? "#159b79" : "#d86a58",
      shape: "circle",
      text: { bos: "BOS", choch: "CHoCH", sweep: "\u626B\u53D6", break: "\u521D\u7834" }[e2.kind] || e2.kind
    }));
    markers.setMarkers(
      [
        ...labels2,
        ...trades.flatMap((t) => {
          const b2 = bars.find((b3) => b3.time * 1e3 <= t.time && b3.end >= t.time);
          const buy = t.side === "BUY" || t.isBuyer === true;
          return b2 ? [
            {
              time: b2.time,
              position: buy ? "belowBar" : "aboveBar",
              color: buy ? "#159b79" : "#d86a58",
              shape: buy ? "arrowUp" : "arrowDown"
            }
          ] : [];
        })
      ].sort((a3, b2) => a3.time - b2.time)
    );
    if (first) {
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 64), to: bars.length + 3 });
      values.current.first = false;
    } else if (range2 && values.current.oldStart !== bars[0].time) chart.timeScale().setVisibleRange(range2);
    values.current.oldStart = bars[0].time;
  }, [a2, positions, orders, trades, levels, sub2, over.join(), smc, layers.join()]);
  (0, import_react9.useEffect)(() => {
    if (!smc) return;
    const { chart, main } = values.current;
    const zs2 = smc.zones.filter((z2) => layers.includes(z2.kind));
    const view = {
      zOrder: () => "bottom",
      renderer: () => ({
        draw(target) {
          target.useMediaCoordinateSpace(({ context: c2, mediaSize }) => {
            const coord = (t) => chart.timeScale().timeToCoordinate(t);
            const drawn = [];
            for (const z2 of [...zs2].reverse()) {
              const x2 = coord(z2.confirmed / 1e3 - (bars[0].end + 1 - bars[0].time * 1e3) / 1e3);
              const end = z2.until ? coord(z2.until) : mediaSize.width;
              const top = main.priceToCoordinate(z2.high), bottom = main.priceToCoordinate(z2.low);
              if (x2 == null || end == null || top == null || bottom == null || end < 0 || x2 > mediaSize.width)
                continue;
              const rgb = z2.direction === 1 ? "19,160,121" : "216,101,71";
              c2.fillStyle = "rgba(" + rgb + "," + (z2.until ? 0.05 : 0.14) + ")";
              c2.fillRect(x2, top, end - x2, Math.max(bottom - top, 1));
              if (!z2.until && end - x2 > 26 && drawn.length < 5 && drawn.every((y2) => Math.abs(y2 - top) > 13)) {
                drawn.push(top);
                c2.fillStyle = "rgb(" + rgb + ")";
                c2.font = "10px sans-serif";
                c2.fillText(z2.kind.toUpperCase(), Math.max(x2, 0) + 3, top + 10);
              }
            }
          });
        }
      })
    };
    const primitive = { paneViews: () => [view] };
    main.attachPrimitive(primitive);
    return () => {
      if (values.current?.main === main) main.detachPrimitive(primitive);
    };
  }, [smc, layers.join(), bars, sub2, over.join()]);
  return /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement("small", { className: "cursor", ref: cursor }), /* @__PURE__ */ import_react9.default.createElement("div", { ref: box, className: "chart" }), /* @__PURE__ */ import_react9.default.createElement("div", { className: "legend" }, a2.series.filter((l2) => l2.pane === "price" ? over.some((k2) => l2.id.startsWith(k2)) : l2.pane === sub2).map((l2) => /* @__PURE__ */ import_react9.default.createElement("span", { key: l2.id }, l2.label, " ", /* @__PURE__ */ import_react9.default.createElement("b", null, fmt(a2.values[l2.label], 4))))));
}
function Book2({ m: m2, s, rev }) {
  const [expanded, expand] = (0, import_react9.useState)(false);
  const { data: d2, error } = useData("market_orderbook", { market: m2, symbol: s }, 1e3, rev);
  const max2 = Math.max(...d2 ? [...d2.asks, ...d2.bids].map((x2) => +x2[1]) : [1]);
  return /* @__PURE__ */ import_react9.default.createElement(Wait, { error, ready: d2 }, d2 && /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react9.default.createElement("b", null, d2.live ? "\u5B9E\u65F6\u6DF1\u5EA6" : "\u6DF1\u5EA6\u5FEB\u7167"), /* @__PURE__ */ import_react9.default.createElement("small", null, time(d2.asOf), " \xB7 \u4EF7\u5DEE ", fmt(d2.spread))), /* @__PURE__ */ import_react9.default.createElement("div", { className: "two" }, ["bids", "asks"].map((k2, j2) => /* @__PURE__ */ import_react9.default.createElement("div", { key: k2 }, /* @__PURE__ */ import_react9.default.createElement("small", null, j2 ? "\u5356\u76D8" : "\u4E70\u76D8", " \xB7 \u6570\u91CF"), d2[k2].slice(0, expanded ? void 0 : 10).map(([p2, q2]) => /* @__PURE__ */ import_react9.default.createElement("div", { className: "depth " + (j2 ? "neg" : "pos"), key: p2 }, /* @__PURE__ */ import_react9.default.createElement("i", { style: { width: q2 / max2 * 100 + "%" } }), /* @__PURE__ */ import_react9.default.createElement("span", null, fmt(p2)), /* @__PURE__ */ import_react9.default.createElement("span", null, fmt(q2, 5))))))), Math.max(d2.asks.length, d2.bids.length) > 10 && /* @__PURE__ */ import_react9.default.createElement("button", { onClick: () => expand((v2) => !v2) }, expanded ? "\u6536\u8D77\u76D8\u53E3" : "\u5C55\u5F00\u5168\u90E8\u6863\u4F4D"), /* @__PURE__ */ import_react9.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react9.default.createElement("b", null, "\u6700\u8FD1 ", d2.trades.length, " \u7B14"), /* @__PURE__ */ import_react9.default.createElement("span", { className: "pos" }, "\u4E3B\u52A8\u4E70 ", fmt(d2.buys)), /* @__PURE__ */ import_react9.default.createElement("span", { className: "neg" }, "\u5356 ", fmt(d2.sells))), d2.trades.map((r2) => /* @__PURE__ */ import_react9.default.createElement("div", { className: "between", key: r2.id }, /* @__PURE__ */ import_react9.default.createElement("small", null, time(r2.time)), /* @__PURE__ */ import_react9.default.createElement("span", { className: r2.isBuyerMaker ? "neg" : "pos" }, fmt(r2.price)), /* @__PURE__ */ import_react9.default.createElement("span", null, fmt(r2.qty))))));
}
function Derivatives({ s, rev }) {
  const { data: d2, error } = useData("market_derivatives", { symbol: s }, 15e3, rev);
  const last = (k2) => d2?.[k2]?.at(-1) ?? {};
  return /* @__PURE__ */ import_react9.default.createElement(Wait, { error: error || problems(d2), ready: d2 }, d2 && /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement(
    KV,
    {
      values: {
        \u6807\u8BB0\u4EF7: fmt(d2.premium?.markPrice),
        \u6307\u6570\u4EF7: fmt(d2.premium?.indexPrice),
        \u8D44\u91D1\u8D39\u7387: d2.premium ? fmt(d2.premium.lastFundingRate * 100, 5) + "%" : "\u2014",
        \u4E0B\u6B21\u7ED3\u7B97: time(d2.premium?.nextFundingTime, true),
        \u5F53\u524D\u6301\u4ED3\u91CF: compact(d2.oi?.openInterest),
        \u671F\u73B0\u57FA\u5DEE: signed(d2.basis),
        \u5168\u5E02\u573A\u591A\u7A7A\u6BD4: fmt(last("global").longShortRatio, 4),
        \u5927\u6237\u8D26\u6237\u6BD4: fmt(last("accounts").longShortRatio, 4),
        \u5927\u6237\u6301\u4ED3\u6BD4: fmt(last("positions").longShortRatio, 4),
        \u4E3B\u52A8\u4E70\u5356\u6BD4: fmt(last("taker").buySellRatio, 4)
      }
    }
  ), /* @__PURE__ */ import_react9.default.createElement("h3", null, "\u5386\u53F2\u6301\u4ED3 \xB7 5 \u5206\u949F"), /* @__PURE__ */ import_react9.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react9.default.createElement("small", null, "\u65F6\u95F4"), /* @__PURE__ */ import_react9.default.createElement("small", null, "\u6301\u4ED3\u6570\u91CF"), /* @__PURE__ */ import_react9.default.createElement("small", null, "\u540D\u4E49\u4EF7\u503C")), d2.oiHist?.slice().reverse().map((r2) => /* @__PURE__ */ import_react9.default.createElement("div", { className: "between", key: r2.timestamp }, /* @__PURE__ */ import_react9.default.createElement("small", null, time(r2.timestamp)), compact(r2.sumOpenInterest), /* @__PURE__ */ import_react9.default.createElement("span", null, compact(r2.sumOpenInterestValue)))), /* @__PURE__ */ import_react9.default.createElement("h3", null, "\u8D44\u91D1\u8D39\u7387"), d2.funding?.slice().reverse().map((r2) => /* @__PURE__ */ import_react9.default.createElement("div", { className: "between", key: r2.fundingTime }, /* @__PURE__ */ import_react9.default.createElement("small", null, time(r2.fundingTime, true)), /* @__PURE__ */ import_react9.default.createElement("span", null, fmt(r2.fundingRate * 100, 5), "%")))));
}
function Candles(ctx) {
  const { m: m2, s, i, mark, rev, run, go, status } = ctx;
  const req = { symbol: s, interval: i, market: m2, mark };
  const { data: d2, error } = useData("chart", req, 2300, rev);
  const loading = (0, import_react9.useRef)(false);
  const [loadingHistory, setLoadingHistory] = (0, import_react9.useState)(false);
  const [older, extend] = (0, import_react9.useState)([]), [over, O2] = (0, import_react9.useState)(["ma"]), [sub2, S2] = (0, import_react9.useState)(mark ? "macd" : "volume"), [levels, L2] = (0, import_react9.useState)(false), [show, A2] = (0, import_react9.useState)(false);
  const { data: account } = useData(
    show && m2 === "um" ? "account_overview" : "",
    { market: m2, symbol: s },
    25e3
  );
  const { data: orders } = useData(
    show && m2 === "um" ? "account_orders" : "",
    { market: m2, symbol: s, kind: "algoOpen" },
    25e3
  );
  const { data: fills } = useData(
    show ? "account_orders" : "",
    { market: m2, symbol: s, kind: "fills" },
    25e3
  );
  const bars = (0, import_react9.useMemo)(() => mergeBars(older, d2?.bars ?? []), [older, d2]);
  (0, import_react9.useEffect)(() => {
    if (older.length && d2?.bars?.length && older.at(-1).time < d2.bars.at(-1).time)
      extend((prev2) => mergeBars(prev2, d2.bars));
  }, [older, d2]);
  const [layers, setLayers] = (0, import_react9.useState)([]);
  const smc = (0, import_react9.useMemo)(() => layers.length ? structure(bars) : void 0, [bars, !!layers.length]);
  const last = bars.at(-1), prev = bars.at(-2);
  const delta = prev && last ? (last.close / prev.close - 1) * 100 : null;
  return /* @__PURE__ */ import_react9.default.createElement(Wait, { ready: last, error }, last && /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react9.default.createElement("div", null, /* @__PURE__ */ import_react9.default.createElement("span", { className: "big" }, fmt(last.close)), " ", /* @__PURE__ */ import_react9.default.createElement("b", { className: tone(delta) }, signed(delta))), /* @__PURE__ */ import_react9.default.createElement("small", null, d2.live ? "\u5B9E\u65F6\u6D41" : "\u5FEB\u7167", " \xB7 ", last.end >= Date.now() ? "\u5F62\u6210\u4E2D" : "\u5DF2\u6536\u76D8")), /* @__PURE__ */ import_react9.default.createElement("div", { className: "row tags" }, [
    ["ma", "MA"],
    ["ema", "EMA"],
    ["bb", "BOLL"]
  ].map(([k2, label]) => /* @__PURE__ */ import_react9.default.createElement(
    "button",
    {
      key: k2,
      "aria-pressed": over.includes(k2),
      onClick: () => O2(over.includes(k2) ? over.filter((x2) => x2 !== k2) : [...over, k2])
    },
    label
  )), /* @__PURE__ */ import_react9.default.createElement("button", { "aria-pressed": levels, onClick: () => L2(!levels) }, "\u652F\u6491\u538B\u529B"), status.connected && /* @__PURE__ */ import_react9.default.createElement("button", { "aria-pressed": show, onClick: () => A2(!show) }, "\u6211\u7684\u4EA4\u6613")), !mark && /* @__PURE__ */ import_react9.default.createElement("div", { className: "row tags" }, Object.entries({ structure: "BOS / CHoCH", fvg: "FVG", ob: "OB", sweep: "\u6D41\u52A8\u6027\u626B\u53D6" }).map(
    ([key, label]) => /* @__PURE__ */ import_react9.default.createElement(
      "button",
      {
        key,
        "aria-pressed": layers.includes(key),
        onClick: () => setLayers(layers.includes(key) ? layers.filter((x2) => x2 !== key) : [...layers, key])
      },
      label
    )
  ), /* @__PURE__ */ import_react9.default.createElement("button", { onClick: () => go("\u7B56\u7565\u7814\u7A76", { tab: "smc", interval: i }) }, "\u7ED3\u6784\u8BE6\u60C5")), /* @__PURE__ */ import_react9.default.createElement(
    Plot,
    {
      smc,
      layers,
      bars,
      sub: sub2,
      over,
      levels,
      positions: show ? account?.positions?.filter((p2) => p2.symbol === s) || [] : [],
      orders: show ? orders?.algoOpen?.filter((p2) => p2.symbol === s) || [] : [],
      trades: show ? fills?.fills?.filter((p2) => p2.symbol === s) || [] : []
    }
  ), /* @__PURE__ */ import_react9.default.createElement(
    Options,
    {
      value: sub2,
      items: {
        ...!mark ? { volume: "\u91CF" } : {},
        macd: "MACD",
        rsi: "RSI",
        kdj: "KDJ",
        atr: "ATR",
        off: "\u65E0"
      },
      onChange: S2
    }
  ), /* @__PURE__ */ import_react9.default.createElement("small", null, "\u6307\u6807\u4EC5\u7528\u5DF2\u6536\u76D8 K \u7EBF \xB7 \u56FE\u8F74 UTC \xB7 \u6700\u65B0\u67F1 ", time(last.time * 1e3, true), "\uFF08\u5317\u4EAC\uFF09"), show && /* @__PURE__ */ import_react9.default.createElement("small", null, [account, orders, fills].map(problems).filter(Boolean).join(" \xB7 ")), /* @__PURE__ */ import_react9.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react9.default.createElement(
    "button",
    {
      disabled: loadingHistory,
      onClick: () => {
        if (loading.current) return;
        loading.current = true;
        setLoadingHistory(true);
        void run(async () => {
          try {
            const first = bars[0].time;
            const old = await api("chart", { ...req, end: first * 1e3 - 1 });
            extend(
              mergeBars(
                old.bars.filter((b2) => b2.time < first),
                bars
              )
            );
          } finally {
            loading.current = false;
            setLoadingHistory(false);
          }
        });
      }
    },
    loadingHistory ? "\u6B63\u5728\u52A0\u8F7D\u5386\u53F2\u2026" : "\u52A0\u8F7D\u5386\u53F2"
  ), /* @__PURE__ */ import_react9.default.createElement("button", { onClick: () => go("\u63D0\u9192") }, "\u63D0\u9192"), /* @__PURE__ */ import_react9.default.createElement("button", { className: "accent", onClick: () => go("\u4EA4\u6613") }, "\u62DF\u5355"))));
}
function LiveFutures({ s }) {
  const { data } = useData("live_um", { symbol: s }, 2300);
  const mark = data?.mark;
  if (!mark) return null;
  return /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react9.default.createElement("b", null, s, " \xB7 \u516C\u5F00\u63A8\u9001"), /* @__PURE__ */ import_react9.default.createElement("small", null, time(mark.time))), /* @__PURE__ */ import_react9.default.createElement(
    KV,
    {
      values: {
        \u6700\u65B0\u4EF7: fmt(data.ticker?.price),
        \u6807\u8BB0\u4EF7: fmt(mark.markPrice),
        \u6307\u6570\u4EF7: fmt(mark.indexPrice),
        \u8D44\u91D1\u8D39\u7387: mark.lastFundingRate ? fmt(+mark.lastFundingRate * 100, 5) + "%" : "\u2014"
      }
    }
  ));
}
function Quotes(ctx) {
  const [i, I2] = (0, import_react9.useState)(ctx.nav.interval), [tab, T2] = (0, import_react9.useState)(ctx.nav.tab || "chart");
  (0, import_react9.useEffect)(() => I2(ctx.nav.interval), [ctx.nav.interval]);
  return /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement(
    Options,
    {
      items: {
        chart: "K \u7EBF",
        book: "\u76D8\u53E3\u6210\u4EA4",
        ...ctx.m === "um" ? { mark: "\u6807\u8BB0\u4EF7\u683C", futures: "\u5408\u7EA6\u6570\u636E" } : {}
      },
      value: tab,
      onChange: T2
    }
  ), ctx.m === "um" && tab !== "futures" && /* @__PURE__ */ import_react9.default.createElement(LiveFutures, { ...ctx }), tab === "book" ? /* @__PURE__ */ import_react9.default.createElement(Book2, { ...ctx }) : tab === "futures" ? /* @__PURE__ */ import_react9.default.createElement(Derivatives, { ...ctx }) : /* @__PURE__ */ import_react9.default.createElement(import_react9.default.Fragment, null, /* @__PURE__ */ import_react9.default.createElement(
    Options,
    {
      value: i,
      items: Object.fromEntries(Object.keys(periods).map((k2) => [k2, k2])),
      onChange: I2
    }
  ), /* @__PURE__ */ import_react9.default.createElement(Candles, { ...ctx, i, mark: tab === "mark", key: [ctx.m, ctx.s, i, tab].join("/") })));
}

// src/client/research.tsx
var tabs = {
  smc: "\u7ED3\u6784\u5206\u6790",
  score: "\u8BC4\u5206\u6392\u884C",
  library: "\u7B56\u7565\u5E93",
  backtest: "\u5386\u53F2\u56DE\u6D4B",
  live: "\u5B9E\u76D8\u590D\u76D8",
  history: "\u5386\u53F2\u6570\u636E"
};
var taskNames = { smc: "\u7ED3\u6784", score: "\u8BC4\u5206", backtest: "\u56DE\u6D4B", sync: "\u540C\u6B65", capture: "\u6210\u4EA4\u5FEB\u7167" };
var taskNavigationId = 0;
var states = {
  queued: "\u6392\u961F\u4E2D",
  running: "\u8FD0\u884C\u4E2D",
  paused: "\u5DF2\u6682\u505C",
  failed: "\u5931\u8D25",
  cancelled: "\u5DF2\u53D6\u6D88",
  done: "\u5B8C\u6210"
};
var day = 864e5;
var date = (ts2) => new Date(ts2 + 8 * 36e5).toISOString().slice(0, 10);
var start = (d2) => Date.parse(d2 + "T00:00:00+08:00");
var stamp = (ts2) => ts2 ? date(ts2) + " " + time(ts2) : "\u2014";
var json = (v2) => JSON.stringify(v2, null, 2);
var bytes = (x2) => x2 > 1024 ** 3 ? fmt(x2 / 1024 ** 3, 2) + " GiB" : x2 > 1024 ** 2 ? fmt(x2 / 1024 ** 2, 1) + " MiB" : fmt(x2 / 1024, 1) + " KiB";
var intervals = Object.fromEntries(Object.keys(periods).map((i) => [i, i]));
function Select({ label, v: v2, set, list }) {
  return /* @__PURE__ */ import_react10.default.createElement("label", null, label, /* @__PURE__ */ import_react10.default.createElement("select", { value: v2, onChange: (e2) => set(e2.target.value) }, Object.entries(list).map(([k2, x2]) => /* @__PURE__ */ import_react10.default.createElement("option", { key: k2, value: k2 }, x2))));
}
function Raw({ label, value }) {
  return /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, label), /* @__PURE__ */ import_react10.default.createElement("pre", null, json(value)));
}
function jobRunning(j2) {
  return j2 && ["queued", "running"].includes(j2.state);
}
function JobBar({ j: j2, action }) {
  const p2 = j2.progress;
  return /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-job" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("strong", null, taskNames[j2.op], " \xB7 ", states[j2.state]), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, jobRunning(j2) && j2.op === "sync" && /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => action("pause") }, "\u6682\u505C"), ["paused", "failed"].includes(j2.state) && /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => action("resume") }, "\u7EE7\u7EED"), (jobRunning(j2) || j2.state === "paused") && /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => action("cancel") }, "\u53D6\u6D88"))), jobRunning(j2) && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("progress", { value: p2?.total ? p2.done : void 0, max: p2?.total || 1 }), /* @__PURE__ */ import_react10.default.createElement("small", null, p2?.label, " ", p2?.total ? p2.done + " / " + p2.total : "")), j2.error && /* @__PURE__ */ import_react10.default.createElement("div", { className: "warn" }, j2.error));
}
function useTask(initial2) {
  const [job, J2] = (0, import_react10.useState)(initial2 ? { id: initial2, state: "running" } : void 0), [error, E2] = (0, import_react10.useState)(""), [starting, S2] = (0, import_react10.useState)(false);
  const current = (0, import_react10.useRef)(initial2);
  const active = !!jobRunning(job);
  (0, import_react10.useEffect)(() => {
    if (!active || !job?.id) return;
    const id = job.id;
    let done = false, timer;
    const poll = async () => {
      try {
        const x2 = await api("research_job", { id });
        if (done || current.current !== id) return;
        J2(x2);
        if (jobRunning(x2)) timer = window.setTimeout(poll, 850);
      } catch (e2) {
        if (!done) {
          E2(msg(e2));
          J2(void 0);
        }
      }
    };
    void poll();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [job?.id, active]);
  const run = async (op, v2) => {
    E2("");
    S2(true);
    try {
      const result = await api(op, v2);
      current.current = result.id;
      J2(result);
    } catch (e2) {
      E2(msg(e2));
    } finally {
      S2(false);
    }
  };
  const action = (a2) => void run("research_job", { id: job?.id, action: a2 });
  return {
    job,
    run,
    active: active || starting,
    open: (id, offset = 0) => run("research_job", { id, offset }),
    ui: /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, job && job.state !== "done" && /* @__PURE__ */ import_react10.default.createElement(JobBar, { j: job, action }), error && /* @__PURE__ */ import_react10.default.createElement("div", { className: "warn" }, error)),
    result: job?.result
  };
}
function Pager({ r: r2, go }) {
  if (!r2.offset && !r2.nextOffset) return null;
  return /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("button", { disabled: !r2.offset, onClick: () => go(Math.max(0, r2.offset - (r2.trades ? 40 : 50))) }, "\u4E0A\u4E00\u9875"), /* @__PURE__ */ import_react10.default.createElement("small", null, r2.offset + 1, " / ", r2.count), /* @__PURE__ */ import_react10.default.createElement("button", { disabled: !r2.nextOffset, onClick: () => go(r2.nextOffset) }, "\u4E0B\u4E00\u9875"));
}
function Smc(ctx) {
  const t = useTask(ctx.nav.jobId), [i, I2] = (0, import_react10.useState)(ctx.nav.interval || "15m"), [cfg, C2] = (0, import_react10.useState)(json(defaultsSMC)), [err, E2] = (0, import_react10.useState)("");
  const r2 = t.result;
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement(Select, { label: "\u5206\u6790\u5468\u671F", v: i, set: I2, list: intervals }), /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u7ED3\u6784\u53C2\u6570 \xB7 \u5DE6\u53F3\u786E\u8BA4\u3001\u7F3A\u53E3\u4E0E\u8BA2\u5355\u5757"), /* @__PURE__ */ import_react10.default.createElement("textarea", { value: cfg, rows: 10, onChange: (e2) => C2(e2.target.value) }), /* @__PURE__ */ import_react10.default.createElement("small", null, "breakBy \u9009 close \u6216 wick\u3002gapBps \u4E3A\u4E07\u5206\u6BD4\uFF0Cexpiry \u4E3A\u533A\u57DF\u6709\u6548\u6839\u6570\u3002")), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "accent",
      disabled: t.active,
      onClick: () => {
        try {
          E2("");
          void t.run("market_smc", { symbol: ctx.s, market: ctx.m, interval: i, smc: JSON.parse(cfg) });
        } catch (e2) {
          E2(msg(e2));
        }
      }
    },
    /* @__PURE__ */ import_react10.default.createElement(Layers, { size: 15 }),
    "\u5206\u6790\u7ED3\u6784"
  ), err && /* @__PURE__ */ import_react10.default.createElement("small", null, err), t.ui, r2?.bars && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("b", null, r2.symbol, " \xB7 ", r2.interval, " \xB7 ", r2.direction > 0 ? "\u591A\u5934" : r2.direction < 0 ? "\u7A7A\u5934" : "\u65B9\u5411\u672A\u5B9A"), /* @__PURE__ */ import_react10.default.createElement("small", null, stamp(r2.asOf))), r2.warnings?.map((w2, idx) => /* @__PURE__ */ import_react10.default.createElement("small", { className: "warn", key: idx }, w2)), /* @__PURE__ */ import_react10.default.createElement(
    Plot,
    {
      bars: r2.bars,
      smc: r2,
      sub: "volume",
      over: [],
      levels: false,
      orders: [],
      trades: [],
      positions: []
    }
  ), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u7ED3\u6784\u6309\u786E\u8BA4\u65F6\u70B9\u6807\u8BB0\u3002\u8BA2\u5355\u5757\u4E3A\u89C4\u5219\u63A8\u65AD\u3002\u56FE\u8F74 UTC\uFF0C\u660E\u7EC6\u4E3A\u5317\u4EAC\u65F6\u95F4\u3002"), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u7ED3\u6784\u4E8B\u4EF6"), r2.events.filter((x2) => !["ob", "fvg"].includes(x2.kind)).slice(-20).reverse().map((x2, j2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: j2 }, /* @__PURE__ */ import_react10.default.createElement("span", { className: tone(x2.direction) }, {
    touchFvg: "\u56DE\u8E29 FVG",
    touchOb: "\u56DE\u8E29 OB",
    sweep: "\u6D41\u52A8\u6027\u626B\u53D6",
    choch: "CHoCH",
    break: "\u521D\u7834"
  }[x2.kind] || x2.kind.toUpperCase(), fmt(x2.price)), /* @__PURE__ */ import_react10.default.createElement("small", null, time(x2.confirmed, true), " \u786E\u8BA4"))), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u4EF7\u683C\u533A\u57DF"), r2.zones.slice(-20).reverse().map((z2, j2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: j2 }, /* @__PURE__ */ import_react10.default.createElement("span", { className: tone(z2.direction) }, z2.kind.toUpperCase(), "\u3000", fmt(z2.low), " \u2013 ", fmt(z2.high)), /* @__PURE__ */ import_react10.default.createElement("small", null, {
    fresh: "\u672A\u89E6\u53CA",
    partial: "\u90E8\u5206\u56DE\u8865",
    filled: "\u5B8C\u5168\u56DE\u8865",
    invalid: "\u5DF2\u5931\u6548",
    expired: "\u5DF2\u5230\u671F"
  }[z2.status], " ", "\xB7 ", time(z2.confirmed, true))))));
}
function Breakdown({ row }) {
  const [side, S2] = (0, import_react10.useState)("long");
  const score = row.detail?.[side];
  return /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("b", null, row.symbol), /* @__PURE__ */ import_react10.default.createElement(Options, { value: side, items: { long: "\u591A\u5934", short: "\u7A7A\u5934" }, onChange: S2 })), row.error && /* @__PURE__ */ import_react10.default.createElement("small", null, row.error), score && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-number" }, fmt(score.score, 1), " ", /* @__PURE__ */ import_react10.default.createElement("small", null, "/ 100\u3000\u8986\u76D6 ", fmt(score.coverage, 1), "%")), score.vetoed && /* @__PURE__ */ import_react10.default.createElement("div", { className: "warn" }, "\u89E6\u53D1\u5426\u51B3\u6761\u4EF6"), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-factor" }, /* @__PURE__ */ import_react10.default.createElement("small", null, "\u56E0\u5B50"), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u539F\u59CB\u503C"), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u8D21\u732E / \u6743\u91CD")), score.parts.map((p2, i) => /* @__PURE__ */ import_react10.default.createElement("div", { key: i, className: "rs-factor" }, /* @__PURE__ */ import_react10.default.createElement("span", null, p2.label), /* @__PURE__ */ import_react10.default.createElement("small", null, fmt(p2.value, 4)), /* @__PURE__ */ import_react10.default.createElement("b", null, fmt(p2.points, 2), " / ", fmt(p2.weight, 2)))), row.models && /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u5185\u7F6E\u6A21\u578B\u5BF9\u6BD4"), Object.entries(row.models).map(([k2, m2]) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: k2 }, names[k2], /* @__PURE__ */ import_react10.default.createElement("span", null, "\u591A ", fmt(m2.long.score, 1), "\u3000\u7A7A ", fmt(m2.short.score, 1))))), /* @__PURE__ */ import_react10.default.createElement(Raw, { label: "\u539F\u59CB\u884C\u60C5\u4E0E\u56E0\u5B50", value: { bar: row.bar, ...row.values } }), row.warnings?.map((x2, i) => /* @__PURE__ */ import_react10.default.createElement("small", { key: i }, x2))));
}
function Scores(ctx) {
  const t = useTask(ctx.nav.jobId), [scope, Q2] = (0, import_react10.useState)(ctx.nav.scope || "single"), [i, I2] = (0, import_react10.useState)(ctx.nav.interval || "15m"), [higher, H2] = (0, import_react10.useState)(ctx.nav.higher || higherFor(i)), [model, M2] = (0, import_react10.useState)(ctx.nav.model || "composite"), [direction, D2] = (0, import_react10.useState)(ctx.nav.direction || "long"), [quote, U2] = (0, import_react10.useState)(ctx.nav.quote || "USDT"), [row, R2] = (0, import_react10.useState)();
  const params = { market: ctx.m, symbol: ctx.s, scope, interval: i, higher, model, direction, quote };
  const saved = useData(
    "market_score",
    { ...params, action: "last" },
    0,
    ctx.rev + (t.job?.state === "cancelled" ? t.job.updated : 0)
  );
  const [query, A2] = (0, import_react10.useState)(ctx.nav.jobId ? json(params) : "");
  const report = query === json(params) && t.result || saved.data;
  const r2 = Array.isArray(report?.rows) ? report : void 0;
  const id = t.result === r2 ? t.job?.id : r2?.id;
  const versions = ctx.lib.versions.filter((v2) => v2.kind === "model");
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement(Options, { value: scope, items: { single: "\u5355\u5E01", watch: "\u81EA\u9009", market: "\u5168\u5E02\u573A" }, onChange: Q2 }), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u8BC4\u5206\u6A21\u578B",
      v: model,
      set: (k2) => {
        M2(k2);
        const c2 = versions.find((v2) => v2.id === k2)?.config;
        if (c2?.interval) I2(c2.interval);
        if (c2) H2(c2.higher || higherFor(c2.interval || i));
      },
      list: {
        ...names,
        ...Object.fromEntries(versions.map((v2) => [v2.id, v2.name + " \xB7 " + time(v2.ts, true)]))
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u4E3B\u5468\u671F",
      v: i,
      set: (k2) => {
        I2(k2);
        H2(higherFor(k2));
      },
      list: intervals
    }
  ), /* @__PURE__ */ import_react10.default.createElement(Select, { label: "\u8D8B\u52BF\u5468\u671F", v: higher, set: H2, list: intervals })), scope !== "single" && /* @__PURE__ */ import_react10.default.createElement(Options, { value: direction, onChange: D2, items: { long: "\u6309\u591A\u5934\u6392\u5E8F", short: "\u6309\u7A7A\u5934\u6392\u5E8F" } }), scope === "market" && /* @__PURE__ */ import_react10.default.createElement(Options, { value: quote, onChange: U2, items: { USDT: "USDT \u8BA1\u4EF7", USDC: "USDC \u8BA1\u4EF7", all: "\u5168\u90E8\u8BA1\u4EF7" } }), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "accent",
      disabled: t.active,
      onClick: () => {
        R2(void 0);
        A2(json(params));
        void t.run("market_score", params);
      }
    },
    /* @__PURE__ */ import_react10.default.createElement(Play, { size: 14 }),
    "\u91CD\u65B0\u8BA1\u7B97"
  ), t.ui, /* @__PURE__ */ import_react10.default.createElement("small", null, "\u624B\u52A8\u5237\u65B0 \xB7 \u591A\u7A7A\u5206\u6570\u8868\u793A\u6761\u4EF6\u6EE1\u8DB3\u5EA6\uFF0C\u4E0D\u80FD\u5F53\u4F5C\u80DC\u7387\u3002"), !r2 && /* @__PURE__ */ import_react10.default.createElement("div", { className: "quiet" }, report ? "\u8BE5\u4EFB\u52A1\u6CA1\u6709\u8BC4\u5206\u6570\u636E\u3002" : saved.error || "\u5F53\u524D\u7EC4\u5408\u8FD8\u6CA1\u6709\u8BC4\u5206\u8BB0\u5F55", report && ["smc", "backtest"].includes(t.job?.op) && /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => ctx.go("\u7B56\u7565\u7814\u7A76", { ...t.job?.nav, tab: t.job?.op, jobId: t.job?.id }) }, "\u6253\u5F00", taskNames[t.job.op], "\u62A5\u544A")), r2 && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("small", null, r2.market === "spot" ? "\u73B0\u8D27" : "\u6C38\u7EED", " \xB7 ", r2.interval, " / ", r2.higher, " \xB7", " ", r2.scope === "watch" ? "\u81EA\u9009" : r2.scope === "market" ? "\u5168\u5E02\u573A" : "\u5355\u5E01"), /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("strong", null, r2.covered, " / ", r2.total, " \u5B8C\u6574"), /* @__PURE__ */ import_react10.default.createElement("small", null, stamp(r2.asOf), " \u622A\u6B62")), r2.scope === "single" ? r2.rows.map((x2) => /* @__PURE__ */ import_react10.default.createElement(Breakdown, { key: x2.symbol, row: x2 })) : /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, r2.rows.map((x2, j2) => /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "rs-rank",
      key: x2.symbol,
      onClick: () => void ctx.run(async () => {
        const y2 = await api("research_job", { id, symbolDetail: x2.symbol });
        R2({ ...y2.result.selectedRow, report: id });
      })
    },
    /* @__PURE__ */ import_react10.default.createElement("small", null, j2 + 1 + (r2.offset || 0)),
    /* @__PURE__ */ import_react10.default.createElement("b", null, x2.symbol),
    x2.error ? /* @__PURE__ */ import_react10.default.createElement("small", null, x2.error) : /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("span", { className: "pos" }, /* @__PURE__ */ import_react10.default.createElement(ArrowUp, { size: 12 }), x2.long), /* @__PURE__ */ import_react10.default.createElement("span", { className: "neg" }, /* @__PURE__ */ import_react10.default.createElement(ArrowDown, { size: 12 }), x2.short))
  )), /* @__PURE__ */ import_react10.default.createElement(
    Pager,
    {
      r: r2,
      go: (n) => {
        A2(json(params));
        void t.open(id, n);
      }
    }
  ), row && row.report === id && /* @__PURE__ */ import_react10.default.createElement(Breakdown, { row }))));
}
function Library({ lib, run }) {
  const [kind, K2] = (0, import_react10.useState)("strategy"), [name, N2] = (0, import_react10.useState)("\u6211\u7684\u7B56\u7565"), [raw, C2] = (0, import_react10.useState)(json(example)), [choice, V2] = (0, import_react10.useState)(""), [note, T2] = (0, import_react10.useState)("");
  const versions = lib.versions.filter((v2) => v2.kind === kind);
  const pick = (k2) => {
    V2(k2);
    T2("");
    const v2 = versions.find((x2) => x2.id === k2);
    C2(json(v2?.config ?? (kind === "strategy" ? example : builtins[k2 || "composite"])));
    N2(v2?.name ?? (kind === "strategy" ? "\u6211\u7684\u7B56\u7565" : names[k2 || "composite"] + " \xB7 \u526F\u672C"));
  };
  let config2;
  try {
    config2 = JSON.parse(raw);
  } catch {
  }
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement(
    Options,
    {
      value: kind,
      items: { strategy: "\u4EA4\u6613\u7B56\u7565", model: "\u8BC4\u5206\u6A21\u578B" },
      onChange: (x2) => {
        K2(x2);
        V2("");
        C2(json(x2 === "strategy" ? example : builtins.composite));
        N2(x2 === "strategy" ? "\u6211\u7684\u7B56\u7565" : "\u6211\u7684\u8BC4\u5206");
        T2("");
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u8F7D\u5165\u914D\u7F6E",
      list: {
        "": kind === "strategy" ? "\u5185\u7F6E\u793A\u4F8B \xB7 \u7A81\u7834\u56DE\u8E29" : "\u5185\u7F6E\u7EFC\u5408\u8BC4\u5206",
        ...kind === "model" ? names : {},
        ...Object.fromEntries(versions.map((v2) => [v2.id, v2.name + " \xB7 " + stamp(v2.ts)]))
      },
      v: choice,
      set: pick
    }
  ), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u4FDD\u5B58\u540D\u79F0", /* @__PURE__ */ import_react10.default.createElement("input", { value: name, onChange: (e2) => N2(e2.target.value) })), kind === "model" && config2?.weights && /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, Object.entries({ ...factors, smc: "SMC", trend: "\u8D8B\u52BF", volume: "\u91CF\u4EF7", capital: "\u8D44\u91D1" }).map(
    ([key, label]) => /* @__PURE__ */ import_react10.default.createElement("label", { key }, label, /* @__PURE__ */ import_react10.default.createElement(
      "input",
      {
        type: "number",
        min: 0,
        value: config2?.weights?.[key] ?? 0,
        onChange: (e2) => C2(json({ ...config2, weights: { ...config2?.weights, [key]: +e2.target.value } }))
      }
    ))
  )), kind === "strategy" && config2 && /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u4FE1\u53F7\u5468\u671F",
      list: intervals,
      v: config2.interval,
      set: (interval) => C2(json({ ...config2, interval }))
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u9AD8\u5468\u671F",
      list: intervals,
      v: config2.higher,
      set: (higher) => C2(json({ ...config2, higher }))
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u4EA4\u6613\u65B9\u5411",
      list: { long: "\u505A\u591A", short: "\u505A\u7A7A", both: "\u53CC\u5411" },
      v: config2.side,
      set: (side) => C2(json({ ...config2, side }))
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u9009\u7528\u6A21\u578B",
      list: {
        ...names,
        ...typeof config2.model === "object" ? { embedded: "\u5DF2\u5D4C\u5165\u6A21\u578B" } : {},
        ...Object.fromEntries(
          lib.versions.filter((v2) => v2.kind === "model").map((x2) => [x2.id, x2.name + " \xB7 " + time(x2.ts, true)])
        )
      },
      v: typeof config2.model === "object" ? "embedded" : config2.model,
      set: (k2) => {
        if (k2 !== "embedded") C2(json({ ...config2, model: k2 }));
      }
    }
  )), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u89C4\u5219\u914D\u7F6E \xB7 JSON", /* @__PURE__ */ import_react10.default.createElement("textarea", { spellCheck: false, value: raw, rows: 14, onChange: (e2) => C2(e2.target.value) })), /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u89C4\u5219\u8BF4\u660E"), /* @__PURE__ */ import_react10.default.createElement("small", null, kind === "strategy" ? "all \u5168\u90E8\u6210\u7ACB\uFF0Cany \u81F3\u5C11\u4E00\u4E2A\uFF0Csequence \u6309\u5148\u540E\u987A\u5E8F\uFF0Cwithin \u4E3A\u6709\u6548\u6839\u6570\u3002targets \u6309 R \u500D\u6570\u548C\u603B\u4ED3\u767E\u5206\u6BD4\u5206\u6279\u9000\u51FA\uFF0Cadds \u52A0\u4ED3\u3002\u8D39\u7528\u4E0E\u6ED1\u70B9\u5355\u4F4D\u4E3A\u57FA\u70B9\u3002" : "\u6743\u91CD\u6309\u603B\u548C\u5F52\u4E00\u5316\u3002lookback \u8BBE\u7F6E\u4E8B\u4EF6\u56DE\u6EAF\u6839\u6570\uFF0Cthresholds \u4E3A\u56E0\u5B50\u8BBE\u7F6E long\u3001short \u6570\u503C\u548C invert \u53CD\u5411\u5F00\u5173\uFF0Cveto \u53EF\u9009 oppositeHigher\u3001oppositeStructure\u3002"), /* @__PURE__ */ import_react10.default.createElement(Raw, { label: "SMC \u53C2\u6570\u793A\u4F8B", value: defaultsSMC })), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row" }, ["validate", "save"].map((action) => /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: action === "save" ? "accent" : "",
      key: action,
      onClick: () => void run(async () => {
        const r2 = await api("strategy_library", { kind, name, action, config: JSON.parse(raw) });
        T2(r2.id ? "\u5DF2\u4FDD\u5B58 \xB7 " + r2.id.slice(0, 8) : "\u914D\u7F6E\u6821\u9A8C\u901A\u8FC7");
        if (r2.id) V2(r2.id);
      })
    },
    action === "save" ? "\u4FDD\u5B58\u65B0\u7248\u672C" : "\u6821\u9A8C\u89C4\u5219"
  ))), /* @__PURE__ */ import_react10.default.createElement("small", null, note || "\u4FDD\u5B58\u540E\u4FDD\u7559\u65E7\u7248\u672C\u3002\u4E5F\u53EF\u4EE5\u5728\u804A\u5929\u4E2D\u63CF\u8FF0\u7B56\u7565\uFF0C\u8BA9\u52A9\u624B\u751F\u6210\u914D\u7F6E\u3002"));
}
function Summary({ s }) {
  return /* @__PURE__ */ import_react10.default.createElement(
    KV,
    {
      values: {
        \u5DF2\u7ED3\u675F: s.count,
        \u51C0\u80DC\u7387: s.winRate == null ? "\u2014" : fmt(s.winRate, 2) + "%",
        \u8D62\u4E8F\u5E73: [s.wins, s.losses, s.even].join(" / "),
        \u51C0\u635F\u76CA: fmt(s.net, 3),
        \u76C8\u4E8F\u6BD4: fmt(s.payoff, 2),
        \u5229\u6DA6\u56E0\u5B50: fmt(s.profitFactor, 2),
        \u6BCF\u7B14\u671F\u671B: fmt(s.expectancy, 3),
        \u6700\u5927\u8FDE\u4E8F: s.maxLossStreak
      }
    }
  );
}
function Curve({ data }) {
  const ys2 = data.map((p2) => p2.equity), min2 = Math.min(...ys2), max2 = Math.max(...ys2);
  return /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("b", null, "\u6743\u76CA\u66F2\u7EBF"), /* @__PURE__ */ import_react10.default.createElement("small", null, fmt(min2, 2), " \u2013 ", fmt(max2, 2))), /* @__PURE__ */ import_react10.default.createElement("svg", { role: "img", "aria-label": "\u6743\u76CA\u53D8\u5316", width: "100%", viewBox: "0 0 300 96" }, /* @__PURE__ */ import_react10.default.createElement("path", { d: "M0 4H300 M0 48H300 M0 92H300", stroke: "var(--line)", fill: "none" }), /* @__PURE__ */ import_react10.default.createElement(
    "polyline",
    {
      points: ys2.map(
        (y2, i) => [i * 300 / Math.max(1, ys2.length - 1), 92 - (y2 - min2) * 88 / (max2 - min2 || 1)].join(",")
      ).join(" "),
      fill: "none",
      stroke: ys2.at(-1) >= ys2[0] ? "var(--green)" : "var(--red)",
      strokeWidth: "1.6"
    }
  )), /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("small", null, date(data[0].time)), /* @__PURE__ */ import_react10.default.createElement("small", null, date(data.at(-1).time))));
}
function TestReport({ r: r2, go, run }) {
  const [replay, R2] = (0, import_react10.useState)();
  const s = r2.summary;
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("b", null, r2.symbol, " \xB7 ", r2.rule.interval, " \xB7 \u6A21\u62DF"), /* @__PURE__ */ import_react10.default.createElement("small", null, date(r2.from), " \u2014 ", date(r2.to - 1))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("small", null, "\u6743\u76CA\u6536\u76CA"), /* @__PURE__ */ import_react10.default.createElement("b", { className: "rs-number " + tone(s.returnPct) }, signed(s.returnPct))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("small", null, "\u6700\u5927\u56DE\u64A4"), /* @__PURE__ */ import_react10.default.createElement("b", { className: "rs-number" }, fmt(s.drawdown, 2), "%"))), r2.curve.length > 0 && /* @__PURE__ */ import_react10.default.createElement(Curve, { data: r2.curve }), /* @__PURE__ */ import_react10.default.createElement(Summary, { s }), /* @__PURE__ */ import_react10.default.createElement(
    KV,
    {
      values: {
        \u624B\u7EED\u8D39: fmt(s.fees, 4),
        \u8D44\u91D1\u8D39: fmt(s.funding, 4),
        \u672A\u5E73\u4ED3: r2.open ? "\u6709 \xB7 \u4E0D\u8BA1\u80DC\u7387" : "\u65E0",
        \u4FDD\u5B88\u5904\u7406: s.ambiguous + " \u6B21",
        \u7EC6\u5468\u671F\u56DE\u653E: r2.refined,
        \u8D44\u91D1\u8D39\u4F30\u7B97: s.approxFunding
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u6536\u76D8\u786E\u8BA4\uFF0C\u4E0B\u4E00\u6839\u5F00\u76D8\u6A21\u62DF\u3002\u8D39\u7387 ", r2.rule.feeBps, " bp\uFF0C\u6ED1\u70B9 ", r2.rule.slippageBps, " ", "bp\u3002\u6743\u76CA\u542B\u6D6E\u76C8\u4E8F\uFF0C\u672A\u6A21\u62DF\u6760\u6746\u5F3A\u5E73\u3002\u533A\u95F4\u672B\u6301\u4ED3\u4FDD\u7559\u3002"), r2.warnings?.map((w2, idx) => /* @__PURE__ */ import_react10.default.createElement("small", { className: "warn", key: idx }, w2)), /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u6837\u672C\u5185\u4E0E\u6837\u672C\u5916 \xB7 ", date(r2.split), " \u5206\u754C"), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u6837\u672C\u5185"), /* @__PURE__ */ import_react10.default.createElement(Summary, { s: r2.inSample }), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u6837\u672C\u5916"), /* @__PURE__ */ import_react10.default.createElement(Summary, { s: r2.outOfSample }), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u8DE8\u754C\u4EA4\u6613 ", r2.crossSplit, " \u7B14\uFF0C\u4EC5\u7EB3\u5165\u603B\u4F53\u7EDF\u8BA1\u3002")), /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u6708\u5EA6\u6743\u76CA\u53D8\u52A8"), Object.entries(r2.monthly).map(([m2, x2]) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: m2 }, m2, /* @__PURE__ */ import_react10.default.createElement("b", { className: tone(x2) }, signed(x2, ""))))), /* @__PURE__ */ import_react10.default.createElement(Raw, { label: "\u672C\u6B21\u89C4\u5219\u53CA\u53C2\u6570", value: r2.rule }), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u9010\u7B14\u56DE\u653E"), r2.trades.map((x2, j2) => /* @__PURE__ */ import_react10.default.createElement("details", { key: x2.start }, /* @__PURE__ */ import_react10.default.createElement("summary", null, time(x2.start, true), "\u3000", x2.side === "long" ? "\u591A" : "\u7A7A", /* @__PURE__ */ import_react10.default.createElement("span", { className: tone(x2.net) }, signed(x2.net, ""))), x2.legs.map((l2, k2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: k2 }, /* @__PURE__ */ import_react10.default.createElement("small", null, time(l2.time, true), " \xB7 ", l2.reason), fmt(l2.qty, 6), " @ ", fmt(l2.price))), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void run(async () => R2(await api("researchReplay", { id: r2.id, index: r2.offset + j2 })))
    },
    "\u67E5\u770B\u56FE\u8868"
  ), replay?.trade.start === x2.start && replay.bars.length > 0 && /* @__PURE__ */ import_react10.default.createElement(
    Plot,
    {
      bars: replay.bars,
      over: [],
      levels: false,
      sub: "volume",
      positions: [],
      orders: [],
      trades: x2.legs.map((l2) => ({
        ...l2,
        side: ["\u5F00\u4ED3", "\u52A0\u4ED3"].includes(l2.reason) === (x2.side === "long") ? "BUY" : "SELL"
      }))
    }
  ))), /* @__PURE__ */ import_react10.default.createElement(Pager, { r: r2, go }));
}
function Backtest(ctx) {
  const [version, V2] = (0, import_react10.useState)(""), [a2, A2] = (0, import_react10.useState)(date(Date.now() - 90 * day)), [b2, B2] = (0, import_react10.useState)(date(Date.now())), t = useTask(ctx.nav.jobId);
  const strategies = ctx.lib.versions.filter((x2) => x2.kind === "strategy");
  const reports = ctx.lib.reports;
  const config2 = strategies.find((x2) => x2.id === version)?.config || example;
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u7B56\u7565\u7248\u672C",
      v: version,
      set: V2,
      list: {
        "": "\u793A\u4F8B \xB7 \u7A81\u7834\u56DE\u8E29",
        ...Object.fromEntries(strategies.map((x2) => [x2.id, x2.name + " \xB7 " + stamp(x2.ts)]))
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement("small", null, config2.interval, " / ", config2.higher, "\u3000\u521D\u59CB\u8D44\u91D1 ", config2.capital, config2.side === "long" ? "\u591A\u5934" : config2.side === "short" ? "\u7A7A\u5934" : "\u53CC\u5411"), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, [30, 90, 365, 1095, 1825].map((n) => /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      key: n,
      onClick: () => {
        A2(date(Date.now() - n * day));
        B2(date(Date.now()));
      }
    },
    n < 365 ? n + "\u5929" : n / 365 + "\u5E74"
  ))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, /* @__PURE__ */ import_react10.default.createElement("label", null, "\u5F00\u59CB\u65E5\u671F", /* @__PURE__ */ import_react10.default.createElement("input", { type: "date", value: a2, onChange: (e2) => A2(e2.target.value) })), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u7ED3\u675F\u65E5\u671F", /* @__PURE__ */ import_react10.default.createElement("input", { type: "date", max: date(Date.now()), value: b2, onChange: (e2) => B2(e2.target.value) }))), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u5317\u4EAC\u65F6\u95F4 \xB7 \u81EA\u52A8\u8865\u9F50\u7F3A\u5931\u884C\u60C5\u548C\u6307\u6807\u9884\u70ED\u6570\u636E\u3002\u5B9E\u9645\u8303\u56F4\u4EE5\u6570\u636E\u8986\u76D6\u4E3A\u51C6\u3002"), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "accent",
      disabled: t.active || !a2 || !b2 || a2 > b2,
      onClick: () => void t.run("strategy_backtest", {
        market: ctx.m,
        symbol: ctx.s,
        from: start(a2),
        to: Math.min(Date.now(), start(b2) + day),
        ...version ? { version } : { config: config2 }
      })
    },
    /* @__PURE__ */ import_react10.default.createElement(Play, { size: 14 }),
    "\u8FD0\u884C\u56DE\u6D4B"
  ), t.ui, reports.length > 0 && /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u5386\u53F2\u62A5\u544A",
      v: "",
      set: (k2) => {
        if (k2) void t.open(k2);
      },
      list: {
        "": "\u9009\u62E9\u5DF2\u4FDD\u5B58\u7684\u62A5\u544A",
        ...Object.fromEntries(
          reports.map((x2) => [x2.id, (JSON.parse(x2.ref)[3] || "") + "\u3000" + stamp(x2.ts)])
        )
      }
    }
  ), t.result?.summary && /* @__PURE__ */ import_react10.default.createElement(
    TestReport,
    {
      key: t.job.id,
      r: { ...t.result, id: t.job.id },
      run: ctx.run,
      go: (n) => void t.open(t.job.id, n)
    }
  ));
}
function Live(ctx) {
  const [offset, O2] = (0, import_react10.useState)(0), [version, V2] = (0, import_react10.useState)(""), [days, D2] = (0, import_react10.useState)("7"), [syncFrom, setFrom] = (0, import_react10.useState)(date(Date.now() - 6 * 864e5)), [syncTo, setTo] = (0, import_react10.useState)(date(Date.now())), [snap, S2] = (0, import_react10.useState)(), [choice, C2] = (0, import_react10.useState)({});
  const state = ctx.status.recording || {};
  const { data: r2, error } = useData(
    ctx.status.connected ? "strategy_performance" : "",
    { offset, version },
    0,
    ctx.rev + (state.last || 0)
  );
  if (!ctx.status.connected) return /* @__PURE__ */ import_react10.default.createElement("div", { className: "quiet" }, "\u8FDE\u63A5 Agentic \u540E\u53EF\u590D\u76D8 U \u672C\u4F4D\u5B9E\u76D8\u4EA4\u6613\u3002");
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("b", null, "U \u672C\u4F4D \xB7 ", state.stream ? "\u6210\u4EA4\u63A8\u9001\u5DF2\u8FDE\u63A5" : "\u53EA\u8BFB\u67E5\u8BE2\u5BF9\u8D26"), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u4E0A\u6B21\u5BF9\u8D26 ", stamp(state.last), "\u3000", state.syncing ? "\u6B63\u5728\u540C\u6B65\u2026" : ""), state.error && /* @__PURE__ */ import_react10.default.createElement("small", null, state.error), state.notice && /* @__PURE__ */ import_react10.default.createElement("small", { className: "warn" }, state.notice), !!state.gaps?.length && /* @__PURE__ */ import_react10.default.createElement("details", { className: "warn" }, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u6210\u4EA4\u8865\u5F55\u6709 ", state.gaps.length, " \u4E2A\u65F6\u6BB5\u5B58\u5728\u7F3A\u53E3"), state.gaps.map((gap, i) => /* @__PURE__ */ import_react10.default.createElement("p", { key: i }, gap))), days === "custom" && /* @__PURE__ */ import_react10.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react10.default.createElement("label", null, "\u5F00\u59CB\u65E5\u671F", /* @__PURE__ */ import_react10.default.createElement("input", { type: "date", value: syncFrom, onChange: (e2) => setFrom(e2.target.value) })), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u7ED3\u675F\u65E5\u671F", /* @__PURE__ */ import_react10.default.createElement("input", { type: "date", value: syncTo, onChange: (e2) => setTo(e2.target.value) }))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react10.default.createElement("select", { "aria-label": "\u5BF9\u8D26\u5929\u6570", value: days, onChange: (e2) => D2(e2.target.value) }, [7, 30, 90].map((x2) => /* @__PURE__ */ import_react10.default.createElement("option", { key: x2, value: x2 }, "\u8FD1 ", x2, " \u5929")), /* @__PURE__ */ import_react10.default.createElement("option", { value: "custom" }, "\u81EA\u9009\u65E5\u671F")), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void ctx.run(
        () => api(
          "researchReconcile",
          days === "custom" ? { from: start(syncFrom), to: start(syncTo) + 864e5 } : { days: +days }
        )
      )
    },
    state.syncing ? "\u6392\u961F\u8865\u5F55" : "\u8865\u5F55\u5BF9\u8D26"
  ), /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => void ctx.run(() => api("researchCapture")) }, "\u8865\u7B97\u5FEB\u7167"))), /* @__PURE__ */ import_react10.default.createElement(Wait, { ready: r2, error }, r2 && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u7EDF\u8BA1\u53E3\u5F84",
      list: {
        "": "\u5168\u90E8\u7B56\u7565",
        ...Object.fromEntries(r2.versions.map((x2) => [x2.id, x2.name + " \xB7 " + stamp(x2.ts)]))
      },
      v: version,
      set: (k2) => {
        V2(k2);
        O2(0);
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement("small", null, version ? "\u5F53\u524D\u4EC5\u6C47\u603B\u5DF2\u5F52\u5C5E\u81F3\u8BE5\u7B56\u7565\u7684\u5DF2\u5E73\u4ED3\u4EA4\u6613\u3002" : "\u6309\u5E01\u5B89 realizedPnl \u76F4\u63A5\u6C47\u603B\u5168\u90E8\u5DF2\u5E73\u4ED3\u4EA4\u6613\uFF08\u542B\u672A\u5F52\u5C5E\u53CA\u62B5\u6263\u5E01\u79CD\u624B\u7EED\u8D39\u4EA4\u6613\uFF09\u3002"), /* @__PURE__ */ import_react10.default.createElement(Summary, { s: r2.summary }), !!Object.keys(r2.summary.extraFees || {}).length && /* @__PURE__ */ import_react10.default.createElement("small", null, "\u5176\u4ED6\u5E01\u79CD\u624B\u7EED\u8D39\uFF08\u672A\u6298\u7B97\u8BA1\u5165\u51C0\u635F\u76CA\uFF09\uFF1A", Object.entries(r2.summary.extraFees).map(([asset, amt]) => `${asset} ${fmt(amt, 6)}`).join(" \xB7 ")), /* @__PURE__ */ import_react10.default.createElement(Raw, { label: "\u6309\u8BA1\u4EF7\u5E01\u7EDF\u8BA1", value: r2.summary.byQuote }), /* @__PURE__ */ import_react10.default.createElement("small", null, r2.coverage ? stamp(r2.coverage.from) + " \u2014 " + stamp(r2.coverage.to) : "\u6682\u65E0\u5B8C\u6574\u5BF9\u8D26\u533A\u95F4", "\u672A\u5F52\u5C5E ", r2.unassigned, "\u3000\u6301\u4ED3\u4E2D ", r2.openCount ?? r2.unverified), r2.trades.map((x2) => /* @__PURE__ */ import_react10.default.createElement("details", { key: x2.key }, /* @__PURE__ */ import_react10.default.createElement("summary", null, x2.symbol, " \xB7 ", x2.side === "long" ? "\u591A" : "\u7A7A", "\u3000", time(x2.start, true), x2.end ? signed(x2.net, "") : "\u6301\u4ED3\u4E2D"), !!x2.issues?.length && /* @__PURE__ */ import_react10.default.createElement("small", null, x2.issues.join(" \xB7 ")), /* @__PURE__ */ import_react10.default.createElement(
    KV,
    {
      values: {
        \u6BDB\u635F\u76CA: fmt(x2.gross),
        \u624B\u7EED\u8D39: fmt(x2.fees),
        ...Object.keys(x2.extraFees || {}).length ? {
          \u5176\u4ED6\u624B\u7EED\u8D39: Object.entries(x2.extraFees).map(([asset, amt]) => `${fmt(amt, 6)} ${asset}`).join(" / ")
        } : {},
        \u8D44\u91D1\u8D39: fmt(x2.funding),
        \u6210\u4EA4: x2.fills.length
      }
    }
  ), x2.candidates?.map((c2) => /* @__PURE__ */ import_react10.default.createElement("div", { key: c2.version }, /* @__PURE__ */ import_react10.default.createElement("b", null, c2.name, " \xB7 ", c2.similarity, "%"), /* @__PURE__ */ import_react10.default.createElement("small", null, " ", c2.matched ? "\u89C4\u5219\u547D\u4E2D" : "\u90E8\u5206\u76F8\u7B26", "\u3000", c2.passed.join("\u3001")))), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u7B56\u7565\u5F52\u5C5E \xB7 \u9700\u672C\u4EBA\u786E\u8BA4",
      v: choice[x2.key] ?? x2.version,
      set: (k2) => C2({ ...choice, [x2.key]: k2 }),
      list: {
        "": "\u672A\u5F52\u5C5E",
        ...Object.fromEntries(r2.versions.map((v2) => [v2.id, v2.name + " \xB7 " + stamp(v2.ts)]))
      }
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void ctx.run(
        () => api("researchAssign", { key: x2.key, version: choice[x2.key] ?? x2.version }),
        "\u5F52\u5C5E\u5DF2\u66F4\u65B0"
      )
    },
    "\u786E\u8BA4\u5F52\u5C5E"
  ), x2.fills.map((f2, i) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: i }, /* @__PURE__ */ import_react10.default.createElement("small", null, time(f2.time, true), "\u3000", fmt(f2.qty), " @ ", fmt(f2.price)), x2.snaps[i] ? /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void ctx.run(
        async () => S2({ id: x2.snaps[i], v: await api("researchSnapshot", { id: x2.snaps[i] }) })
      )
    },
    "\u5FEB\u7167"
  ) : /* @__PURE__ */ import_react10.default.createElement("small", null, "\u7B49\u5F85\u5FEB\u7167"))), snap && x2.snaps.includes(snap.id) && /* @__PURE__ */ import_react10.default.createElement(Raw, { label: snap.v.rebuilt ? "\u8865\u7B97\u5FEB\u7167" : "\u6210\u4EA4\u5FEB\u7167", value: snap.v }))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("button", { disabled: !offset, onClick: () => O2(offset - 30) }, "\u4E0A\u4E00\u9875"), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u5171 ", r2.total, " \u7B14"), /* @__PURE__ */ import_react10.default.createElement("button", { disabled: offset + 30 >= r2.total, onClick: () => O2(offset + 30) }, "\u4E0B\u4E00\u9875")))));
}
var types = {
  klines: "\u4EA4\u6613 K \u7EBF",
  metrics: "\u6301\u4ED3\u91CF\u4E0E\u591A\u7A7A\u6BD4",
  fundingRate: "\u8D44\u91D1\u8D39\u7387",
  markPriceKlines: "\u6807\u8BB0\u4EF7\u683C"
};
function DataCenter(ctx) {
  const t = useTask(ctx.nav.jobId);
  const { data: r2, error } = useData(
    "market_history",
    { action: "inventory" },
    0,
    ctx.rev + (t.job?.state === "done" ? t.job.updated : 0)
  );
  const [dir, L2] = (0, import_react10.useState)(""), [limit, G2] = (0, import_react10.useState)(""), [custom, C2] = (0, import_react10.useState)(""), [periodsList, P3] = (0, import_react10.useState)(["15m", "1h", "4h", "1d"]), [kinds, K2] = (0, import_react10.useState)(["klines", "metrics", "fundingRate"]), [scope, Q2] = (0, import_react10.useState)("core");
  const [preview, F2] = (0, import_react10.useState)(), [clean, X3] = (0, import_react10.useState)(""), [until, U2] = (0, import_react10.useState)(date(Date.now())), [policy, Y2] = (0, import_react10.useState)("3"), [since, A2] = (0, import_react10.useState)(date(Date.now() - day * 365)), [policies, B2] = (0, import_react10.useState)(), [filter, M2] = (0, import_react10.useState)({}), [gaps, Z2] = (0, import_react10.useState)(), [recheck, H2] = (0, import_react10.useState)(false);
  if (!r2) return /* @__PURE__ */ import_react10.default.createElement(Wait, { ready: false, error });
  const cfg = r2.cfg, rules = policies ?? cfg.policies;
  const pairs = scope === "core" ? ["um:BTCUSDT", "um:ETHUSDT", "spot:BTCUSDT", "spot:ETHUSDT"] : scope === "watch" ? (ctx.status.watch ?? []).filter((p2) => !p2.startsWith("cm:")) : scope === "current" ? [ctx.m + ":" + ctx.s] : custom.split(/[\s,，]+/).filter(Boolean).map((s) => ctx.m + ":" + s.toUpperCase());
  const plans = [];
  for (const pair of pairs) {
    const [market, symbol2] = pair.split(":");
    for (const kind of kinds) {
      if (kind !== "klines" && market === "spot") continue;
      for (const interval of ["metrics", "fundingRate"].includes(kind) ? ["5m"] : periodsList)
        plans.push({ market, symbol: symbol2, kind, interval });
    }
  }
  const key = json({ plans, rules });
  const setting = async (extra) => await api("researchSettings", {
    cfg: { ...cfg, policies: rules, dir: dir || cfg.dir, gib: limit ? +limit : cfg.gib, ...extra }
  });
  const toggle = (list, k2) => list.includes(k2) ? list.filter((x2) => x2 !== k2) : [...list, k2];
  return /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("strong", null, /* @__PURE__ */ import_react10.default.createElement(Database, { size: 14 }), " \u884C\u60C5\u5E93"), /* @__PURE__ */ import_react10.default.createElement("small", null, bytes(r2.bytes), " / ", cfg.gib, " GiB")), /* @__PURE__ */ import_react10.default.createElement("progress", { max: cfg.gib * 1024 ** 3, value: r2.bytes }), /* @__PURE__ */ import_react10.default.createElement("small", null, cfg.enabled ? "\u6BCF\u65E5\u589E\u91CF\u5DF2\u542F\u7528" : "\u5C1A\u672A\u542F\u7528\u6BCF\u65E5\u589E\u91CF", " \xB7 ", cfg.plans.length, " \u4E2A\u6570\u636E\u96C6")), /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u5B58\u50A8\u4E0E\u4FDD\u5B58\u671F\u9650"), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u884C\u60C5\u76EE\u5F55 \xB7 \u66F4\u6362\u540E\u4FDD\u7559\u539F\u76EE\u5F55\u5907\u4EFD", /* @__PURE__ */ import_react10.default.createElement("input", { value: dir || cfg.dir, onChange: (e2) => L2(e2.target.value) })), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u5BB9\u91CF\u4E0A\u9650 GiB", /* @__PURE__ */ import_react10.default.createElement("input", { type: "number", step: "0.1", value: limit || cfg.gib, onChange: (e2) => G2(e2.target.value) })), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u9ED8\u8BA4 BTC\u3001ETH \u4E24\u4E2A\u5E02\u573A 5 \u5E74\uFF0C\u81EA\u9009 3 \u5E74\uFF0C\u5176\u4ED6\u6309\u9700\u7F13\u5B58\u3002\u4F18\u5148\u4F7F\u7528\u6700\u4E0A\u65B9\u5339\u914D\u89C4\u5219\u3002"), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-grid" }, /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u5E02\u573A",
      list: { "": "\u4E0D\u9650", spot: "\u73B0\u8D27", um: "\u6C38\u7EED" },
      v: filter.market || "",
      set: (market) => M2({ ...filter, market })
    }
  ), /* @__PURE__ */ import_react10.default.createElement("label", null, "\u4EA4\u6613\u5BF9", /* @__PURE__ */ import_react10.default.createElement(
    "input",
    {
      placeholder: "\u4E0D\u9650",
      value: filter.symbol || "",
      onChange: (e2) => M2({ ...filter, symbol: e2.target.value.trim().toUpperCase() })
    }
  )), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u7C7B\u578B",
      list: { "": "\u4E0D\u9650", ...types },
      v: filter.kind || "",
      set: (kind) => M2({ ...filter, kind })
    }
  ), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u5468\u671F",
      list: { "": "\u4E0D\u9650", ...intervals, event: "\u8D39\u7387\u4E8B\u4EF6" },
      v: filter.interval || "",
      set: (interval) => M2({ ...filter, interval })
    }
  )), /* @__PURE__ */ import_react10.default.createElement(
    Select,
    {
      label: "\u4FDD\u7559\u671F\u9650",
      v: policy,
      set: Y2,
      list: { 1: "1 \u5E74", 3: "3 \u5E74", 5: "5 \u5E74", all: "\u5168\u90E8", date: "\u81EA\u5B9A\u4E49\u8D77\u59CB\u65E5\u671F" }
    }
  ), policy === "date" && /* @__PURE__ */ import_react10.default.createElement("input", { type: "date", value: since, onChange: (e2) => A2(e2.target.value) }), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => B2([
        {
          match: Object.fromEntries(Object.entries(filter).filter(([, v2]) => v2)),
          years: ["all", "date"].includes(policy) ? policy : +policy,
          ...policy === "date" ? { since: start(since) } : {}
        },
        ...rules
      ])
    },
    "\u6DFB\u52A0\u89C4\u5219"
  ), rules.map((p2, j2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: j2 }, /* @__PURE__ */ import_react10.default.createElement("small", null, Object.values(p2.match).join(" \xB7 ") || "\u5168\u90E8", p2.since ? date(p2.since) : p2.years === "all" ? "\u6C38\u4E45" : p2.years + " \u5E74"), /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => B2(rules.filter((_2, k2) => k2 !== j2)) }, "\u79FB\u9664"))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "accent",
      onClick: () => void ctx.run(async () => {
        await setting({});
        B2(void 0);
      }, "\u5B58\u50A8\u914D\u7F6E\u5DF2\u66F4\u65B0")
    },
    "\u4FDD\u5B58\u914D\u7F6E"
  ), cfg.plans.length > 0 && /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => void ctx.run(() => setting({ enabled: !cfg.enabled })) }, cfg.enabled ? "\u5173\u95ED" : "\u542F\u7528", "\u6BCF\u65E5\u589E\u91CF"))), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u6279\u91CF\u5EFA\u5E93"), /* @__PURE__ */ import_react10.default.createElement(
    Options,
    {
      value: scope,
      items: { core: "\u6838\u5FC3\u5E01", watch: "\u81EA\u9009", current: "\u5F53\u524D", list: "\u81EA\u5B9A\u4E49" },
      onChange: Q2
    }
  ), scope === "list" && /* @__PURE__ */ import_react10.default.createElement("label", null, "\u5F53\u524D\u5E02\u573A\u4EA4\u6613\u5BF9\uFF0C\u9017\u53F7\u5206\u9694", /* @__PURE__ */ import_react10.default.createElement("input", { value: custom, onChange: (e2) => C2(e2.target.value), placeholder: "SOLUSDT,BNBUSDT" })), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, Object.keys(periods).map((i) => /* @__PURE__ */ import_react10.default.createElement("button", { key: i, "aria-pressed": periodsList.includes(i), onClick: () => P3(toggle(periodsList, i)) }, i))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, Object.entries(types).map(([k2, name]) => /* @__PURE__ */ import_react10.default.createElement("button", { key: k2, "aria-pressed": kinds.includes(k2), onClick: () => K2(toggle(kinds, k2)) }, name))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      disabled: !plans.length || t.active,
      onClick: () => void ctx.run(async () => {
        if (policies) throw Error("\u8BF7\u5148\u4FDD\u5B58\u671F\u9650\u89C4\u5219");
        F2({ ...await api("market_history", { action: "preview", plans }), key });
      })
    },
    "\u9884\u4F30\u4E0B\u8F7D"
  ), /* @__PURE__ */ import_react10.default.createElement("button", { "aria-pressed": recheck, onClick: () => H2(!recheck) }, "\u590D\u6838\u5386\u53F2\u5F52\u6863")), preview?.key === key && preview && /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("b", null, preview.requests.length, " \u4E2A\u6570\u636E\u96C6"), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u9996\u6B21\u5168\u91CF\u7EA6\u4E0B\u8F7D ", bytes(preview.download), "\uFF0C\u5360\u7528\u7EA6 ", bytes(preview.bytes), "\u3002\u5B9E\u9645\u589E\u91CF\u4F9D\u8D56\u7F13\u5B58\u548C\u4E0A\u5E02\u65E5\u671F\u3002"), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "accent",
      disabled: t.active,
      onClick: () => void ctx.run(async () => {
        const merged = [
          ...new Map(
            [...cfg.plans, ...plans].map((x2) => [
              [
                x2.market,
                x2.symbol,
                x2.kind,
                ["fundingRate", "metrics"].includes(x2.kind) ? "" : x2.interval
              ].join(":"),
              x2
            ])
          ).values()
        ];
        await setting({ enabled: true, plans: merged });
        await t.run("market_history", { action: "sync", plans, recheck });
      })
    },
    "\u5F00\u59CB\u540C\u6B65\u5E76\u52A0\u5165\u6BCF\u65E5\u589E\u91CF"
  )), cfg.plans.length > 0 && /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u7BA1\u7406\u6BCF\u65E5\u540C\u6B65\u5217\u8868"), cfg.plans.map((x2, j2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "between", key: j2 }, /* @__PURE__ */ import_react10.default.createElement("small", null, x2.market, " \xB7 ", x2.symbol, " \xB7 ", types[x2.kind], " \xB7 ", x2.interval), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void ctx.run(() => setting({ plans: cfg.plans.filter((_2, i) => i !== j2) }))
    },
    "\u79FB\u9664"
  ))), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      disabled: t.active,
      onClick: () => void t.run("market_history", { action: "sync", plans: cfg.plans, recheck })
    },
    "\u540C\u6B65\u5168\u90E8"
  )), t.ui, t.result && /* @__PURE__ */ import_react10.default.createElement(import_react10.default.Fragment, null, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, "\u540C\u6B65\u5B8C\u6210\u3000\u5F85\u6838\u5B9E ", t.result.incomplete, " \u9879"), /* @__PURE__ */ import_react10.default.createElement(Raw, { label: "\u540C\u6B65\u660E\u7EC6", value: t.result.results })), /* @__PURE__ */ import_react10.default.createElement("b", null, "\u672C\u5730\u8986\u76D6 \xB7 ", r2.rows.length, " \u9879"), r2.rows.map((x2) => /* @__PURE__ */ import_react10.default.createElement("details", { key: x2.k }, /* @__PURE__ */ import_react10.default.createElement("summary", null, x2.symbol, " \xB7 ", x2.market === "um" ? "\u6C38\u7EED" : "\u73B0\u8D27", " \xB7 ", types[x2.kind], " ", x2.interval), /* @__PURE__ */ import_react10.default.createElement("small", null, stamp(x2.first), " \u2014 ", stamp(x2.last)), /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("span", null, x2.n, " \u6761 \xB7 ", bytes(x2.bytes)), /* @__PURE__ */ import_react10.default.createElement("b", null, x2.coverage == null ? "\u6309\u7ED3\u7B97\u4E8B\u4EF6" : fmt(x2.coverage, 2) + "%")), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row tags" }, /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => void ctx.run(
        async () => Z2({
          k: x2.k,
          rows: await api("market_history", {
            ...x2,
            action: "gaps",
            from: x2.first,
            to: x2.last + (periods[x2.interval] || 1) * 1e3
          })
        })
      )
    },
    "\u67E5\u7F3A\u53E3"
  ), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      disabled: t.active,
      onClick: () => void t.run("market_history", {
        action: "sync",
        plans: [x2],
        from: x2.first,
        to: Date.now(),
        recheck
      })
    },
    "\u8865\u9F50"
  ), /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => X3(x2.k) }, "\u6E05\u7406")), gaps?.k === x2.k && /* @__PURE__ */ import_react10.default.createElement("small", null, gaps?.rows.length ? gaps.rows.map((g2) => stamp(g2.from) + " \u81F3 " + stamp(g2.to)).join(" \xB7 ") : "\u6240\u9009\u533A\u95F4\u672A\u68C0\u6D4B\u5230\u7F3A\u53E3"), clean === x2.k && /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box" }, /* @__PURE__ */ import_react10.default.createElement("label", null, "\u53EA\u5220\u9664\u8BE5\u9879\u65E9\u4E8E\u4EE5\u4E0B\u65E5\u671F\u7684\u884C\u60C5", /* @__PURE__ */ import_react10.default.createElement(
    "input",
    {
      type: "date",
      max: date(Date.now() + day),
      value: until,
      onChange: (e2) => U2(e2.target.value)
    }
  )), /* @__PURE__ */ import_react10.default.createElement("small", null, "\u4FDD\u7559\u4EA4\u6613\u4E0E\u7B56\u7565\u62A5\u544A\u3002\u6BCF\u65E5\u540C\u6B65\u53EF\u80FD\u91CD\u65B0\u4E0B\u8F7D\u53D7\u4FDD\u62A4\u533A\u95F4\u3002"), /* @__PURE__ */ import_react10.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react10.default.createElement("button", { onClick: () => X3("") }, "\u53D6\u6D88"), /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      className: "neg",
      onClick: () => void ctx.run(async () => {
        await api("researchPurge", { ...x2, before: start(until) });
        X3("");
      })
    },
    "\u786E\u8BA4\u5220\u9664\u884C\u60C5"
  ))))));
}
function ResearchPanel(ctx) {
  const [tab, T2] = (0, import_react10.useState)(ctx.nav.tab || "score");
  const library = useData("strategy_library", { action: "list" }, 0, ctx.rev);
  const jobs = useData("researchTasks", {}, 3e3, ctx.rev);
  const lib = library.data, local = { ...ctx, nav: { ...ctx.nav, jobId: tab === ctx.nav.tab ? ctx.nav.jobId : void 0 } };
  return /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-panel" }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("b", null, "\u7B56\u7565\u7814\u7A76"), /* @__PURE__ */ import_react10.default.createElement("small", null, tab === "live" ? "Agentic \xB7 \u6C38\u7EED" : ctx.s + " \xB7 " + (ctx.m === "um" ? "\u6C38\u7EED" : "\u73B0\u8D27"))), /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-tabs" }, Object.keys(tabs).map((k2) => /* @__PURE__ */ import_react10.default.createElement("button", { key: k2, "aria-pressed": tab === k2, onClick: () => T2(k2) }, tabs[k2]))), jobs.data?.length > 0 && /* @__PURE__ */ import_react10.default.createElement("details", null, /* @__PURE__ */ import_react10.default.createElement("summary", null, "\u4EFB\u52A1\u8BB0\u5F55 \xB7 ", jobs.data.filter(jobRunning).length, " \u6B63\u5728\u5904\u7406"), jobs.data.map((j2) => /* @__PURE__ */ import_react10.default.createElement("div", { className: "rs-box", key: j2.id }, /* @__PURE__ */ import_react10.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react10.default.createElement("small", null, stamp(j2.created)), j2.op !== "capture" && /* @__PURE__ */ import_react10.default.createElement(
    "button",
    {
      onClick: () => ctx.go("\u7B56\u7565\u7814\u7A76", {
        tab: j2.op === "sync" ? "history" : j2.op,
        ...j2.nav,
        jobId: j2.id,
        navId: "task-" + ++taskNavigationId
      })
    },
    "\u67E5\u770B\u4EFB\u52A1"
  )), /* @__PURE__ */ import_react10.default.createElement(
    JobBar,
    {
      j: j2,
      action: (action) => void ctx.run(() => api("research_job", { id: j2.id, action }))
    }
  )))), /* @__PURE__ */ import_react10.default.createElement(Wait, { ready: lib, error: library.error }, lib && (tab === "smc" ? /* @__PURE__ */ import_react10.default.createElement(Smc, { ...local }) : tab === "score" ? /* @__PURE__ */ import_react10.default.createElement(Scores, { ...local, lib }) : tab === "library" ? /* @__PURE__ */ import_react10.default.createElement(Library, { ...local, lib }) : tab === "backtest" ? /* @__PURE__ */ import_react10.default.createElement(Backtest, { ...local, lib }) : tab === "live" ? /* @__PURE__ */ import_react10.default.createElement(Live, { ...local }) : /* @__PURE__ */ import_react10.default.createElement(DataCenter, { ...local }))));
}

// src/client/trading.tsx
var import_react12 = __toESM(require("react"), 1);

// src/client/ticket.tsx
var import_react11 = __toESM(require("react"), 1);
var primary = [
  "workingTimeInForce",
  "pendingAboveTimeInForce",
  "pendingBelowTimeInForce",
  "aboveTimeInForce",
  "belowTimeInForce",
  "symbol",
  "asset",
  "type",
  "amount",
  "side",
  "quantity",
  "quoteOrderQty",
  "price",
  "triggerPrice",
  "stopPrice",
  "workingType",
  "positionSide",
  "timeInForce",
  "closePosition",
  "reduceOnly",
  "interval",
  "orderId",
  "algoId",
  "startTime",
  "endTime",
  "limit",
  "abovePrice",
  "belowPrice",
  "aboveStopPrice",
  "belowStopPrice",
  "pendingAboveStopPrice",
  "pendingBelowStopPrice",
  "pendingBelowType",
  "pendingAbovePrice",
  "pendingBelowPrice"
];
var common = /^(spot|futures_coin|futures_usds)\.(newOrder|newAlgoOrder)$/;
function initial(ctx, t) {
  const p2 = t.inputSchema.properties ?? {};
  const a2 = p2.symbol ? { symbol: ctx.s } : {};
  if (!common.test(t.name)) return a2;
  const protect = ctx.nav.intent === "protect" && t.name.startsWith("futures_coin.") || t.name.endsWith(".newAlgoOrder");
  const side = ctx.nav.side === "LONG" ? "SELL" : "BUY";
  return {
    ...a2,
    side,
    type: protect ? "STOP_MARKET" : "LIMIT",
    ...protect ? {} : { timeInForce: "GTC" },
    ...p2.algoType ? { algoType: "CONDITIONAL" } : {}
  };
}
function Trigger({
  ctx,
  field,
  values,
  snap,
  change
}) {
  const [pct, P3] = (0, import_react11.useState)("");
  const entry = ctx.nav.entry;
  if (!(decimalInput(entry) && decimalInput(snap?.tick))) return null;
  const sign2 = (values.side === "SELL" ? 1 : -1) * (String(values.type).startsWith("TAKE") ? 1 : -1);
  return /* @__PURE__ */ import_react11.default.createElement("label", null, "\u8DDD\u79BB\u5165\u573A\u4EF7\u7684\u53D8\u52A8\uFF08%\uFF0C\u4E0D\u542B\u6760\u6746\uFF09", /* @__PURE__ */ import_react11.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react11.default.createElement("input", { inputMode: "decimal", placeholder: "\u4F8B\u5982 5", value: pct, onChange: (e2) => P3(e2.target.value) }), /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      type: "button",
      disabled: !decimalInput(pct),
      onClick: () => {
        const price = new Decimal(entry).times(new Decimal(pct).mul(sign2).div(100).plus(1)).div(snap.tick).round().mul(snap.tick);
        if (price.gt(0)) change(field, price.toFixed());
      }
    },
    "\u6362\u7B97\u89E6\u53D1\u4EF7"
  )));
}
function SchemaForm({
  ctx,
  tool,
  previous,
  done
}) {
  const name = tool.name;
  const venue = name.split(".")[0], spot = venue === "spot", pro = common.test(name), scheme = tool.inputSchema, props = scheme.properties ?? {};
  const [a2, A2] = (0, import_react11.useState)(() => previous?.args ?? initial(ctx, tool));
  const replacement = (0, import_react11.useRef)(previous?.id);
  const [ratio, P3] = (0, import_react11.useState)(0), [result, R2] = (0, import_react11.useState)(), [err, E2] = (0, import_react11.useState)(""), [loading, L2] = (0, import_react11.useState)(false);
  const [closing, C2] = (0, import_react11.useState)(
    !!(ctx.nav.intent === "reduce" || ctx.nav.intent === "protect" || name.endsWith(".newAlgoOrder") || previous && isExit(a2))
  );
  const [pair, S2] = (0, import_react11.useState)(a2.symbol);
  (0, import_react11.useEffect)(() => {
    const id = setTimeout(() => S2(a2.symbol), 350);
    return () => clearTimeout(id);
  }, [a2.symbol]);
  const blocked = !!tool.internal;
  const isCancel = isSingleCancel(name);
  const isOrder = isOrderTool(name);
  const isExplicitWrite = isCancel || isOrder || tool.annotations?.readOnlyHint === false || tool.annotations?.destructiveHint === true;
  const read = !!tool.readOnly && !isExplicitWrite;
  const dualAction = !blocked && !read && !isExplicitWrite;
  const active = pro && !blocked && !read && pair && pair === a2.symbol;
  const { data: raw, error } = useData(active ? "snapshot" : "", { venue, symbol: pair }, spot ? 3e4 : 12e3, ctx.rev);
  const snap = active && raw?.symbol === a2.symbol && raw.account === ctx.status.account ? raw : void 0;
  const hedge = snap?.hedge;
  const nativeSide = (side, close) => {
    if (spot) return { side };
    const dir = side === "BUY" ? close ? "SHORT" : "LONG" : close ? "LONG" : "SHORT";
    return close ? {
      ...exitParams(dir, !!hedge),
      ...hedge || truthy(a2.closePosition) ? { reduceOnly: void 0 } : {}
    } : { side, positionSide: hedge ? dir : "BOTH", reduceOnly: void 0, closePosition: void 0 };
  };
  (0, import_react11.useEffect)(() => {
    if (!spot && pro && hedge != null && !previous) A2((old) => ({ ...old, ...nativeSide(old.side, closing) }));
  }, [hedge, closing]);
  const change = (key, value) => {
    P3(0);
    E2("");
    A2((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "symbol" && value !== prev.symbol && pro) {
        for (const field2 of [
          "quantity",
          "price",
          "quoteOrderQty",
          "triggerPrice",
          "stopPrice",
          "activationPrice",
          "activatePrice",
          "closePosition",
          "icebergQty"
        ])
          delete next[field2];
        if (closing && !spot && hedge === false) next.reduceOnly = "true";
      }
      if (key === "type" && pro) {
        for (const k2 of [
          "stopPrice",
          "triggerPrice",
          "trailingDelta",
          "price",
          "timeInForce",
          "priceMatch",
          "closePosition",
          "activationPrice",
          "activatePrice",
          "callbackRate",
          "quoteOrderQty"
        ])
          delete next[k2];
        if (["LIMIT", "STOP", "TAKE_PROFIT_LIMIT", "STOP_LOSS_LIMIT"].includes(value) || value === "TAKE_PROFIT" && !spot)
          next.timeInForce = "GTC";
        if (!spot && closing && hedge === false) next.reduceOnly = "true";
      }
      if (key === "quantity" && value != null) delete next.quoteOrderQty;
      if (key === "quoteOrderQty" && value != null) delete next.quantity;
      if (key === "closePosition" && pro) {
        if (truthy(value)) {
          delete next.quantity;
          delete next.reduceOnly;
        } else if (closing && hedge === false) next.reduceOnly = "true";
      }
      return next;
    });
  };
  const { busy, send, panel } = useSubmit((d2) => done(d2.id));
  const field = (k2) => {
    let schema = props[k2];
    if (!schema) return null;
    if (k2 === "type" && venue === "futures_usds" && Array.isArray(schema.enum))
      schema = {
        ...schema,
        enum: schema.enum.filter(
          (type) => name.endsWith(".newAlgoOrder") ? /STOP|TAKE_PROFIT/.test(type) : !/STOP|TAKE_PROFIT/.test(type)
        )
      };
    if (k2 === "closePosition" && !schema.enum) schema = { ...schema, enum: ["true", "false"] };
    return /* @__PURE__ */ import_react11.default.createElement(
      Field,
      {
        key: k2,
        field: k2,
        schema,
        value: a2[k2],
        required: scheme.required?.includes(k2),
        update: (v2) => change(k2, v2)
      }
    );
  };
  const trigger = props.triggerPrice ? "triggerPrice" : "stopPrice";
  const condition = /STOP|TAKE_PROFIT/.test(a2.type ?? "") && a2.type !== "TRAILING_STOP_MARKET";
  const price = ["LIMIT", "LIMIT_MAKER", "STOP", "TAKE_PROFIT_LIMIT", "STOP_LOSS_LIMIT"].includes(a2.type) || a2.type === "TAKE_PROFIT" && !spot;
  const skip = pro ? [
    "symbol",
    "side",
    "type",
    "timeInForce",
    "price",
    "quantity",
    "quoteOrderQty",
    "triggerPrice",
    "stopPrice",
    "closePosition",
    "reduceOnly",
    "positionSide",
    "algoType"
  ] : [];
  const closeAll = truthy(a2.closePosition);
  const basis = snap && a2.side && PositionSizer.basis(snap, a2, closing);
  const setRatio = (n) => {
    if (!basis) return;
    const size2 = PositionSizer.size(basis, n);
    change(
      spot && a2.side === "BUY" && a2.type === "MARKET" ? "quoteOrderQty" : "quantity",
      n ? size2.quantity : void 0
    );
    P3(n);
  };
  const valid = !JSON.stringify(a2).includes('"__invalidJSON"');
  const requestQuery = async () => {
    if (blocked || !valid || busy || loading) return;
    E2("");
    L2(true);
    R2(void 0);
    try {
      R2(await api("readTool", { name, args: a2 }));
    } catch (e2) {
      E2(msg(e2));
    } finally {
      L2(false);
    }
  };
  const requestWrite = async () => {
    if (blocked || !valid || busy || loading) return;
    E2("");
    await send(async () => {
      const draft = await api("draft", {
        name,
        args: ratio && ["LIMIT", "MARKET"].includes(a2.type) && name.endsWith(".newOrder") ? { ...a2, quantity: void 0, quoteOrderQty: void 0 } : a2,
        sizing: ratio && ["LIMIT", "MARKET"].includes(a2.type) && name.endsWith(".newOrder") ? {
          unit: "percent",
          value: String(ratio),
          leverage: snap?.leverage,
          marginType: snap?.marginType
        } : void 0,
        config: !spot && pro && snap ? { leverage: snap.leverage, marginType: snap.marginType } : void 0,
        account: ctx.status.account,
        replace: replacement.current
      });
      replacement.current = draft.id;
      return { ...draft, extra: ctx.status.extra };
    });
  };
  const text = read ? "\u67E5\u8BE2" : isCancel ? "\u64A4\u9500\u6B64\u5355" : isOrder ? pro ? (spot ? "" : closing ? "\u5E73\u4ED3 \xB7 " : "\u5F00\u4ED3 \xB7 ") + (enums[a2.side] || "\u63D0\u4EA4") + " " + a2.symbol : "\u63D0\u4EA4\u8BA2\u5355" : "\u751F\u6210\u786E\u8BA4\u63D0\u4EA4";
  return /* @__PURE__ */ import_react11.default.createElement("div", { className: "bnStack" }, /* @__PURE__ */ import_react11.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react11.default.createElement("b", null, caption(name)), /* @__PURE__ */ import_react11.default.createElement("small", null, name)), blocked && /* @__PURE__ */ import_react11.default.createElement(Definition, { tool, ctx }), !blocked && /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, pro && /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, field("symbol"), snap && /* @__PURE__ */ import_react11.default.createElement("div", { className: "bnTape" }, ["bid", "ask"].map((key) => /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      className: key === "bid" ? "bnGreen" : "bnRed",
      key,
      disabled: !price,
      onClick: () => change("price", snap[key])
    },
    /* @__PURE__ */ import_react11.default.createElement("small", null, key === "bid" ? "\u4E70\u4E00" : "\u5356\u4E00"),
    /* @__PURE__ */ import_react11.default.createElement("b", null, fmt(snap[key]))
  ))), error && /* @__PURE__ */ import_react11.default.createElement("small", { role: "alert" }, error, "\u3002\u53EF\u624B\u586B\uFF0C\u63D0\u4EA4\u524D\u91CD\u65B0\u6821\u9A8C\u3002"), !spot && /* @__PURE__ */ import_react11.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react11.default.createElement(
    Options,
    {
      items: { open: "\u5F00\u4ED3", close: "\u5E73\u4ED3" },
      value: closing ? "close" : "open",
      onChange: (v2) => {
        C2(v2 === "close");
        P3(0);
        A2({ ...a2, ...nativeSide(a2.side, v2 === "close"), quantity: void 0 });
      }
    }
  ), /* @__PURE__ */ import_react11.default.createElement("small", null, hedge == null ? "\u672A\u8BFB\u5230\u6301\u4ED3\u6A21\u5F0F\uFF08\u6309\u5F53\u524D\u53C2\u6570\u76F4\u53D1\uFF09" : hedge ? "\u53CC\u5411\u6301\u4ED3" : "\u5355\u5411\u6301\u4ED3")), /* @__PURE__ */ import_react11.default.createElement("div", { className: "two" }, ["BUY", "SELL"].map((side) => /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      key: side,
      className: "bnSide " + (side === "BUY" ? "bnGreen" : "bnRed"),
      "aria-pressed": side === a2.side,
      onClick: () => {
        P3(0);
        A2({ ...a2, ...nativeSide(side, closing), quantity: void 0, quoteOrderQty: void 0 });
      }
    },
    spot ? enums[side] : closing ? side === "BUY" ? "\u4E70\u5165\u5E73\u7A7A" : "\u5356\u51FA\u5E73\u591A" : side === "BUY" ? "\u4E70\u5165\u5F00\u591A" : "\u5356\u51FA\u5F00\u7A7A"
  ))), snap && (spot ? /* @__PURE__ */ import_react11.default.createElement(
    KV,
    {
      values: {
        [snap.base + " \u53EF\u7528"]: fmt(snap.freeBase),
        [snap.quote + " \u53EF\u7528"]: fmt(snap.freeQuote)
      }
    }
  ) : /* @__PURE__ */ import_react11.default.createElement(
    KV,
    {
      values: closing ? {
        ["\u53EF\u5E73\u591A \xB7 " + snap.unit]: snap.closable.LONG,
        ["\u53EF\u5E73\u7A7A \xB7 " + snap.unit]: snap.closable.SHORT
      } : {
        ["\u53EF\u5F00\u591A \xB7 " + snap.unit]: snap.maxOpen.LONG,
        ["\u53EF\u5F00\u7A7A \xB7 " + snap.unit]: snap.maxOpen.SHORT
      }
    }
  )), field("type"), venue === "futures_usds" && name.endsWith(".newOrder") && condition && /* @__PURE__ */ import_react11.default.createElement("p", { className: "warn" }, "U \u672C\u4F4D\u6761\u4EF6\u5355\u8BF7\u5207\u6362\u5230\u300C\u6B62\u76C8\u6B62\u635F\u300D\u539F\u751F\u5DE5\u5177\u3002"), condition && /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, field(trigger), /* @__PURE__ */ import_react11.default.createElement(Trigger, { ctx, values: a2, snap, field: trigger, change }), !spot && closing && ["STOP_MARKET", "TAKE_PROFIT_MARKET"].includes(a2.type) && field("closePosition")), price && /* @__PURE__ */ import_react11.default.createElement("div", { className: "two" }, field("price"), a2.type !== "LIMIT_MAKER" && field("timeInForce")), !closeAll ? /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, field("quantity"), spot && a2.type === "MARKET" && field("quoteOrderQty"), /* @__PURE__ */ import_react11.default.createElement(Ratio, { value: ratio, disabled: !basis || !+basis.available, change: setRatio }), /* @__PURE__ */ import_react11.default.createElement("small", null, basis ? (ratio ? ratio + "% \xB7 " : "") + basis.source + " " + fmt(basis.available) + " " + basis.unit : "\u6CA1\u6709\u53EF\u9760\u7684\u6BD4\u4F8B\u57FA\u6570\uFF0C\u8BF7\u624B\u52A8\u586B\u5199\u6570\u91CF\u3002"), decimalInput(a2.price) && decimalInput(a2.quantity) && venue !== "futures_coin" && /* @__PURE__ */ import_react11.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react11.default.createElement("small", null, "\u9884\u8BA1\u540D\u4E49\u91D1\u989D"), /* @__PURE__ */ import_react11.default.createElement("b", null, fmt(new Decimal(a2.price).mul(a2.quantity).toFixed()), " ", snap?.quote))) : /* @__PURE__ */ import_react11.default.createElement("p", { className: "warn" }, "\u89E6\u53D1\u65F6\u5C06\u5E73\u6389\u8BE5\u65B9\u5411\u5F53\u65F6\u7684\u5168\u90E8\u4ED3\u4F4D\uFF0C\u5305\u62EC\u540E\u7EED\u65B0\u589E\u90E8\u5206\u3002"), !spot && /* @__PURE__ */ import_react11.default.createElement("small", null, "positionSide ", a2.positionSide || "\u2014", " \xB7 reduceOnly ", a2.reduceOnly ?? "\u672A\u53D1\u9001", " ", a2.algoType || "")), /* @__PURE__ */ import_react11.default.createElement(
    Fields,
    {
      schema: scheme,
      values: a2,
      change,
      skip,
      primary: pro ? ["workingType", "activationPrice", "activatePrice", "callbackRate"].filter(
        (k2) => condition ? k2 === "workingType" : a2.type === "TRAILING_STOP_MARKET"
      ) : primary
    }
  ), name.includes("orderList") && /* @__PURE__ */ import_react11.default.createElement("p", null, "\u539F\u751F\u7EC4\u5408\u8BA2\u5355\u7531\u4EA4\u6613\u6240\u7BA1\u7406\u3002\u8BF7\u9010\u9879\u6838\u5BF9\u4E3B\u5355\u548C\u5F85\u751F\u6548\u8BA2\u5355\uFF0C\u4E3B\u5355\u90E8\u5206\u6210\u4EA4\u4E0D\u4EE3\u8868\u4FDD\u62A4\u5355\u5DF2\u751F\u6548\u3002"), snap && /* @__PURE__ */ import_react11.default.createElement("small", null, "\u8D26\u6237\u66F4\u65B0\u4E8E ", new Date(snap.ts).toLocaleTimeString()), !spot && !closing && !hedge && snap?.held?.[a2.side === "SELL" ? "LONG" : "SHORT"] && /* @__PURE__ */ import_react11.default.createElement("div", { className: "warn" }, "\u53CD\u5411\u59D4\u6258\u6210\u4EA4\u53EF\u80FD\u51CF\u4ED3\u3001\u5E73\u4ED3\u6216\u53CD\u5411\u5F00\u4ED3\u3002"), dualAction ? /* @__PURE__ */ import_react11.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react11.default.createElement("button", { disabled: !valid || busy || loading, onClick: requestQuery }, loading ? "\u67E5\u8BE2\u4E2D\u2026" : "\u76F4\u63A5\u67E5\u8BE2"), /* @__PURE__ */ import_react11.default.createElement("button", { className: "accent", disabled: !valid || busy || loading, onClick: requestWrite }, "\u751F\u6210\u786E\u8BA4\u63D0\u4EA4")) : /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      className: "accent bnSubmit " + (pro && a2.side === "SELL" ? "sell" : ""),
      disabled: !valid || busy || loading,
      onClick: read ? requestQuery : requestWrite
    },
    loading ? "\u67E5\u8BE2\u4E2D\u2026" : text
  ), !read && /* @__PURE__ */ import_react11.default.createElement("small", null, isCancel ? "\u5355\u51FB\u64A4\u9500\u8BE5\u7B14\u59D4\u6258" : isOrder ? "\u9700\u672C\u4EBA\u70B9\u51FB\u63D0\u4EA4\u540E\u53D1\u9001\u771F\u5B9E\u59D4\u6258\u3002" : "\u63D0\u4EA4\u524D\u5C06\u5728\u63D2\u4EF6\u5185\u590D\u6838\u3002"), err && /* @__PURE__ */ import_react11.default.createElement("p", { role: "alert", className: "warn" }, err), panel, /* @__PURE__ */ import_react11.default.createElement("details", null, /* @__PURE__ */ import_react11.default.createElement("summary", null, "\u5F85\u53D1\u9001\u539F\u751F\u53C2\u6570"), /* @__PURE__ */ import_react11.default.createElement("pre", null, JSON.stringify(a2, null, 2))), /* @__PURE__ */ import_react11.default.createElement(Definition, { tool, ctx }), result !== void 0 && /* @__PURE__ */ import_react11.default.createElement("details", { open: true }, /* @__PURE__ */ import_react11.default.createElement("summary", null, "\u539F\u751F\u67E5\u8BE2\u7ED3\u679C"), name.endsWith("DownloadLinkById") && typeof result?.url === "string" && /^https:\/\//i.test(result.url) && /* @__PURE__ */ import_react11.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react11.default.createElement("a", { href: result.url, target: "_blank", rel: "noreferrer" }, "\u4E0B\u8F7D\u62A5\u8868"), /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      onClick: () => ctx.run(() => navigator.clipboard.writeText(result.url), "\u94FE\u63A5\u5DF2\u590D\u5236")
    },
    "\u590D\u5236\u94FE\u63A5"
  )), /* @__PURE__ */ import_react11.default.createElement("pre", null, JSON.stringify(result, null, 2)))));
}
function Trade(ctx) {
  const { status, nav, m: m2, go } = ctx;
  const v2 = venueFor(m2), protect = nav.intent === "protect";
  const [name, N2] = (0, import_react11.useState)(
    nav.name || (v2 === "futures_usds" && protect ? v2 + ".newAlgoOrder" : v2 + ".newOrder")
  );
  const [advanced, A2] = (0, import_react11.useState)(false);
  const [directory, B2] = (0, import_react11.useState)(!!nav.directory);
  const [id, I2] = (0, import_react11.useState)(nav.id || "");
  const [edit, E2] = (0, import_react11.useState)(!!nav.edit);
  const prev = useData(id && edit ? "getDraft" : "", { id }, 0);
  const target = edit && id ? prev.data?.name : name;
  const { data: t, error } = useData(
    status.connected && target && !directory ? "schema" : "",
    { name: target },
    0,
    status.revision
  );
  const pick = (next) => {
    A2(false);
    if (protect) {
      go("\u4EA4\u6613", { name: next });
      return;
    }
    const prefix = next.split(".")[0];
    if (Object.hasOwn(venues, prefix) && prefix !== v2) {
      ctx.go("\u4EA4\u6613", {
        market: prefix === "spot" ? "spot" : prefix === "futures_coin" ? "cm" : "um",
        name: next
      });
      return;
    }
    I2("");
    E2(false);
    B2(false);
    N2(next);
  };
  if (!status.connected) {
    if (!status.version || id || directory || protect || nav.name || nav.intent) return /* @__PURE__ */ import_react11.default.createElement(Login, { ...ctx });
    return /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, /* @__PURE__ */ import_react11.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react11.default.createElement("small", null, "\u516C\u5F00\u884C\u60C5\u8BD5\u7B97 \xB7 \u672A\u8FDE\u63A5\u8D26\u6237"), /* @__PURE__ */ import_react11.default.createElement("button", { className: "sub", onClick: () => go("\u8BBE\u7F6E") }, "\u8FDE\u63A5\u8D26\u6237")), /* @__PURE__ */ import_react11.default.createElement(MobileTicket, { ctx, tool: { name: "public" }, done: () => {
    }, pick: () => {
    } }));
  }
  const choices = {
    [v2 + ".newOrder"]: "\u666E\u901A\u4E0B\u5355",
    ...v2 === "spot" ? {
      "spot.orderListOco": "OCO",
      "spot.orderListOtoco": "OTOCO",
      "spot.orderTest": "\u6D4B\u8BD5\u5355",
      "spot.sorOrderTest": "SOR \u6D4B\u8BD5\u5355"
    } : v2 === "futures_usds" ? { "futures_usds.newAlgoOrder": "\u6B62\u76C8\u6B62\u635F", "futures_usds.testOrder": "\u6D4B\u8BD5\u5355" } : {}
  };
  const simple = !advanced && !protect && !id && !directory && [v2 + ".newOrder", ...testTools].includes(name);
  if (simple)
    return /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, (!t || t.internal) && /* @__PURE__ */ import_react11.default.createElement("small", null, error || (t ? "\u5F53\u524D\u6388\u6743\u672A\u63D0\u4F9B\u8BE5\u4EA4\u6613\u5DE5\u5177\u3002" : "\u6B63\u5728\u540C\u6B65\u4E0B\u5355\u5DE5\u5177\u2026")), /* @__PURE__ */ import_react11.default.createElement(
      MobileTicket,
      {
        key: name,
        ctx,
        tool: t && !t.internal ? t : { name, preview: true },
        done: I2,
        pick
      }
    ), /* @__PURE__ */ import_react11.default.createElement("details", { className: "advanced21" }, /* @__PURE__ */ import_react11.default.createElement("summary", null, "\u9AD8\u7EA7 \xB7 \u539F\u751F\u5DE5\u5177\u4E0E\u6D4B\u8BD5\u5355"), /* @__PURE__ */ import_react11.default.createElement(Options, { items: choices, value: name, onChange: pick }), /* @__PURE__ */ import_react11.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react11.default.createElement("button", { onClick: () => B2(true) }, "\u539F\u751F\u5DE5\u5177 \xB7 ", status.count), /* @__PURE__ */ import_react11.default.createElement("button", { onClick: () => A2(true) }, "\u5B8C\u6574\u53C2\u6570"))), /* @__PURE__ */ import_react11.default.createElement(Account, { ...ctx, inline: true }));
  return /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, /* @__PURE__ */ import_react11.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react11.default.createElement("b", null, directory ? "\u5DE5\u5177\u76EE\u5F55" : venues[v2] + "\u4EA4\u6613"), /* @__PURE__ */ import_react11.default.createElement(
    "button",
    {
      className: "sub",
      onClick: () => {
        B2(!directory);
        I2("");
        E2(false);
      }
    },
    directory ? "\u8FD4\u56DE\u4EA4\u6613" : "\u539F\u751F\u5DE5\u5177 \xB7 " + status.count
  )), directory ? /* @__PURE__ */ import_react11.default.createElement(Directory, { ctx, pick }) : /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, !edit && /* @__PURE__ */ import_react11.default.createElement(Options, { items: choices, value: name, onChange: pick }), id && !edit ? /* @__PURE__ */ import_react11.default.createElement(import_react11.default.Fragment, null, /* @__PURE__ */ import_react11.default.createElement(OrderCard, { id, edit: () => E2(true) }), /* @__PURE__ */ import_react11.default.createElement("button", { onClick: () => pick(name) }, "\u65B0\u5EFA\u64CD\u4F5C")) : /* @__PURE__ */ import_react11.default.createElement(Wait, { ready: t, error: prev.error || error }, t && /* @__PURE__ */ import_react11.default.createElement(
    SchemaForm,
    {
      key: [target, id, nav.intent].join("/"),
      ctx,
      tool: t,
      previous: prev.data,
      done: (id2) => {
        I2(id2);
        E2(false);
      }
    }
  ))));
}

// src/client/trading.tsx
function Unlock({ create, run }) {
  const [password, setPassword] = (0, import_react12.useState)("");
  const [repeat, setRepeat] = (0, import_react12.useState)("");
  const [busy, setBusy] = (0, import_react12.useState)(false);
  const mismatch = create && repeat !== password;
  const disabled = busy || !password.trim() || create && ([...password.trim()].length < 6 || mismatch);
  const submit = async (e2) => {
    e2.preventDefault();
    if (disabled) return;
    setBusy(true);
    setPassword("");
    setRepeat("");
    try {
      await run(() => api("unlockVault", { password, create }));
    } finally {
      setBusy(false);
    }
  };
  return /* @__PURE__ */ import_react12.default.createElement("form", { className: "card vault22", autoComplete: "off", onSubmit: submit }, /* @__PURE__ */ import_react12.default.createElement("b", null, create ? "\u8BBE\u7F6E\u672C\u5730\u89E3\u9501\u53E3\u4EE4" : "\u89E3\u9501\u672C\u5730\u51ED\u636E"), /* @__PURE__ */ import_react12.default.createElement("small", null, create ? "\u53E3\u4EE4\u7528\u4E8E\u52A0\u5BC6\u8FD9\u53F0\u8BBE\u5907\u4E0A\u7684\u5E01\u5B89\u6388\u6743\u548C\u53EF\u9009\u516C\u544A\u51ED\u636E\u3002\u8BF7\u59A5\u5584\u4FDD\u5B58\uFF0C\u5FD8\u8BB0\u53E3\u4EE4\u5C06\u65E0\u6CD5\u89E3\u5BC6\u3002\u65E7\u7248\u94A5\u5319\u4E32\u5185\u5BB9\u4E0D\u4F1A\u8BFB\u53D6\u6216\u8FC1\u79FB\uFF0C\u8BBE\u7F6E\u540E\u8BF7\u91CD\u65B0\u6388\u6743\u3002" : "\u89E3\u9501\u540E\u81EA\u52A8\u5C1D\u8BD5\u6062\u590D\u5DF2\u4FDD\u5B58\u7684\u6388\u6743\u3002\u672C\u6B21\u8FD0\u884C\u53EA\u9700\u89E3\u9501\u4E00\u6B21\u3002"), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u89E3\u9501\u53E3\u4EE4", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      type: "password",
      autoComplete: "off",
      placeholder: create ? "\u81F3\u5C11 6 \u4F4D\uFF0C\u8BF7\u4F7F\u7528\u72EC\u7ACB\u957F\u53E3\u4EE4" : "\u8F93\u5165\u672C\u5730\u53E3\u4EE4",
      maxLength: 512,
      value: password,
      onChange: (e2) => setPassword(e2.target.value)
    }
  )), create && /* @__PURE__ */ import_react12.default.createElement("label", null, "\u518D\u6B21\u8F93\u5165\u53E3\u4EE4", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      type: "password",
      autoComplete: "off",
      maxLength: 512,
      value: repeat,
      onChange: (e2) => setRepeat(e2.target.value)
    }
  )), mismatch && repeat && /* @__PURE__ */ import_react12.default.createElement("small", { className: "neg" }, "\u4E24\u6B21\u8F93\u5165\u7684\u53E3\u4EE4\u4E0D\u4E00\u81F4"), /* @__PURE__ */ import_react12.default.createElement("button", { className: "accent", type: "submit", disabled }, busy ? "\u6B63\u5728\u89E3\u9501\u2026" : create ? "\u521B\u5EFA\u5E76\u89E3\u9501" : "\u89E3\u9501\u5E76\u6062\u590D\u6388\u6743"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u53E3\u4EE4\u4EC5\u5728\u672C\u673A\u8F93\u5165\u3002\u67E5\u770B\u516C\u5F00\u884C\u60C5\u548C\u8BD5\u7B97\u4FDD\u8BC1\u91D1\u65E0\u9700\u89E3\u9501\u3002"));
}
function ResultSettings({ limit, run, bytes: bytes2 }) {
  const [limited, setLimited] = (0, import_react12.useState)(!!limit);
  const [size2, setSize] = (0, import_react12.useState)(String(limit || 64e3));
  const value = limited ? Number(size2) : 0;
  const invalid = limited && (!Number.isSafeInteger(value) || value < 256);
  return /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "\u6A21\u578B\u5DE5\u5177\u8FD4\u56DE"), /* @__PURE__ */ import_react12.default.createElement(
    Options,
    {
      items: { all: "\u4E0D\u9650\u5236", pages: "\u81EA\u5B9A\u4E49\u6BCF\u9875\u5B57\u7B26\u6570" },
      value: limited ? "pages" : "all",
      onChange: (mode) => setLimited(mode === "pages")
    }
  ), limited && /* @__PURE__ */ import_react12.default.createElement("label", null, "\u6BCF\u9875\u5B57\u7B26\u6570", /* @__PURE__ */ import_react12.default.createElement("input", { type: "number", min: 256, step: 1, value: size2, onChange: (e2) => setSize(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("small", null, invalid ? "\u8BF7\u586B\u5199\u4E0D\u5C11\u4E8E 256 \u7684\u6574\u6570\u3002" : limited ? "\u8D85\u8FC7\u4E0A\u9650\u65F6\u81EA\u52A8\u5206\u9875\uFF0C\u7ED3\u679C\u4FDD\u7559\u5728\u672C\u673A\uFF0C\u76F4\u5230\u624B\u52A8\u6E05\u9664\u3002" : "\u5B8C\u6574\u8FD4\u56DE\u672C\u6B21\u67E5\u8BE2\u7ED3\u679C\u3002\u8D85\u5927\u7ED3\u679C\u53EF\u80FD\u8D85\u8FC7\u6A21\u578B\u4E0A\u4E0B\u6587\u6216\u88AB DSH \u538B\u7F29\u3002"), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      disabled: invalid || limit === value,
      onClick: () => run(() => api("resultLimit", { value }), "\u5DF2\u4FDD\u5B58\u6A21\u578B\u5DE5\u5177\u8FD4\u56DE\u8BBE\u7F6E")
    },
    "\u4FDD\u5B58\u8FD4\u56DE\u8BBE\u7F6E"
  ), /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5206\u9875\u7F13\u5B58 \xB7", " ", bytes2 >= 1048576 ? (bytes2 / 1048576).toFixed(2) + " MiB" : bytes2 >= 1024 ? (bytes2 / 1024).toFixed(1) + " KiB" : bytes2 + " B"), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      disabled: !bytes2,
      onClick: () => run(() => api("clearPages"), "\u5206\u9875\u7F13\u5B58\u5DF2\u6E05\u9664")
    },
    "\u6E05\u9664\u7F13\u5B58"
  )), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u53EA\u6E05\u9664\u5DE5\u5177\u5206\u9875\u7ED3\u679C\uFF0C\u4E0D\u5F71\u54CD\u4EA4\u6613\u8BB0\u5F55\u3001\u5386\u53F2\u8BA2\u5355\u6216\u8D26\u6237\u914D\u7F6E\u3002"));
}
function OAuthClientSettings({
  config: config2,
  active,
  run
}) {
  const [metadataUrl, setMetadataUrl] = (0, import_react12.useState)(config2?.metadataUrl || "");
  const [callbackUrl, setCallbackUrl] = (0, import_react12.useState)(config2?.callbackUrl || "");
  (0, import_react12.useEffect)(() => {
    setMetadataUrl(config2?.metadataUrl || "");
    setCallbackUrl(config2?.callbackUrl || "");
  }, [config2?.metadataUrl, config2?.callbackUrl]);
  const trimmedMeta = metadataUrl.trim();
  const trimmedCb = callbackUrl.trim();
  const unchanged = trimmedMeta === (config2?.metadataUrl || "") && trimmedCb === (config2?.callbackUrl || "");
  return /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "OAuth \u5BA2\u6237\u7AEF\u6807\u8BC6"), /* @__PURE__ */ import_react12.default.createElement("small", null, config2?.custom ? "\u81EA\u5B9A\u4E49\u914D\u7F6E" : "\u5185\u7F6E\u6D4B\u8BD5\u914D\u7F6E")), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5185\u7F6E\u9ED8\u8BA4\u6807\u8BC6\u4EC5\u7528\u4E8E\u672C\u5730 MCP \u534F\u8BAE\u517C\u5BB9\u6027\u8054\u8C03\u6D4B\u8BD5\uFF0C\u672A\u83B7\u4EA4\u6613\u6240\u72EC\u7ACB\u6388\u6743\u4E14\u968F\u65F6\u53EF\u80FD\u53D7\u9650\uFF1B\u65E5\u5E38\u81EA\u7528\u8BF7\u66FF\u6362\u4E3A\u81EA\u6709\u5BA2\u6237\u7AEF\u5143\u6570\u636E HTTPS \u5730\u5740\u3002\u4FEE\u6539\u524D\u9700\u5148\u65AD\u5F00\u5F53\u524D\u6388\u6743\u6216\u53D6\u6D88\u8FDB\u884C\u4E2D\u7684\u767B\u5F55\u3002"), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5BA2\u6237\u7AEF\u5143\u6570\u636E URL\uFF08HTTPS\uFF09", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      type: "url",
      autoComplete: "off",
      disabled: active,
      placeholder: "https://example.com/oauth/client.json\uFF08\u7559\u7A7A\u4F7F\u7528\u5185\u7F6E\u6D4B\u8BD5\u9ED8\u8BA4\uFF09",
      value: metadataUrl,
      onChange: (e2) => setMetadataUrl(e2.target.value)
    }
  )), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u672C\u5730\u56DE\u73AF\u56DE\u8C03\u5730\u5740\uFF08\u53EF\u9009\uFF09", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      type: "text",
      autoComplete: "off",
      disabled: active,
      placeholder: "\u9ED8\u8BA4 http://127.0.0.1/callback\uFF08\u81EA\u52A8\u7A7A\u95F2\u7AEF\u53E3\uFF09",
      value: callbackUrl,
      onChange: (e2) => setCallbackUrl(e2.target.value)
    }
  )), active && /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5F53\u524D\u5DF2\u8FDE\u63A5\u6216\u6B63\u5728\u767B\u5F55\uFF0C\u5982\u9700\u4FEE\u6539\u5BA2\u6237\u7AEF\u6807\u8BC6\u8BF7\u5148\u65AD\u5F00\u6216\u53D6\u6D88\u767B\u5F55\u3002"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      disabled: active || unchanged,
      onClick: () => run(
        () => api("saveOauthConfig", { metadataUrl: trimmedMeta, callbackUrl: trimmedCb }),
        trimmedMeta || trimmedCb ? "\u5DF2\u4FDD\u5B58\u81EA\u5B9A\u4E49 OAuth \u5BA2\u6237\u7AEF\u914D\u7F6E" : "\u5DF2\u6062\u590D\u5185\u7F6E\u6D4B\u8BD5\u914D\u7F6E"
      )
    },
    "\u4FDD\u5B58\u5BA2\u6237\u7AEF\u914D\u7F6E"
  ), config2?.custom && /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      disabled: active,
      onClick: () => run(async () => {
        await api("saveOauthConfig", { metadataUrl: "", callbackUrl: "" });
        setMetadataUrl("");
        setCallbackUrl("");
      }, "\u5DF2\u6062\u590D\u5185\u7F6E\u6D4B\u8BD5\u914D\u7F6E")
    },
    "\u6062\u590D\u9ED8\u8BA4\u6D4B\u8BD5\u914D\u7F6E"
  )));
}
function QuantAuthSettings({
  status,
  run,
  go
}) {
  const q2 = status.quant ?? {
    mode: "manual",
    boundLiveUid: "",
    paused: false,
    symbolWhitelist: ["BTCUSDT", "ETHUSDT"],
    maxLeverage: 5,
    maxRiskPerTradeUsdt: 25,
    maxSymbolExposureUsdt: 500,
    maxTotalExposureUsdt: 1e3,
    maxDailyLossUsdt: 60,
    maxDailyWakeups: 0,
    aiDecisionTimeoutSec: 60,
    workspacePath: ""
  };
  const paper = status.quantSummary?.paperAccount;
  const [modeBlock, setModeBlock] = (0, import_react12.useState)(null);
  const [whitelist, setWhitelist] = (0, import_react12.useState)((q2.symbolWhitelist || []).join(", "));
  const [maxLev, setMaxLev] = (0, import_react12.useState)(String(q2.maxLeverage ?? 5));
  const [maxRisk, setMaxRisk] = (0, import_react12.useState)(String(q2.maxRiskPerTradeUsdt ?? 25));
  const [maxSymExp, setMaxSymExp] = (0, import_react12.useState)(String(q2.maxSymbolExposureUsdt ?? 500));
  const [maxTotExp, setMaxTotExp] = (0, import_react12.useState)(String(q2.maxTotalExposureUsdt ?? 1e3));
  const [maxDailyLoss, setMaxDailyLoss] = (0, import_react12.useState)(String(q2.maxDailyLossUsdt ?? 60));
  const [maxWake, setMaxWake] = (0, import_react12.useState)(String(q2.maxDailyWakeups ?? 0));
  const [aiTimeoutSec, setAiTimeoutSec] = (0, import_react12.useState)(String(q2.aiDecisionTimeoutSec ?? 60));
  const [wsPath, setWsPath] = (0, import_react12.useState)(String(q2.workspacePath ?? ""));
  const [paperInitUsdt, setPaperInitUsdt] = (0, import_react12.useState)("40");
  (0, import_react12.useEffect)(() => {
    if (!status.quant) return;
    setWhitelist((status.quant.symbolWhitelist || []).join(", "));
    setMaxLev(String(status.quant.maxLeverage ?? 5));
    setMaxRisk(String(status.quant.maxRiskPerTradeUsdt ?? 25));
    setMaxSymExp(String(status.quant.maxSymbolExposureUsdt ?? 500));
    setMaxTotExp(String(status.quant.maxTotalExposureUsdt ?? 1e3));
    setMaxDailyLoss(String(status.quant.maxDailyLossUsdt ?? 60));
    setMaxWake(String(status.quant.maxDailyWakeups ?? 0));
    setAiTimeoutSec(String(status.quant.aiDecisionTimeoutSec ?? 60));
    setWsPath(String(status.quant.workspacePath ?? ""));
  }, [
    status.quant?.mode,
    status.quant?.maxLeverage,
    status.quant?.maxRiskPerTradeUsdt,
    status.quant?.maxTotalExposureUsdt,
    status.quant?.maxDailyLossUsdt,
    status.quant?.maxDailyWakeups,
    status.quant?.aiDecisionTimeoutSec,
    status.quant?.workspacePath
  ]);
  const switchMode = (mode) => run(async () => {
    const res = await api("quantConfig", { mode });
    if (res?.blockedByActivePlans) {
      setModeBlock({ env: res.env, counts: res.counts });
      return;
    }
    setModeBlock(null);
  });
  return /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "\u4EA4\u6613\u6388\u6743\u6A21\u5F0F"), /* @__PURE__ */ import_react12.default.createElement("small", null, q2.mode === "live" ? `AI \u5B9E\u76D8 UM \xB7 UID ${q2.boundLiveUid || "\u672A\u7ED1\u5B9A"}` : q2.mode === "paper" ? "AI \u6A21\u62DF\u76D8" : "\u624B\u52A8\u786E\u8BA4")), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement("button", { className: q2.mode === "manual" ? "accent" : "sub", onClick: () => switchMode("manual") }, "\u624B\u52A8\u786E\u8BA4"), /* @__PURE__ */ import_react12.default.createElement("button", { className: q2.mode === "paper" ? "accent" : "sub", onClick: () => switchMode("paper") }, "AI \u81EA\u4E3B \xB7 \u6A21\u62DF\u76D8"), /* @__PURE__ */ import_react12.default.createElement("button", { className: q2.mode === "live" ? "accent" : "sub", onClick: () => switchMode("live") }, "AI \u81EA\u4E3B \xB7 \u5B9E\u76D8")), status.rateLimit?.active && /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack", role: "status" }, /* @__PURE__ */ import_react12.default.createElement("b", { className: "warn" }, "\u23F3 \u5E01\u5B89 MCP \u9650\u6D41\u4FDD\u62A4\u51B7\u5374\u4E2D\uFF08\u9884\u8BA1", " ", new Date(status.rateLimit.until).toLocaleTimeString("zh-CN", { hour12: false }), " \u81EA\u52A8\u6062\u590D\uFF09"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u540E\u53F0\u53EA\u8BFB\u8F6E\u8BE2\u5DF2\u81EA\u52A8\u9759\u9ED8\uFF0C\u4E0D\u518D\u91CD\u590D\u53D1\u9001\u8BF7\u6C42\u5EF6\u957F\u5C01\u7981\uFF1B\u5DF2\u6709\u4EA4\u6613\u6240\u6B62\u635F\u5355\u4E0E\u5E73\u4ED3/\u64A4\u5355\u4FDD\u62A4\u901A\u9053\u4E0D\u53D7\u5F71\u54CD\u3002")), modeBlock && /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack", role: "alert" }, /* @__PURE__ */ import_react12.default.createElement("b", { className: "warn" }, "\u26A0\uFE0F ", modeBlock.env === "live" ? "\u5F53\u524D\u5B9E\u76D8\u4ECD\u5728\u4EA4\u6613" : "\u5F53\u524D\u6A21\u62DF\u76D8\u4ECD\u5728\u4EA4\u6613"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u68C0\u6D4B\u5230\u5C1A\u672A\u7ED3\u675F\u7684\u81EA\u4E3B\u4EA4\u6613\u8BA1\u5212\uFF0C\u6682\u65F6\u65E0\u6CD5\u5207\u6362\u4EA4\u6613\u6A21\u5F0F\u3002"), /* @__PURE__ */ import_react12.default.createElement("small", null, "- \u6301\u4ED3\u8BA1\u5212\uFF1A", modeBlock.counts.holdingPlans, " \u7B14", /* @__PURE__ */ import_react12.default.createElement("br", null), "- \u672A\u6210\u4EA4\u5165\u573A\u5355\uFF1A", modeBlock.counts.unfilledEntryOrders, " \u7B14", /* @__PURE__ */ import_react12.default.createElement("br", null), "- \u751F\u6548\u6B62\u635F\u5355\uFF1A", modeBlock.counts.activeStopOrders, " \u7B14", /* @__PURE__ */ import_react12.default.createElement("br", null), "- \u5F85\u6838\u5B9E\u8BA2\u5355\uFF1A", modeBlock.counts.reconcilingOrders, " \u7B14"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u8BF7\u5148\u5904\u7406\u76F8\u5173\u6301\u4ED3\u53CA\u6302\u5355\uFF0C\u5F85\u5168\u90E8\u8BA1\u5212\u7ED3\u6E05\u540E\u518D\u5207\u6362\u3002"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5982\u4EC5\u9700\u505C\u6B62 AI \u5F00\u65B0\u4ED3\uFF0C\u8BF7\u4F7F\u7528\u300C\u7D27\u6025\u6682\u505C\u300D\u3002"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "accent",
      onClick: () => {
        setModeBlock(null);
        go("\u63D0\u9192", {});
      }
    },
    "\u67E5\u770B\u4EA4\u6613\u8BA1\u5212"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      onClick: () => run(async () => {
        await api("quantConfig", { paused: true });
        setModeBlock(null);
      }, "\u5DF2\u7D27\u6025\u6682\u505C AI \u65B0\u5F00\u4ED3\uFF08\u5DF2\u6709\u4FDD\u62A4\u5355\u7167\u5E38\u751F\u6548\uFF09")
    },
    "\u7D27\u6025\u6682\u505C\u5F00\u4ED3"
  ), /* @__PURE__ */ import_react12.default.createElement("button", { className: "sub", onClick: () => setModeBlock(null) }, "\u77E5\u9053\u4E86"))), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u539F\u751F tool_execute \u5199\u64CD\u4F5C\u59CB\u7EC8\u4FDD\u7559\u672C\u4EBA\u70B9\u51FB\u786E\u8BA4\u5361\u7247\uFF1B\u5F00\u542F AI \u81EA\u4E3B\u6A21\u5F0F\u540E\uFF0C\u4EC5\u53D7\u63A7\u6B63\u95E8 trade_plan\uFF08U \u672C\u4F4D\u6C38\u7EED\uFF0C\u5F3A\u5236\u6B62\u635F\u6258\u7BA1\uFF09\u6309\u4E0B\u65B9\u672C\u5730\u786C\u98CE\u63A7\u81EA\u52A8\u6267\u884C\u3002"), q2.mode !== "manual" && /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: q2.paused ? "accent" : "",
      onClick: () => run(
        () => api("quantConfig", { paused: !q2.paused }),
        q2.paused ? "\u5DF2\u6062\u590D AI \u5F00\u4ED3\u6743\u9650" : "\u5DF2\u7D27\u6025\u6682\u505C AI \u65B0\u5F00\u4ED3\uFF08\u5DF2\u6709\u4FDD\u62A4\u5355\u7167\u5E38\u751F\u6548\uFF09"
      )
    },
    q2.paused ? "\u5DF2\u6682\u505C\u5F00\u65B0\u4ED3 \xB7 \u70B9\u51FB\u6062\u590D" : "\u7D27\u6025\u6682\u505C AI \u65B0\u5F00\u4ED3"
  ), q2.mode === "paper" && /* @__PURE__ */ import_react12.default.createElement("div", { className: "row", style: { gap: 6, alignItems: "center" } }, /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      inputMode: "decimal",
      "aria-label": "\u91CD\u7F6E\u6A21\u62DF\u672C\u91D1 (USDT)",
      title: "\u91CD\u7F6E\u6A21\u62DF\u672C\u91D1 (10 ~ 1\u4EBF USDT)",
      style: { width: 76 },
      value: paperInitUsdt,
      onChange: (e2) => setPaperInitUsdt(e2.target.value),
      placeholder: "\u672C\u91D1 USDT"
    }
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      onClick: () => {
        const amt = Number(paperInitUsdt);
        run(
          () => api("paperReset", { initialUsdt: amt }),
          `\u6A21\u62DF\u8D26\u6237\u5DF2\u91CD\u7F6E\u4E3A ${Number.isFinite(amt) ? fmt(amt, 2) : paperInitUsdt} USDT`
        );
      }
    },
    "\u91CD\u7F6E\u6A21\u62DF\u76D8"
  ))), q2.mode === "paper" && paper && /* @__PURE__ */ import_react12.default.createElement("small", null, "\u6A21\u62DF\u51C0\u503C ", fmt(paper.equityUsdt, 2), " USDT \xB7 \u53EF\u7528 ", fmt(paper.availableUsdt, 2), " \xB7 \u4ECA\u65E5\u51C0\u76C8\u4E8F", " ", fmt(paper.dailyNetPnlUsdt, 2), " USDT"), /* @__PURE__ */ import_react12.default.createElement("details", null, /* @__PURE__ */ import_react12.default.createElement("summary", null, "\u786C\u98CE\u63A7\u7EA2\u7EBF\u4E0E\u5DE5\u4F5C\u533A\u540C\u6B65\uFF08\u4EC5\u6B64\u5904\u53EF\u6539\uFF0CAI \u53EA\u8BFB\uFF09"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "bnStack" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5141\u8BB8\u5E01\u79CD\u767D\u540D\u5355\uFF08\u9017\u53F7\u5206\u9694\uFF0C\u7559\u7A7A\u4E0D\u9650\uFF09", /* @__PURE__ */ import_react12.default.createElement("input", { value: whitelist, onChange: (e2) => setWhitelist(e2.target.value), placeholder: "BTCUSDT, ETHUSDT" })), /* @__PURE__ */ import_react12.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u6700\u5927\u6760\u6746 (\xD7)", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "numeric", value: maxLev, onChange: (e2) => setMaxLev(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5355\u7B14\u6700\u5927\u6B62\u635F\u4E8F\u635F (USDT)", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "decimal", value: maxRisk, onChange: (e2) => setMaxRisk(e2.target.value) }))), /* @__PURE__ */ import_react12.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5355\u5E01\u6700\u5927\u655E\u53E3 (USDT)", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "decimal", value: maxSymExp, onChange: (e2) => setMaxSymExp(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u603B\u540D\u4E49\u655E\u53E3\u4E0A\u9650 (USDT)", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "decimal", value: maxTotExp, onChange: (e2) => setMaxTotExp(e2.target.value) }))), /* @__PURE__ */ import_react12.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5355\u65E5\u4E8F\u635F\u7194\u65AD (USDT)", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "decimal", value: maxDailyLoss, onChange: (e2) => setMaxDailyLoss(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u6BCF\u65E5\u4FE1\u53F7\u5524\u9192\u4E0A\u9650\uFF080=\u4E0D\u9650\uFF09", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "numeric", value: maxWake, onChange: (e2) => setMaxWake(e2.target.value) }))), /* @__PURE__ */ import_react12.default.createElement("label", null, "AI \u8D85\u9650\u601D\u8003\u51B3\u65AD\u65F6\u9650\uFF08\u79D2\uFF0C\u9ED8\u8BA4 60\uFF1B\u586B 0 \u8868\u793A\u4EC5\u5524\u9192\u63D0\u9192\u4E0D\u81EA\u52A8\u524A\u5CF0\uFF09", /* @__PURE__ */ import_react12.default.createElement("input", { inputMode: "numeric", value: aiTimeoutSec, onChange: (e2) => setAiTimeoutSec(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u91CF\u5316\u5DE5\u4F5C\u533A\u76EE\u5F55\uFF08\u5BFC\u51FA\u53EA\u8BFB JSONL \u8BB0\u5F55\u955C\u50CF\uFF09", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      value: wsPath,
      onChange: (e2) => setWsPath(e2.target.value),
      placeholder: "\u7559\u7A7A\u4E0D\u5BFC\u51FA\uFF1B\u7ED1\u5B9A\u5DE5\u4F5C\u533A\u8BF7\u586B\u7EDD\u5BF9\u8DEF\u5F84"
    }
  )), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "accent",
      onClick: () => run(
        () => api("quantConfig", {
          symbolWhitelist: whitelist,
          maxLeverage: Number(maxLev),
          maxRiskPerTradeUsdt: Number(maxRisk),
          maxSymbolExposureUsdt: Number(maxSymExp),
          maxTotalExposureUsdt: Number(maxTotExp),
          maxDailyLossUsdt: Number(maxDailyLoss),
          maxDailyWakeups: Number(maxWake),
          aiDecisionTimeoutSec: Number(aiTimeoutSec),
          workspacePath: wsPath
        }),
        "\u786C\u98CE\u63A7\u914D\u7F6E\u5DF2\u4FDD\u5B58"
      )
    },
    "\u4FDD\u5B58\u98CE\u63A7\u914D\u7F6E"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      onClick: () => run(() => api("rebuildMirror", {}), "\u5DF2\u540C\u6B65\u5DE5\u4F5C\u533A JSONL \u955C\u50CF")
    },
    "\u91CD\u5EFA\u955C\u50CF"
  ))))));
}
function BarkPushSettings({ status, run }) {
  const bp = status.barkPush ?? {
    enabled: false,
    hasEndpoint: false,
    endpointMasked: "",
    group: "dsh-quant",
    ttlSec: null,
    includePaper: false,
    events: {
      fillsAndClose: true,
      riskAlerts: true,
      orderHangCancel: false,
      accountCashflow: false,
      protectionMove: false
    },
    sentCount: 0,
    lastSentAt: 0,
    lastError: ""
  };
  const evs = bp.events ?? {};
  const [enabled, setEnabled] = (0, import_react12.useState)(Boolean(bp.enabled));
  const [endpoint, setEndpoint] = (0, import_react12.useState)("");
  const [group, setGroup] = (0, import_react12.useState)(String(bp.group || "dsh-quant"));
  const [ttl, setTtl] = (0, import_react12.useState)(bp.ttlSec != null ? String(bp.ttlSec) : "");
  const [includePaper, setIncludePaper] = (0, import_react12.useState)(Boolean(bp.includePaper));
  const [fillsAndClose, setFillsAndClose] = (0, import_react12.useState)(evs.fillsAndClose !== false);
  const [riskAlerts, setRiskAlerts] = (0, import_react12.useState)(evs.riskAlerts !== false);
  const [orderHangCancel, setOrderHangCancel] = (0, import_react12.useState)(Boolean(evs.orderHangCancel));
  const [accountCashflow, setAccountCashflow] = (0, import_react12.useState)(Boolean(evs.accountCashflow));
  const [protectionMove, setProtectionMove] = (0, import_react12.useState)(Boolean(evs.protectionMove));
  (0, import_react12.useEffect)(() => {
    if (!status.barkPush) return;
    const cur = status.barkPush;
    const ce2 = cur.events ?? {};
    setEnabled(Boolean(cur.enabled));
    setGroup(String(cur.group || "dsh-quant"));
    setTtl(cur.ttlSec != null ? String(cur.ttlSec) : "");
    setIncludePaper(Boolean(cur.includePaper));
    setFillsAndClose(ce2.fillsAndClose !== false);
    setRiskAlerts(ce2.riskAlerts !== false);
    setOrderHangCancel(Boolean(ce2.orderHangCancel));
    setAccountCashflow(Boolean(ce2.accountCashflow));
    setProtectionMove(Boolean(ce2.protectionMove));
  }, [
    status.barkPush?.enabled,
    status.barkPush?.hasEndpoint,
    status.barkPush?.endpointMasked,
    status.barkPush?.group,
    status.barkPush?.ttlSec,
    status.barkPush?.includePaper,
    status.barkPush?.events?.fillsAndClose,
    status.barkPush?.events?.riskAlerts,
    status.barkPush?.events?.orderHangCancel,
    status.barkPush?.events?.accountCashflow,
    status.barkPush?.events?.protectionMove
  ]);
  const trimmedEndpoint = endpoint.trim();
  const trimmedGroup = group.trim() || "dsh-quant";
  const trimmedTtl = ttl.trim();
  const parsedTtl = trimmedTtl === "" ? null : Number(trimmedTtl);
  const ttlInvalid = trimmedTtl !== "" && (!Number.isSafeInteger(parsedTtl) || parsedTtl < 1 || parsedTtl > 31536e3);
  const missingEndpointForEnable = enabled && !bp.hasEndpoint && !trimmedEndpoint;
  return /* @__PURE__ */ import_react12.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "Bark \u624B\u673A\u6D88\u606F\u63A8\u9001"), /* @__PURE__ */ import_react12.default.createElement("small", null, bp.enabled ? `\u5DF2\u5F00\u542F \xB7 ${bp.endpointMasked}` : bp.hasEndpoint ? `\u5DF2\u6682\u505C \xB7 ${bp.endpointMasked}` : "\u672A\u914D\u7F6E")), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u7531\u672C\u5730 Node \u5185\u6838\u96F6 Token \u5F02\u6B65\u76F4\u63A8\u624B\u673A\uFF0C\u5373\u4F7F AI \u4F1A\u8BDD\u4F11\u7720\u4E5F\u80FD\u6BEB\u79D2\u7EA7\u9001\u8FBE\u6B62\u76C8\u6B62\u635F\u3001\u6210\u4EA4\u4E0E\u98CE\u63A7\u901A\u77E5\uFF1B\u63A8\u9001\u5931\u8D25\u6216\u8D85\u65F6\u7EDD\u4E0D\u963B\u585E\u5B9E\u76D8\u4EA4\u6613\u4E0E\u6B62\u635F\u6302\u5355\u3002"), bp.lastError ? /* @__PURE__ */ import_react12.default.createElement("small", { className: "neg" }, "\u6700\u8FD1\u63A8\u9001\u5F02\u5E38\uFF1A", bp.lastError) : bp.lastSentAt > 0 ? /* @__PURE__ */ import_react12.default.createElement("small", null, "\u672C\u6B21\u8FD0\u884C\u5DF2\u63A8\u9001 ", bp.sentCount ?? 0, " \u6761 \xB7 \u6700\u8FD1\u9001\u8FBE ", time(bp.lastSentAt, true)) : null, /* @__PURE__ */ import_react12.default.createElement(
    Options,
    {
      items: { off: "\u6682\u505C\u63A8\u9001", on: "\u5F00\u542F\u63A8\u9001" },
      value: enabled ? "on" : "off",
      onChange: (v2) => setEnabled(v2 === "on")
    }
  ), /* @__PURE__ */ import_react12.default.createElement("label", null, "Bark \u63A8\u9001\u5730\u5740\u6216\u8BBE\u5907\u5BC6\u94A5", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      type: "password",
      autoComplete: "off",
      value: endpoint,
      onChange: (e2) => setEndpoint(e2.target.value),
      placeholder: bp.hasEndpoint ? `\u5DF2\u4FDD\u5B58 ${bp.endpointMasked}\uFF08\u7559\u7A7A\u4FDD\u6301\u539F\u5730\u5740\uFF0C\u586B\u5199\u65B0\u5730\u5740\u5219\u8986\u76D6\uFF09` : "\u7C98\u8D34 https://api.day.app/\u4F60\u7684\u5BC6\u94A5 \u6216\u5B8C\u6574\u793A\u4F8B\u94FE\u63A5"
    }
  )), /* @__PURE__ */ import_react12.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u901A\u77E5\u5206\u7EC4 (group)", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      value: group,
      maxLength: 64,
      onChange: (e2) => setGroup(e2.target.value),
      placeholder: "dsh-quant"
    }
  )), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u5386\u53F2\u4FDD\u7559\u79D2\u6570 (ttl\uFF0C\u7559\u7A7A\u957F\u671F\u4FDD\u7559)", /* @__PURE__ */ import_react12.default.createElement(
    "input",
    {
      inputMode: "numeric",
      value: ttl,
      onChange: (e2) => setTtl(e2.target.value),
      placeholder: "\u7559\u7A7A\u4E0D\u81EA\u52A8\u6E05\u7406\u5386\u53F2"
    }
  ))), ttlInvalid && /* @__PURE__ */ import_react12.default.createElement("small", { className: "neg" }, "ttl \u8BF7\u586B\u5199 1 ~ 31536000 \u7684\u6B63\u6574\u6570\u79D2\uFF0C\u6216\u7559\u7A7A\u957F\u671F\u4FDD\u7559\u901A\u77E5\u5386\u53F2\u3002"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u63A8\u9001\u4E8B\u4EF6\u5206\u7C7B\uFF08\u70B9\u51FB\u5207\u6362\u5F00\u542F / \u5173\u95ED\uFF09\uFF1A"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row", style: { flexWrap: "wrap", gap: 6 } }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: fillsAndClose ? "accent" : "sub",
      onClick: () => setFillsAndClose((x2) => !x2)
    },
    fillsAndClose ? "\u2713 " : "",
    "\u6210\u4EA4\u4E0E\u5E73\u4ED3\u76C8\u4E8F"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: riskAlerts ? "accent" : "sub",
      onClick: () => setRiskAlerts((x2) => !x2)
    },
    riskAlerts ? "\u2713 " : "",
    "\u7D27\u6025\u98CE\u63A7\u544A\u8B66"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: orderHangCancel ? "accent" : "sub",
      onClick: () => setOrderHangCancel((x2) => !x2)
    },
    orderHangCancel ? "\u2713 " : "",
    "\u59D4\u6258\u6302\u5355\u4E0E\u64A4\u5355"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: accountCashflow ? "accent" : "sub",
      onClick: () => setAccountCashflow((x2) => !x2)
    },
    accountCashflow ? "\u2713 " : "",
    "\u975E\u4EA4\u6613\u8D44\u91D1\u53D8\u52A8"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: protectionMove ? "accent" : "sub",
      onClick: () => setProtectionMove((x2) => !x2)
    },
    protectionMove ? "\u2713 " : "",
    "\u79FB\u52A8\u6B62\u635F/\u6B62\u76C8"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      type: "button",
      className: includePaper ? "accent" : "sub",
      onClick: () => setIncludePaper((x2) => !x2)
    },
    includePaper ? "\u2713 " : "",
    "\u5305\u542B\u6A21\u62DF\u76D8 (Paper)"
  )), missingEndpointForEnable && /* @__PURE__ */ import_react12.default.createElement("small", { className: "warn" }, "\u5F00\u542F\u63A8\u9001\u524D\u8BF7\u5148\u5728\u4E0A\u65B9\u7C98\u8D34\u60A8\u7684 Bark \u5730\u5740\u6216\u5BC6\u94A5\u3002"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row", style: { flexWrap: "wrap" } }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "accent",
      type: "button",
      disabled: ttlInvalid || missingEndpointForEnable,
      onClick: () => run(async () => {
        await api("saveBarkPushConfig", {
          enabled,
          ...trimmedEndpoint ? { endpoint: trimmedEndpoint } : {},
          group: trimmedGroup,
          ttlSec: parsedTtl,
          includePaper,
          events: {
            fillsAndClose,
            riskAlerts,
            orderHangCancel,
            accountCashflow,
            protectionMove
          }
        });
        setEndpoint("");
      }, "Bark \u63A8\u9001\u8BBE\u7F6E\u5DF2\u4FDD\u5B58")
    },
    "\u4FDD\u5B58\u63A8\u9001\u8BBE\u7F6E"
  ), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      type: "button",
      disabled: ttlInvalid || !bp.hasEndpoint && !trimmedEndpoint,
      onClick: () => run(
        () => api("testBarkPush", {
          ...trimmedEndpoint ? { endpoint: trimmedEndpoint } : {},
          group: trimmedGroup,
          ttlSec: parsedTtl
        }),
        "\u6D4B\u8BD5\u63A8\u9001\u5DF2\u53D1\u9001\uFF0C\u8BF7\u67E5\u770B\u624B\u673A Bark \u901A\u77E5"
      )
    },
    "\u53D1\u9001\u6D4B\u8BD5\u63A8\u9001"
  ), bp.hasEndpoint && /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      type: "button",
      onClick: () => run(async () => {
        await api("saveBarkPushConfig", { clearEndpoint: true, enabled: false });
        setEndpoint("");
        setEnabled(false);
      }, "\u5DF2\u6E05\u9664\u672C\u5730 Bark \u63A8\u9001\u5730\u5740")
    },
    "\u6E05\u9664\u5730\u5740"
  )));
}
function Settings({ status, run, go }) {
  const unlocked = status.vault?.unlocked;
  const [working, setWorking] = (0, import_react12.useState)(""), [copiedUntil, setCopiedUntil] = (0, import_react12.useState)(0), [key, K2] = (0, import_react12.useState)(""), [secret, P3] = (0, import_react12.useState)("");
  const login = async (op) => {
    setWorking(op);
    setCopiedUntil(0);
    try {
      await run(async () => {
        const result = await api(op);
        if (op === "copyLogin") setCopiedUntil(result.loginUntil || 0);
      });
    } finally {
      setWorking("");
    }
  };
  (0, import_react12.useEffect)(() => {
    if (!copiedUntil) return;
    const timer = window.setTimeout(() => setCopiedUntil(0), 3500);
    return () => clearTimeout(timer);
  }, [copiedUntil]);
  const copied = !!copiedUntil && status.loginUntil === copiedUntil;
  return /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement("h3", null, /* @__PURE__ */ import_react12.default.createElement(ShieldCheck, { size: 17 }), " \u5B98\u65B9 MCP \u6388\u6743"), !status.vault ? /* @__PURE__ */ import_react12.default.createElement("small", null, "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u51ED\u636E\u72B6\u6001\u2026") : !unlocked ? /* @__PURE__ */ import_react12.default.createElement(Unlock, { key: String(status.vault.configured), create: !status.vault.configured, run }) : /* @__PURE__ */ import_react12.default.createElement("div", { className: "card" }, /* @__PURE__ */ import_react12.default.createElement("small", null, "\u672C\u5730\u51ED\u636E\u5DF2\u89E3\u9501 \xB7 \u9000\u51FA\u540E\u81EA\u52A8\u9501\u5B9A"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "Agentic \u5B50\u8D26\u6237"), /* @__PURE__ */ import_react12.default.createElement("small", { role: "status" }, status.message)), status.account ? /* @__PURE__ */ import_react12.default.createElement("p", null, "\u672C\u6B21\u6388\u6743 \xB7 ", status.account.slice(-8), "\u3000", time(status.until, true), " \u5230\u671F") : status.exchanging ? /* @__PURE__ */ import_react12.default.createElement("p", null, "\u6B63\u5728\u5411\u5E01\u5B89\u786E\u8BA4\u672C\u6B21\u6388\u6743\uFF0C\u8BF7\u7A0D\u5019\u3002") : status.pending ? /* @__PURE__ */ import_react12.default.createElement("p", null, "\u8BF7\u5728\u672C\u673A\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u3002\u94FE\u63A5\u5C06\u4E8E", " ", new Date(status.loginUntil).toLocaleTimeString("zh-CN", { hour12: false }), " \u5931\u6548\uFF0C\u8BF7\u52FF\u8F6C\u53D1\u3002") : /* @__PURE__ */ import_react12.default.createElement("p", null, "\u53EF\u76F4\u63A5\u767B\u5F55\u6216\u590D\u5236\u94FE\u63A5\u5230\u672C\u673A\u6D4F\u89C8\u5668\u3002\u94FE\u63A5\u6709\u6548\u671F\u4E3A 5 \u5206\u949F\uFF0C\u8BF7\u52FF\u8F6C\u53D1\u3002"), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row loginActions" }, !status.account && !status.exchanging && /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement("button", { className: "accent", disabled: !!working, onClick: () => login("login") }, working === "login" ? "\u6B63\u5728\u6253\u5F00\u2026" : status.pending ? "\u5728\u6D4F\u89C8\u5668\u6253\u5F00" : "\u4F7F\u7528\u5E01\u5B89\u8D26\u6237\u767B\u5F55"), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "copyLogin",
      disabled: !!working,
      onClick: () => login("copyLogin"),
      "aria-live": "polite"
    },
    copied ? /* @__PURE__ */ import_react12.default.createElement(Check, { size: 14 }) : /* @__PURE__ */ import_react12.default.createElement(Copy, { size: 14 }),
    working === "copyLogin" ? "\u6B63\u5728\u590D\u5236\u2026" : copied ? "\u5DF2\u590D\u5236\u767B\u5F55\u94FE\u63A5" : "\u590D\u5236\u767B\u5F55\u94FE\u63A5"
  )), status.pending && /* @__PURE__ */ import_react12.default.createElement("button", { disabled: !!working, onClick: () => login("cancelLogin") }, "\u53D6\u6D88\u767B\u5F55"), !status.connected && !status.renewing && !status.pending && !status.exchanging && /* @__PURE__ */ import_react12.default.createElement("button", { disabled: !!working, onClick: () => login("connect") }, "\u6062\u590D\u6388\u6743"), status.account && /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      onClick: () => run(() => api("disconnect"), "\u672C\u5730\u6388\u6743\u5DF2\u6E05\u9664\uFF0C\u8BF7\u5728\u5E01\u5B89\u7BA1\u7406\u9875\u64A4\u9500\u8FDC\u7AEF\u6388\u6743")
    },
    "\u65AD\u5F00"
  )), !status.account && !status.exchanging && /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement("small", null, "\u53EA\u5728 accounts.binance.com \u6388\u6743\u3002\u9996\u6B21\u5EFA\u8BAE\u4EC5\u9009\u8D26\u6237\u67E5\u8BE2\u3002"), /* @__PURE__ */ import_react12.default.createElement("small", null, status.oauthConfig?.custom ? "\u5F53\u524D\u4F7F\u7528\u81EA\u5B9A\u4E49 OAuth \u5BA2\u6237\u7AEF\u5143\u6570\u636E\u914D\u7F6E\u3002" : "\u5F53\u524D\u4F7F\u7528\u5185\u7F6E\u6D4B\u8BD5\u517C\u5BB9\u6807\u8BC6\uFF08\u6388\u6743\u9875\u53EF\u80FD\u663E\u793A\u7B2C\u4E09\u65B9\u5BA2\u6237\u7AEF\u540D\u79F0\uFF09\uFF0C\u4EC5\u4F9B\u672C\u5730\u534F\u8BAE\u8054\u8C03\u6D4B\u8BD5\uFF0C\u81EA\u7528\u8BF7\u5728\u4E0B\u65B9\u66FF\u6362\u4E3A\u81EA\u6709\u5BA2\u6237\u7AEF\u914D\u7F6E\u3002"))), /* @__PURE__ */ import_react12.default.createElement(
    OAuthClientSettings,
    {
      config: status.oauthConfig,
      active: Boolean(status.account || status.pending || status.exchanging),
      run
    }
  ), /* @__PURE__ */ import_react12.default.createElement(
    ResultSettings,
    {
      bytes: status.pageBytes ?? 0,
      key: status.resultLimit,
      limit: status.resultLimit ?? 0,
      run
    }
  ), /* @__PURE__ */ import_react12.default.createElement("div", { className: "card" }, /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "MCP \u539F\u751F\u5DE5\u5177 \xB7 ", status.count ?? 0), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      className: "sub",
      disabled: !status.connected,
      onClick: () => go("\u4EA4\u6613", { directory: true })
    },
    "\u6D4F\u89C8\u76EE\u5F55"
  )), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u7248\u672C ", status.version, " \xB7 \u5B98\u65B9\u5206\u9875\u53D1\u73B0 \xB7 \u4E0A\u6B21\u540C\u6B65", " ", status.lastRefresh ? time(status.lastRefresh, true) : "\u2014"), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u539F\u751F\u5199\u64CD\u4F5C\u5DE5\u5177\u751F\u6210\u786E\u8BA4\u5361\u7247\u540E\uFF0C\u672C\u4EBA\u5355\u51FB\u786E\u8BA4\u5373\u53EF\u76F4\u63A5\u63D0\u4EA4\u3002")), /* @__PURE__ */ import_react12.default.createElement(QuantAuthSettings, { status, run, go }), /* @__PURE__ */ import_react12.default.createElement(BarkPushSettings, { status, run }), /* @__PURE__ */ import_react12.default.createElement("h3", null, "\u6570\u636E\u8FDE\u63A5"), /* @__PURE__ */ import_react12.default.createElement("p", null, "\u73B0\u8D27\u3000", status.errors?.spot || "\u516C\u5F00\u884C\u60C5 \xB7 \u6309\u9700\u8FDE\u63A5", /* @__PURE__ */ import_react12.default.createElement("br", null), "\u6C38\u7EED\u3000", status.errors?.um || "\u516C\u5F00\u884C\u60C5 \xB7 \u6309\u9700\u8FDE\u63A5"), /* @__PURE__ */ import_react12.default.createElement("details", null, /* @__PURE__ */ import_react12.default.createElement("summary", null, "\u53EF\u9009 \xB7 \u516C\u544A\u6D41\u5BC6\u94A5\u3000", status.news), /* @__PURE__ */ import_react12.default.createElement("p", null, "\u4EC5\u7528\u4E8E\u82F1\u6587\u516C\u544A\u8BA2\u9605\uFF0C\u8BF7\u4F7F\u7528\u5173\u95ED\u4EA4\u6613\u3001\u8F6C\u8D26\u548C\u63D0\u73B0\u7684\u72EC\u7ACB\u53EA\u8BFB HMAC \u5BC6\u94A5\u3002\u516C\u5F00\u8D44\u8BAF\u65E0\u9700\u5BC6\u94A5\u3002"), !unlocked ? /* @__PURE__ */ import_react12.default.createElement("small", null, "\u8BF7\u5148\u5728\u4E0A\u65B9\u89E3\u9501\u672C\u5730\u51ED\u636E\u3002") : /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement("label", null, "API Key", /* @__PURE__ */ import_react12.default.createElement("input", { type: "password", autoComplete: "off", value: key, onChange: (e2) => K2(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "Secret", /* @__PURE__ */ import_react12.default.createElement("input", { type: "password", autoComplete: "off", value: secret, onChange: (e2) => P3(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      disabled: !key || !secret,
      onClick: () => run(async () => {
        await api("saveKey", { key, secret });
        P3("");
        K2("");
      }, "\u516C\u544A\u51ED\u636E\u5DF2\u5728\u672C\u5730\u52A0\u5BC6\u4FDD\u5B58")
    },
    "\u52A0\u5BC6\u4FDD\u5B58"
  ), /* @__PURE__ */ import_react12.default.createElement("button", { onClick: () => run(() => api("eraseKey"), "\u516C\u544A\u51ED\u636E\u5DF2\u5220\u9664") }, "\u6E05\u9664")))), /* @__PURE__ */ import_react12.default.createElement(
    "a",
    {
      target: "_blank",
      rel: "noreferrer",
      href: "https://developers.binance.com/zh-CN/docs/agent-native/mcp-server/agentic"
    },
    "\u5E01\u5B89\u6388\u6743\u8BF4\u660E ",
    /* @__PURE__ */ import_react12.default.createElement(ExternalLink, { size: 12 })
  ));
}
function Records(ctx) {
  const { m: m2, run, rev, status } = ctx;
  const [from, F2] = (0, import_react12.useState)(""), [to, T2] = (0, import_react12.useState)(""), [s, S2] = (0, import_react12.useState)(""), [kind, K2] = (0, import_react12.useState)("");
  const [scope, Scope] = (0, import_react12.useState)(m2);
  const [allAccounts, All] = (0, import_react12.useState)(false);
  const filter = {
    allAccounts,
    account: status.account,
    uid: status.uid,
    market: scope,
    symbol: s,
    kind,
    from: from ? Date.parse(from + "T00:00:00+08:00") : 0,
    to: to ? Date.parse(to + "T00:00:00+08:00") + 864e5 : void 0
  };
  const { data, error, more } = useRecords("records", filter, rev);
  return /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement(
    Options,
    {
      items: { current: status.uid ? "\u5F53\u524D\u8D26\u6237 \xB7 UID " + status.uid : "\u5F53\u524D\u8D26\u6237", all: "\u5168\u90E8\u8D26\u6237" },
      value: allAccounts ? "all" : "current",
      onChange: (v2) => All(v2 === "all")
    }
  ), !status.uid && /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5C1A\u672A\u53D6\u5F97 UID\uFF0C\u5F53\u524D\u4EC5\u663E\u793A\u672C\u6B21\u6388\u6743\u7684\u8BB0\u5F55\u3002\u5F52\u5C5E\u4E0D\u660E\u7684\u65E7\u8BB0\u5F55\u53EF\u5728\u5168\u90E8\u8D26\u6237\u4E2D\u67E5\u770B\u3002"), /* @__PURE__ */ import_react12.default.createElement("select", { "aria-label": "\u8BB0\u5F55\u4E1A\u52A1", value: scope, onChange: (e2) => Scope(e2.target.value) }, Object.entries({
    "": "\u5168\u90E8\u4E1A\u52A1",
    spot: "\u73B0\u8D27",
    um: "U \u672C\u4F4D",
    cm: "\u5E01\u672C\u4F4D",
    margin: "\u6760\u6746",
    convert: "\u95EA\u5151",
    wallet: "\u94B1\u5305"
  }).map(([value, label]) => /* @__PURE__ */ import_react12.default.createElement("option", { key: value, value }, label))), /* @__PURE__ */ import_react12.default.createElement("div", { className: "two" }, /* @__PURE__ */ import_react12.default.createElement("label", null, "\u8D77\u59CB\u65E5\u671F", /* @__PURE__ */ import_react12.default.createElement("input", { type: "date", value: from, onChange: (e2) => F2(e2.target.value) })), /* @__PURE__ */ import_react12.default.createElement("label", null, "\u7ED3\u675F\u65E5\u671F", /* @__PURE__ */ import_react12.default.createElement("input", { type: "date", value: to, onChange: (e2) => T2(e2.target.value) }))), /* @__PURE__ */ import_react12.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react12.default.createElement("input", { placeholder: "\u5168\u90E8\u4EA4\u6613\u5BF9", value: s, onChange: (e2) => S2(e2.target.value.toUpperCase()) }), /* @__PURE__ */ import_react12.default.createElement("select", { value: kind, onChange: (e2) => K2(e2.target.value) }, ["", "\u64CD\u4F5C", "\u667A\u80FD\u5E73\u4ED3", "\u5E73\u4ED3\u5B50\u5355", "\u8BA2\u5355", "\u6210\u4EA4", "\u8D44\u91D1\u8D39", "\u63D0\u9192"].map((k2) => /* @__PURE__ */ import_react12.default.createElement("option", { key: k2, value: k2 }, k2 || "\u5168\u90E8\u8BB0\u5F55"))), /* @__PURE__ */ import_react12.default.createElement(
    "button",
    {
      onClick: () => run(async () => {
        const text = await api("export", filter);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
        link.download = "binance-" + m2 + "-" + Date.now() + ".csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5e3);
      })
    },
    /* @__PURE__ */ import_react12.default.createElement(Download, { size: 14 }),
    " CSV"
  )), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5317\u4EAC\u65F6\u95F4 \xB7 \u4EC5\u542B\u672C\u5730\u5DF2\u540C\u6B65\u6570\u636E\u548C\u64CD\u4F5C\u65E5\u5FD7\u3002\u53EF\u9010\u9875\u52A0\u8F7D\uFF0CCSV \u5BFC\u51FA\u5168\u90E8\u5339\u914D\u9879\u3002"), /* @__PURE__ */ import_react12.default.createElement(Wait, { ready: data, error }, data?.length === 0 && /* @__PURE__ */ import_react12.default.createElement("p", null, "\u6682\u65E0\u8BB0\u5F55"), data?.map((r2) => {
    const d2 = r2.detail;
    const operation = r2.kind === "\u64CD\u4F5C";
    const unsent = operation && d2.phase === "\u63D0\u4EA4\u524D\u6821\u9A8C\u5931\u8D25";
    const label = unsent ? "\u672A\u53D1\u9001" : d2.status === "\u5F85\u6838\u5B9E" ? "\u7ED3\u679C\u672A\u786E\u8BA4" : d2.status || d2.side;
    return /* @__PURE__ */ import_react12.default.createElement("details", { key: r2.id }, /* @__PURE__ */ import_react12.default.createElement("summary", null, allAccounts && /* @__PURE__ */ import_react12.default.createElement("small", null, r2.uid ? "UID " + r2.uid : "\u672A\u786E\u8BA4\u5F52\u5C5E", " \xB7 "), r2.kind, "\u3000", r2.symbol, "\u3000", label, " ", /* @__PURE__ */ import_react12.default.createElement("small", null, time(r2.ts, true))), operation && d2.name && /* @__PURE__ */ import_react12.default.createElement("b", null, caption(d2.name)), operation && d2.error && /* @__PURE__ */ import_react12.default.createElement("div", null, d2.error), operation && !unsent && d2.name && (["order", "cancel"].includes(d2.kind ?? d2.policy) || d2.details?.change) && !d2.task && d2.status !== "\u5F85\u672C\u4EBA\u786E\u8BA4" && (d2.account === status.account || !!r2.uid && r2.uid === status.uid) && /* @__PURE__ */ import_react12.default.createElement("button", { onClick: () => run(() => api("checkOrder", { id: r2.id })) }, d2.details?.change ? "\u56DE\u67E5\u8BBE\u7F6E" : "\u56DE\u67E5\u59D4\u6258"), /* @__PURE__ */ import_react12.default.createElement("details", null, /* @__PURE__ */ import_react12.default.createElement("summary", null, "\u539F\u59CB\u8BE6\u60C5"), /* @__PURE__ */ import_react12.default.createElement("pre", null, JSON.stringify(d2, null, 2))));
  }), more));
}
function orderPrices(r2) {
  const positive = (n) => Number.isFinite(Number(n)) && Number(n) > 0;
  const trigger = [r2.triggerPrice, r2.stopPrice].find(positive);
  const price = positive(r2.price), avg = positive(r2.avgPrice);
  return {
    ...trigger != null ? { \u89E6\u53D1\u4EF7: fmt(trigger, 12) } : {},
    ...price ? { [r2.qty != null && r2.origQty == null ? "\u6210\u4EA4\u4EF7" : "\u59D4\u6258\u4EF7"]: fmt(r2.price, 12) } : {},
    ...avg ? { \u6210\u4EA4\u5747\u4EF7: fmt(r2.avgPrice, 12) } : {},
    ...trigger == null && !price && !avg ? { \u4EF7\u683C: "\u2014" } : {}
  };
}
function Account(ctx) {
  const inline = !!ctx.inline;
  const { s, m: m2, status, nav, rev, go } = ctx;
  const [kind, K2] = (0, import_react12.useState)(inline ? m2 === "spot" ? "balances" : "positions" : nav.tab || "base");
  const base = kind === "base";
  const { data: d2, error } = useData(
    kind === "records" || !status.connected ? "" : base ? "account_overview" : "account_orders",
    { market: m2, ...base ? {} : { symbol: s, kind } },
    base || kind === "open" ? 3e4 : 6e4,
    rev
  );
  const open = useData(
    inline && kind !== "open" && status.connected ? "account_orders" : "",
    { market: m2, symbol: s, kind: "open" },
    3e4,
    rev
  );
  const conditions = useData(
    inline && kind !== "algoOpen" && m2 === "um" && status.connected ? "account_orders" : "",
    { market: m2, symbol: s, kind: "algoOpen" },
    3e4,
    rev
  );
  const held = useData(
    inline && m2 !== "spot" && kind !== "positions" && status.connected ? "account_orders" : "",
    { market: m2, symbol: s, kind: "positions" },
    3e4,
    rev
  );
  const label = (k2, text, cache) => text + ((kind === k2 ? d2 : cache.data)?.[k2] ? " (" + (kind === k2 ? d2 : cache.data)[k2].length + ")" : "");
  const rows = base ? [...d2?.positions || [], ...d2?.balances || []] : d2?.[kind] || [];
  return /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, /* @__PURE__ */ import_react12.default.createElement(
    Options,
    {
      value: kind,
      items: inline ? {
        ...m2 === "spot" ? { balances: "\u6301\u6709\u8D44\u4EA7" } : { positions: label("positions", "\u6301\u6709\u4ED3\u4F4D", held) },
        open: label("open", "\u5F53\u524D\u59D4\u6258", open),
        ...m2 === "um" ? { algoOpen: label("algoOpen", "\u6761\u4EF6\u5355", conditions) } : {},
        fills: "\u6210\u4EA4\u8BB0\u5F55"
      } : {
        base: "\u8D44\u4EA7\u6301\u4ED3",
        open: "\u59D4\u6258",
        ...m2 === "um" ? { algoOpen: "\u6761\u4EF6\u5355", fees: "\u8D44\u91D1\u8D39" } : m2 === "cm" ? { fees: "\u8D44\u91D1\u8D39" } : {},
        history: "\u8BA2\u5355",
        fills: "\u6210\u4EA4",
        records: "\u672C\u5730\u8BB0\u5F55"
      },
      onChange: K2
    }
  ), kind === "records" ? /* @__PURE__ */ import_react12.default.createElement(Records, { ...ctx }) : !status.connected ? /* @__PURE__ */ import_react12.default.createElement(Login, { ...ctx }) : /* @__PURE__ */ import_react12.default.createElement(import_react12.default.Fragment, null, !inline && /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, "Agentic \xB7 ", status.account?.slice(-8)), /* @__PURE__ */ import_react12.default.createElement("small", null, "\u5FEB\u7167 ", time(d2?.ts))), d2?.staleAccountNotice && /* @__PURE__ */ import_react12.default.createElement("p", null, d2.staleAccountNotice), /* @__PURE__ */ import_react12.default.createElement(Wait, { ready: d2, error: error || problems(d2) }, !rows.length && !problems(d2) && /* @__PURE__ */ import_react12.default.createElement("p", null, "\u5F53\u524D\u67E5\u8BE2\u672A\u8FD4\u56DE\u660E\u7EC6"), rows.map((r2, i) => /* @__PURE__ */ import_react12.default.createElement(
    "div",
    {
      key: [m2, status.account, r2.symbol, r2.asset, r2.positionSide, r2.orderId, r2.algoId, r2.id].join(
        "/"
      ) + (!base ? i : ""),
      className: "card"
    },
    /* @__PURE__ */ import_react12.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react12.default.createElement("b", null, r2.symbol || r2.asset, " ", r2.side || ""), /* @__PURE__ */ import_react12.default.createElement("small", null, r2.status || r2.algoStatus || time(r2.time, true))),
    /* @__PURE__ */ import_react12.default.createElement(
      KV,
      {
        values: kind === "fees" ? { \u91D1\u989D: fmt(r2.income), \u8D44\u4EA7: r2.asset } : r2.asset ? {
          \u53EF\u7528: fmt(r2.free ?? r2.availableBalance),
          \u603B\u91CF: fmt(r2.walletBalance ?? r2.balance ?? +r2.free + +r2.locked)
        } : r2.positionAmt != null ? {
          \u6301\u4ED3: fmt(r2.positionAmt),
          \u5165\u573A\u4EF7: fmt(r2.entryPrice),
          \u672A\u5B9E\u73B0\u76C8\u4E8F: fmt(r2.unRealizedProfit ?? r2.unrealizedProfit),
          \u6807\u8BB0\u4EF7: fmt(r2.markPrice),
          \u53C2\u8003\u5F3A\u5E73\u4EF7: fmt(r2.liquidationPrice),
          \u6760\u6746: r2.leverage
        } : {
          \u6570\u91CF: fmt(r2.origQty ?? r2.qty ?? r2.quantity),
          ...orderPrices(r2),
          \u6210\u4EA4: fmt(r2.executedQty ?? r2.qty),
          \u624B\u7EED\u8D39: fmt(r2.commission)
        }
      }
    ),
    /* @__PURE__ */ import_react12.default.createElement("details", null, /* @__PURE__ */ import_react12.default.createElement("summary", null, "\u8BE6\u60C5"), /* @__PURE__ */ import_react12.default.createElement("pre", null, JSON.stringify(r2, null, 2))),
    r2.positionAmt != null && /* @__PURE__ */ import_react12.default.createElement(CloseActions, { ctx, row: r2 }),
    ["open", "algoOpen"].includes(kind) && /* @__PURE__ */ import_react12.default.createElement(
      CancelButton,
      {
        row: r2,
        venue: venueFor(m2),
        account: status.account,
        refresh: (result) => {
          ctx.flash(
            r2.symbol + " \xB7 \u64A4\u5355 " + result.status + (result.error ? " \xB7 " + result.error : "")
          );
          void ctx.run(async () => {
          });
        }
      }
    )
  )))));
}

// src/client/panel.css
var panel_default = ".bna {\n  --bg: #fff;\n  --paper: #f5f7f7;\n  --ink: #192426;\n  --dim: #667479;\n  --green: #007b63;\n  --red: #c34248;\n  --line: #e4e9e9;\n  --tint: #e6f5ef;\n  --highlight: #675225;\n  --gold: #fff5d8;\n  --brand: #075c4d;\n  --on: #fff;\n  display: block;\n  background: var(--bg);\n  color: var(--ink);\n  width: 100%;\n  height: 100%;\n  min-height: 0;\n  overflow: auto;\n  font:\n    13px/1.5 -apple-system,\n    BlinkMacSystemFont,\n    'Segoe UI',\n    'Microsoft YaHei UI',\n    'PingFang SC',\n    sans-serif;\n  font-variant-numeric: tabular-nums;\n  container-type: inline-size;\n  overflow-wrap: anywhere;\n  color-scheme: light;\n}\n@media (prefers-color-scheme: dark) {\n  .bna {\n    --bg: #151b1d;\n    --paper: #1d2628;\n    --ink: #e7eeed;\n    --dim: #9faeb1;\n    --line: #303b3f;\n    --green: #4fd3ad;\n    --red: #fb847c;\n    --tint: #173831;\n    --highlight: #f2cf81;\n    --gold: #362d18;\n    --brand: #85dfc0;\n    --on: #082b23;\n    color-scheme: dark;\n  }\n}\n.bna * {\n  box-sizing: border-box;\n}\n.bna .bnwrap {\n  min-height: 100%;\n  max-width: 1040px;\n  margin: auto;\n}\n.bna main,\n.bna .card,\n.bna .empty {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  padding: 15px;\n}\n.bna main {\n  padding-bottom: 36px;\n}\n.bna header {\n  position: sticky;\n  inset-block-start: 0;\n  z-index: 4;\n  background: var(--bg);\n  padding: 12px 15px 0;\n  border-bottom: 1px solid var(--line);\n}\n.bna nav {\n  display: grid;\n  grid-template-columns: repeat(7, minmax(0, 1fr));\n  margin-top: 8px;\n}\n.bna button,\n.bna select,\n.bna input {\n  font: inherit;\n  min-width: 0;\n  color: inherit;\n  box-shadow: none;\n  outline-offset: 2px;\n  line-height: 1.4;\n  padding: 7px 10px;\n  border: 1px solid var(--line);\n  border-radius: 8px;\n  background: var(--bg);\n}\n.bna button {\n  cursor: pointer;\n  display: inline-flex;\n  justify-content: center;\n  align-items: center;\n  gap: 4px;\n  white-space: normal;\n}\n.bna button:hover {\n  background: var(--paper);\n}\n.bna button:disabled {\n  opacity: 0.47;\n  cursor: default;\n}\n.bna input,\n.bna select {\n  width: 100%;\n}\n.bna select {\n  cursor: pointer;\n}\n.bna label {\n  display: grid;\n  gap: 5px;\n  color: var(--dim);\n  font-size: 12px;\n  min-width: 0;\n}\n.bna label input,\n.bna label select {\n  color: var(--ink);\n  font-size: 14px;\n}\n.bna .row,\n.bna .between,\n.bna h3,\n.bna .brand {\n  display: flex;\n  gap: 7px;\n  align-items: center;\n  min-width: 0;\n}\n.bna .between {\n  justify-content: space-between;\n  flex-wrap: wrap;\n}\n.bna .row input,\n.bna .row select {\n  flex: 1;\n}\n.bna .row button {\n  flex-shrink: 0;\n}\n.bna .loginActions {\n  flex-wrap: wrap;\n}\n.bna .copyLogin {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 5px;\n}\n.bna .options,\n.bna .tags,\n.bna .legend {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n}\n.bna .options button,\n.bna .tags button,\n.bna .sub,\n.bna .icon,\n.bna .star {\n  font-size: 12px;\n  border: none;\n  padding: 5px 8px;\n  color: var(--dim);\n  background: var(--paper);\n}\n.bna .icon,\n.bna .star {\n  background: transparent;\n  padding: 5px;\n}\n.bna .dot {\n  display: inline-block;\n  width: 6px;\n  height: 6px;\n  background: var(--dim);\n  border-radius: 50%;\n}\n.bna .ok {\n  background: var(--green);\n}\n.bna button[aria-pressed='true'] {\n  background: var(--tint);\n  color: var(--green);\n  font-weight: 600;\n}\n.bna button.accent {\n  background: var(--brand);\n  color: var(--on);\n  font-weight: 600;\n  padding: 9px 13px;\n  border-color: transparent;\n}\n.bna .brand {\n  font-weight: 650;\n  letter-spacing: 0.03em;\n  font-size: 15px;\n}\n.bna .brandIcon {\n  padding: 5px;\n  color: #183329;\n  display: flex;\n  background: #f9c64b;\n  border-radius: 8px;\n}\n.bna nav button {\n  padding: 10px 0;\n  border: 0;\n  border-bottom: 2px solid transparent;\n  border-radius: 0;\n  color: var(--dim);\n  font-size: 13px;\n}\n.bna nav button[aria-current='page'] {\n  font-weight: 600;\n  color: var(--ink);\n  border-color: var(--green);\n}\n.bna .pair {\n  display: flex;\n  align-items: center;\n  max-width: 180px;\n  width: 53%;\n  background: var(--paper);\n  border-radius: 7px;\n}\n.bna .pair input,\n.bna .pair button {\n  font-weight: 600;\n  background: none;\n  border: 0;\n}\n.bna .pair input::placeholder {\n  opacity: 1;\n  color: var(--ink);\n}\n.bna h3,\n.bna p {\n  margin: 0;\n}\n.bna h3 {\n  font-size: 15px;\n  font-weight: 650;\n}\n.bna small,\n.bna p,\n.bna .legend,\n.bna .quiet {\n  font-size: 12px;\n  line-height: 1.65;\n  color: var(--dim);\n}\n.bna .quiet {\n  padding: 20px 0;\n  text-align: center;\n}\n.bna .pos,\n.bna a {\n  color: var(--green);\n}\n.bna .neg {\n  color: var(--red);\n}\n.bna .bench,\n.bna .two,\n.bna .kv {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 10px;\n}\n.bna .bench button {\n  display: grid;\n  gap: 3px;\n  justify-content: start;\n  text-align: left;\n  background: var(--paper);\n  border: 0;\n  border-radius: 12px;\n  padding: 13px;\n}\n.bna .bench b {\n  font-size: clamp(15px, 5.4cqw, 24px);\n  letter-spacing: -0.035em;\n}\n.bna .ratio {\n  height: 5px;\n  border-radius: 8px;\n  background: var(--red);\n  overflow: hidden;\n  margin: -5px 0 3px;\n}\n.bna .ratio i {\n  display: block;\n  height: 100%;\n  background: var(--green);\n}\n.bna .ticker {\n  display: grid;\n  grid-template-columns: 24px minmax(66px, 1fr) 1fr 1fr;\n  gap: 5px;\n  align-items: center;\n  text-align: right;\n  font-size: 13px;\n  min-height: 46px;\n  border-bottom: 1px solid var(--line);\n}\n.bna .ticker.title {\n  font-size: 12px;\n  min-height: 28px;\n  color: var(--dim);\n}\n.bna .trow {\n  background: transparent;\n  border: none;\n  grid-column: 2/5;\n  display: grid;\n  grid-template-columns: minmax(66px, 1fr) 1fr 1fr;\n  text-align: right;\n  gap: 5px;\n  padding: 8px 0;\n}\n.bna .trow:hover,\n.bna a.news:hover {\n  background: var(--paper);\n}\n.bna .ticker.title span:nth-child(2),\n.bna .trow span:first-child {\n  text-align: left;\n  display: grid;\n  gap: 1px;\n}\n.bna .trow small {\n  font-size: 11px;\n}\n.bna .card,\n.bna .empty {\n  border: 1px solid var(--line);\n  border-radius: 12px;\n  gap: 9px;\n}\n.bna .empty {\n  background: var(--paper);\n  border: 0;\n}\n.bna .warn,\n.bna .progressline {\n  display: block;\n  text-align: left;\n  border: none;\n  background: var(--gold);\n  color: var(--highlight);\n  padding: 10px 12px;\n  font-size: 12px;\n  border-radius: 8px;\n}\n.bna .progressline {\n  padding: 4px 8px;\n}\n.bna .kv > div {\n  display: grid;\n  gap: 3px;\n  min-width: 0;\n}\n.bna .big {\n  font-size: 24px;\n  font-weight: 600;\n}\n.bna .chart {\n  height: clamp(300px, 57cqw, 440px);\n  position: relative;\n}\n.bna .cursor {\n  min-height: 18px;\n  margin-bottom: -8px;\n}\n.bna .legend {\n  gap: 4px 12px;\n}\n.bna .line,\n.bna .news,\n.bna details {\n  padding: 9px 0;\n  border-bottom: 1px solid var(--line);\n  min-width: 0;\n}\n.bna a {\n  text-decoration: none;\n}\n.bna a.news {\n  color: inherit;\n  display: grid;\n  gap: 5px;\n  padding: 6px 1px 14px;\n  font-size: 14px;\n  line-height: 1.55;\n}\n.bna .depth {\n  position: relative;\n  font-size: 12px;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 4px 0;\n  gap: 4px;\n}\n.bna .depth i {\n  position: absolute;\n  right: 0;\n  inset-block: 1px;\n  opacity: 0.09;\n  background: currentColor;\n}\n.bna .depth span:last-child {\n  color: var(--ink);\n}\n.bna summary {\n  cursor: pointer;\n  font-weight: 500;\n}\n.bna details > *:not(summary) {\n  margin-top: 10px;\n}\n.bna pre {\n  background: var(--paper);\n  margin: 0;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  padding: 8px;\n  font:\n    12px/1.6 ui-monospace,\n    monospace;\n  border-radius: 6px;\n}\n.bna .review {\n  border-color: var(--green);\n}\n@container (max-width:350px) {\n  .bna main,\n  .bna header {\n    padding-inline: 9px;\n  }\n  .bna .ticker,\n  .bna .depth {\n    font-size: 11px;\n  }\n  .bna .options button {\n    padding: 5px 6px;\n  }\n  .bna .row {\n    flex-wrap: wrap;\n  }\n  .bna .two {\n    gap: 5px;\n  }\n  .bna .bench button {\n    padding: 9px;\n  }\n  .bna .big {\n    font-size: 21px;\n  }\n}\n@container (min-width:600px) {\n  .bna .kv {\n    grid-template-columns: repeat(4, minmax(0, 1fr));\n  }\n  .bna main {\n    padding-inline: 22px;\n  }\n  .bna .bench button {\n    grid-template-columns: 1fr auto;\n    align-items: center;\n  }\n  .bna .bench b {\n    grid-row: 2;\n    grid-column: 1/-1;\n    white-space: nowrap;\n  }\n}\n.bna .bnStack,\n.bna .bnAdvanced[open] {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  min-width: 0;\n}\n.bna .bnAdvanced[open] > :not(summary) {\n  margin-top: 9px;\n}\n.bna .bnAdvanced summary {\n  font-weight: 550;\n  padding: 6px 0;\n}\n.bna .bnSwitch {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  cursor: pointer;\n  color: var(--ink);\n  font-size: 13px;\n}\n.bna .bnSwitch input {\n  flex: none;\n  width: 17px;\n  height: 17px;\n  accent-color: var(--brand);\n}\n.bna .bnTool {\n  justify-content: space-between;\n  text-align: left;\n  gap: 10px;\n  padding: 12px;\n  border-radius: 11px;\n}\n.bna .bnTool span:first-child {\n  display: grid;\n  min-width: 0;\n  gap: 3px;\n}\n.bna .bnTag {\n  flex: none;\n  font-size: 11px;\n  line-height: 1.5;\n  background: var(--gold);\n  color: var(--highlight);\n  padding: 3px 7px;\n  border-radius: 6px;\n}\n.bna .bnTag.read {\n  background: var(--tint);\n  color: var(--green);\n}\n.bna .bnTag.internal,\n.bna .bnTag.credentials {\n  background: var(--paper);\n  color: var(--dim);\n}\n.bna .bnTag.review {\n  color: var(--red);\n}\n.bna .bnField > span {\n  display: flex;\n  gap: 6px;\n  flex-wrap: wrap;\n  align-items: center;\n  color: var(--ink);\n  font-weight: 550;\n}\n.bna .bnField small {\n  font-weight: 400;\n  font-size: 11px;\n}\n.bna textarea {\n  max-width: 100%;\n  color: var(--ink);\n  padding: 10px;\n  background: var(--paper);\n  border: 1px solid var(--line);\n  border-radius: 8px;\n  resize: vertical;\n  font-size: 12px;\n}\n.bna .bnGreen,\n.bna button.bnGreen {\n  color: var(--green);\n}\n.bna .bnRed,\n.bna button.bnRed {\n  color: var(--red);\n}\n.bna .bnSide {\n  font-weight: 600;\n  padding: 10px;\n}\n.bna .bnSide[aria-pressed='true'],\n.bna .bnSubmit {\n  background: var(--green);\n  color: var(--bg);\n  border-color: transparent;\n}\n.bna .bnSide.bnRed[aria-pressed='true'],\n.bna button.sell {\n  background: var(--red);\n  color: var(--bg);\n  border-color: transparent;\n}\n.bna .bnTape,\n.bna .bnTriple {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 8px;\n}\n.bna .bnTriple {\n  grid-template-columns: repeat(3, minmax(0, 1fr));\n}\n.bna .bnTape button {\n  padding: 10px;\n  align-items: flex-start;\n  flex-direction: column;\n  background: var(--paper);\n  border: 0;\n}\n.bna .bnTape button:disabled {\n  opacity: 1;\n  cursor: default;\n}\n.bna .bnTape b {\n  font-size: 17px;\n  letter-spacing: -0.3px;\n}\n.bna .bnRatio input {\n  accent-color: var(--green);\n  padding: 0;\n  margin: 5px 0 9px;\n}\n.bna .bnRatio button {\n  flex: 1;\n}\n.bna progress {\n  width: 100%;\n  accent-color: var(--green);\n}\n.bna.bnChat {\n  background: transparent;\n  height: auto;\n  max-width: 520px;\n  margin: 10px 0;\n  overflow: visible;\n}\n.bna.bnChat .card {\n  border: 1px solid var(--line);\n  background: var(--bg);\n  border-radius: 14px;\n}\n.bna .bnReview {\n  width: min(420px, 92vw);\n  max-height: 88vh;\n  overflow: auto;\n  box-shadow: 0 18px 60px #0004;\n  background: var(--bg);\n  color: var(--ink);\n  padding: 22px;\n  border-radius: 16px;\n  border: 1px solid var(--line);\n  font: inherit;\n}\n.bna .bnReview::backdrop {\n  background: rgba(6, 15, 20, 0.5);\n  backdrop-filter: blur(3px);\n}\n.bna .bnReview h3 {\n  font-size: 17px;\n}\n.bna .bnStack pre {\n  max-height: 330px;\n  overflow: auto;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n.bna .bnStack > .row {\n  flex-wrap: wrap;\n}\n.bna .bnStack .two,\n.bna .card .two {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 8px;\n}\n.bna .bnStack .two > * {\n  min-width: 0;\n}\n@container (max-width:360px) {\n  .bna .bnField small {\n    font-size: 10px;\n  }\n  .bna .bnStack .bnTape b {\n    font-size: 15px;\n  }\n  .bna .pair {\n    width: 42%;\n  }\n  .bna main {\n    padding: 12px;\n  }\n}\n.bna .pairList,\n.bna .left21,\n.bna .setting21,\n.bna .calc21,\n.bna .depth21 {\n  display: flex;\n  flex-direction: column;\n  gap: 9px;\n  min-width: 0;\n}\n.bna .pairList {\n  padding: 12px;\n  border: 1px solid var(--line);\n  border-radius: 12px;\n  max-height: 440px;\n  overflow: auto;\n}\n.bna .pairline,\n.bna .pairTitle {\n  display: flex;\n  align-items: center;\n}\n.bna .pairline button:last-child {\n  display: grid;\n  grid-template-columns: 1.2fr 1fr 0.7fr;\n  flex: 1;\n  text-align: right;\n  border: 0;\n  padding: 6px;\n}\n.bna .pairline b {\n  text-align: left;\n}\n.bna .pairTitle button:first-child {\n  font-size: 19px;\n  letter-spacing: -0.02em;\n  font-weight: 650;\n  gap: 6px;\n  border: 0;\n  padding: 0;\n}\n.bna .pairTitle small {\n  font-weight: 500;\n  background: var(--paper);\n  padding: 2px 4px;\n  border-radius: 4px;\n  font-size: 11px;\n}\n.bna .sheet21 {\n  display: grid;\n  grid-template-columns: minmax(0, 1.48fr) minmax(0, 1fr);\n  gap: clamp(10px, 4cqw, 30px);\n  align-items: start;\n}\n.bna .fold21 {\n  grid-template-columns: 1fr;\n}\n.bna .ctrl21,\n.bna .price21 {\n  display: grid;\n  grid-template-columns: repeat(3, minmax(0, 1fr));\n  gap: 6px;\n}\n.bna .ctrl21 > * {\n  background: var(--paper);\n  padding: 6px 1px;\n  text-align: center;\n  border-radius: 6px;\n  font-size: 12px;\n  border: 0;\n  font-weight: 600;\n}\n.bna .setting21 {\n  border: 1px solid var(--line);\n  padding: 8px;\n  border-radius: 9px;\n}\n.bna .setting21 .row {\n  flex-wrap: wrap;\n  gap: 3px;\n}\n.bna .setting21 button {\n  padding: 4px 5px;\n  font-size: 12px;\n}\n.bna .left21 .options {\n  gap: 2px;\n  background: var(--paper);\n  border-radius: 8px;\n  padding: 3px;\n}\n.bna .left21 .options button {\n  flex: 1;\n  font-size: 13px;\n  padding: 5px 2px;\n}\n.bna .left21 .options button[aria-pressed='true'] {\n  background: var(--bg);\n  box-shadow: 0 1px 3px #0001;\n}\n.bna .price21 {\n  grid-template-columns: minmax(0, 1fr) auto;\n}\n.bna .price21 button,\n.bna .left21 > select,\n.bna .price21 label,\n.bna .amount21 {\n  border: none;\n  background: var(--paper);\n  border-radius: 8px;\n  padding: 7px 10px;\n  gap: 0;\n}\n.bna .left21 > select {\n  height: 38px;\n  font-weight: 600;\n}\n.bna .price21 input,\n.bna .amount21 input,\n.bna .amount21 select {\n  border: none;\n  padding: 0;\n  background: transparent;\n  font-size: 16px;\n  font-weight: 600;\n}\n.bna .amount21 select {\n  font-size: 12px;\n  color: var(--dim);\n  font-weight: 500;\n  margin-bottom: 3px;\n}\n.bna .slider21 input,\n.bna .setting21 input[type='range'] {\n  padding: 0;\n  accent-color: var(--brand);\n  margin: 5px 0;\n  cursor: pointer;\n}\n.bna .slider21 .between {\n  gap: 3px;\n}\n.bna .slider21 button {\n  font-size: 11px;\n  flex: 1;\n  padding: 4px 0;\n  border: 0;\n  background: var(--paper);\n}\n.bna .slider21 button[aria-pressed='true'] {\n  background: var(--tint);\n}\n.bna .left21 .between select {\n  width: auto;\n  font-size: 12px;\n  padding: 4px;\n  border: none;\n}\n.bna .calc21 {\n  gap: 2px;\n}\n.bna .data21 {\n  display: flex;\n  justify-content: space-between;\n  gap: 3px;\n  font-size: 12px;\n  color: var(--dim);\n  flex-wrap: wrap;\n}\n.bna .data21 b {\n  color: var(--ink);\n  margin-left: auto;\n  font-weight: 500;\n  text-align: right;\n}\n.bna .left21 .order21 {\n  position: relative;\n  padding: 11px 5px;\n  color: white;\n  border: none;\n  min-height: 42px;\n  border-radius: 9px;\n}\n.bna .order21 b {\n  font-size: 15px;\n  letter-spacing: 0.04em;\n}\n.bna .order21 span {\n  position: absolute;\n  right: 9px;\n  font-size: 11px;\n}\n.bna .buy21 {\n  background: #008564;\n}\n.bna .sell21 {\n  background: #d23b51;\n}\n.bna .buy21:hover,\n.bna .sell21:hover {\n  filter: brightness(1.1);\n}\n.bna .depth21 {\n  text-align: right;\n  font-size: 12px;\n  gap: 2px;\n  font-variant-numeric: tabular-nums;\n}\n.bna .depth21 .between {\n  margin: 6px 0 1px;\n}\n.bna .depth21 .between > :first-child {\n  text-align: left;\n}\n.bna .depth21 .level {\n  position: relative;\n  justify-content: space-between;\n  border: none;\n  border-radius: 2px;\n  padding: 4px 2px;\n  font-size: clamp(11px, 2.8cqw, 14px);\n}\n.bna .level i {\n  background: currentColor;\n  opacity: 0.12;\n  position: absolute;\n  inset: 0 0 0 auto;\n}\n.bna .level span:last-child {\n  color: var(--ink);\n}\n.bna .mid21 {\n  display: grid;\n  text-align: center;\n  margin: 8px 0;\n}\n.bna .mid21 strong {\n  font-size: clamp(16px, 4cqw, 24px);\n  letter-spacing: -0.02em;\n}\n.bna .advanced21 {\n  border-bottom: 1px solid var(--line);\n  padding: 5px 0 10px;\n}\n.bna .advanced21 summary {\n  color: var(--dim);\n  font-size: 12px;\n}\n.bna .advanced21[open] > * {\n  margin: 6px 0;\n}\n@container (max-width:440px) {\n  .bna main,\n  .bna header {\n    padding-inline: 10px;\n  }\n  .bna .sheet21 {\n    gap: 10px;\n  }\n  .bna .left21 {\n    gap: 7px;\n  }\n  .bna .left21 .options button {\n    font-size: 12px;\n  }\n  .bna .ctrl21 {\n    gap: 3px;\n  }\n  .bna .price21 button,\n  .bna .price21 label,\n  .bna .amount21 {\n    padding: 6px;\n  }\n  .bna .depth21,\n  .bna .depth21 small,\n  .bna .data21 {\n    font-size: 11px;\n  }\n  .bna .level span {\n    letter-spacing: -0.035em;\n  }\n  .bna .order21 span {\n    display: none;\n  }\n  .bna .left21 .between {\n    gap: 3px;\n  }\n  .bna .depth21 .level {\n    padding: 4px 0;\n    gap: 1px;\n  }\n}\n@container (max-width:320px) {\n  .bna .sheet21 {\n    grid-template-columns: 1fr;\n  }\n  .bna .pairTitle button:first-child {\n    font-size: 16px;\n  }\n}\n\n.bna[data-theme='dark'] {\n  --bg: #151b1d;\n  --paper: #1d2628;\n  --ink: #e7eeed;\n  --dim: #9faeb1;\n  --line: #303b3f;\n  --green: #4fd3ad;\n  --red: #fb847c;\n  --tint: #173831;\n  --highlight: #f2cf81;\n  --gold: #362d18;\n  --brand: #85dfc0;\n  --on: #082b23;\n  color-scheme: dark;\n}\n.bna[data-theme='light'] {\n  --bg: #fff;\n  --paper: #f5f7f7;\n  --ink: #192426;\n  --dim: #667479;\n  --green: #007b63;\n  --red: #c34248;\n  --line: #e4e9e9;\n  --tint: #e6f5ef;\n  --highlight: #675225;\n  --gold: #fff5d8;\n  --brand: #075c4d;\n  --on: #fff;\n  color-scheme: light;\n}\n\n.bna .ctrl21.contract22 {\n  grid-template-columns: 1fr 1.35fr 1fr;\n}\n.bna .contract22 .multiple22 {\n  background: var(--gold);\n  color: var(--highlight);\n  white-space: nowrap;\n  gap: 2px;\n  font-weight: 700;\n}\n.bna .contract22 > * {\n  align-content: center;\n  min-height: 32px;\n}\n.bna .principal22 {\n  border-left: 2px solid var(--brand);\n  padding: 4px 7px;\n  background: var(--tint);\n  border-radius: 2px 6px 6px 2px;\n}\n.bna .principal22 .data21 {\n  color: var(--ink);\n  align-items: baseline;\n}\n.bna .principal22 b {\n  font-weight: 700;\n  font-size: 13px;\n}\n.bna .principal22 small {\n  font-size: 11px;\n  line-height: 1.4;\n  display: block;\n  color: var(--dim);\n}\n.bna dialog.leverage22 {\n  margin: 0;\n  position: fixed;\n  inset: auto;\n  padding: 8px 18px 20px;\n  border-radius: 22px 22px 0 0;\n  max-width: 100vw;\n  overscroll-behavior: contain;\n}\n.bna dialog.leverage22[open] {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n.bna .leverage22 > * {\n  flex-shrink: 0;\n}\n.bna .grip22 {\n  width: 40px;\n  height: 4px;\n  border-radius: 6px;\n  background: var(--line);\n  align-self: center;\n}\n.bna .leverage22 h3 {\n  margin: 0;\n  font-size: 18px;\n}\n.bna .leverage22 .between + small {\n  margin-top: -10px;\n}\n.bna .stepper22 {\n  display: grid;\n  grid-template-columns: 44px 1fr 44px;\n  background: var(--paper);\n  border-radius: 10px;\n  align-items: center;\n}\n.bna .stepper22 button {\n  height: 44px;\n  border: 0;\n  background: transparent;\n}\n.bna .stepper22 div {\n  justify-self: center;\n  display: flex;\n  align-items: center;\n  gap: 2px;\n  font-size: 18px;\n  font-weight: 600;\n}\n.bna .stepper22 input {\n  width: 4ch;\n  border: 0;\n  background: transparent;\n  padding: 4px 0;\n  color: var(--ink);\n  font: inherit;\n  text-align: center;\n}\n.bna .leverage22 input[type='range'] {\n  accent-color: var(--ink);\n  cursor: pointer;\n  margin: 2px 0 0;\n  padding: 0;\n  border: 0;\n}\n.bna .ticks22 {\n  display: flex;\n  justify-content: space-between;\n  gap: 3px;\n}\n.bna .ticks22 button {\n  font-size: 12px;\n  padding: 6px 2px;\n  flex: 1;\n  background: var(--paper);\n  border: 0;\n  white-space: nowrap;\n}\n.bna .ticks22 button[aria-pressed='true'] {\n  background: var(--ink);\n  color: var(--bg);\n}\n.bna .leverage22 .apply22 {\n  background: #f7ce32;\n  color: #181a20;\n  border: none;\n  font-size: 15px;\n  font-weight: 650;\n  min-height: 42px;\n  border-radius: 9px;\n}\n.bna .vault22 input {\n  padding: 10px;\n}\n@container (max-width:375px) {\n  .bna .contract22 > * {\n    font-size: 11px;\n  }\n  .bna .principal22 {\n    padding-inline: 5px;\n  }\n  .bna .principal22 .data21 b {\n    font-size: 12px;\n  }\n  .bna .leverage22 .ticks22 button {\n    font-size: 11px;\n  }\n}\n\n.bna .rs-panel,\n.bna .rs-box,\n.bna .rs-job,\n.bna .rs-panel details[open] {\n  display: flex;\n  flex-direction: column;\n  gap: 11px;\n  min-width: 0;\n}\n.bna .rs-panel details[open] > summary {\n  margin-bottom: 9px;\n}\n.bna .rs-panel details[open] > :not(summary) {\n  margin-top: 7px;\n}\n.bna .rs-grid,\n.bna .rs-tabs {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 9px;\n}\n.bna .rs-tabs {\n  grid-template-columns: repeat(3, minmax(0, 1fr));\n  gap: 4px;\n  padding: 4px;\n  background: var(--paper);\n  border-radius: 12px;\n}\n.bna .rs-tabs button {\n  background: transparent;\n  border: 1px solid transparent;\n  color: var(--dim);\n  padding: 7px 2px;\n}\n.bna .rs-tabs button[aria-pressed='true'] {\n  background: var(--bg);\n  color: var(--brand);\n  border-color: var(--line);\n  font-weight: 600;\n}\n.bna .rs-box,\n.bna .rs-job {\n  padding: 12px;\n  background: var(--paper);\n  border-radius: 12px;\n}\n.bna .rs-job {\n  gap: 5px;\n}\n.bna .rs-box small,\n.bna .rs-number small {\n  font-size: 12px;\n  font-weight: 400;\n  color: var(--dim);\n}\n.bna .rs-number {\n  font-size: 23px;\n  line-height: 1.2;\n  font-weight: 650;\n  letter-spacing: -0.4px;\n}\n.bna .rs-panel progress {\n  appearance: none;\n  width: 100%;\n  height: 6px;\n  border: none;\n  border-radius: 8px;\n  overflow: hidden;\n  background: var(--line);\n}\n.bna .rs-panel progress::-webkit-progress-bar {\n  background: var(--line);\n}\n.bna .rs-panel progress::-webkit-progress-value {\n  background: var(--green);\n}\n.bna .rs-panel textarea {\n  width: 100%;\n  min-width: 0;\n  resize: vertical;\n  padding: 10px;\n  border: 1px solid var(--line);\n  background: var(--paper);\n  color: var(--ink);\n  font:\n    12px/1.6 ui-monospace,\n    monospace;\n  border-radius: 9px;\n}\n.bna .rs-panel summary {\n  cursor: pointer;\n}\n.bna .rs-panel pre {\n  max-height: 350px;\n  overflow: auto;\n  white-space: pre-wrap;\n  word-break: break-word;\n}\n.bna .rs-factor,\n.bna .rs-rank {\n  display: grid;\n  align-items: center;\n  grid-template-columns: minmax(0, 1fr) auto auto;\n  gap: 12px;\n  text-align: right;\n}\n.bna .rs-factor span,\n.bna .rs-rank b {\n  text-align: left;\n}\n.bna button.rs-rank {\n  grid-template-columns: 22px minmax(0, 1fr) auto auto;\n  border-width: 0 0 1px;\n  padding: 9px 2px;\n  border-radius: 0;\n}\n.bna button.rs-rank small:last-child {\n  grid-column: 3/5;\n  max-width: 130px;\n}\n.bna .rs-panel .kv {\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n}\n.bna .rs-panel .row.tags button[aria-pressed='true'] {\n  color: var(--brand);\n  background: var(--tint);\n}\n.bna .rs-panel input[type='date'] {\n  min-width: 0;\n  max-width: 100%;\n  font-size: 12px;\n}\n@container (min-width:600px) {\n  .bna .rs-panel .kv {\n    grid-template-columns: repeat(4, minmax(0, 1fr));\n  }\n}\n\n.bna .feedback304 {\n  position: absolute;\n  inset: calc(100% + 8px) 12px auto;\n  max-height: 96px;\n  overflow: auto;\n  padding: 10px 14px;\n  border-radius: 10px;\n  background: var(--ink);\n  color: var(--bg);\n  box-shadow: 0 3px 12px #0002;\n  white-space: normal;\n}\n.bna .feedback304:hover {\n  background: var(--ink);\n  opacity: 0.95;\n}\n.bna .pending304 {\n  display: grid;\n  gap: 8px;\n  scroll-margin-top: 110px;\n  grid-template-columns: minmax(0, 1fr);\n}\n.bna .pending304 .row {\n  flex-wrap: wrap;\n}\n.bna .pending304 button {\n  background: var(--bg);\n  color: var(--ink);\n}\n\n/* Hook monitor */\n.bna .hookList {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 10px;\n  margin-top: 5px;\n}\n.bna .hookHeading b {\n  font-size: 14px;\n}\n.bna .hookHeading svg,\n.bna .hookHeading span {\n  color: var(--green);\n}\n.bna .hookHeading span,\n.bna .hookRule div,\n.bna .hookMeta,\n.bna .hookLast,\n.bna .hookActions button,\n.bna .hookDetail {\n  font-size: 12px;\n}\n.bna .hookCard {\n  padding: 12px 13px 7px;\n  border-radius: 12px;\n  border: 1px solid var(--line);\n}\n.bna .hookCard b {\n  font-size: 14px;\n}\n.bna .hookBadge,\n.bna .hookKind,\n.bna .hookGroups summary span {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  font-size: 11px;\n  border-radius: 6px;\n  background: var(--paper);\n  color: var(--dim);\n  padding: 2px 7px;\n  font-weight: 550;\n}\n.bna .hookBadge {\n  border-radius: 12px;\n  padding: 3px 9px;\n}\n.bna .hookBadge::before {\n  content: '';\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: currentColor;\n}\n.bna .hookBadge[data-status='active'] {\n  color: var(--green);\n  background: var(--tint);\n}\n.bna .hookBadge[data-status='paused'] {\n  color: var(--highlight);\n  background: var(--gold);\n}\n.bna .hookRule {\n  margin: 8px 0 7px;\n}\n.bna .hookRule strong {\n  font-weight: 550;\n}\n.bna .hookRule div {\n  margin-top: 2px;\n}\n.bna .hookMeta,\n.bna .hookMeta span {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n.bna .hookMeta,\n.bna .hookLast {\n  color: var(--dim);\n}\n.bna .hookMeta span + span::before {\n  content: '\xB7';\n}\n.bna .hookLast {\n  margin-top: 2px;\n}\n.bna .hookActions {\n  margin-top: 9px;\n  padding-top: 5px;\n  border-top: 1px solid var(--line);\n  gap: 4px;\n}\n.bna .hookActions button {\n  gap: 4px;\n  color: var(--dim);\n  padding: 5px 7px;\n  border: none;\n  border-radius: 6px;\n}\n.bna .hookActions > button {\n  margin-left: -6px;\n  color: var(--green);\n}\n.bna .hookActions .row {\n  gap: 3px;\n}\n.bna .hookActions .row button:last-child:hover {\n  color: var(--red);\n}\n.bna .hookGroups summary {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 3px 0;\n}\n.bna .hookGroups summary::-webkit-details-marker {\n  display: none;\n}\n.bna .hookGroups summary svg {\n  color: var(--dim);\n}\n.bna .hookGroups summary svg:last-child {\n  margin-left: auto;\n}\n.bna .hookGroups details[open] > summary svg:last-child,\n.bna .hookActions button[aria-expanded='true'] svg {\n  transform: rotate(180deg);\n}\n.bna .hookGroups small {\n  display: block;\n  color: var(--dim);\n}\n.bna .hookDetail {\n  margin: 6px 0;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n.bna .hookDetail b {\n  display: block;\n  margin: 8px 0 4px;\n  font-size: 12px;\n}\n.bna .hookDetail dl {\n  display: grid;\n  grid-template-columns: auto minmax(0, 1fr);\n  gap: 5px 12px;\n  margin: 10px 0 0;\n  padding-top: 9px;\n  border-top: 1px solid var(--line);\n}\n.bna .hookDetail dt {\n  color: var(--dim);\n}\n.bna .hookDetail dd {\n  margin: 0;\n}\n";

// src/client/index.tsx
var pages = {
  \u5E02\u573A: (ctx) => ctx.m === "cm" ? /* @__PURE__ */ import_react13.default.createElement(PairList, { ctx }) : /* @__PURE__ */ import_react13.default.createElement(Board, { ...ctx }),
  \u884C\u60C5: Quotes,
  \u8D44\u8BAF: News,
  \u8D26\u6237: Account,
  \u4EA4\u6613: Trade,
  \u63D0\u9192: Alerts,
  \u7B56\u7565\u7814\u7A76: ResearchPanel,
  \u8BBE\u7F6E: Settings
};
function Board({ m: m2, go, rev, run, nav }) {
  const [view, V2] = (0, import_react13.useState)("volume"), [q2, Q2] = (0, import_react13.useState)(nav.q || ""), [quote, setQuote] = (0, import_react13.useState)(nav.quote || "USDT"), [limit, setLimit] = (0, import_react13.useState)(60), [window2, W2] = (0, import_react13.useState)("5"), [min2, M2] = (0, import_react13.useState)("0");
  const [filter, F2] = (0, import_react13.useState)(nav.q || "");
  const all = !!filter.trim() || view === "watch" || quote === "all";
  (0, import_react13.useEffect)(() => setLimit(60), [filter, view, window2, min2, quote]);
  (0, import_react13.useEffect)(() => {
    const id = setTimeout(() => F2(q2), 220);
    return () => clearTimeout(id);
  }, [q2]);
  const sort = view === "watch" ? "volume" : view === "fall" ? "change" : view === "p" || view === "v" ? view + window2 : view;
  const { data: d2, error } = useData(
    "market_overview",
    {
      market: m2,
      sort,
      limit,
      quote,
      asc: view === "fall",
      q: filter,
      favorites: view === "watch",
      minVolume: min2
    },
    3500,
    rev
  );
  const total = d2 ? d2.up + d2.down : 0;
  return /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("h3", null, "\u5E02\u573A\u5168\u666F"), /* @__PURE__ */ import_react13.default.createElement("small", null, d2?.live ? "\u25CF \u5B9E\u65F6\u6D41" : "\u5FEB\u7167", " \xB7 ", time(d2?.asOf))), d2?.partial && /* @__PURE__ */ import_react13.default.createElement("div", { className: "warn" }, "REST \xB7 ", d2.error, "\u3002\u4EE5\u4E0B\u4E3A\u516C\u5F00\u63A8\u9001\uFF0C\u8986\u76D6\u8303\u56F4\u968F\u66F4\u65B0\u53D8\u5316\uFF0C\u5386\u53F2\u6570\u636E\u548C\u4EA4\u6613\u89C4\u5219\u53EF\u80FD\u7F3A\u5931\u3002"), /* @__PURE__ */ import_react13.default.createElement(Wait, { error: error || !d2?.partial && d2?.error, ready: d2?.asOf }, /* @__PURE__ */ import_react13.default.createElement("div", { className: "bench" }, d2?.bench.map((r2) => /* @__PURE__ */ import_react13.default.createElement("button", { key: r2.symbol, onClick: () => go("\u884C\u60C5", { symbol: r2.symbol }) }, /* @__PURE__ */ import_react13.default.createElement("span", null, r2.symbol.slice(0, -4), " ", /* @__PURE__ */ import_react13.default.createElement("small", null, "/ USDT")), /* @__PURE__ */ import_react13.default.createElement("b", null, fmt(r2.price)), /* @__PURE__ */ import_react13.default.createElement("span", { className: tone(r2.change) }, signed(r2.change), " ", /* @__PURE__ */ import_react13.default.createElement("small", null, "24h")), r2.mark && /* @__PURE__ */ import_react13.default.createElement("small", { style: { gridColumn: "1 / -1" } }, "\u6807\u8BB0 ", fmt(r2.mark.markPrice, 4), " \xB7 \u8D39\u7387", " ", r2.mark.lastFundingRate ? fmt(+r2.mark.lastFundingRate * 100, 5) + "%" : "\u2014")))), total > 0 && /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("span", { className: "pos" }, "\u4E0A\u6DA8 ", d2.up), /* @__PURE__ */ import_react13.default.createElement("small", null, "24 \u5C0F\u65F6\u6DA8\u8DCC\u5206\u5E03"), /* @__PURE__ */ import_react13.default.createElement("span", { className: "neg" }, "\u4E0B\u8DCC ", d2.down)), /* @__PURE__ */ import_react13.default.createElement("div", { className: "ratio" }, /* @__PURE__ */ import_react13.default.createElement("i", { style: { width: d2.up / total * 100 + "%" } })))), /* @__PURE__ */ import_react13.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react13.default.createElement(
    "input",
    {
      "aria-label": "\u641C\u7D22\u4EA4\u6613\u5BF9",
      placeholder: "\u641C\u7D22\u4EA4\u6613\u5BF9",
      value: q2,
      onChange: (e2) => Q2(e2.target.value)
    }
  ), /* @__PURE__ */ import_react13.default.createElement("select", { "aria-label": "\u6700\u4F4E\u6210\u4EA4\u989D", value: min2, onChange: (e2) => M2(e2.target.value) }, /* @__PURE__ */ import_react13.default.createElement("option", { value: "0" }, "\u5168\u90E8\u6210\u4EA4\u989D"), /* @__PURE__ */ import_react13.default.createElement("option", { value: "1000000" }, "\u2265 100 \u4E07"), /* @__PURE__ */ import_react13.default.createElement("option", { value: "10000000" }, "\u2265 1000 \u4E07"), /* @__PURE__ */ import_react13.default.createElement("option", { value: "100000000" }, "\u2265 1 \u4EBF"))), !filter.trim() && view !== "watch" && /* @__PURE__ */ import_react13.default.createElement(Options, { items: { USDT: "USDT \u8BA1\u4EF7", USDC: "USDC \u8BA1\u4EF7", all: "\u5168\u90E8\u8BA1\u4EF7" }, value: quote, onChange: setQuote }), all && /* @__PURE__ */ import_react13.default.createElement("small", null, "\u6210\u4EA4\u989D\u6309\u5404\u81EA\u8BA1\u4EF7\u5E01\u7EDF\u8BA1\uFF0C\u672A\u6298\u7B97\u6C47\u7387\u3002"), /* @__PURE__ */ import_react13.default.createElement(
    Options,
    {
      value: view,
      items: {
        volume: "\u6210\u4EA4\u989D",
        watch: "\u81EA\u9009",
        change: "\u6DA8\u5E45",
        fall: "\u8DCC\u5E45",
        p: "\u77ED\u65F6",
        v: "\u653E\u91CF",
        ...m2 === "um" ? { oiChange: "\u6301\u4ED3\u91CF" } : {}
      },
      onChange: V2
    }
  ), ["p", "v"].includes(view) && /* @__PURE__ */ import_react13.default.createElement(Options, { items: { "1": "1 \u5206\u949F", "5": "5 \u5206\u949F", "15": "15 \u5206\u949F" }, value: window2, onChange: W2 }), d2 && /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("small", null, "\u8986\u76D6 ", d2.covered, " / ", d2.total, " \xB7", " ", view === "oiChange" ? "5 \u5206\u949F OI \u53D8\u5316" : view === "v" ? "\u4E0E\u524D\u4E00\u7B49\u957F\u7A97\u53E3\u6BD4\u8F83" : "\u6309\u6210\u4EA4\u989D\u7B5B\u9009"), /* @__PURE__ */ import_react13.default.createElement("small", null, all ? "\u5168\u90E8\u8BA1\u4EF7" : quote)), /* @__PURE__ */ import_react13.default.createElement("div", { className: "list" }, /* @__PURE__ */ import_react13.default.createElement("div", { className: "ticker title" }, /* @__PURE__ */ import_react13.default.createElement("span", null), /* @__PURE__ */ import_react13.default.createElement("span", null, "\u4EA4\u6613\u5BF9"), /* @__PURE__ */ import_react13.default.createElement("span", null, "\u6700\u65B0\u4EF7"), /* @__PURE__ */ import_react13.default.createElement("span", null, view === "volume" ? "\u6210\u4EA4\u989D" : view === "v" ? "\u653E\u91CF" : view === "oiChange" ? "OI \u53D8\u5316" : view === "p" ? "\u6DA8\u8DCC\u5E45" : "24h")), d2.rows.map((r2) => {
    const change = ["watch", "fall"].includes(view) ? r2.change : r2[sort];
    return /* @__PURE__ */ import_react13.default.createElement("div", { className: "ticker", key: r2.symbol }, /* @__PURE__ */ import_react13.default.createElement(
      "button",
      {
        "aria-label": "\u81EA\u9009 " + r2.symbol,
        className: "star",
        onClick: () => run(() => api("watch", { market: m2, symbol: r2.symbol }))
      },
      /* @__PURE__ */ import_react13.default.createElement(
        Star,
        {
          size: 15,
          fill: r2.favorite ? "#dda726" : "none",
          color: r2.favorite ? "#dda726" : "currentColor"
        }
      )
    ), /* @__PURE__ */ import_react13.default.createElement("button", { className: "trow", onClick: () => go("\u884C\u60C5", { symbol: r2.symbol }) }, /* @__PURE__ */ import_react13.default.createElement("span", null, /* @__PURE__ */ import_react13.default.createElement("b", null, all ? r2.symbol : r2.symbol.replace(new RegExp(quote + "$"), "")), /* @__PURE__ */ import_react13.default.createElement("small", null, view === "volume" ? signed(r2.change) : compact(r2.volume))), /* @__PURE__ */ import_react13.default.createElement("span", null, fmt(r2.price)), /* @__PURE__ */ import_react13.default.createElement("span", { className: view === "volume" ? "" : tone(change) }, view === "volume" ? compact(change) : view === "v" ? fmt(change, 2) + "\xD7" : signed(change))));
  })), d2.rows.length < d2.covered && /* @__PURE__ */ import_react13.default.createElement("button", { onClick: () => setLimit((n) => n + 60) }, "\u52A0\u8F7D\u66F4\u591A\u4EA4\u6613\u5BF9"), !d2.rows.length && !d2.error && /* @__PURE__ */ import_react13.default.createElement("p", { className: "quiet" }, view === "watch" ? "\u70B9\u51FB\u4EA4\u6613\u5BF9\u65C1\u7684\u661F\u6807\u6DFB\u52A0\u81EA\u9009\u3002" : d2.total ? "\u5C1A\u5728\u79EF\u7D2F\u5B8C\u6574\u65F6\u95F4\u7A97\u53E3\uFF0C\u7F3A\u5931\u6570\u636E\u4E0D\u53C2\u4E0E\u6392\u540D\u3002" : "\u6CA1\u6709\u5339\u914D\u7684\u4EA4\u6613\u5BF9")));
}
function News({ rev, nav }) {
  const [q2, Q2] = (0, import_react13.useState)(nav.q || ""), [n, more] = (0, import_react13.useState)(60), [src, S2] = (0, import_react13.useState)("");
  (0, import_react13.useEffect)(() => more(60), [q2, src]);
  const keyword = newsKeyword(q2);
  const { data: d2, error } = useData("market_news", {}, 6e4, rev);
  const rows = d2?.rows.filter((r2) => r2.source.includes(src) && r2.title.toUpperCase().includes(keyword)) || [];
  return /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("h3", null, "\u65B0\u95FB\u5FEB\u8BAF"), /* @__PURE__ */ import_react13.default.createElement("a", { href: "https://www.binance.com/zh-CN/support/announcement", target: "_blank", rel: "noreferrer" }, "\u516C\u544A\u4E2D\u5FC3 \u2197")), /* @__PURE__ */ import_react13.default.createElement("input", { placeholder: "\u7B5B\u9009\u5E01\u79CD\u6216\u5173\u952E\u8BCD", value: q2, onChange: (e2) => Q2(e2.target.value) }), /* @__PURE__ */ import_react13.default.createElement(Options, { value: src, items: { "": "\u5168\u90E8", \u5E01\u5B89: "\u5E01\u5B89\u516C\u544A", PANews: "PANews" }, onChange: S2 }), /* @__PURE__ */ import_react13.default.createElement(Wait, { ready: d2, error: error || d2?.errors?.join(" \xB7 ") }, rows.slice(0, n).map((r2) => /* @__PURE__ */ import_react13.default.createElement("a", { className: "news", href: r2.url, target: "_blank", rel: "noopener noreferrer", key: String(r2.id) }, /* @__PURE__ */ import_react13.default.createElement("small", null, time(r2.ts, true), "\u3000\xB7\u3000", r2.source), /* @__PURE__ */ import_react13.default.createElement("span", null, r2.title, " \u2197"))), rows.length > n && /* @__PURE__ */ import_react13.default.createElement("button", { onClick: () => more((n2) => n2 + 60) }, "\u52A0\u8F7D\u66F4\u591A\u8D44\u8BAF"), !rows.length && /* @__PURE__ */ import_react13.default.createElement("p", { className: "quiet" }, "\u65E0\u5339\u914D\u7684\u8D44\u8BAF")));
}
function Alerts({ m: m2, s, run, status, statusError, go }) {
  const [tab, setTab] = (0, import_react13.useState)("hooks");
  const [rule, R2] = (0, import_react13.useState)("above"), [threshold, T2] = (0, import_react13.useState)("");
  const qMode = status.quant?.mode || "manual";
  const plans = status.quantSummary?.activePlans ?? [];
  const outbox = status.quantSummary?.outbox ?? [];
  const sessionTokens = status.quantSummary?.sessionTokens ?? [];
  return /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("h3", null, "\u63D0\u9192\u4E0E\u5524\u9192"), /* @__PURE__ */ import_react13.default.createElement("small", null, qMode === "live" ? "\u25CF AI \u5B9E\u76D8 UM" : qMode === "paper" ? "\u25CF AI \u6A21\u62DF\u76D8" : "\u624B\u52A8\u6A21\u5F0F")), /* @__PURE__ */ import_react13.default.createElement(
    Options,
    {
      value: tab,
      items: { hooks: "AI \u5524\u9192\u4E0E\u8BA1\u5212", alerts: "\u684C\u9762\u4EF7\u683C\u63D0\u9192" },
      onChange: (v2) => setTab(v2)
    }
  ), tab === "hooks" ? /* @__PURE__ */ import_react13.default.createElement("div", { className: "bnStack" }, qMode === "manual" && /* @__PURE__ */ import_react13.default.createElement("div", { className: "card" }, /* @__PURE__ */ import_react13.default.createElement("small", null, "\u5F53\u524D\u4E3A\u300C\u624B\u52A8\u786E\u8BA4\u300D\u6A21\u5F0F\u3002\u5982\u9700\u8FD0\u884C\u96F6 Token \u76EF\u76D8\u4E0E\u81EA\u4E3B\u4EA4\u6613\u8BA1\u5212\uFF0C\u53EF\u5728\u8BBE\u7F6E\u4E2D\u5207\u6362\u81F3\u6A21\u62DF\u76D8\u6216\u5B9E\u76D8\u3002"), /* @__PURE__ */ import_react13.default.createElement("button", { className: "sub", onClick: () => go("\u8BBE\u7F6E", {}) }, "\u524D\u5F80\u8BBE\u7F6E")), /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("b", null, "\u6D3B\u8DC3\u4EA4\u6613\u8BA1\u5212 \xB7 ", plans.length), qMode !== "manual" && /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      className: "sub",
      onClick: () => run(() => api("trade_plan", { action: "reconcile" }), "\u5DF2\u5B8C\u6210\u8BA1\u5212\u4E0E\u6301\u4ED3\u5BF9\u8D26")
    },
    "\u7ACB\u5373\u5BF9\u8D26"
  )), !plans.length && /* @__PURE__ */ import_react13.default.createElement("small", { className: "quiet" }, "\u5F53\u524D\u73AF\u5883\u4E0B\u6682\u65E0\u8FD0\u884C\u4E2D\u7684\u4EA4\u6613\u8BA1\u5212"), plans.map((p2) => /* @__PURE__ */ import_react13.default.createElement("div", { className: "card bnStack", key: p2.planId }, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("b", null, p2.symbol, " \xB7 ", p2.side, " (", p2.leverage, "\xD7)"), /* @__PURE__ */ import_react13.default.createElement("span", { className: "bnTag" }, p2.status)), /* @__PURE__ */ import_react13.default.createElement("small", null, "\u7B56\u7565 ", p2.strategyId, "@", p2.strategyVersion, " \xB7 \u6210\u4EA4 ", p2.filledQty, "/", p2.targetQty, " @", " ", p2.avgEntryPrice || p2.entryPrice || "\u5E02\u4EF7"), /* @__PURE__ */ import_react13.default.createElement("small", null, "\u6B62\u635F\u4FDD\u62A4 ", p2.stopLossPrice, p2.takeProfitPrice ? ` \xB7 \u6B62\u76C8 ${p2.takeProfitPrice}` : "", " \xB7 MFE ", fmt(p2.mfeUsdt, 2), " / MAE", " ", fmt(p2.maeUsdt, 2)), /* @__PURE__ */ import_react13.default.createElement("small", null, "\u76EF\u76D8\u4E13\u5458 ", p2.managerSessionId ? `\u5DF2\u5C31\u4F4D (${String(p2.managerSessionId).slice(0, 8)})` : "\u5F85\u89E6\u53D1/\u81EA\u68C0", " \xB7 \u7BA1\u5355\u54E8\u5175", " ", Number(p2.activeHookCount ?? 0), " \u4E2A"), p2.lastError && /* @__PURE__ */ import_react13.default.createElement("small", { className: "warn" }, p2.lastError), /* @__PURE__ */ import_react13.default.createElement("div", { className: "row" }, Number(p2.filledQty) > Number(p2.closedQty) ? /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      onClick: () => run(() => api("trade_plan", { action: "close", planId: p2.planId, reason: "MANUAL_PANEL_CLOSE" }), "\u5DF2\u6267\u884C\u5E73\u4ED3")
    },
    "\u5E02\u4EF7\u5E73\u4ED3"
  ) : /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      className: "sub",
      onClick: () => run(() => api("trade_plan", { action: "cancel", planId: p2.planId, reason: "MANUAL_PANEL_CANCEL" }), "\u5DF2\u64A4\u9500\u672A\u6210\u4EA4\u5165\u573A\u5355")
    },
    "\u64A4\u9500\u6302\u5355"
  )))), /* @__PURE__ */ import_react13.default.createElement(
    HookList,
    {
      key: qMode + "/" + (status.quant?.boundLiveUid ?? ""),
      hooks: status.quantSummary?.hooks,
      historyCount: status.quantSummary?.hookHistoryCount,
      stale: Boolean(statusError),
      manual: qMode === "manual",
      run
    }
  ), sessionTokens.length > 0 && /* @__PURE__ */ import_react13.default.createElement("div", { className: "card bnStack" }, /* @__PURE__ */ import_react13.default.createElement("b", null, "\u4F1A\u8BDD\u4E0A\u4E0B\u6587\u9065\u6D4B\uFF08\u4EC5\u8F6F\u63D0\u793A\uFF0C\u4E0D\u62E6\u622A\u5524\u9192\uFF09"), sessionTokens.map((t) => {
    const used = t.pressureTokens ?? t.totalTokens ?? 0;
    return /* @__PURE__ */ import_react13.default.createElement("small", { key: t.sessionId }, "\u4F1A\u8BDD ", String(t.sessionId).slice(0, 8), " \xB7 ~", fmt(used, 0), " Tokens", t.contextWindow ? ` / ${fmt(t.contextWindow, 0)} (${t.ratioPct ?? "?"}%)` : "", t.ratioPct != null && t.ratioPct >= 75 ? " \xB7 \u5EFA\u8BAE\u7A7A\u95F2\u65F6 /compact" : "");
  })), outbox.length > 0 && /* @__PURE__ */ import_react13.default.createElement("details", null, /* @__PURE__ */ import_react13.default.createElement("summary", null, "\u6700\u8FD1\u5524\u9192\u6295\u9012\u961F\u5217 (", outbox.length, ")"), outbox.map((o2) => /* @__PURE__ */ import_react13.default.createElement("div", { className: "line", key: o2.id }, /* @__PURE__ */ import_react13.default.createElement("small", null, "[", o2.status, "] ", time(o2.createdAt, true), " \xB7 ", o2.summary))))) : /* @__PURE__ */ import_react13.default.createElement(import_react13.default.Fragment, null, /* @__PURE__ */ import_react13.default.createElement("small", null, "\u4EC5\u5728 DSH \u8FD0\u884C\u3001\u6570\u636E\u6709\u6548\u65F6\u76D1\u63A7\u3002\u9996\u6B21\u91C7\u6837\u5EFA\u7ACB\u57FA\u51C6\uFF0C\u4EF7\u683C\u7A7F\u8D8A\u540E\u53D1\u9001\u684C\u9762\u901A\u77E5\u3002"), /* @__PURE__ */ import_react13.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react13.default.createElement("select", { value: rule, onChange: (e2) => R2(e2.target.value) }, Object.entries(intervalLabel).map(([k2, l2]) => /* @__PURE__ */ import_react13.default.createElement("option", { key: k2, value: k2 }, l2))), /* @__PURE__ */ import_react13.default.createElement("input", { value: threshold, inputMode: "decimal", placeholder: "\u9608\u503C", onChange: (e2) => T2(e2.target.value) })), /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      className: "accent",
      disabled: !threshold,
      onClick: () => run(async () => {
        await api("alert_manage", { action: "add", market: m2, symbol: s, rule, threshold });
        T2("");
      }, "\u63D0\u9192\u5DF2\u4FDD\u5B58")
    },
    "\u4E3A ",
    s,
    " \u6DFB\u52A0\u63D0\u9192"
  ), status.alerts?.map((a2) => /* @__PURE__ */ import_react13.default.createElement("div", { className: "between line", key: a2.id }, /* @__PURE__ */ import_react13.default.createElement("span", null, a2.symbol, " \xB7 ", a2.market === "um" ? "\u5408\u7EA6" : "\u73B0\u8D27", /* @__PURE__ */ import_react13.default.createElement("br", null), intervalLabel[a2.rule], " ", a2.threshold, /* @__PURE__ */ import_react13.default.createElement("br", null), /* @__PURE__ */ import_react13.default.createElement("small", null, a2.fired ? (["above", "below"].includes(a2.rule) ? "\u4E0A\u6B21\u89E6\u53D1\uFF0C\u7EE7\u7EED\u76D1\u6D4B " : "\u5DF2\u89E6\u53D1 ") + time(a2.fired, true) : "\u7B49\u5F85\u89E6\u53D1")), /* @__PURE__ */ import_react13.default.createElement("button", { onClick: () => run(() => api("alert_manage", { action: "remove", id: a2.id })) }, "\u5220\u9664")))));
}
function Panel({ initial: initial2 = "" }) {
  const [theme, setTheme] = (0, import_react13.useState)("");
  const [nav, setNav] = (0, import_react13.useState)({ market: "um", symbol: "BTCUSDT", page: "\u5E02\u573A", interval: "15m" });
  const [rev, refresh] = (0, import_react13.useState)(0), [toast, T2] = (0, import_react13.useState)(""), [search, Q2] = (0, import_react13.useState)(""), [busy, B2] = (0, import_react13.useState)(false);
  const [flash, showFlash] = (0, import_react13.useState)("");
  (0, import_react13.useEffect)(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => showFlash(""), 5500);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const seen = (0, import_react13.useRef)(Date.now());
  const [notice, announce] = (0, import_react13.useState)("");
  const { data: status, error } = useData("status", {}, 4e3, rev);
  (0, import_react13.useEffect)(() => {
    const fired = status?.alerts?.filter((a2) => a2.fired > seen.current);
    if (!fired?.length) return;
    seen.current = Math.max(...fired.map((a2) => a2.fired));
    announce(
      fired.map(
        (a2) => (a2.recovered ? "\u884C\u60C5\u6062\u590D\u65F6\u53D1\u73B0\u5DF2\u8D8A\u7EBF \xB7 " : "") + a2.symbol + " " + intervalLabel[a2.rule] + " " + a2.threshold
      ).join(" \xB7 ")
    );
  }, [status]);
  (0, import_react13.useEffect)(() => {
    if (!initial2) return;
    const opts = Object.fromEntries(new URLSearchParams(initial2));
    if (Object.hasOwn(pages, opts.page)) {
      Q2("");
      T2("");
      setNav({
        navId: opts.navId,
        q: opts.q,
        quote: opts.quote,
        market: opts.market === "cm" ? "cm" : opts.market === "spot" ? "spot" : "um",
        edit: opts.edit === "1",
        symbol: opts.symbol || defaults[opts.market] || "BTCUSDT",
        page: opts.page,
        interval: Object.hasOwn(periods, opts.interval) ? opts.interval : "15m",
        id: opts.id,
        jobId: opts.jobId,
        model: opts.model,
        scope: opts.scope,
        higher: opts.higher,
        direction: opts.direction,
        tab: opts.tab
      });
    }
  }, [initial2]);
  const go = (page2, options2 = {}) => {
    T2("");
    Q2("");
    setNav((n) => {
      const target = options2.market ?? n.market;
      const market = target === "cm" && !["\u4EA4\u6613", "\u8D26\u6237", "\u5E02\u573A", "\u8BBE\u7F6E"].includes(page2) ? "um" : target;
      const symbol2 = market !== n.market || page2 === "\u4EA4\u6613" && !["\u8D26\u6237", "\u884C\u60C5", "\u4EA4\u6613"].includes(n.page) ? status?.recent?.[market]?.[0] || defaults[market] : n.symbol;
      return {
        ...n,
        page: page2,
        market,
        symbol: symbol2,
        id: "",
        jobId: "",
        q: "",
        quote: "",
        intent: "",
        side: "",
        entry: "",
        edit: false,
        name: "",
        directory: false,
        ref: "",
        tab: "",
        ...options2
      };
    });
  };
  const run = async (fn2, label = "") => {
    B2(true);
    T2("");
    try {
      await fn2();
      T2(label);
    } catch (e2) {
      T2(msg(e2));
    } finally {
      B2(false);
      refresh((n) => n + 1);
    }
  };
  const page = nav.page, View = pages[page];
  const trialInput = (0, import_react13.useRef)();
  const ctx = {
    trialInput,
    m: nav.market,
    s: nav.symbol,
    status: status || {},
    statusError: error,
    go,
    nav,
    run,
    rev,
    flash: showFlash
  };
  return /* @__PURE__ */ import_react13.default.createElement("section", { className: "bna", "data-theme": theme }, /* @__PURE__ */ import_react13.default.createElement("style", null, panel_default), /* @__PURE__ */ import_react13.default.createElement("div", { className: "bnwrap" }, /* @__PURE__ */ import_react13.default.createElement("header", null, /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement("div", { className: "brand" }, /* @__PURE__ */ import_react13.default.createElement("span", { className: "brandIcon" }, /* @__PURE__ */ import_react13.default.createElement(ChartCandlestick, { size: 17 })), "\u5E01\u5708\u52A9\u624B"), /* @__PURE__ */ import_react13.default.createElement("div", { className: "row" }, /* @__PURE__ */ import_react13.default.createElement("button", { className: "sub", onClick: () => go("\u8BBE\u7F6E") }, /* @__PURE__ */ import_react13.default.createElement("i", { className: status?.connected ? "dot ok" : "dot" }), status?.renewing ? "\u6388\u6743\u7EED\u671F\u4E2D" : status?.connected ? "Agentic" : status?.vault?.configured && !status.vault.unlocked ? "\u89E3\u9501\u8D26\u6237" : "\u8D26\u6237\u672A\u8FDE\u63A5"), /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      className: "icon",
      "aria-label": "\u5207\u6362\u660E\u6697\u4E3B\u9898",
      onClick: () => setTheme(
        (theme || (window.matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")) === "dark" ? "light" : "dark"
      )
    },
    theme === "dark" ? /* @__PURE__ */ import_react13.default.createElement(Moon, { size: 15 }) : /* @__PURE__ */ import_react13.default.createElement(Sun, { size: 15 })
  ), /* @__PURE__ */ import_react13.default.createElement("button", { "aria-label": "\u5237\u65B0", className: "icon", onClick: () => refresh((n) => n + 1) }, /* @__PURE__ */ import_react13.default.createElement(RotateCw, { size: 14 })), /* @__PURE__ */ import_react13.default.createElement("button", { className: "icon", "aria-label": "\u8FDE\u63A5\u8BBE\u7F6E", onClick: () => go("\u8BBE\u7F6E") }, /* @__PURE__ */ import_react13.default.createElement(SlidersHorizontal, { size: 16 })))), /* @__PURE__ */ import_react13.default.createElement("nav", null, Object.keys(pages).slice(0, 7).map((k2) => /* @__PURE__ */ import_react13.default.createElement("button", { "aria-current": page === k2 ? "page" : void 0, key: k2, onClick: () => go(k2) }, k2 === "\u7B56\u7565\u7814\u7A76" ? "\u7814\u7A76" : k2, k2 === "\u63D0\u9192" && status?.alerts?.some((a2) => !a2.fired || ["above", "below"].includes(a2.rule)) && /* @__PURE__ */ import_react13.default.createElement("i", { className: "dot ok" })))), flash && /* @__PURE__ */ import_react13.default.createElement("button", { className: "feedback304", role: "status", onClick: () => showFlash("") }, flash, "\u3000\xD7")), /* @__PURE__ */ import_react13.default.createElement("main", null, !["\u8BBE\u7F6E", "\u8D44\u8BAF"].includes(page) && /* @__PURE__ */ import_react13.default.createElement("div", { className: "between" }, /* @__PURE__ */ import_react13.default.createElement(
    Options,
    {
      items: ["\u4EA4\u6613", "\u8D26\u6237", "\u5E02\u573A"].includes(page) ? { spot: "\u73B0\u8D27", um: "U \u672C\u4F4D", cm: "\u5E01\u672C\u4F4D" } : { spot: "\u73B0\u8D27", um: "\u6C38\u7EED" },
      value: nav.market,
      onChange: (market) => go(page, { market })
    }
  ), page === "\u4EA4\u6613" ? /* @__PURE__ */ import_react13.default.createElement("small", null, "Agentic \xB7 ", status?.account?.slice(-8) || "\u672A\u8FDE\u63A5") : page !== "\u5E02\u573A" ? /* @__PURE__ */ import_react13.default.createElement(
    "form",
    {
      className: "pair",
      onSubmit: (e2) => {
        e2.preventDefault();
        if (search) go(page, { symbol: search.toUpperCase() });
      }
    },
    /* @__PURE__ */ import_react13.default.createElement(
      "input",
      {
        placeholder: nav.symbol,
        "aria-label": "\u4EA4\u6613\u5BF9\u4EE3\u7801",
        value: search,
        onChange: (e2) => Q2(e2.target.value.trim())
      }
    ),
    /* @__PURE__ */ import_react13.default.createElement("button", { "aria-label": "\u9009\u62E9\u4EA4\u6613\u5BF9" }, /* @__PURE__ */ import_react13.default.createElement(ChevronRight, { size: 15 }))
  ) : /* @__PURE__ */ import_react13.default.createElement("small", null, nav.market === "cm" ? "USD" : "\u5E01\u5B89")), status?.refreshError && /* @__PURE__ */ import_react13.default.createElement("div", { className: "warn" }, status.refreshError), status?.interaction && /* @__PURE__ */ import_react13.default.createElement(Interaction, { item: status.interaction, key: status.interaction.id, ctx }), (status?.hasTaskHistory && ["\u8D26\u6237", "\u4EA4\u6613"].includes(page) || status?.tasks?.some((t) => t.active || t.live || ["\u8D26\u6237", "\u4EA4\u6613"].includes(page))) && /* @__PURE__ */ import_react13.default.createElement(Tasks, { ctx, key: status.account }), notice && /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      className: "warn",
      role: "alert",
      onClick: () => {
        announce("");
        go("\u63D0\u9192");
      }
    },
    /* @__PURE__ */ import_react13.default.createElement(Bell, { size: 15 }),
    " ",
    notice,
    " \xB7 \u67E5\u770B\u63D0\u9192"
  ), (toast || error) && /* @__PURE__ */ import_react13.default.createElement("button", { className: "warn", role: "status", onClick: () => T2("") }, toast || error), busy && /* @__PURE__ */ import_react13.default.createElement("div", { className: "progressline", role: "status" }, "\u5904\u7406\u4E2D\u2026"), (!error || status) && /* @__PURE__ */ import_react13.default.createElement(
    View,
    {
      ...ctx,
      key: [
        page,
        nav.market,
        nav.navId,
        nav.symbol,
        nav.id,
        nav.edit,
        nav.directory,
        nav.name,
        nav.side,
        nav.intent,
        nav.tab,
        nav.interval,
        status?.account
      ].join("/")
    }
  ))));
}
var ID = "dsh-crypto-assistant";
var inject = ["slots", "sidebarRightTabs", "sidebarRight"];
function lastAddress(snap, turn) {
  const n = turn ?? snap.timeline?.turnOrder?.at(-1);
  if (!n) return "";
  for (const key of [...snap.locations.getTurn(n)].reverse()) {
    const meta = snap.nodes.get(key)?.data?.root?.meta;
    if (meta?.binanceAddress) return String(meta.binanceAddress);
  }
  return "";
}
function Access({ open, useChat, useSession }) {
  const running = useSession?.((s) => !!s.running);
  const previous = (0, import_react13.useRef)(false);
  const latest = useChat?.((s) => lastAddress(s));
  (0, import_react13.useEffect)(() => {
    if (previous.current && !running && latest && !new URLSearchParams(latest).get("id")) open(latest);
    previous.current = running;
  }, [running, latest]);
  return /* @__PURE__ */ import_react13.default.createElement(
    "button",
    {
      type: "button",
      title: "\u6253\u5F00\u5E01\u5708\u52A9\u624B",
      "aria-label": "\u6253\u5F00\u5E01\u5708\u52A9\u624B",
      style: {
        color: "inherit",
        background: "transparent",
        display: "flex",
        alignItems: "center",
        gap: 4,
        cursor: "pointer",
        padding: "4px 7px",
        border: "1px solid color-mix(in srgb,currentColor 18%,transparent)",
        borderRadius: 7,
        fontSize: 12
      },
      onClick: () => open("")
    },
    /* @__PURE__ */ import_react13.default.createElement(ChartCandlestick, { size: 15 }),
    "\u5E01\u5708"
  );
}
function Tab(props) {
  const info = props.useTabInfo?.();
  return /* @__PURE__ */ import_react13.default.createElement(Panel, { initial: info?.tab?.navigation?.params?.query || "" });
}
function Turn({ useChat, turn, open }) {
  const value = useChat?.((s) => {
    const n = typeof turn === "number" ? turn : turn?.turn;
    const ids2 = /* @__PURE__ */ new Set();
    if (n != null)
      for (const k2 of s.locations.getTurn(n)) {
        const addr = s.nodes.get(k2)?.data?.root?.meta?.binanceAddress;
        const id = addr && new URLSearchParams(addr).get("id");
        if (id) ids2.add(id);
      }
    return JSON.stringify({ ids: [...ids2], query: lastAddress(s, n) });
  });
  const { ids, query } = JSON.parse(value || '{"ids":[]}');
  if (ids.length)
    return /* @__PURE__ */ import_react13.default.createElement("section", { className: "bna bnChat" }, /* @__PURE__ */ import_react13.default.createElement("style", null, panel_default), /* @__PURE__ */ import_react13.default.createElement(ChatCards, { ids, open }));
  return query ? /* @__PURE__ */ import_react13.default.createElement("button", { type: "button", onClick: () => open(query) }, "\u5728\u5E01\u5708\u4FA7\u680F\u67E5\u770B") : null;
}
function apply(ctx) {
  let navigationId = 0;
  const link = (sessionId) => ({
    open: (query) => {
      if (query) {
        const params = new URLSearchParams(query);
        params.set("navId", String(++navigationId));
        query = params.toString();
      }
      return ctx.sidebarRight.openResourceIn(
        sessionId,
        "dsh-resource://crypto-assistant/" + encodeURIComponent(sessionId) + "/panel",
        { params: { query } }
      );
    }
  });
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: ID,
      kind: "crypto-assistant",
      patterns: ["dsh-resource://crypto-assistant/**"],
      title: () => "\u5E01\u5708\u52A9\u624B",
      guide: [
        {
          id: "crypto",
          order: 15,
          title: () => "\u5E01\u5708\u52A9\u624B",
          description: () => "\u5B9E\u65F6\u884C\u60C5\u3001\u8D44\u8BAF\u4E0E\u624B\u52A8\u4EA4\u6613",
          icon: ChartCandlestick
        }
      ]
    }),
    "\u5E01\u5708\u4FA7\u680F"
  );
  for (const [slot, component] of [
    ["sidebar.right.pane.tab", Tab],
    ["sidebar.right.pane.tab.title", () => /* @__PURE__ */ import_react13.default.createElement("span", null, "\u5E01\u5708\u52A9\u624B")]
  ]) {
    ctx.effect(
      () => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, key: ID }, component)),
      slot
    );
  }
  for (const [slot, component] of [
    ["conversation.session.header.utilities", Access],
    ["conversation.chat.turnTail", Turn]
  ]) {
    ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: ID, inject: link }, component));
  }
}
/*! Bundled license information:

decimal.js/decimal.mjs:
  (*!
   *  decimal.js v10.6.0
   *  An arbitrary-precision Decimal type for JavaScript.
   *  https://github.com/MikeMcl/decimal.js
   *  Copyright (c) 2025 Michael Mclaughlin <M8ch88l@gmail.com>
   *  MIT Licence
   *)

lucide-react/dist/esm/shared/src/utils.js:
lucide-react/dist/esm/defaultAttributes.js:
lucide-react/dist/esm/Icon.js:
lucide-react/dist/esm/createLucideIcon.js:
lucide-react/dist/esm/icons/arrow-down.js:
lucide-react/dist/esm/icons/arrow-up.js:
lucide-react/dist/esm/icons/bell.js:
lucide-react/dist/esm/icons/chart-candlestick.js:
lucide-react/dist/esm/icons/check.js:
lucide-react/dist/esm/icons/chevron-down.js:
lucide-react/dist/esm/icons/chevron-right.js:
lucide-react/dist/esm/icons/chevrons-up-down.js:
lucide-react/dist/esm/icons/clock-3.js:
lucide-react/dist/esm/icons/copy.js:
lucide-react/dist/esm/icons/database.js:
lucide-react/dist/esm/icons/download.js:
lucide-react/dist/esm/icons/external-link.js:
lucide-react/dist/esm/icons/history.js:
lucide-react/dist/esm/icons/layers.js:
lucide-react/dist/esm/icons/minus.js:
lucide-react/dist/esm/icons/moon.js:
lucide-react/dist/esm/icons/pause.js:
lucide-react/dist/esm/icons/play.js:
lucide-react/dist/esm/icons/plus.js:
lucide-react/dist/esm/icons/radar.js:
lucide-react/dist/esm/icons/rotate-cw.js:
lucide-react/dist/esm/icons/shield-check.js:
lucide-react/dist/esm/icons/sliders-horizontal.js:
lucide-react/dist/esm/icons/star.js:
lucide-react/dist/esm/icons/sun.js:
lucide-react/dist/esm/icons/trash-2.js:
lucide-react/dist/esm/icons/x.js:
lucide-react/dist/esm/lucide-react.js:
  (**
   * @license lucide-react v0.545.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   *)

lightweight-charts/dist/lightweight-charts.production.mjs:
  (*!
   * @license
   * TradingView Lightweight Charts™ v5.4.0
   * Copyright (c) 2026 TradingView, Inc.
   * Licensed under Apache License 2.0 https://www.apache.org/licenses/LICENSE-2.0
   *)
*/
return module.exports;}});
