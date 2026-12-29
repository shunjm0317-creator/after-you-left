import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});
var __commonJS = (cb, mod) => function __require2() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// ../../node_modules/ws/lib/constants.js
var require_constants = __commonJS({
  "../../node_modules/ws/lib/constants.js"(exports, module) {
    "use strict";
    var BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
    var hasBlob = typeof Blob !== "undefined";
    if (hasBlob) BINARY_TYPES.push("blob");
    module.exports = {
      BINARY_TYPES,
      CLOSE_TIMEOUT: 3e4,
      EMPTY_BUFFER: Buffer.alloc(0),
      GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      hasBlob,
      kForOnEventAttribute: /* @__PURE__ */ Symbol("kIsForOnEventAttribute"),
      kListener: /* @__PURE__ */ Symbol("kListener"),
      kStatusCode: /* @__PURE__ */ Symbol("status-code"),
      kWebSocket: /* @__PURE__ */ Symbol("websocket"),
      NOOP: () => {
      }
    };
  }
});

// ../../node_modules/ws/lib/buffer-util.js
var require_buffer_util = __commonJS({
  "../../node_modules/ws/lib/buffer-util.js"(exports, module) {
    "use strict";
    var { websocketMask, websocketUnmask } = __require("http");
    var { EMPTY_BUFFER } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    function concat(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) return list[0];
      const target = Buffer.allocUnsafe(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function _mask(source, mask, output, offset, length) {
      for (let i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask[i & 3];
      }
    }
    function _unmask(buffer, mask) {
      for (let i = 0; i < buffer.length; i++) {
        buffer[i] ^= mask[i & 3];
      }
    }
    function toArrayBuffer(buf) {
      if (buf.length === buf.buffer.byteLength) {
        return buf.buffer;
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    }
    function toBuffer(data) {
      toBuffer.readOnly = true;
      if (Buffer.isBuffer(data)) return data;
      let buf;
      if (data instanceof ArrayBuffer) {
        buf = new FastBuffer(data);
      } else if (ArrayBuffer.isView(data)) {
        buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
      } else {
        buf = Buffer.from(data);
        toBuffer.readOnly = false;
      }
      return buf;
    }
    module.exports = {
      concat,
      mask: _mask,
      toArrayBuffer,
      toBuffer,
      unmask: _unmask
    };
    if (websocketMask) {
      module.exports.mask = function(source, mask, output, offset, length) {
        if (length < 24) _mask(source, mask, output, offset, length);
        else websocketMask(source, mask, output, offset, length);
      };
      module.exports.unmask = function(buffer, mask) {
        if (buffer.length < 24) _unmask(buffer, mask);
        else websocketUnmask(buffer, mask);
      };
    } else if (!process.env.WS_NO_BUFFER_UTIL) {
      try {
        const bufferUtil = __require("bufferutil");
        module.exports.mask = function(source, mask, output, offset, length) {
          if (length < 48) _mask(source, mask, output, offset, length);
          else bufferUtil.mask(source, mask, output, offset, length);
        };
        module.exports.unmask = function(buffer, mask) {
          if (buffer.length < 32) _unmask(buffer, mask);
          else bufferUtil.unmask(buffer, mask);
        };
      } catch (e) {
      }
    }
  }
});

// ../../node_modules/ws/lib/limiter.js
var require_limiter = __commonJS({
  "../../node_modules/ws/lib/limiter.js"(exports, module) {
    "use strict";
    var kDone = /* @__PURE__ */ Symbol("kDone");
    var kRun = /* @__PURE__ */ Symbol("kRun");
    var Limiter = class {
      /**
       * Creates a new `Limiter`.
       *
       * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
       *     to run concurrently
       */
      constructor(concurrency) {
        this[kDone] = () => {
          this.pending--;
          this[kRun]();
        };
        this.concurrency = concurrency || Infinity;
        this.jobs = [];
        this.pending = 0;
      }
      /**
       * Adds a job to the queue.
       *
       * @param {Function} job The job to run
       * @public
       */
      add(job) {
        this.jobs.push(job);
        this[kRun]();
      }
      /**
       * Removes a job from the queue and runs it if possible.
       *
       * @private
       */
      [kRun]() {
        if (this.pending === this.concurrency) return;
        if (this.jobs.length) {
          const job = this.jobs.shift();
          this.pending++;
          job(this[kDone]);
        }
      }
    };
    module.exports = Limiter;
  }
});

// ../../node_modules/ws/lib/permessage-deflate.js
var require_permessage_deflate = __commonJS({
  "../../node_modules/ws/lib/permessage-deflate.js"(exports, module) {
    "use strict";
    var zlib = __require("zlib");
    var bufferUtil = require_buffer_util();
    var Limiter = require_limiter();
    var { kStatusCode } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    var TRAILER = Buffer.from([0, 0, 255, 255]);
    var kPerMessageDeflate = /* @__PURE__ */ Symbol("permessage-deflate");
    var kTotalLength = /* @__PURE__ */ Symbol("total-length");
    var kCallback = /* @__PURE__ */ Symbol("callback");
    var kBuffers = /* @__PURE__ */ Symbol("buffers");
    var kError = /* @__PURE__ */ Symbol("error");
    var zlibLimiter;
    var PerMessageDeflate2 = class {
      /**
       * Creates a PerMessageDeflate instance.
       *
       * @param {Object} [options] Configuration options
       * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
       *     for, or request, a custom client window size
       * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
       *     acknowledge disabling of client context takeover
       * @param {Number} [options.concurrencyLimit=10] The number of concurrent
       *     calls to zlib
       * @param {Boolean} [options.isServer=false] Create the instance in either
       *     server or client mode
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
       *     use of a custom server window size
       * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
       *     disabling of server context takeover
       * @param {Number} [options.threshold=1024] Size (in bytes) below which
       *     messages should not be compressed if context takeover is disabled
       * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
       *     deflate
       * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
       *     inflate
       */
      constructor(options) {
        this._options = options || {};
        this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
        this._maxPayload = this._options.maxPayload | 0;
        this._isServer = !!this._options.isServer;
        this._deflate = null;
        this._inflate = null;
        this.params = null;
        if (!zlibLimiter) {
          const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
          zlibLimiter = new Limiter(concurrency);
        }
      }
      /**
       * @type {String}
       */
      static get extensionName() {
        return "permessage-deflate";
      }
      /**
       * Create an extension negotiation offer.
       *
       * @return {Object} Extension parameters
       * @public
       */
      offer() {
        const params = {};
        if (this._options.serverNoContextTakeover) {
          params.server_no_context_takeover = true;
        }
        if (this._options.clientNoContextTakeover) {
          params.client_no_context_takeover = true;
        }
        if (this._options.serverMaxWindowBits) {
          params.server_max_window_bits = this._options.serverMaxWindowBits;
        }
        if (this._options.clientMaxWindowBits) {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        } else if (this._options.clientMaxWindowBits == null) {
          params.client_max_window_bits = true;
        }
        return params;
      }
      /**
       * Accept an extension negotiation offer/response.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Object} Accepted configuration
       * @public
       */
      accept(configurations) {
        configurations = this.normalizeParams(configurations);
        this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
        return this.params;
      }
      /**
       * Releases all resources used by the extension.
       *
       * @public
       */
      cleanup() {
        if (this._inflate) {
          this._inflate.close();
          this._inflate = null;
        }
        if (this._deflate) {
          const callback = this._deflate[kCallback];
          this._deflate.close();
          this._deflate = null;
          if (callback) {
            callback(
              new Error(
                "The deflate stream was closed while data was being processed"
              )
            );
          }
        }
      }
      /**
       *  Accept an extension negotiation offer.
       *
       * @param {Array} offers The extension negotiation offers
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsServer(offers) {
        const opts = this._options;
        const accepted = offers.find((params) => {
          if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits)) {
            return false;
          }
          return true;
        });
        if (!accepted) {
          throw new Error("None of the extension offers can be accepted");
        }
        if (opts.serverNoContextTakeover) {
          accepted.server_no_context_takeover = true;
        }
        if (opts.clientNoContextTakeover) {
          accepted.client_no_context_takeover = true;
        }
        if (typeof opts.serverMaxWindowBits === "number") {
          accepted.server_max_window_bits = opts.serverMaxWindowBits;
        }
        if (typeof opts.clientMaxWindowBits === "number") {
          accepted.client_max_window_bits = opts.clientMaxWindowBits;
        } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
          delete accepted.client_max_window_bits;
        }
        return accepted;
      }
      /**
       * Accept the extension negotiation response.
       *
       * @param {Array} response The extension negotiation response
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsClient(response) {
        const params = response[0];
        if (this._options.clientNoContextTakeover === false && params.client_no_context_takeover) {
          throw new Error('Unexpected parameter "client_no_context_takeover"');
        }
        if (!params.client_max_window_bits) {
          if (typeof this._options.clientMaxWindowBits === "number") {
            params.client_max_window_bits = this._options.clientMaxWindowBits;
          }
        } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
          throw new Error(
            'Unexpected or invalid parameter "client_max_window_bits"'
          );
        }
        return params;
      }
      /**
       * Normalize parameters.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Array} The offers/response with normalized parameters
       * @private
       */
      normalizeParams(configurations) {
        configurations.forEach((params) => {
          Object.keys(params).forEach((key2) => {
            let value2 = params[key2];
            if (value2.length > 1) {
              throw new Error(`Parameter "${key2}" must have only a single value`);
            }
            value2 = value2[0];
            if (key2 === "client_max_window_bits") {
              if (value2 !== true) {
                const num2 = +value2;
                if (!Number.isInteger(num2) || num2 < 8 || num2 > 15) {
                  throw new TypeError(
                    `Invalid value for parameter "${key2}": ${value2}`
                  );
                }
                value2 = num2;
              } else if (!this._isServer) {
                throw new TypeError(
                  `Invalid value for parameter "${key2}": ${value2}`
                );
              }
            } else if (key2 === "server_max_window_bits") {
              const num2 = +value2;
              if (!Number.isInteger(num2) || num2 < 8 || num2 > 15) {
                throw new TypeError(
                  `Invalid value for parameter "${key2}": ${value2}`
                );
              }
              value2 = num2;
            } else if (key2 === "client_no_context_takeover" || key2 === "server_no_context_takeover") {
              if (value2 !== true) {
                throw new TypeError(
                  `Invalid value for parameter "${key2}": ${value2}`
                );
              }
            } else {
              throw new Error(`Unknown parameter "${key2}"`);
            }
            params[key2] = value2;
          });
        });
        return configurations;
      }
      /**
       * Decompress data. Concurrency limited.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      decompress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._decompress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Compress data. Concurrency limited.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      compress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._compress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Decompress data.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _decompress(data, fin, callback) {
        const endpoint = this._isServer ? "client" : "server";
        if (!this._inflate) {
          const key2 = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key2] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key2];
          this._inflate = zlib.createInflateRaw({
            ...this._options.zlibInflateOptions,
            windowBits
          });
          this._inflate[kPerMessageDeflate] = this;
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          this._inflate.on("error", inflateOnError);
          this._inflate.on("data", inflateOnData);
        }
        this._inflate[kCallback] = callback;
        this._inflate.write(data);
        if (fin) this._inflate.write(TRAILER);
        this._inflate.flush(() => {
          const err = this._inflate[kError];
          if (err) {
            this._inflate.close();
            this._inflate = null;
            callback(err);
            return;
          }
          const data2 = bufferUtil.concat(
            this._inflate[kBuffers],
            this._inflate[kTotalLength]
          );
          if (this._inflate._readableState.endEmitted) {
            this._inflate.close();
            this._inflate = null;
          } else {
            this._inflate[kTotalLength] = 0;
            this._inflate[kBuffers] = [];
            if (fin && this.params[`${endpoint}_no_context_takeover`]) {
              this._inflate.reset();
            }
          }
          callback(null, data2);
        });
      }
      /**
       * Compress data.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _compress(data, fin, callback) {
        const endpoint = this._isServer ? "server" : "client";
        if (!this._deflate) {
          const key2 = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key2] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key2];
          this._deflate = zlib.createDeflateRaw({
            ...this._options.zlibDeflateOptions,
            windowBits
          });
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          this._deflate.on("data", deflateOnData);
        }
        this._deflate[kCallback] = callback;
        this._deflate.write(data);
        this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
          if (!this._deflate) {
            return;
          }
          let data2 = bufferUtil.concat(
            this._deflate[kBuffers],
            this._deflate[kTotalLength]
          );
          if (fin) {
            data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
          }
          this._deflate[kCallback] = null;
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._deflate.reset();
          }
          callback(null, data2);
        });
      }
    };
    module.exports = PerMessageDeflate2;
    function deflateOnData(chunk) {
      this[kBuffers].push(chunk);
      this[kTotalLength] += chunk.length;
    }
    function inflateOnData(chunk) {
      this[kTotalLength] += chunk.length;
      if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
        this[kBuffers].push(chunk);
        return;
      }
      this[kError] = new RangeError("Max payload size exceeded");
      this[kError].code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
      this[kError][kStatusCode] = 1009;
      this.removeListener("data", inflateOnData);
      this.reset();
    }
    function inflateOnError(err) {
      this[kPerMessageDeflate]._inflate = null;
      if (this[kError]) {
        this[kCallback](this[kError]);
        return;
      }
      err[kStatusCode] = 1007;
      this[kCallback](err);
    }
  }
});

// ../../node_modules/ws/lib/validation.js
var require_validation = __commonJS({
  "../../node_modules/ws/lib/validation.js"(exports, module) {
    "use strict";
    var { isUtf8 } = __require("buffer");
    var { hasBlob } = require_constants();
    var tokenChars = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 0 - 15
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 16 - 31
      0,
      1,
      0,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      1,
      1,
      0,
      1,
      1,
      0,
      // 32 - 47
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      // 48 - 63
      0,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 64 - 79
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      1,
      1,
      // 80 - 95
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 96 - 111
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      1,
      0,
      1,
      0
      // 112 - 127
    ];
    function isValidStatusCode(code) {
      return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
    }
    function _isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    function isBlob(value2) {
      return hasBlob && typeof value2 === "object" && typeof value2.arrayBuffer === "function" && typeof value2.type === "string" && typeof value2.stream === "function" && (value2[Symbol.toStringTag] === "Blob" || value2[Symbol.toStringTag] === "File");
    }
    module.exports = {
      isBlob,
      isValidStatusCode,
      isValidUTF8: _isValidUTF8,
      tokenChars
    };
    if (isUtf8) {
      module.exports.isValidUTF8 = function(buf) {
        return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
      };
    } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
      try {
        const isValidUTF8 = __require("utf-8-validate");
        module.exports.isValidUTF8 = function(buf) {
          return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
        };
      } catch (e) {
      }
    }
  }
});

// ../../node_modules/ws/lib/receiver.js
var require_receiver = __commonJS({
  "../../node_modules/ws/lib/receiver.js"(exports, module) {
    "use strict";
    var { Writable } = __require("stream");
    var PerMessageDeflate2 = require_permessage_deflate();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      kStatusCode,
      kWebSocket
    } = require_constants();
    var { concat, toArrayBuffer, unmask } = require_buffer_util();
    var { isValidStatusCode, isValidUTF8 } = require_validation();
    var FastBuffer = Buffer[Symbol.species];
    var GET_INFO = 0;
    var GET_PAYLOAD_LENGTH_16 = 1;
    var GET_PAYLOAD_LENGTH_64 = 2;
    var GET_MASK = 3;
    var GET_DATA = 4;
    var INFLATING = 5;
    var DEFER_EVENT = 6;
    var Receiver2 = class extends Writable {
      /**
       * Creates a Receiver instance.
       *
       * @param {Object} [options] Options object
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {String} [options.binaryType=nodebuffer] The type for binary data
       * @param {Object} [options.extensions] An object containing the negotiated
       *     extensions
       * @param {Boolean} [options.isServer=false] Specifies whether to operate in
       *     client or server mode
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       */
      constructor(options = {}) {
        super();
        this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
        this._binaryType = options.binaryType || BINARY_TYPES[0];
        this._extensions = options.extensions || {};
        this._isServer = !!options.isServer;
        this._maxBufferedChunks = options.maxBufferedChunks | 0;
        this._maxFragments = options.maxFragments | 0;
        this._maxPayload = options.maxPayload | 0;
        this._skipUTF8Validation = !!options.skipUTF8Validation;
        this[kWebSocket] = void 0;
        this._bufferedBytes = 0;
        this._buffers = [];
        this._compressed = false;
        this._payloadLength = 0;
        this._mask = void 0;
        this._fragmented = 0;
        this._masked = false;
        this._fin = false;
        this._opcode = 0;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._numFragments = 0;
        this._fragments = [];
        this._errored = false;
        this._loop = false;
        this._state = GET_INFO;
      }
      /**
       * Implements `Writable.prototype._write()`.
       *
       * @param {Buffer} chunk The chunk of data to write
       * @param {String} encoding The character encoding of `chunk`
       * @param {Function} cb Callback
       * @private
       */
      _write(chunk, encoding, cb) {
        if (this._opcode === 8 && this._state == GET_INFO) return cb();
        if (this._maxBufferedChunks > 0 && this._buffers.length >= this._maxBufferedChunks) {
          cb(
            this.createError(
              RangeError,
              "Too many buffered chunks",
              false,
              1008,
              "WS_ERR_TOO_MANY_BUFFERED_PARTS"
            )
          );
          return;
        }
        this._bufferedBytes += chunk.length;
        this._buffers.push(chunk);
        this.startLoop(cb);
      }
      /**
       * Consumes `n` bytes from the buffered data.
       *
       * @param {Number} n The number of bytes to consume
       * @return {Buffer} The consumed bytes
       * @private
       */
      consume(n3) {
        this._bufferedBytes -= n3;
        if (n3 === this._buffers[0].length) return this._buffers.shift();
        if (n3 < this._buffers[0].length) {
          const buf = this._buffers[0];
          this._buffers[0] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + n3,
            buf.length - n3
          );
          return new FastBuffer(buf.buffer, buf.byteOffset, n3);
        }
        const dst = Buffer.allocUnsafe(n3);
        do {
          const buf = this._buffers[0];
          const offset = dst.length - n3;
          if (n3 >= buf.length) {
            dst.set(this._buffers.shift(), offset);
          } else {
            dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n3), offset);
            this._buffers[0] = new FastBuffer(
              buf.buffer,
              buf.byteOffset + n3,
              buf.length - n3
            );
          }
          n3 -= buf.length;
        } while (n3 > 0);
        return dst;
      }
      /**
       * Starts the parsing loop.
       *
       * @param {Function} cb Callback
       * @private
       */
      startLoop(cb) {
        this._loop = true;
        do {
          switch (this._state) {
            case GET_INFO:
              this.getInfo(cb);
              break;
            case GET_PAYLOAD_LENGTH_16:
              this.getPayloadLength16(cb);
              break;
            case GET_PAYLOAD_LENGTH_64:
              this.getPayloadLength64(cb);
              break;
            case GET_MASK:
              this.getMask();
              break;
            case GET_DATA:
              this.getData(cb);
              break;
            case INFLATING:
            case DEFER_EVENT:
              this._loop = false;
              return;
          }
        } while (this._loop);
        if (!this._errored) cb();
      }
      /**
       * Reads the first two bytes of a frame.
       *
       * @param {Function} cb Callback
       * @private
       */
      getInfo(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        const buf = this.consume(2);
        if ((buf[0] & 48) !== 0) {
          const error = this.createError(
            RangeError,
            "RSV2 and RSV3 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_2_3"
          );
          cb(error);
          return;
        }
        const compressed = (buf[0] & 64) === 64;
        if (compressed && !this._extensions[PerMessageDeflate2.extensionName]) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        this._fin = (buf[0] & 128) === 128;
        this._opcode = buf[0] & 15;
        this._payloadLength = buf[1] & 127;
        if (this._opcode === 0) {
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (!this._fragmented) {
            const error = this.createError(
              RangeError,
              "invalid opcode 0",
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._opcode = this._fragmented;
        } else if (this._opcode === 1 || this._opcode === 2) {
          if (this._fragmented) {
            const error = this.createError(
              RangeError,
              `invalid opcode ${this._opcode}`,
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._compressed = compressed;
        } else if (this._opcode > 7 && this._opcode < 11) {
          if (!this._fin) {
            const error = this.createError(
              RangeError,
              "FIN must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_FIN"
            );
            cb(error);
            return;
          }
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
            const error = this.createError(
              RangeError,
              `invalid payload length ${this._payloadLength}`,
              true,
              1002,
              "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
            );
            cb(error);
            return;
          }
        } else {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
        this._masked = (buf[1] & 128) === 128;
        if (this._isServer) {
          if (!this._masked) {
            const error = this.createError(
              RangeError,
              "MASK must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_MASK"
            );
            cb(error);
            return;
          }
        } else if (this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_MASK"
          );
          cb(error);
          return;
        }
        if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
        else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
        else this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+16).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength16(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        this._payloadLength = this.consume(2).readUInt16BE(0);
        this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+64).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength64(cb) {
        if (this._bufferedBytes < 8) {
          this._loop = false;
          return;
        }
        const buf = this.consume(8);
        const num2 = buf.readUInt32BE(0);
        if (num2 > Math.pow(2, 53 - 32) - 1) {
          const error = this.createError(
            RangeError,
            "Unsupported WebSocket frame: payload length > 2^53 - 1",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
        this._payloadLength = num2 * Math.pow(2, 32) + buf.readUInt32BE(4);
        this.haveLength(cb);
      }
      /**
       * Payload length has been read.
       *
       * @param {Function} cb Callback
       * @private
       */
      haveLength(cb) {
        if (this._payloadLength && this._opcode < 8) {
          this._totalPayloadLength += this._payloadLength;
          if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
        }
        if (this._masked) this._state = GET_MASK;
        else this._state = GET_DATA;
      }
      /**
       * Reads mask bytes.
       *
       * @private
       */
      getMask() {
        if (this._bufferedBytes < 4) {
          this._loop = false;
          return;
        }
        this._mask = this.consume(4);
        this._state = GET_DATA;
      }
      /**
       * Reads data bytes.
       *
       * @param {Function} cb Callback
       * @private
       */
      getData(cb) {
        let data = EMPTY_BUFFER;
        if (this._payloadLength) {
          if (this._bufferedBytes < this._payloadLength) {
            this._loop = false;
            return;
          }
          data = this.consume(this._payloadLength);
          if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
            unmask(data, this._mask);
          }
        }
        if (this._opcode > 7) {
          this.controlMessage(data, cb);
          return;
        }
        if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
          const error = this.createError(
            RangeError,
            "Too many message fragments",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS"
          );
          cb(error);
          return;
        }
        if (this._compressed) {
          this._state = INFLATING;
          this.decompress(data, cb);
          return;
        }
        if (data.length) {
          this._messageLength = this._totalPayloadLength;
          this._fragments.push(data);
        }
        this.dataMessage(cb);
      }
      /**
       * Decompresses data.
       *
       * @param {Buffer} data Compressed data
       * @param {Function} cb Callback
       * @private
       */
      decompress(data, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        perMessageDeflate.decompress(data, this._fin, (err, buf) => {
          if (err) return cb(err);
          if (buf.length) {
            this._messageLength += buf.length;
            if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
              const error = this.createError(
                RangeError,
                "Max payload size exceeded",
                false,
                1009,
                "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
              );
              cb(error);
              return;
            }
            this._fragments.push(buf);
          }
          this.dataMessage(cb);
          if (this._state === GET_INFO) this.startLoop(cb);
        });
      }
      /**
       * Handles a data message.
       *
       * @param {Function} cb Callback
       * @private
       */
      dataMessage(cb) {
        if (!this._fin) {
          this._state = GET_INFO;
          return;
        }
        const messageLength = this._messageLength;
        const fragments = this._fragments;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragmented = 0;
        this._numFragments = 0;
        this._fragments = [];
        if (this._opcode === 2) {
          let data;
          if (this._binaryType === "nodebuffer") {
            data = concat(fragments, messageLength);
          } else if (this._binaryType === "arraybuffer") {
            data = toArrayBuffer(concat(fragments, messageLength));
          } else if (this._binaryType === "blob") {
            data = new Blob(fragments);
          } else {
            data = fragments;
          }
          if (this._allowSynchronousEvents) {
            this.emit("message", data, true);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", data, true);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        } else {
          const buf = concat(fragments, messageLength);
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          if (this._state === INFLATING || this._allowSynchronousEvents) {
            this.emit("message", buf, false);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", buf, false);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        }
      }
      /**
       * Handles a control message.
       *
       * @param {Buffer} data Data to handle
       * @return {(Error|RangeError|undefined)} A possible error
       * @private
       */
      controlMessage(data, cb) {
        if (this._opcode === 8) {
          if (data.length === 0) {
            this._loop = false;
            this.emit("conclude", 1005, EMPTY_BUFFER);
            this.end();
          } else {
            const code = data.readUInt16BE(0);
            if (!isValidStatusCode(code)) {
              const error = this.createError(
                RangeError,
                `invalid status code ${code}`,
                true,
                1002,
                "WS_ERR_INVALID_CLOSE_CODE"
              );
              cb(error);
              return;
            }
            const buf = new FastBuffer(
              data.buffer,
              data.byteOffset + 2,
              data.length - 2
            );
            if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
              const error = this.createError(
                Error,
                "invalid UTF-8 sequence",
                true,
                1007,
                "WS_ERR_INVALID_UTF8"
              );
              cb(error);
              return;
            }
            this._loop = false;
            this.emit("conclude", code, buf);
            this.end();
          }
          this._state = GET_INFO;
          return;
        }
        if (this._allowSynchronousEvents) {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit(this._opcode === 9 ? "ping" : "pong", data);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
      /**
       * Builds an error object.
       *
       * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
       * @param {String} message The error message
       * @param {Boolean} prefix Specifies whether or not to add a default prefix to
       *     `message`
       * @param {Number} statusCode The status code
       * @param {String} errorCode The exposed error code
       * @return {(Error|RangeError)} The error
       * @private
       */
      createError(ErrorCtor, message, prefix, statusCode, errorCode) {
        this._loop = false;
        this._errored = true;
        const err = new ErrorCtor(
          prefix ? `Invalid WebSocket frame: ${message}` : message
        );
        Error.captureStackTrace(err, this.createError);
        err.code = errorCode;
        err[kStatusCode] = statusCode;
        return err;
      }
    };
    module.exports = Receiver2;
  }
});

// ../../node_modules/ws/lib/sender.js
var require_sender = __commonJS({
  "../../node_modules/ws/lib/sender.js"(exports, module) {
    "use strict";
    var { Duplex } = __require("stream");
    var { randomFillSync } = __require("crypto");
    var {
      types: { isUint8Array }
    } = __require("util");
    var PerMessageDeflate2 = require_permessage_deflate();
    var { EMPTY_BUFFER, kWebSocket, NOOP } = require_constants();
    var { isBlob, isValidStatusCode } = require_validation();
    var { mask: applyMask, toBuffer } = require_buffer_util();
    var kByteLength = /* @__PURE__ */ Symbol("kByteLength");
    var maskBuffer = Buffer.alloc(4);
    var RANDOM_POOL_SIZE = 8 * 1024;
    var randomPool;
    var randomPoolPointer = RANDOM_POOL_SIZE;
    var DEFAULT = 0;
    var DEFLATING = 1;
    var GET_BLOB_DATA = 2;
    var Sender2 = class _Sender {
      /**
       * Creates a Sender instance.
       *
       * @param {Duplex} socket The connection socket
       * @param {Object} [extensions] An object containing the negotiated extensions
       * @param {Function} [generateMask] The function used to generate the masking
       *     key
       */
      constructor(socket, extensions, generateMask) {
        this._extensions = extensions || {};
        if (generateMask) {
          this._generateMask = generateMask;
          this._maskBuffer = Buffer.alloc(4);
        }
        this._socket = socket;
        this._firstFragment = true;
        this._compress = false;
        this._bufferedBytes = 0;
        this._queue = [];
        this._state = DEFAULT;
        this.onerror = NOOP;
        this[kWebSocket] = void 0;
      }
      /**
       * Frames a piece of data according to the HyBi WebSocket protocol.
       *
       * @param {(Buffer|String)} data The data to frame
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @return {(Buffer|String)[]} The framed data
       * @public
       */
      static frame(data, options) {
        let mask;
        let merge = false;
        let offset = 2;
        let skipMasking = false;
        if (options.mask) {
          mask = options.maskBuffer || maskBuffer;
          if (options.generateMask) {
            options.generateMask(mask);
          } else {
            if (randomPoolPointer === RANDOM_POOL_SIZE) {
              if (randomPool === void 0) {
                randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
              }
              randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
              randomPoolPointer = 0;
            }
            mask[0] = randomPool[randomPoolPointer++];
            mask[1] = randomPool[randomPoolPointer++];
            mask[2] = randomPool[randomPoolPointer++];
            mask[3] = randomPool[randomPoolPointer++];
          }
          skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
          offset = 6;
        }
        let dataLength;
        if (typeof data === "string") {
          if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
            dataLength = options[kByteLength];
          } else {
            data = Buffer.from(data);
            dataLength = data.length;
          }
        } else {
          dataLength = data.length;
          merge = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
        target[0] = options.fin ? options.opcode | 128 : options.opcode;
        if (options.rsv1) target[0] |= 64;
        target[1] = payloadLength;
        if (payloadLength === 126) {
          target.writeUInt16BE(dataLength, 2);
        } else if (payloadLength === 127) {
          target[2] = target[3] = 0;
          target.writeUIntBE(dataLength, 4, 6);
        }
        if (!options.mask) {
          return dataLength ? [target, data] : [target];
        }
        target[1] |= 128;
        target[offset - 4] = mask[0];
        target[offset - 3] = mask[1];
        target[offset - 2] = mask[2];
        target[offset - 1] = mask[3];
        if (!dataLength) return [target];
        if (skipMasking) return [target, data];
        if (merge) {
          applyMask(data, mask, target, offset, dataLength);
          return [target];
        }
        applyMask(data, mask, data, 0, dataLength);
        return [target, data];
      }
      /**
       * Sends a close message to the other peer.
       *
       * @param {Number} [code] The status code component of the body
       * @param {(String|Buffer)} [data] The message component of the body
       * @param {Boolean} [mask=false] Specifies whether or not to mask the message
       * @param {Function} [cb] Callback
       * @public
       */
      close(code, data, mask, cb) {
        let buf;
        if (code === void 0) {
          buf = EMPTY_BUFFER;
        } else if (typeof code !== "number" || !isValidStatusCode(code)) {
          throw new TypeError("First argument must be a valid error code number");
        } else if (data === void 0 || !data.length) {
          buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
        } else {
          const length = Buffer.byteLength(data);
          if (length > 123) {
            throw new RangeError("The message must not be greater than 123 bytes");
          }
          buf = Buffer.allocUnsafe(2 + length);
          buf.writeUInt16BE(code, 0);
          if (typeof data === "string") {
            buf.write(data, 2);
          } else if (isUint8Array(data)) {
            buf.set(data, 2);
          } else {
            throw new TypeError("Second argument must be a string or a Uint8Array");
          }
        }
        const options = {
          [kByteLength]: buf.length,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 8,
          readOnly: false,
          rsv1: false
        };
        if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, buf, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(buf, options), cb);
        }
      }
      /**
       * Sends a ping message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      ping(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 9,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a pong message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      pong(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 10,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a data message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Object} options Options object
       * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
       *     or text
       * @param {Boolean} [options.compress=false] Specifies whether or not to
       *     compress `data`
       * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Function} [cb] Callback
       * @public
       */
      send(data, options, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        let opcode = options.binary ? 2 : 1;
        let rsv1 = options.compress;
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (this._firstFragment) {
          this._firstFragment = false;
          if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
            rsv1 = byteLength >= perMessageDeflate._threshold;
          }
          this._compress = rsv1;
        } else {
          rsv1 = false;
          opcode = 0;
        }
        if (options.fin) this._firstFragment = true;
        const opts = {
          [kByteLength]: byteLength,
          fin: options.fin,
          generateMask: this._generateMask,
          mask: options.mask,
          maskBuffer: this._maskBuffer,
          opcode,
          readOnly,
          rsv1
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
          } else {
            this.getBlobData(data, this._compress, opts, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, this._compress, opts, cb]);
        } else {
          this.dispatch(data, this._compress, opts, cb);
        }
      }
      /**
       * Gets the contents of a blob as binary data.
       *
       * @param {Blob} blob The blob
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     the data
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      getBlobData(blob, compress, options, cb) {
        this._bufferedBytes += options[kByteLength];
        this._state = GET_BLOB_DATA;
        blob.arrayBuffer().then((arrayBuffer) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while the blob was being read"
            );
            process.nextTick(callCallbacks, this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          const data = toBuffer(arrayBuffer);
          if (!compress) {
            this._state = DEFAULT;
            this.sendFrame(_Sender.frame(data, options), cb);
            this.dequeue();
          } else {
            this.dispatch(data, compress, options, cb);
          }
        }).catch((err) => {
          process.nextTick(onError, this, err, cb);
        });
      }
      /**
       * Dispatches a message.
       *
       * @param {(Buffer|String)} data The message to send
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     `data`
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      dispatch(data, compress, options, cb) {
        if (!compress) {
          this.sendFrame(_Sender.frame(data, options), cb);
          return;
        }
        const perMessageDeflate = this._extensions[PerMessageDeflate2.extensionName];
        this._bufferedBytes += options[kByteLength];
        this._state = DEFLATING;
        perMessageDeflate.compress(data, options.fin, (_, buf) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while data was being compressed"
            );
            callCallbacks(this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          this._state = DEFAULT;
          options.readOnly = false;
          this.sendFrame(_Sender.frame(buf, options), cb);
          this.dequeue();
        });
      }
      /**
       * Executes queued send operations.
       *
       * @private
       */
      dequeue() {
        while (this._state === DEFAULT && this._queue.length) {
          const params = this._queue.shift();
          this._bufferedBytes -= params[3][kByteLength];
          Reflect.apply(params[0], this, params.slice(1));
        }
      }
      /**
       * Enqueues a send operation.
       *
       * @param {Array} params Send operation parameters.
       * @private
       */
      enqueue(params) {
        this._bufferedBytes += params[3][kByteLength];
        this._queue.push(params);
      }
      /**
       * Sends a frame.
       *
       * @param {(Buffer | String)[]} list The frame to send
       * @param {Function} [cb] Callback
       * @private
       */
      sendFrame(list, cb) {
        if (list.length === 2) {
          this._socket.cork();
          this._socket.write(list[0]);
          this._socket.write(list[1], cb);
          this._socket.uncork();
        } else {
          this._socket.write(list[0], cb);
        }
      }
    };
    module.exports = Sender2;
    function callCallbacks(sender, err, cb) {
      if (typeof cb === "function") cb(err);
      for (let i = 0; i < sender._queue.length; i++) {
        const params = sender._queue[i];
        const callback = params[params.length - 1];
        if (typeof callback === "function") callback(err);
      }
    }
    function onError(sender, err, cb) {
      callCallbacks(sender, err, cb);
      sender.onerror(err);
    }
  }
});

// ../../node_modules/ws/lib/event-target.js
var require_event_target = __commonJS({
  "../../node_modules/ws/lib/event-target.js"(exports, module) {
    "use strict";
    var { kForOnEventAttribute, kListener } = require_constants();
    var kCode = /* @__PURE__ */ Symbol("kCode");
    var kData = /* @__PURE__ */ Symbol("kData");
    var kError = /* @__PURE__ */ Symbol("kError");
    var kMessage = /* @__PURE__ */ Symbol("kMessage");
    var kReason = /* @__PURE__ */ Symbol("kReason");
    var kTarget = /* @__PURE__ */ Symbol("kTarget");
    var kType = /* @__PURE__ */ Symbol("kType");
    var kWasClean = /* @__PURE__ */ Symbol("kWasClean");
    var Event = class {
      /**
       * Create a new `Event`.
       *
       * @param {String} type The name of the event
       * @throws {TypeError} If the `type` argument is not specified
       */
      constructor(type) {
        this[kTarget] = null;
        this[kType] = type;
      }
      /**
       * @type {*}
       */
      get target() {
        return this[kTarget];
      }
      /**
       * @type {String}
       */
      get type() {
        return this[kType];
      }
    };
    Object.defineProperty(Event.prototype, "target", { enumerable: true });
    Object.defineProperty(Event.prototype, "type", { enumerable: true });
    var CloseEvent = class extends Event {
      /**
       * Create a new `CloseEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {Number} [options.code=0] The status code explaining why the
       *     connection was closed
       * @param {String} [options.reason=''] A human-readable string explaining why
       *     the connection was closed
       * @param {Boolean} [options.wasClean=false] Indicates whether or not the
       *     connection was cleanly closed
       */
      constructor(type, options = {}) {
        super(type);
        this[kCode] = options.code === void 0 ? 0 : options.code;
        this[kReason] = options.reason === void 0 ? "" : options.reason;
        this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
      }
      /**
       * @type {Number}
       */
      get code() {
        return this[kCode];
      }
      /**
       * @type {String}
       */
      get reason() {
        return this[kReason];
      }
      /**
       * @type {Boolean}
       */
      get wasClean() {
        return this[kWasClean];
      }
    };
    Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
    var ErrorEvent = class extends Event {
      /**
       * Create a new `ErrorEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.error=null] The error that generated this event
       * @param {String} [options.message=''] The error message
       */
      constructor(type, options = {}) {
        super(type);
        this[kError] = options.error === void 0 ? null : options.error;
        this[kMessage] = options.message === void 0 ? "" : options.message;
      }
      /**
       * @type {*}
       */
      get error() {
        return this[kError];
      }
      /**
       * @type {String}
       */
      get message() {
        return this[kMessage];
      }
    };
    Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
    Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
    var MessageEvent = class extends Event {
      /**
       * Create a new `MessageEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.data=null] The message content
       */
      constructor(type, options = {}) {
        super(type);
        this[kData] = options.data === void 0 ? null : options.data;
      }
      /**
       * @type {*}
       */
      get data() {
        return this[kData];
      }
    };
    Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
    var EventTarget = {
      /**
       * Register an event listener.
       *
       * @param {String} type A string representing the event type to listen for
       * @param {(Function|Object)} handler The listener to add
       * @param {Object} [options] An options object specifies characteristics about
       *     the event listener
       * @param {Boolean} [options.once=false] A `Boolean` indicating that the
       *     listener should be invoked at most once after being added. If `true`,
       *     the listener would be automatically removed when invoked.
       * @public
       */
      addEventListener(type, handler, options = {}) {
        for (const listener of this.listeners(type)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type === "message") {
          wrapper = function onMessage(data, isBinary) {
            const event = new MessageEvent("message", {
              data: isBinary ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "open") {
          wrapper = function onOpen() {
            const event = new Event("open");
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else {
          return;
        }
        wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
        wrapper[kListener] = handler;
        if (options.once) {
          this.once(type, wrapper);
        } else {
          this.on(type, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type, handler) {
        for (const listener of this.listeners(type)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type, listener);
            break;
          }
        }
      }
    };
    module.exports = {
      CloseEvent,
      ErrorEvent,
      Event,
      EventTarget,
      MessageEvent
    };
    function callListener(listener, thisArg, event) {
      if (typeof listener === "object" && listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(thisArg, event);
      }
    }
  }
});

// ../../node_modules/ws/lib/extension.js
var require_extension = __commonJS({
  "../../node_modules/ws/lib/extension.js"(exports, module) {
    "use strict";
    var { tokenChars } = require_validation();
    function push(dest, name, elem) {
      if (dest[name] === void 0) dest[name] = [elem];
      else dest[name].push(elem);
    }
    function parse(header) {
      const offers = /* @__PURE__ */ Object.create(null);
      let params = /* @__PURE__ */ Object.create(null);
      let mustUnescape = false;
      let isEscaping = false;
      let inQuotes = false;
      let extensionName;
      let paramName;
      let start = -1;
      let code = -1;
      let end = -1;
      let i = 0;
      for (; i < header.length; i++) {
        code = header.charCodeAt(i);
        if (extensionName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (i !== 0 && (code === 32 || code === 9)) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            const name = header.slice(start, end);
            if (code === 44) {
              push(offers, name, params);
              params = /* @__PURE__ */ Object.create(null);
            } else {
              extensionName = name;
            }
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (paramName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (code === 32 || code === 9) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            push(params, header.slice(start, end), true);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            start = end = -1;
          } else if (code === 61 && start !== -1 && end === -1) {
            paramName = header.slice(start, i);
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else {
          if (isEscaping) {
            if (tokenChars[code] !== 1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (start === -1) start = i;
            else if (!mustUnescape) mustUnescape = true;
            isEscaping = false;
          } else if (inQuotes) {
            if (tokenChars[code] === 1) {
              if (start === -1) start = i;
            } else if (code === 34 && start !== -1) {
              inQuotes = false;
              end = i;
            } else if (code === 92) {
              isEscaping = true;
            } else {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
          } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
            inQuotes = true;
          } else if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (start !== -1 && (code === 32 || code === 9)) {
            if (end === -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            let value2 = header.slice(start, end);
            if (mustUnescape) {
              value2 = value2.replace(/\\/g, "");
              mustUnescape = false;
            }
            push(params, paramName, value2);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            paramName = void 0;
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        }
      }
      if (start === -1 || inQuotes || code === 32 || code === 9) {
        throw new SyntaxError("Unexpected end of input");
      }
      if (end === -1) end = i;
      const token = header.slice(start, end);
      if (extensionName === void 0) {
        push(offers, token, params);
      } else {
        if (paramName === void 0) {
          push(params, token, true);
        } else if (mustUnescape) {
          push(params, paramName, token.replace(/\\/g, ""));
        } else {
          push(params, paramName, token);
        }
        push(offers, extensionName, params);
      }
      return offers;
    }
    function format(extensions) {
      return Object.keys(extensions).map((extension2) => {
        let configurations = extensions[extension2];
        if (!Array.isArray(configurations)) configurations = [configurations];
        return configurations.map((params) => {
          return [extension2].concat(
            Object.keys(params).map((k) => {
              let values = params[k];
              if (!Array.isArray(values)) values = [values];
              return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
            })
          ).join("; ");
        }).join(", ");
      }).join(", ");
    }
    module.exports = { format, parse };
  }
});

// ../../node_modules/ws/lib/websocket.js
var require_websocket = __commonJS({
  "../../node_modules/ws/lib/websocket.js"(exports, module) {
    "use strict";
    var EventEmitter = __require("events");
    var https = __require("https");
    var http = __require("http");
    var net = __require("net");
    var tls = __require("tls");
    var { randomBytes: randomBytes2, createHash } = __require("crypto");
    var { Duplex, Readable } = __require("stream");
    var { URL: URL2 } = __require("url");
    var PerMessageDeflate2 = require_permessage_deflate();
    var Receiver2 = require_receiver();
    var Sender2 = require_sender();
    var { isBlob } = require_validation();
    var {
      BINARY_TYPES,
      CLOSE_TIMEOUT,
      EMPTY_BUFFER,
      GUID,
      kForOnEventAttribute,
      kListener,
      kStatusCode,
      kWebSocket,
      NOOP
    } = require_constants();
    var {
      EventTarget: { addEventListener, removeEventListener }
    } = require_event_target();
    var { format, parse } = require_extension();
    var { toBuffer } = require_buffer_util();
    var kAborted = /* @__PURE__ */ Symbol("kAborted");
    var protocolVersions = [8, 13];
    var readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    var subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
    var WebSocket2 = class _WebSocket extends EventEmitter {
      /**
       * Create a new `WebSocket`.
       *
       * @param {(String|URL)} address The URL to which to connect
       * @param {(String|String[])} [protocols] The subprotocols
       * @param {Object} [options] Connection options
       */
      constructor(address, protocols, options) {
        super();
        this._binaryType = BINARY_TYPES[0];
        this._closeCode = 1006;
        this._closeFrameReceived = false;
        this._closeFrameSent = false;
        this._closeMessage = EMPTY_BUFFER;
        this._closeTimer = null;
        this._errorEmitted = false;
        this._extensions = {};
        this._paused = false;
        this._protocol = "";
        this._readyState = _WebSocket.CONNECTING;
        this._receiver = null;
        this._sender = null;
        this._socket = null;
        if (address !== null) {
          this._bufferedAmount = 0;
          this._isServer = false;
          this._redirects = 0;
          if (protocols === void 0) {
            if (!options || options.protocols === void 0) {
              protocols = [];
            } else if (Array.isArray(options.protocols)) {
              protocols = options.protocols;
            } else {
              protocols = [options.protocols];
            }
          } else if (!Array.isArray(protocols)) {
            if (typeof protocols === "object" && protocols !== null) {
              options = protocols;
              if (options.protocols === void 0) {
                protocols = [];
              } else if (Array.isArray(options.protocols)) {
                protocols = options.protocols;
              } else {
                protocols = [options.protocols];
              }
            } else {
              protocols = [protocols];
            }
          }
          initAsClient(this, address, protocols, options);
        } else {
          this._autoPong = options.autoPong;
          this._closeTimeout = options.closeTimeout;
          this._isServer = true;
        }
      }
      /**
       * For historical reasons, the custom "nodebuffer" type is used by the default
       * instead of "blob".
       *
       * @type {String}
       */
      get binaryType() {
        return this._binaryType;
      }
      set binaryType(type) {
        if (!BINARY_TYPES.includes(type)) return;
        this._binaryType = type;
        if (this._receiver) this._receiver._binaryType = type;
      }
      /**
       * @type {Number}
       */
      get bufferedAmount() {
        if (!this._socket) return this._bufferedAmount;
        return this._socket._writableState.length + this._sender._bufferedBytes;
      }
      /**
       * @type {String}
       */
      get extensions() {
        return Object.keys(this._extensions).join();
      }
      /**
       * @type {Boolean}
       */
      get isPaused() {
        return this._paused;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onclose() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onerror() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onopen() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onmessage() {
        return null;
      }
      /**
       * @type {String}
       */
      get protocol() {
        return this._protocol;
      }
      /**
       * @type {Number}
       */
      get readyState() {
        return this._readyState;
      }
      /**
       * @type {String}
       */
      get url() {
        return this._url;
      }
      /**
       * Set up the socket and the internal resources.
       *
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Object} options Options object
       * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message size
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @private
       */
      setSocket(socket, head, options) {
        const receiver = new Receiver2({
          allowSynchronousEvents: options.allowSynchronousEvents,
          binaryType: this.binaryType,
          extensions: this._extensions,
          isServer: this._isServer,
          maxBufferedChunks: options.maxBufferedChunks,
          maxFragments: options.maxFragments,
          maxPayload: options.maxPayload,
          skipUTF8Validation: options.skipUTF8Validation
        });
        const sender = new Sender2(socket, this._extensions, options.generateMask);
        this._receiver = receiver;
        this._sender = sender;
        this._socket = socket;
        receiver[kWebSocket] = this;
        sender[kWebSocket] = this;
        socket[kWebSocket] = this;
        receiver.on("conclude", receiverOnConclude);
        receiver.on("drain", receiverOnDrain);
        receiver.on("error", receiverOnError);
        receiver.on("message", receiverOnMessage);
        receiver.on("ping", receiverOnPing);
        receiver.on("pong", receiverOnPong);
        sender.onerror = senderOnError;
        if (socket.setTimeout) socket.setTimeout(0);
        if (socket.setNoDelay) socket.setNoDelay();
        if (head.length > 0) socket.unshift(head);
        socket.on("close", socketOnClose);
        socket.on("data", socketOnData);
        socket.on("end", socketOnEnd);
        socket.on("error", socketOnError);
        this._readyState = _WebSocket.OPEN;
        this.emit("open");
      }
      /**
       * Emit the `'close'` event.
       *
       * @private
       */
      emitClose() {
        if (!this._socket) {
          this._readyState = _WebSocket.CLOSED;
          this.emit("close", this._closeCode, this._closeMessage);
          return;
        }
        if (this._extensions[PerMessageDeflate2.extensionName]) {
          this._extensions[PerMessageDeflate2.extensionName].cleanup();
        }
        this._receiver.removeAllListeners();
        this._readyState = _WebSocket.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
      }
      /**
       * Start a closing handshake.
       *
       *          +----------+   +-----------+   +----------+
       *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
       *    |     +----------+   +-----------+   +----------+     |
       *          +----------+   +-----------+         |
       * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
       *          +----------+   +-----------+   |
       *    |           |                        |   +---+        |
       *                +------------------------+-->|fin| - - - -
       *    |         +---+                      |   +---+
       *     - - - - -|fin|<---------------------+
       *              +---+
       *
       * @param {Number} [code] Status code explaining why the connection is closing
       * @param {(String|Buffer)} [data] The reason why the connection is
       *     closing
       * @public
       */
      close(code, data) {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this.readyState === _WebSocket.CLOSING) {
          if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
            this._socket.end();
          }
          return;
        }
        this._sender.close(code, data, !this._isServer, (err) => {
          if (err) return;
          this._closeFrameSent = true;
          if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
            this._socket.end();
          }
        });
        this._readyState = _WebSocket.CLOSING;
        setCloseTimer(this);
      }
      /**
       * Pause the socket.
       *
       * @public
       */
      pause() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = true;
        this._socket.pause();
      }
      /**
       * Send a ping.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the ping is sent
       * @public
       */
      ping(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.ping(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Send a pong.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the pong is sent
       * @public
       */
      pong(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.pong(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Resume the socket.
       *
       * @public
       */
      resume() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = false;
        if (!this._receiver._writableState.needDrain) this._socket.resume();
      }
      /**
       * Send a data message.
       *
       * @param {*} data The message to send
       * @param {Object} [options] Options object
       * @param {Boolean} [options.binary] Specifies whether `data` is binary or
       *     text
       * @param {Boolean} [options.compress] Specifies whether or not to compress
       *     `data`
       * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when data is written out
       * @public
       */
      send(data, options, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof options === "function") {
          cb = options;
          options = {};
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        const opts = {
          binary: typeof data !== "string",
          mask: !this._isServer,
          compress: true,
          fin: true,
          ...options
        };
        if (!this._extensions[PerMessageDeflate2.extensionName]) {
          opts.compress = false;
        }
        this._sender.send(data || EMPTY_BUFFER, opts, cb);
      }
      /**
       * Forcibly close the connection.
       *
       * @public
       */
      terminate() {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this._socket) {
          this._readyState = _WebSocket.CLOSING;
          this._socket.destroy();
        }
      }
    };
    Object.defineProperty(WebSocket2, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket2.prototype, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket2, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket2.prototype, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket2, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket2.prototype, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket2, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    Object.defineProperty(WebSocket2.prototype, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    [
      "binaryType",
      "bufferedAmount",
      "extensions",
      "isPaused",
      "protocol",
      "readyState",
      "url"
    ].forEach((property) => {
      Object.defineProperty(WebSocket2.prototype, property, { enumerable: true });
    });
    ["open", "error", "close", "message"].forEach((method) => {
      Object.defineProperty(WebSocket2.prototype, `on${method}`, {
        enumerable: true,
        get() {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) return listener[kListener];
          }
          return null;
        },
        set(handler) {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) {
              this.removeListener(method, listener);
              break;
            }
          }
          if (typeof handler !== "function") return;
          this.addEventListener(method, handler, {
            [kForOnEventAttribute]: true
          });
        }
      });
    });
    WebSocket2.prototype.addEventListener = addEventListener;
    WebSocket2.prototype.removeEventListener = removeEventListener;
    module.exports = WebSocket2;
    function initAsClient(websocket, address, protocols, options) {
      const opts = {
        allowSynchronousEvents: true,
        autoPong: true,
        closeTimeout: CLOSE_TIMEOUT,
        protocolVersion: protocolVersions[1],
        maxBufferedChunks: 256 * 1024,
        maxFragments: 16 * 1024,
        maxPayload: 100 * 1024 * 1024,
        skipUTF8Validation: false,
        perMessageDeflate: true,
        followRedirects: false,
        maxRedirects: 10,
        ...options,
        socketPath: void 0,
        hostname: void 0,
        protocol: void 0,
        protocols: void 0,
        timeout: void 0,
        method: "GET",
        host: void 0,
        path: void 0,
        port: void 0
      };
      websocket._autoPong = opts.autoPong;
      websocket._closeTimeout = opts.closeTimeout;
      if (!protocolVersions.includes(opts.protocolVersion)) {
        throw new RangeError(
          `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
        );
      }
      let parsedUrl;
      if (address instanceof URL2) {
        parsedUrl = address;
      } else {
        try {
          parsedUrl = new URL2(address);
        } catch {
          throw new SyntaxError(`Invalid URL: ${address}`);
        }
      }
      if (parsedUrl.protocol === "http:") {
        parsedUrl.protocol = "ws:";
      } else if (parsedUrl.protocol === "https:") {
        parsedUrl.protocol = "wss:";
      }
      websocket._url = parsedUrl.href;
      const isSecure = parsedUrl.protocol === "wss:";
      const isIpcUrl = parsedUrl.protocol === "ws+unix:";
      let invalidUrlMessage;
      if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
        invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
      } else if (isIpcUrl && !parsedUrl.pathname) {
        invalidUrlMessage = "The URL's pathname is empty";
      } else if (parsedUrl.hash) {
        invalidUrlMessage = "The URL contains a fragment identifier";
      }
      if (invalidUrlMessage) {
        const err = new SyntaxError(invalidUrlMessage);
        if (websocket._redirects === 0) {
          throw err;
        } else {
          emitErrorAndClose(websocket, err);
          return;
        }
      }
      const defaultPort = isSecure ? 443 : 80;
      const key2 = randomBytes2(16).toString("base64");
      const request = isSecure ? https.request : http.request;
      const protocolSet = /* @__PURE__ */ new Set();
      let perMessageDeflate;
      opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
      opts.defaultPort = opts.defaultPort || defaultPort;
      opts.port = parsedUrl.port || defaultPort;
      opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
      opts.headers = {
        ...opts.headers,
        "Sec-WebSocket-Version": opts.protocolVersion,
        "Sec-WebSocket-Key": key2,
        Connection: "Upgrade",
        Upgrade: "websocket"
      };
      opts.path = parsedUrl.pathname + parsedUrl.search;
      opts.timeout = opts.handshakeTimeout;
      if (opts.perMessageDeflate) {
        perMessageDeflate = new PerMessageDeflate2({
          ...opts.perMessageDeflate,
          isServer: false,
          maxPayload: opts.maxPayload
        });
        opts.headers["Sec-WebSocket-Extensions"] = format({
          [PerMessageDeflate2.extensionName]: perMessageDeflate.offer()
        });
      }
      if (protocols.length) {
        for (const protocol of protocols) {
          if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol)) {
            throw new SyntaxError(
              "An invalid or duplicated subprotocol was specified"
            );
          }
          protocolSet.add(protocol);
        }
        opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
      }
      if (opts.origin) {
        if (opts.protocolVersion < 13) {
          opts.headers["Sec-WebSocket-Origin"] = opts.origin;
        } else {
          opts.headers.Origin = opts.origin;
        }
      }
      if (parsedUrl.username || parsedUrl.password) {
        opts.auth = `${parsedUrl.username}:${parsedUrl.password}`;
      }
      if (isIpcUrl) {
        const i = opts.path.indexOf(":");
        if (i === -1) {
          opts.socketPath = opts.path;
          opts.path = "";
        } else {
          opts.socketPath = opts.path.slice(0, i);
          opts.path = opts.path.slice(i + 1);
        }
      }
      let req;
      if (opts.followRedirects) {
        if (websocket._redirects === 0) {
          websocket._originalIpc = isIpcUrl;
          websocket._originalSecure = isSecure;
          websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
          const headers = options && options.headers;
          options = { ...options, headers: {} };
          if (headers) {
            for (const [key3, value2] of Object.entries(headers)) {
              options.headers[key3.toLowerCase()] = value2;
            }
          }
        } else if (websocket.listenerCount("redirect") === 0) {
          const isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : false : websocket._originalIpc ? false : parsedUrl.host === websocket._originalHostOrSocketPath;
          if (!isSameHost || websocket._originalSecure && !isSecure) {
            delete opts.headers.authorization;
            delete opts.headers.cookie;
            if (!isSameHost) delete opts.headers.host;
            opts.auth = void 0;
          }
        }
        if (opts.auth && !options.headers.authorization) {
          options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
        }
        req = websocket._req = request(opts);
        if (websocket._redirects) {
          websocket.emit("redirect", websocket.url, req);
        }
      } else {
        req = websocket._req = request(opts);
      }
      if (opts.timeout) {
        req.on("timeout", () => {
          abortHandshake(websocket, req, "Opening handshake has timed out");
        });
      }
      req.on("error", (err) => {
        if (req === null || req[kAborted]) return;
        req = websocket._req = null;
        emitErrorAndClose(websocket, err);
      });
      req.on("response", (res) => {
        const location = res.headers.location;
        const statusCode = res.statusCode;
        if (location && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
          if (++websocket._redirects > opts.maxRedirects) {
            abortHandshake(websocket, req, "Maximum redirects exceeded");
            return;
          }
          req.abort();
          let addr;
          try {
            addr = new URL2(location, address);
          } catch (e) {
            const err = new SyntaxError(`Invalid URL: ${location}`);
            emitErrorAndClose(websocket, err);
            return;
          }
          initAsClient(websocket, addr, protocols, options);
        } else if (!websocket.emit("unexpected-response", req, res)) {
          abortHandshake(
            websocket,
            req,
            `Unexpected server response: ${res.statusCode}`
          );
        }
      });
      req.on("upgrade", (res, socket, head) => {
        websocket.emit("upgrade", res);
        if (websocket.readyState !== WebSocket2.CONNECTING) return;
        req = websocket._req = null;
        const upgrade = res.headers.upgrade;
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          abortHandshake(websocket, socket, "Invalid Upgrade header");
          return;
        }
        const digest = createHash("sha1").update(key2 + GUID).digest("base64");
        if (res.headers["sec-websocket-accept"] !== digest) {
          abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
          return;
        }
        const serverProt = res.headers["sec-websocket-protocol"];
        let protError;
        if (serverProt !== void 0) {
          if (!protocolSet.size) {
            protError = "Server sent a subprotocol but none was requested";
          } else if (!protocolSet.has(serverProt)) {
            protError = "Server sent an invalid subprotocol";
          }
        } else if (protocolSet.size) {
          protError = "Server sent no subprotocol";
        }
        if (protError) {
          abortHandshake(websocket, socket, protError);
          return;
        }
        if (serverProt) websocket._protocol = serverProt;
        const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
        if (secWebSocketExtensions !== void 0) {
          if (!perMessageDeflate) {
            const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          let extensions;
          try {
            extensions = parse(secWebSocketExtensions);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          const extensionNames = Object.keys(extensions);
          if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate2.extensionName) {
            const message = "Server indicated an extension that was not requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          try {
            perMessageDeflate.accept(extensions[PerMessageDeflate2.extensionName]);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          websocket._extensions[PerMessageDeflate2.extensionName] = perMessageDeflate;
        }
        websocket.setSocket(socket, head, {
          allowSynchronousEvents: opts.allowSynchronousEvents,
          generateMask: opts.generateMask,
          maxBufferedChunks: opts.maxBufferedChunks,
          maxFragments: opts.maxFragments,
          maxPayload: opts.maxPayload,
          skipUTF8Validation: opts.skipUTF8Validation
        });
      });
      if (opts.finishRequest) {
        opts.finishRequest(req, websocket);
      } else {
        req.end();
      }
    }
    function emitErrorAndClose(websocket, err) {
      websocket._readyState = WebSocket2.CLOSING;
      websocket._errorEmitted = true;
      websocket.emit("error", err);
      websocket.emitClose();
    }
    function netConnect(options) {
      options.path = options.socketPath;
      return net.connect(options);
    }
    function tlsConnect(options) {
      options.path = void 0;
      if (!options.servername && options.servername !== "") {
        options.servername = net.isIP(options.host) ? "" : options.host;
      }
      return tls.connect(options);
    }
    function abortHandshake(websocket, stream, message) {
      websocket._readyState = WebSocket2.CLOSING;
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshake);
      if (stream.setHeader) {
        stream[kAborted] = true;
        stream.abort();
        if (stream.socket && !stream.socket.destroyed) {
          stream.socket.destroy();
        }
        process.nextTick(emitErrorAndClose, websocket, err);
      } else {
        stream.destroy(err);
        stream.once("error", websocket.emit.bind(websocket, "error"));
        stream.once("close", websocket.emitClose.bind(websocket));
      }
    }
    function sendAfterClose(websocket, data, cb) {
      if (data) {
        const length = isBlob(data) ? data.size : toBuffer(data).length;
        if (websocket._socket) websocket._sender._bufferedBytes += length;
        else websocket._bufferedAmount += length;
      }
      if (cb) {
        const err = new Error(
          `WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`
        );
        process.nextTick(cb, err);
      }
    }
    function receiverOnConclude(code, reason) {
      const websocket = this[kWebSocket];
      websocket._closeFrameReceived = true;
      websocket._closeMessage = reason;
      websocket._closeCode = code;
      if (websocket._socket[kWebSocket] === void 0) return;
      websocket._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket._socket);
      if (code === 1005) websocket.close();
      else websocket.close(code, reason);
    }
    function receiverOnDrain() {
      const websocket = this[kWebSocket];
      if (!websocket.isPaused) websocket._socket.resume();
    }
    function receiverOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket._socket[kWebSocket] !== void 0) {
        websocket._socket.removeListener("data", socketOnData);
        process.nextTick(resume, websocket._socket);
        websocket.close(err[kStatusCode]);
      }
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function receiverOnFinish() {
      this[kWebSocket].emitClose();
    }
    function receiverOnMessage(data, isBinary) {
      this[kWebSocket].emit("message", data, isBinary);
    }
    function receiverOnPing(data) {
      const websocket = this[kWebSocket];
      if (websocket._autoPong) websocket.pong(data, !this._isServer, NOOP);
      websocket.emit("ping", data);
    }
    function receiverOnPong(data) {
      this[kWebSocket].emit("pong", data);
    }
    function resume(stream) {
      stream.resume();
    }
    function senderOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket.readyState === WebSocket2.CLOSED) return;
      if (websocket.readyState === WebSocket2.OPEN) {
        websocket._readyState = WebSocket2.CLOSING;
        setCloseTimer(websocket);
      }
      this._socket.end();
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function setCloseTimer(websocket) {
      websocket._closeTimer = setTimeout(
        websocket._socket.destroy.bind(websocket._socket),
        websocket._closeTimeout
      );
    }
    function socketOnClose() {
      const websocket = this[kWebSocket];
      this.removeListener("close", socketOnClose);
      this.removeListener("data", socketOnData);
      this.removeListener("end", socketOnEnd);
      websocket._readyState = WebSocket2.CLOSING;
      if (!this._readableState.endEmitted && !websocket._closeFrameReceived && !websocket._receiver._writableState.errorEmitted && this._readableState.length !== 0) {
        const chunk = this.read(this._readableState.length);
        websocket._receiver.write(chunk);
      }
      websocket._receiver.end();
      this[kWebSocket] = void 0;
      clearTimeout(websocket._closeTimer);
      if (websocket._receiver._writableState.finished || websocket._receiver._writableState.errorEmitted) {
        websocket.emitClose();
      } else {
        websocket._receiver.on("error", receiverOnFinish);
        websocket._receiver.on("finish", receiverOnFinish);
      }
    }
    function socketOnData(chunk) {
      if (!this[kWebSocket]._receiver.write(chunk)) {
        this.pause();
      }
    }
    function socketOnEnd() {
      const websocket = this[kWebSocket];
      websocket._readyState = WebSocket2.CLOSING;
      websocket._receiver.end();
      this.end();
    }
    function socketOnError() {
      const websocket = this[kWebSocket];
      this.removeListener("error", socketOnError);
      this.on("error", NOOP);
      if (websocket) {
        websocket._readyState = WebSocket2.CLOSING;
        this.destroy();
      }
    }
  }
});

// ../../node_modules/ws/lib/stream.js
var require_stream = __commonJS({
  "../../node_modules/ws/lib/stream.js"(exports, module) {
    "use strict";
    var WebSocket2 = require_websocket();
    var { Duplex } = __require("stream");
    function emitClose(stream) {
      stream.emit("close");
    }
    function duplexOnEnd() {
      if (!this.destroyed && this._writableState.finished) {
        this.destroy();
      }
    }
    function duplexOnError(err) {
      this.removeListener("error", duplexOnError);
      this.destroy();
      if (this.listenerCount("error") === 0) {
        this.emit("error", err);
      }
    }
    function createWebSocketStream2(ws, options) {
      let terminateOnDestroy = true;
      const duplex = new Duplex({
        ...options,
        autoDestroy: false,
        emitClose: false,
        objectMode: false,
        writableObjectMode: false
      });
      ws.on("message", function message(msg, isBinary) {
        const data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
        if (!duplex.push(data)) ws.pause();
      });
      ws.once("error", function error(err) {
        if (duplex.destroyed) return;
        terminateOnDestroy = false;
        duplex.destroy(err);
      });
      ws.once("close", function close() {
        if (duplex.destroyed) return;
        duplex.push(null);
      });
      duplex._destroy = function(err, callback) {
        if (ws.readyState === ws.CLOSED) {
          callback(err);
          process.nextTick(emitClose, duplex);
          return;
        }
        let called = false;
        ws.once("error", function error(err2) {
          called = true;
          callback(err2);
        });
        ws.once("close", function close() {
          if (!called) callback(err);
          process.nextTick(emitClose, duplex);
        });
        if (terminateOnDestroy) ws.terminate();
      };
      duplex._final = function(callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._final(callback);
          });
          return;
        }
        if (ws._socket === null) return;
        if (ws._socket._writableState.finished) {
          callback();
          if (duplex._readableState.endEmitted) duplex.destroy();
        } else {
          ws._socket.once("finish", function finish() {
            callback();
          });
          ws.close();
        }
      };
      duplex._read = function() {
        if (ws.isPaused) ws.resume();
      };
      duplex._write = function(chunk, encoding, callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._write(chunk, encoding, callback);
          });
          return;
        }
        ws.send(chunk, callback);
      };
      duplex.on("end", duplexOnEnd);
      duplex.on("error", duplexOnError);
      return duplex;
    }
    module.exports = createWebSocketStream2;
  }
});

// ../../node_modules/ws/lib/subprotocol.js
var require_subprotocol = __commonJS({
  "../../node_modules/ws/lib/subprotocol.js"(exports, module) {
    "use strict";
    var { tokenChars } = require_validation();
    function parse(header) {
      const protocols = /* @__PURE__ */ new Set();
      let start = -1;
      let end = -1;
      let i = 0;
      for (i; i < header.length; i++) {
        const code = header.charCodeAt(i);
        if (end === -1 && tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start !== -1) end = i;
        } else if (code === 44) {
          if (start === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const protocol2 = header.slice(start, end);
          if (protocols.has(protocol2)) {
            throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
          }
          protocols.add(protocol2);
          start = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
      if (start === -1 || end !== -1) {
        throw new SyntaxError("Unexpected end of input");
      }
      const protocol = header.slice(start, i);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      return protocols;
    }
    module.exports = { parse };
  }
});

// ../../node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "../../node_modules/ws/lib/websocket-server.js"(exports, module) {
    "use strict";
    var EventEmitter = __require("events");
    var http = __require("http");
    var { Duplex } = __require("stream");
    var { createHash } = __require("crypto");
    var extension2 = require_extension();
    var PerMessageDeflate2 = require_permessage_deflate();
    var subprotocol2 = require_subprotocol();
    var WebSocket2 = require_websocket();
    var { CLOSE_TIMEOUT, GUID, kWebSocket } = require_constants();
    var keyRegex = /^[+/0-9A-Za-z]{22}==$/;
    var RUNNING = 0;
    var CLOSING = 1;
    var CLOSED = 2;
    var WebSocketServer2 = class extends EventEmitter {
      /**
       * Create a `WebSocketServer` instance.
       *
       * @param {Object} options Configuration options
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Boolean} [options.autoPong=true] Specifies whether or not to
       *     automatically send a pong in response to a ping
       * @param {Number} [options.backlog=511] The maximum length of the queue of
       *     pending connections
       * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
       *     track clients
       * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
       *     wait for the closing handshake to finish after `websocket.close()` is
       *     called
       * @param {Function} [options.handleProtocols] A hook to handle protocols
       * @param {String} [options.host] The hostname where to bind the server
       * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=16384] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=104857600] The maximum allowed message
       *     size
       * @param {Boolean} [options.noServer=false] Enable no server mode
       * @param {String} [options.path] Accept only connections matching this path
       * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
       *     permessage-deflate
       * @param {Number} [options.port] The port where to bind the server
       * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
       *     server to use
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @param {Function} [options.verifyClient] A hook to reject connections
       * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
       *     class to use. It must be the `WebSocket` class or class that extends it
       * @param {Function} [callback] A listener for the `listening` event
       */
      constructor(options, callback) {
        super();
        options = {
          allowSynchronousEvents: true,
          autoPong: true,
          maxBufferedChunks: 256 * 1024,
          maxFragments: 16 * 1024,
          maxPayload: 100 * 1024 * 1024,
          skipUTF8Validation: false,
          perMessageDeflate: false,
          handleProtocols: null,
          clientTracking: true,
          closeTimeout: CLOSE_TIMEOUT,
          verifyClient: null,
          noServer: false,
          backlog: null,
          // use default (511 as implemented in net.js)
          server: null,
          host: null,
          path: null,
          port: null,
          WebSocket: WebSocket2,
          ...options
        };
        if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
          throw new TypeError(
            'One and only one of the "port", "server", or "noServer" options must be specified'
          );
        }
        if (options.port != null) {
          this._server = http.createServer((req, res) => {
            const body = http.STATUS_CODES[426];
            res.writeHead(426, {
              "Content-Length": body.length,
              "Content-Type": "text/plain"
            });
            res.end(body);
          });
          this._server.listen(
            options.port,
            options.host,
            options.backlog,
            callback
          );
        } else if (options.server) {
          this._server = options.server;
        }
        if (this._server) {
          const emitConnection = this.emit.bind(this, "connection");
          this._removeListeners = addListeners(this._server, {
            listening: this.emit.bind(this, "listening"),
            error: this.emit.bind(this, "error"),
            upgrade: (req, socket, head) => {
              this.handleUpgrade(req, socket, head, emitConnection);
            }
          });
        }
        if (options.perMessageDeflate === true) options.perMessageDeflate = {};
        if (options.clientTracking) {
          this.clients = /* @__PURE__ */ new Set();
          this._shouldEmitClose = false;
        }
        this.options = options;
        this._state = RUNNING;
      }
      /**
       * Returns the bound address, the address family name, and port of the server
       * as reported by the operating system if listening on an IP socket.
       * If the server is listening on a pipe or UNIX domain socket, the name is
       * returned as a string.
       *
       * @return {(Object|String|null)} The address of the server
       * @public
       */
      address() {
        if (this.options.noServer) {
          throw new Error('The server is operating in "noServer" mode');
        }
        if (!this._server) return null;
        return this._server.address();
      }
      /**
       * Stop the server from accepting new connections and emit the `'close'` event
       * when all existing connections are closed.
       *
       * @param {Function} [cb] A one-time listener for the `'close'` event
       * @public
       */
      close(cb) {
        if (this._state === CLOSED) {
          if (cb) {
            this.once("close", () => {
              cb(new Error("The server is not running"));
            });
          }
          process.nextTick(emitClose, this);
          return;
        }
        if (cb) this.once("close", cb);
        if (this._state === CLOSING) return;
        this._state = CLOSING;
        if (this.options.noServer || this.options.server) {
          if (this._server) {
            this._removeListeners();
            this._removeListeners = this._server = null;
          }
          if (this.clients) {
            if (!this.clients.size) {
              process.nextTick(emitClose, this);
            } else {
              this._shouldEmitClose = true;
            }
          } else {
            process.nextTick(emitClose, this);
          }
        } else {
          const server2 = this._server;
          this._removeListeners();
          this._removeListeners = this._server = null;
          server2.close(() => {
            emitClose(this);
          });
        }
      }
      /**
       * See if a given request should be handled by this server instance.
       *
       * @param {http.IncomingMessage} req Request object to inspect
       * @return {Boolean} `true` if the request is valid, else `false`
       * @public
       */
      shouldHandle(req) {
        if (this.options.path) {
          const index = req.url.indexOf("?");
          const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
          if (pathname !== this.options.path) return false;
        }
        return true;
      }
      /**
       * Handle a HTTP Upgrade request.
       *
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @public
       */
      handleUpgrade(req, socket, head, cb) {
        socket.on("error", socketOnError);
        const key2 = req.headers["sec-websocket-key"];
        const upgrade = req.headers.upgrade;
        const version = +req.headers["sec-websocket-version"];
        if (req.method !== "GET") {
          const message = "Invalid HTTP method";
          abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
          return;
        }
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          const message = "Invalid Upgrade header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (key2 === void 0 || !keyRegex.test(key2)) {
          const message = "Missing or invalid Sec-WebSocket-Key header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (version !== 13 && version !== 8) {
          const message = "Missing or invalid Sec-WebSocket-Version header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
            "Sec-WebSocket-Version": "13, 8"
          });
          return;
        }
        if (!this.shouldHandle(req)) {
          abortHandshake(socket, 400);
          return;
        }
        const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
        let protocols = /* @__PURE__ */ new Set();
        if (secWebSocketProtocol !== void 0) {
          try {
            protocols = subprotocol2.parse(secWebSocketProtocol);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Protocol header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
        const extensions = {};
        if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
          const perMessageDeflate = new PerMessageDeflate2({
            ...this.options.perMessageDeflate,
            isServer: true,
            maxPayload: this.options.maxPayload
          });
          try {
            const offers = extension2.parse(secWebSocketExtensions);
            if (offers[PerMessageDeflate2.extensionName]) {
              perMessageDeflate.accept(offers[PerMessageDeflate2.extensionName]);
              extensions[PerMessageDeflate2.extensionName] = perMessageDeflate;
            }
          } catch (err) {
            const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        if (this.options.verifyClient) {
          const info = {
            origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
            secure: !!(req.socket.authorized || req.socket.encrypted),
            req
          };
          if (this.options.verifyClient.length === 2) {
            this.options.verifyClient(info, (verified, code, message, headers) => {
              if (!verified) {
                return abortHandshake(socket, code || 401, message, headers);
              }
              this.completeUpgrade(
                extensions,
                key2,
                protocols,
                req,
                socket,
                head,
                cb
              );
            });
            return;
          }
          if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
        }
        this.completeUpgrade(extensions, key2, protocols, req, socket, head, cb);
      }
      /**
       * Upgrade the connection to WebSocket.
       *
       * @param {Object} extensions The accepted extensions
       * @param {String} key The value of the `Sec-WebSocket-Key` header
       * @param {Set} protocols The subprotocols
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @throws {Error} If called more than once with the same socket
       * @private
       */
      completeUpgrade(extensions, key2, protocols, req, socket, head, cb) {
        if (!socket.readable || !socket.writable) return socket.destroy();
        if (socket[kWebSocket]) {
          throw new Error(
            "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
          );
        }
        if (this._state > RUNNING) return abortHandshake(socket, 503);
        const digest = createHash("sha1").update(key2 + GUID).digest("base64");
        const headers = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${digest}`
        ];
        const ws = new this.options.WebSocket(null, void 0, this.options);
        if (protocols.size) {
          const protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
          if (protocol) {
            headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
            ws._protocol = protocol;
          }
        }
        if (extensions[PerMessageDeflate2.extensionName]) {
          const params = extensions[PerMessageDeflate2.extensionName].params;
          const value2 = extension2.format({
            [PerMessageDeflate2.extensionName]: [params]
          });
          headers.push(`Sec-WebSocket-Extensions: ${value2}`);
          ws._extensions = extensions;
        }
        this.emit("headers", headers, req);
        socket.write(headers.concat("\r\n").join("\r\n"));
        socket.removeListener("error", socketOnError);
        ws.setSocket(socket, head, {
          allowSynchronousEvents: this.options.allowSynchronousEvents,
          maxBufferedChunks: this.options.maxBufferedChunks,
          maxFragments: this.options.maxFragments,
          maxPayload: this.options.maxPayload,
          skipUTF8Validation: this.options.skipUTF8Validation
        });
        if (this.clients) {
          this.clients.add(ws);
          ws.on("close", () => {
            this.clients.delete(ws);
            if (this._shouldEmitClose && !this.clients.size) {
              process.nextTick(emitClose, this);
            }
          });
        }
        cb(ws, req);
      }
    };
    module.exports = WebSocketServer2;
    function addListeners(server2, map) {
      for (const event of Object.keys(map)) server2.on(event, map[event]);
      return function removeListeners() {
        for (const event of Object.keys(map)) {
          server2.removeListener(event, map[event]);
        }
      };
    }
    function emitClose(server2) {
      server2._state = CLOSED;
      server2.emit("close");
    }
    function socketOnError() {
      this.destroy();
    }
    function abortHandshake(socket, code, message, headers) {
      message = message || http.STATUS_CODES[code];
      headers = {
        Connection: "close",
        "Content-Type": "text/html",
        "Content-Length": Buffer.byteLength(message),
        ...headers
      };
      socket.once("finish", socket.destroy);
      socket.end(
        `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
      );
    }
    function abortHandshakeOrEmitwsClientError(server2, req, socket, code, message, headers) {
      if (server2.listenerCount("wsClientError")) {
        const err = new Error(message);
        Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
        server2.emit("wsClientError", err, socket, req);
      } else {
        abortHandshake(socket, code, message, headers);
      }
    }
  }
});

// src/server.ts
import { timingSafeEqual as timingSafeEqual2 } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// ../../node_modules/ws/wrapper.mjs
var import_stream = __toESM(require_stream(), 1);
var import_extension = __toESM(require_extension(), 1);
var import_permessage_deflate = __toESM(require_permessage_deflate(), 1);
var import_receiver = __toESM(require_receiver(), 1);
var import_sender = __toESM(require_sender(), 1);
var import_subprotocol = __toESM(require_subprotocol(), 1);
var import_websocket = __toESM(require_websocket(), 1);
var import_websocket_server = __toESM(require_websocket_server(), 1);

// src/aiProxy.ts
import { lookup as lookupCb } from "node:dns";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

// src/net.ts
function clientIp(req) {
  if (process.env.TRUST_PROXY) {
    const xff = req.headers["x-forwarded-for"];
    const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  return req.socket.remoteAddress ?? "unknown";
}

// src/aiProxy.ts
var ROUTES = {
  anthropic: {
    path: "/v1/messages",
    headers: ["x-api-key", "anthropic-version", "anthropic-beta"]
  },
  openai: { path: "/chat/completions", headers: ["authorization"] }
};
var PREFIX = "/api/ai-proxy/";
var MAX_BODY = 256 * 1024;
var MAX_RESPONSE = 2 * 1024 * 1024;
var TIMEOUT_MS = 9e4;
var RATE_PER_MIN = 40;
var aiProxyEnabled = () => process.env.AI_PROXY !== "off";
var isAiProxyPath = (url) => !!url && url.startsWith(PREFIX);
var hits = /* @__PURE__ */ new Map();
function rateLimited(ip) {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.start > 6e4) {
    hits.set(ip, { start: now, n: 1 });
    if (hits.size > 5e3) {
      for (const [k, v] of hits) if (now - v.start > 6e4) hits.delete(k);
    }
    return false;
  }
  return ++h.n > RATE_PER_MIN;
}
function isPrivateAddress(ip) {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 198 && (b === 18 || b === 19) || a >= 224;
  }
  const x = ip.toLowerCase();
  return x === "::" || x === "::1" || x.startsWith("fc") || x.startsWith("fd") || /^fe[89ab]/.test(x);
}
async function checkTarget(raw) {
  let url;
  try {
    url = new URL(String(raw ?? ""));
  } catch {
    throw new Error("\u76EE\u6807\u63A5\u53E3\u5730\u5740\u65E0\u6548");
  }
  if (url.protocol !== "https:") throw new Error("\u53EA\u80FD\u8F6C\u53D1\u5230 https \u63A5\u53E3");
  if (url.username || url.password) throw new Error("\u76EE\u6807\u5730\u5740\u4E0D\u80FD\u5305\u542B\u8D26\u53F7\u5BC6\u7801");
  if (url.port && url.port !== "443") throw new Error("\u53EA\u80FD\u8F6C\u53D1\u5230\u9ED8\u8BA4 443 \u7AEF\u53E3");
  const host2 = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host2) || host2 === "localhost" || host2.endsWith(".localhost") || !host2.includes(".")) {
    throw new Error("\u53EA\u80FD\u8F6C\u53D1\u5230\u516C\u7F51\u57DF\u540D");
  }
  const addrs = await lookup(host2, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error("\u65E0\u6CD5\u89E3\u6790\u76EE\u6807\u57DF\u540D");
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("\u4E0D\u80FD\u8F6C\u53D1\u5230\u5185\u7F51\u5730\u5740");
  return url;
}
function send(res, status, body, cors) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...cors });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve2, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("\u8BF7\u6C42\u4F53\u8FC7\u5927"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve2(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
async function handleAiProxy(req, res) {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "600"
  };
  if (req.method === "OPTIONS") {
    const asked = String(req.headers["access-control-request-headers"] ?? "");
    res.writeHead(204, { ...cors, "access-control-allow-headers": asked.slice(0, 1e3) });
    res.end();
    return;
  }
  if (!aiProxyEnabled())
    return send(res, 404, { error: { message: "\u672C\u670D\u52A1\u5668\u672A\u5F00\u542F AI \u8F6C\u53D1" } }, cors);
  if (req.method !== "POST") return send(res, 405, { error: { message: "\u53EA\u652F\u6301 POST" } }, cors);
  const rest = (req.url ?? "").slice(PREFIX.length).split("?")[0];
  const kind = rest.split("/")[0];
  const route = ROUTES[kind];
  if (!route || `/${rest.slice(kind.length + 1)}` !== route.path) {
    return send(res, 404, { error: { message: "\u4E0D\u652F\u6301\u7684\u8F6C\u53D1\u8DEF\u5F84" } }, cors);
  }
  const ip = clientIp(req);
  if (rateLimited(ip)) return send(res, 429, { error: { message: "\u8F6C\u53D1\u8BF7\u6C42\u592A\u9891\u7E41" } }, cors);
  let target;
  let body;
  try {
    target = await checkTarget(req.headers["x-ai-target"]);
    body = await readBody(req);
  } catch (e) {
    return send(res, 400, { error: { message: e.message } }, cors);
  }
  const headers = { "content-type": "application/json" };
  for (const h of route.headers) {
    const v = req.headers[h];
    if (typeof v === "string") headers[h] = v;
  }
  const path = `${target.pathname.replace(/\/+$/, "")}${route.path}`;
  try {
    const r = await forward(target.hostname, path, headers, body);
    res.writeHead(r.status, { "content-type": r.type, ...cors });
    res.end(r.body);
  } catch (e) {
    const msg = e.message === "too large" ? "\u4E0A\u6E38\u54CD\u5E94\u8FC7\u5927" : "\u65E0\u6CD5\u8FDE\u63A5\u4E0A\u6E38 AI \u63A5\u53E3";
    send(res, 502, { error: { message: msg } }, cors);
  }
}
var safeLookup = (host2, options, callback) => {
  lookupCb(host2, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = addresses;
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      return callback(new Error("blocked address"), "", 0);
    }
    if (options.all)
      return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
};
function forward(hostname, path, headers, body) {
  return new Promise((resolve2, reject) => {
    const req = httpsRequest(
      {
        hostname,
        port: 443,
        path,
        method: "POST",
        headers: { ...headers, "content-length": String(body.length) },
        lookup: safeLookup,
        timeout: TIMEOUT_MS
      },
      (r) => {
        const chunks = [];
        let size = 0;
        r.on("data", (c) => {
          size += c.length;
          if (size > MAX_RESPONSE) {
            req.destroy(new Error("too large"));
            return;
          }
          chunks.push(c);
        });
        r.on(
          "end",
          () => resolve2({
            status: r.statusCode ?? 502,
            type: String(r.headers["content-type"] ?? "application/json"),
            body: Buffer.concat(chunks)
          })
        );
        r.on("error", reject);
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

// ../../packages/engine/src/core/cards.ts
var SUITS = ["S", "H", "C", "D"];
var SMALL_JOKER = 16;
var BIG_JOKER = 17;
var SUIT_SYMBOL = {
  S: "\u2660",
  H: "\u2665",
  C: "\u2663",
  D: "\u2666",
  J: ""
};
function rankLabel(rank) {
  switch (rank) {
    case 11:
      return "J";
    case 12:
      return "Q";
    case 13:
      return "K";
    case 14:
    case 1:
      return "A";
    case SMALL_JOKER:
      return "\u5C0F\u738B";
    case BIG_JOKER:
      return "\u5927\u738B";
    default:
      return String(rank);
  }
}
function cardLabel(card) {
  if (card.suit === "J") return rankLabel(card.rank);
  return SUIT_SYMBOL[card.suit] + rankLabel(card.rank);
}
function createDeck(decks = 1, withJokers = true) {
  const cards = [];
  let id = 0;
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) {
      for (let rank = 2; rank <= 14; rank++) cards.push({ id: id++, suit, rank });
    }
    if (withJokers) {
      cards.push({ id: id++, suit: "J", rank: SMALL_JOKER });
      cards.push({ id: id++, suit: "J", rank: BIG_JOKER });
    }
  }
  return cards;
}
var SUIT_ORDER = { J: 4, S: 3, H: 2, C: 1, D: 0 };
function sortCards(cards, value2) {
  return [...cards].sort(
    (a, b) => value2(b) - value2(a) || SUIT_ORDER[b.suit] - SUIT_ORDER[a.suit] || a.id - b.id
  );
}
function removeCards(hand, ids2) {
  const want = new Set(ids2);
  if (want.size !== ids2.length) return null;
  const rest = hand.filter((c) => !want.has(c.id));
  if (rest.length !== hand.length - ids2.length) return null;
  return rest;
}
function pickCards(hand, ids2) {
  const byId2 = new Map(hand.map((c) => [c.id, c]));
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const id of ids2) {
    const c = byId2.get(id);
    if (!c || seen.has(id)) return null;
    seen.add(id);
    out.push(c);
  }
  return out;
}

// ../../packages/engine/src/core/rng.ts
var Rng = class {
  constructor(state) {
    this.state = state;
    this.state = state >>> 0;
  }
  state;
  next() {
    let t = this.state = this.state + 1831565813 >>> 0;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  /** [0, n) 的整数 */
  int(n3) {
    return Math.floor(this.next() * n3);
  }
  pick(items) {
    return items[this.int(items.length)];
  }
  /** 原地洗牌（Fisher–Yates） */
  shuffle(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
};
function randomSeed() {
  return Math.random() * 4294967296 >>> 0;
}

// ../../packages/engine/src/core/types.ts
var SYSTEM_SEAT = -1;

// ../../packages/engine/src/core/timers.ts
var host = globalThis;
var setTimer = (fn, ms) => host.setTimeout(fn, ms);
var clearTimer = (handle) => host.clearTimeout(handle);

// ../../packages/engine/src/core/table.ts
var PLAY_LOG_LIMIT = 300;
var Table = class {
  constructor(def, seats, options, config = {}) {
    this.def = def;
    this.seats = seats;
    this.options = options;
    this.config = config;
    const seed = config.seed ?? randomSeed();
    this.state = config.initialState ?? def.setup({
      players: seats.map((s) => ({ name: s.name, isBot: s.isBot })),
      options,
      seed
    });
  }
  def;
  seats;
  options;
  config;
  state;
  version = 0;
  lastAction = null;
  /** 各座位本次行动的截止时间戳（毫秒），用于前端显示倒计时 */
  deadlines = {};
  /** 出牌记录（玩法实现了 describe 才有内容） */
  log = [];
  logSeq = 0;
  listeners = /* @__PURE__ */ new Set();
  seatTimers = /* @__PURE__ */ new Map();
  systemTimer = null;
  disposed = false;
  running = false;
  thinkingSeats = /* @__PURE__ */ new Set();
  /** 思考期间曾经不再需要行动的座位：结果作废 */
  thinkingStale = /* @__PURE__ */ new Set();
  /** 每次外部决策的编号与取消回调：结果编号不匹配即作废 */
  thinkingToken = /* @__PURE__ */ new Map();
  thinkingCancel = /* @__PURE__ */ new Map();
  tokenSeq = 0;
  /** 开始调度（电脑玩家开始行动）。可在 stop() 之后再次调用。 */
  start() {
    if (this.disposed) return;
    this.running = true;
    this.schedule(null);
  }
  /** 暂停调度：清除所有定时器，状态保留。 */
  stop() {
    this.running = false;
    this.clearAllTimers();
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  view(seat) {
    return this.def.view(this.state, seat);
  }
  isOver() {
    return this.def.isOver(this.state);
  }
  activeSeats() {
    return this.def.activeSeats(this.state);
  }
  /** 正在等待外部决策（思考中）的座位 */
  get thinking() {
    return [...this.thinkingSeats];
  }
  /** 执行一个动作，成功返回 null，失败返回错误提示。 */
  act(seat, action) {
    if (this.disposed) return "\u724C\u684C\u5DF2\u5173\u95ED";
    if (this.def.isOver(this.state)) return "\u672C\u573A\u5DF2\u7ED3\u675F";
    if (seat !== SYSTEM_SEAT && !this.def.activeSeats(this.state).includes(seat)) {
      return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
    }
    if (!action || typeof action !== "object" || Array.isArray(action)) return "\u65E0\u6548\u64CD\u4F5C";
    if (typeof action.type !== "string") return "\u65E0\u6548\u64CD\u4F5C";
    let err;
    try {
      err = this.def.validate(this.state, seat, action);
    } catch (e) {
      this.config.onError?.(e);
      return "\u65E0\u6548\u64CD\u4F5C";
    }
    if (err) return err;
    const prev = this.state;
    this.state = this.def.apply(this.state, seat, action);
    this.version++;
    const lines = this.describe(prev, seat, action);
    if (this.thinkingSeats.size) {
      const stillActive = new Set(this.def.activeSeats(this.state));
      for (const s of this.thinkingSeats) if (!stillActive.has(s)) this.thinkingStale.add(s);
    }
    this.lastAction = { seat, action, at: Date.now(), log: lines };
    this.schedule(seat);
    this.emit();
    return null;
  }
  /** 让电脑替某个座位走一步（托管 / 超时 / 提示）。 */
  botAction(seat) {
    const view = this.def.view(this.state, seat);
    return this.def.bot(view, seat, new Rng(randomSeed()));
  }
  setAuto(seat, auto) {
    const s = this.seats[seat];
    if (!s || !!s.auto === auto) return;
    s.auto = auto;
    this.clearSeatTimer(seat);
    this.schedule(null);
    this.emit();
  }
  /**
   * 开关某个电脑座位的外部决策（AI 接管）。
   * 关闭时若正在等待外部结果，立即取消；轮到它行动的话由规则电脑马上出手，不再等待。
   */
  setAi(seat, on) {
    const s = this.seats[seat];
    if (!s || !!s.ai === on) return;
    s.ai = on;
    this.clearSeatTimer(seat);
    if (!on) {
      this.cancelThinking(seat);
      const due = this.running && !this.disposed && s.isBot && !this.def.isOver(this.state) && this.def.activeSeats(this.state).includes(seat);
      if (due) {
        const before = this.version;
        this.runRuleBot(seat);
        if (this.version !== before) return;
      }
    }
    this.schedule(null);
    this.emit();
  }
  cancelThinking(seat) {
    if (!this.thinkingSeats.delete(seat)) return;
    this.thinkingToken.delete(seat);
    this.thinkingStale.delete(seat);
    const cancel = this.thinkingCancel.get(seat);
    this.thinkingCancel.delete(seat);
    try {
      cancel?.();
    } catch (e) {
      this.config.onError?.(e);
    }
  }
  setConnected(seat, connected) {
    const s = this.seats[seat];
    if (!s || s.connected === connected) return;
    s.connected = connected;
    this.clearSeatTimer(seat);
    this.schedule(null);
    this.emit();
  }
  setSeat(seat, patch) {
    const s = this.seats[seat];
    if (!s) return;
    Object.assign(s, patch);
    this.clearSeatTimer(seat);
    this.schedule(null);
    this.emit();
  }
  dispose() {
    this.disposed = true;
    this.stop();
    this.listeners.clear();
  }
  describe(prev, seat, action) {
    if (!this.def.describe) return [];
    let lines = null;
    try {
      lines = this.def.describe(prev, this.state, seat, action);
    } catch (e) {
      this.config.onError?.(e);
    }
    if (!lines?.length) return [];
    const at2 = Date.now();
    for (const l of lines) this.log.push({ ...l, seq: ++this.logSeq, at: at2 });
    if (this.log.length > PLAY_LOG_LIMIT) this.log.splice(0, this.log.length - PLAY_LOG_LIMIT);
    return lines;
  }
  clearAllTimers() {
    for (const t of this.seatTimers.values()) clearTimer(t);
    this.seatTimers.clear();
    this.deadlines = {};
    if (this.systemTimer) clearTimer(this.systemTimer);
    this.systemTimer = null;
  }
  // ---------------------------------------------------------------------------
  emit() {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch (e) {
        this.config.onError?.(e);
      }
    }
  }
  isAutomated(seat) {
    const s = this.seats[seat];
    return !s || s.isBot || !!s.auto || s.connected === false;
  }
  clearSeatTimer(seat) {
    const t = this.seatTimers.get(seat);
    if (t) clearTimer(t);
    this.seatTimers.delete(seat);
    delete this.deadlines[seat];
  }
  /**
   * 重新调度定时器。actedSeat 是刚刚行动的座位，它的计时需要重置；
   * 其他仍处于行动中的座位保留原计时（例如多人同时"准备"的阶段）。
   */
  schedule(actedSeat) {
    if (this.config.manual || this.disposed || !this.running) return;
    if (actedSeat !== null) this.clearSeatTimer(actedSeat);
    if (this.systemTimer) clearTimer(this.systemTimer);
    this.systemTimer = null;
    if (this.def.isOver(this.state)) {
      for (const seat of [...this.seatTimers.keys()]) this.clearSeatTimer(seat);
      return;
    }
    const active = new Set(this.def.activeSeats(this.state));
    for (const seat of [...this.seatTimers.keys()]) {
      if (!active.has(seat)) this.clearSeatTimer(seat);
    }
    const auto = this.def.autoAdvance?.(this.state);
    if (auto) {
      const version = this.version;
      this.systemTimer = setTimer(() => {
        if (this.version === version) this.act(SYSTEM_SEAT, auto.action);
      }, auto.delayMs);
    }
    for (const seat of active) {
      if (this.seatTimers.has(seat) || this.thinkingSeats.has(seat)) continue;
      let delay = null;
      if (this.isAutomated(seat)) {
        const s = this.seats[seat];
        if (s?.isBot) {
          const [lo, hi] = this.config.botDelayMs?.() ?? this.def.meta.botDelayMs ?? [600, 1200];
          delay = lo + Math.random() * (hi - lo);
        } else {
          delay = this.config.autoDelayMs ?? 700;
        }
      } else if (this.config.humanTimeoutMs) {
        delay = this.config.humanTimeoutMs;
        this.deadlines[seat] = Date.now() + delay;
      }
      if (delay === null) continue;
      const timer = setTimer(() => {
        this.seatTimers.delete(seat);
        delete this.deadlines[seat];
        this.runBot(seat);
      }, delay);
      this.seatTimers.set(seat, timer);
    }
  }
  runBot(seat) {
    if (this.disposed || this.def.isOver(this.state)) return;
    if (!this.def.activeSeats(this.state).includes(seat)) return;
    let pending = null;
    const token = ++this.tokenSeq;
    this.thinkingToken.set(seat, token);
    try {
      pending = this.seats[seat]?.isBot ? this.config.delegate?.(seat, {
        onCancel: (fn) => {
          if (this.thinkingToken.get(seat) === token) this.thinkingCancel.set(seat, fn);
        }
      }) ?? null : null;
    } catch (e) {
      this.config.onError?.(e);
    }
    if (!pending) {
      this.thinkingToken.delete(seat);
      this.thinkingCancel.delete(seat);
    }
    if (pending) {
      this.thinkingSeats.add(seat);
      this.thinkingStale.delete(seat);
      this.emit();
      pending.then(
        (action) => this.finishDelegate(seat, token, action, null),
        (err) => this.finishDelegate(seat, token, void 0, err ?? new Error("delegate failed"))
      );
      return;
    }
    this.runRuleBot(seat);
  }
  finishDelegate(seat, token, action, err) {
    if (this.thinkingToken.get(seat) !== token) return;
    this.thinkingToken.delete(seat);
    this.thinkingCancel.delete(seat);
    this.thinkingSeats.delete(seat);
    const brokeOff = this.thinkingStale.delete(seat);
    if (this.disposed) return;
    const stale = brokeOff || !this.running || this.def.isOver(this.state) || !this.def.activeSeats(this.state).includes(seat);
    if (stale) {
      this.schedule(null);
      this.emit();
      return;
    }
    if (err) this.config.onError?.(err);
    const rejected = err || action == null ? "no action" : this.act(seat, action);
    if (rejected) {
      if (!err)
        this.config.onError?.(new Error(`delegate action rejected (seat ${seat}): ${rejected}`));
      const before = this.version;
      this.runRuleBot(seat);
      if (this.version === before) this.emit();
    }
  }
  runRuleBot(seat) {
    try {
      const action = this.botAction(seat);
      const err = this.act(seat, action);
      if (err) this.config.onError?.(new Error(`bot action rejected (seat ${seat}): ${err}`));
    } catch (e) {
      this.config.onError?.(e);
    }
  }
};

// ../../packages/engine/src/core/registry.ts
var games = /* @__PURE__ */ new Map();
function registerGame(def) {
  if (games.has(def.meta.id)) throw new Error(`game "${def.meta.id}" already registered`);
  games.set(def.meta.id, def);
}
function getGame(id) {
  return games.get(id);
}
function normalizeOptions(def, input) {
  const out = { ...def.defaultOptions };
  const src = input && typeof input === "object" ? input : {};
  for (const field of def.optionFields) {
    const v = src[field.key];
    if (field.type === "toggle") {
      if (typeof v === "boolean") out[field.key] = v;
    } else if (field.choices.some((c) => c.value === v)) {
      out[field.key] = v;
    }
  }
  return out;
}

// ../../packages/engine/src/core/ai.ts
function cardsText(cards) {
  return cards.length ? cards.map(cardLabel).join(" ") : "\uFF08\u65E0\uFF09";
}
function uniqueOptions(options, max = 32) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const o of options) {
    const key2 = JSON.stringify(o.action);
    if (seen.has(key2)) continue;
    seen.add(key2);
    out.push(o);
    if (out.length >= max) break;
  }
  return out;
}
function withRecommended(recommended, options, max = 32) {
  const key2 = JSON.stringify(recommended);
  const hit = options.find((o) => JSON.stringify(o.action) === key2);
  const first = { label: `${hit?.label ?? "\u89C4\u5219\u5EFA\u8BAE"}\uFF08\u89C4\u5219\u7535\u8111\u7684\u5EFA\u8BAE\uFF09`, action: recommended };
  return uniqueOptions([first, ...options], max);
}
function seatName(me, other, n3, names) {
  if (other === me) return "\u4F60";
  const d = (other - me + n3) % n3;
  const rel2 = n3 === 3 ? d === 1 ? "\u4E0B\u5BB6" : "\u4E0A\u5BB6" : n3 === 4 ? ["", "\u4E0B\u5BB6", "\u5BF9\u5BB6", "\u4E0A\u5BB6"][d] : `${d} \u53F7\u4F4D`;
  return names?.[other] ? `${rel2}\u300C${names[other]}\u300D` : rel2;
}

// ../../packages/engine/src/core/clone.ts
function clone(value2) {
  return JSON.parse(JSON.stringify(value2));
}

// ../../packages/engine/src/games/chess/board.ts
var PAWN = 1;
var KNIGHT = 2;
var BISHOP = 3;
var ROOK = 4;
var QUEEN = 5;
var KING = 6;
var F_EP = 1;
var F_CASTLE = 2;
var F_DOUBLE = 4;
var mFrom = (m) => m & 63;
var mTo = (m) => m >> 6 & 63;
var mPromo = (m) => m >> 12 & 7;
var mFlag = (m) => m >> 15 & 7;
var pack = (from, to, promo = 0, flag = 0) => from | to << 6 | promo << 12 | flag << 15;
var fileOf = (sq) => sq & 7;
var rankOf = (sq) => sq >> 3;
function targets(deltas) {
  return Array.from({ length: 64 }, (_, sq) => {
    const out = [];
    for (const [df, dr] of deltas) {
      const f = fileOf(sq) + df;
      const r = rankOf(sq) + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) out.push(r * 8 + f);
    }
    return out;
  });
}
var KNIGHT_T = targets([
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2]
]);
var KING_T = targets([
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1]
]);
var DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
];
var RAYS = DIRS.map(
  ([df, dr]) => Array.from({ length: 64 }, (_, sq) => {
    const out = [];
    let f = fileOf(sq) + df;
    let r = rankOf(sq) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      out.push(r * 8 + f);
      f += df;
      r += dr;
    }
    return out;
  })
);
var Board = class _Board {
  sq;
  /** 1 = 白方走，-1 = 黑方走 */
  side;
  /** 1 白短、2 白长、4 黑短、8 黑长 */
  castle;
  /** 吃过路兵的目标格，没有为 -1 */
  ep;
  half;
  kingW = -1;
  kingB = -1;
  stack = [];
  constructor(sq, side, castle, ep, half) {
    this.sq = Int8Array.from(sq);
    this.side = side;
    this.castle = castle;
    this.ep = ep;
    this.half = half;
    for (let i = 0; i < 64; i++) {
      if (this.sq[i] === KING) this.kingW = i;
      if (this.sq[i] === -KING) this.kingB = i;
    }
  }
  static start() {
    const back = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];
    const sq = new Array(64).fill(0);
    for (let f = 0; f < 8; f++) {
      sq[f] = back[f];
      sq[8 + f] = PAWN;
      sq[48 + f] = -PAWN;
      sq[56 + f] = -back[f];
    }
    return new _Board(sq, 1, 15, -1, 0);
  }
  /** 某一方是否攻击到这个格子 */
  attacked(sq, by) {
    const b = this.sq;
    const f = fileOf(sq);
    const r = rankOf(sq);
    if (by === 1) {
      if (r > 0) {
        if (f > 0 && b[sq - 9] === PAWN) return true;
        if (f < 7 && b[sq - 7] === PAWN) return true;
      }
    } else if (r < 7) {
      if (f > 0 && b[sq + 7] === -PAWN) return true;
      if (f < 7 && b[sq + 9] === -PAWN) return true;
    }
    for (const t of KNIGHT_T[sq]) if (b[t] === KNIGHT * by) return true;
    for (const t of KING_T[sq]) if (b[t] === KING * by) return true;
    for (let d = 0; d < 8; d++) {
      const straight = d < 4;
      for (const t of RAYS[d][sq]) {
        const p = b[t];
        if (p === 0) continue;
        if (p === QUEEN * by || p === (straight ? ROOK : BISHOP) * by) return true;
        break;
      }
    }
    return false;
  }
  /** 已经走了、还没撤销的步数 */
  get depth() {
    return this.stack.length;
  }
  kingOf(side) {
    return side === 1 ? this.kingW : this.kingB;
  }
  inCheck(side = this.side) {
    return this.attacked(this.kingOf(side), side === 1 ? -1 : 1);
  }
  /** 伪合法走法（不检查走完后自己的王是否被将）；captures 只生成吃子与升变 */
  pseudo(out, captures = false) {
    const b = this.sq;
    const s = this.side;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq] * s;
      if (p <= 0) continue;
      switch (p) {
        case PAWN: {
          const dir = 8 * s;
          const r = rankOf(sq);
          const lastRank = s === 1 ? 6 : 1;
          const startRank = s === 1 ? 1 : 6;
          const one = sq + dir;
          if (b[one] === 0) {
            if (r === lastRank) {
              for (const pr of [QUEEN, KNIGHT, ROOK, BISHOP]) out.push(pack(sq, one, pr));
            } else if (!captures) {
              out.push(pack(sq, one));
              if (r === startRank && b[one + dir] === 0) out.push(pack(sq, one + dir, 0, F_DOUBLE));
            }
          }
          for (const df of [-1, 1]) {
            const f = fileOf(sq) + df;
            if (f < 0 || f > 7) continue;
            const t = one + df;
            if (b[t] * s < 0) {
              if (r === lastRank)
                for (const pr of [QUEEN, KNIGHT, ROOK, BISHOP]) out.push(pack(sq, t, pr));
              else out.push(pack(sq, t));
            } else if (t === this.ep) out.push(pack(sq, t, 0, F_EP));
          }
          break;
        }
        case KNIGHT:
        case KING:
          for (const t of (p === KNIGHT ? KNIGHT_T : KING_T)[sq]) {
            const q = b[t] * s;
            if (q > 0 || captures && q === 0) continue;
            out.push(pack(sq, t));
          }
          if (p === KING && !captures) this.castles(sq, out);
          break;
        default: {
          const from = p === ROOK ? 0 : 4;
          const to = p === BISHOP ? 8 : p === ROOK ? 4 : 8;
          for (let d = p === QUEEN ? 0 : from; d < to; d++) {
            for (const t of RAYS[d][sq]) {
              const q = b[t] * s;
              if (q > 0) break;
              if (q < 0) {
                out.push(pack(sq, t));
                break;
              }
              if (!captures) out.push(pack(sq, t));
            }
          }
        }
      }
    }
    return out;
  }
  castles(sq, out) {
    const b = this.sq;
    const s = this.side;
    const home = s === 1 ? 4 : 60;
    if (sq !== home) return;
    const enemy = s === 1 ? -1 : 1;
    const [kBit, qBit] = s === 1 ? [1, 2] : [4, 8];
    if (this.castle & kBit && b[home + 1] === 0 && b[home + 2] === 0 && b[home + 3] === ROOK * s) {
      if (!this.attacked(home, enemy) && !this.attacked(home + 1, enemy) && !this.attacked(home + 2, enemy))
        out.push(pack(home, home + 2, 0, F_CASTLE));
    }
    if (this.castle & qBit && b[home - 1] === 0 && b[home - 2] === 0 && b[home - 3] === 0 && b[home - 4] === ROOK * s) {
      if (!this.attacked(home, enemy) && !this.attacked(home - 1, enemy) && !this.attacked(home - 2, enemy))
        out.push(pack(home, home - 2, 0, F_CASTLE));
    }
  }
  make(m) {
    const b = this.sq;
    const s = this.side;
    const from = mFrom(m);
    const to = mTo(m);
    const flag = mFlag(m);
    const promo = mPromo(m);
    const p = b[from];
    let captured = b[to];
    this.stack.push({ m, captured: 0, castle: this.castle, ep: this.ep, half: this.half });
    if (flag & F_EP) {
      const cap = to - 8 * s;
      captured = b[cap];
      b[cap] = 0;
    }
    this.stack[this.stack.length - 1].captured = captured;
    b[to] = promo ? promo * s : p;
    b[from] = 0;
    if (flag & F_CASTLE) {
      if (to > from) {
        b[from + 1] = b[from + 3];
        b[from + 3] = 0;
      } else {
        b[from - 1] = b[from - 4];
        b[from - 4] = 0;
      }
    }
    if (p === KING) this.kingW = to;
    else if (p === -KING) this.kingB = to;
    if (p === KING) this.castle &= ~3;
    if (p === -KING) this.castle &= ~12;
    for (const x of [from, to]) {
      if (x === 0) this.castle &= ~2;
      else if (x === 7) this.castle &= ~1;
      else if (x === 56) this.castle &= ~8;
      else if (x === 63) this.castle &= ~4;
    }
    this.ep = flag & F_DOUBLE ? from + to >> 1 : -1;
    this.half = Math.abs(p) === PAWN || captured ? 0 : this.half + 1;
    this.side = s === 1 ? -1 : 1;
  }
  unmake() {
    const u = this.stack.pop();
    const b = this.sq;
    this.side = this.side === 1 ? -1 : 1;
    const s = this.side;
    const from = mFrom(u.m);
    const to = mTo(u.m);
    const flag = mFlag(u.m);
    const moved = mPromo(u.m) ? PAWN * s : b[to];
    b[from] = moved;
    if (flag & F_EP) {
      b[to] = 0;
      b[to - 8 * s] = u.captured;
    } else b[to] = u.captured;
    if (flag & F_CASTLE) {
      if (to > from) {
        b[from + 3] = b[from + 1];
        b[from + 1] = 0;
      } else {
        b[from - 4] = b[from - 1];
        b[from - 1] = 0;
      }
    }
    if (moved === KING) this.kingW = from;
    else if (moved === -KING) this.kingB = from;
    this.castle = u.castle;
    this.ep = u.ep;
    this.half = u.half;
  }
  /** 合法走法 */
  legal(captures = false) {
    const out = [];
    const mover = this.side;
    for (const m of this.pseudo([], captures)) {
      this.make(m);
      if (!this.attacked(this.kingOf(mover), this.side)) out.push(m);
      this.unmake();
    }
    return out;
  }
  /** 局面键（判断重复局面）：吃过路兵只有真的能吃时才计入 */
  key() {
    let ep = "-";
    if (this.ep >= 0 && this.legal(true).some((m) => mFlag(m) & F_EP)) ep = String(this.ep);
    return `${this.sq.join("")}${this.side}${this.castle}${ep}`;
  }
  /** 双方都没有足够子力将死对方 */
  insufficient() {
    const minors = [];
    for (let i = 0; i < 64; i++) {
      const t = Math.abs(this.sq[i]);
      if (t === 0 || t === KING) continue;
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      minors.push({ t, color: fileOf(i) + rankOf(i) & 1 });
    }
    if (minors.length <= 1) return true;
    return minors.every((x) => x.t === BISHOP && x.color === minors[0].color);
  }
};
var FILES = "abcdefgh";
var sqName = (sq) => `${FILES[fileOf(sq)]}${rankOf(sq) + 1}`;
var LETTER = ["", "", "N", "B", "R", "Q", "K"];
var PROMO_LETTER = { 2: "N", 3: "B", 4: "R", 5: "Q" };
function san(b, m, legal = b.legal()) {
  const from = mFrom(m);
  const to = mTo(m);
  const t = Math.abs(b.sq[from]);
  let out;
  if (mFlag(m) & F_CASTLE) out = to > from ? "O-O" : "O-O-O";
  else {
    const capture = b.sq[to] !== 0 || (mFlag(m) & F_EP) !== 0;
    if (t === PAWN) {
      out = capture ? `${FILES[fileOf(from)]}x${sqName(to)}` : sqName(to);
      if (mPromo(m)) out += `=${PROMO_LETTER[mPromo(m)]}`;
    } else {
      const twins = legal.filter(
        (x) => x !== m && mTo(x) === to && Math.abs(b.sq[mFrom(x)]) === t && mFrom(x) !== from
      );
      let dis = "";
      if (twins.length) {
        const sameFile = twins.some((x) => fileOf(mFrom(x)) === fileOf(from));
        const sameRank2 = twins.some((x) => rankOf(mFrom(x)) === rankOf(from));
        if (!sameFile) dis = FILES[fileOf(from)];
        else if (!sameRank2) dis = String(rankOf(from) + 1);
        else dis = sqName(from);
      }
      out = `${LETTER[t]}${dis}${capture ? "x" : ""}${sqName(to)}`;
    }
  }
  b.make(m);
  if (b.inCheck()) out += b.legal().length ? "+" : "#";
  b.unmake();
  return out;
}
var FEN_CHAR = ["", "p", "n", "b", "r", "q", "k"];
function toFen(b, fullmove = 1) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = "";
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = b.sq[r * 8 + f];
      if (!p) {
        empty++;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      const ch = FEN_CHAR[Math.abs(p)];
      row += p > 0 ? ch.toUpperCase() : ch;
    }
    rows.push(row + (empty || ""));
  }
  const c = (b.castle & 1 ? "K" : "") + (b.castle & 2 ? "Q" : "") + (b.castle & 4 ? "k" : "") + (b.castle & 8 ? "q" : "") || "-";
  return `${rows.join("/")} ${b.side === 1 ? "w" : "b"} ${c} ${b.ep >= 0 ? sqName(b.ep) : "-"} ${b.half} ${fullmove}`;
}

// ../../packages/engine/src/games/chess/convert.ts
var CODE = {
  p: PAWN,
  n: KNIGHT,
  b: BISHOP,
  r: ROOK,
  q: QUEEN,
  k: KING
};
var TYPE = ["p", "p", "n", "b", "r", "q", "k"];
var PROMO_CODE = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT };
function toBoard(s) {
  const sq = s.pieces.map((p) => p ? CODE[p.t] * (p.c === "w" ? 1 : -1) : 0);
  return new Board(sq, s.side === "w" ? 1 : -1, s.castle, s.ep, s.half);
}
function legalOf(b) {
  return b.legal().map((m) => ({
    from: mFrom(m),
    to: mTo(m),
    promo: mPromo(m) ? TYPE[mPromo(m)] : void 0,
    capture: b.sq[mTo(m)] !== 0 || (mFlag(m) & F_EP) !== 0
  }));
}

// ../../packages/engine/src/games/chess/search.ts
var VALUE = [0, 100, 320, 330, 500, 900, 0];
var MATE = 1e5;
var PST = {
  [PAWN]: [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    50,
    50,
    50,
    50,
    50,
    50,
    50,
    50,
    10,
    10,
    20,
    30,
    30,
    20,
    10,
    10,
    5,
    5,
    10,
    25,
    25,
    10,
    5,
    5,
    0,
    0,
    0,
    22,
    22,
    0,
    0,
    0,
    5,
    -5,
    -10,
    0,
    0,
    -10,
    -5,
    5,
    5,
    10,
    10,
    -20,
    -20,
    10,
    10,
    5,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0
  ],
  [KNIGHT]: [
    -50,
    -40,
    -30,
    -30,
    -30,
    -30,
    -40,
    -50,
    -40,
    -20,
    0,
    0,
    0,
    0,
    -20,
    -40,
    -30,
    0,
    10,
    15,
    15,
    10,
    0,
    -30,
    -30,
    5,
    15,
    20,
    20,
    15,
    5,
    -30,
    -30,
    0,
    15,
    20,
    20,
    15,
    0,
    -30,
    -30,
    5,
    10,
    15,
    15,
    10,
    5,
    -30,
    -40,
    -20,
    0,
    5,
    5,
    0,
    -20,
    -40,
    -50,
    -40,
    -30,
    -30,
    -30,
    -30,
    -40,
    -50
  ],
  [BISHOP]: [
    -20,
    -10,
    -10,
    -10,
    -10,
    -10,
    -10,
    -20,
    -10,
    0,
    0,
    0,
    0,
    0,
    0,
    -10,
    -10,
    0,
    5,
    10,
    10,
    5,
    0,
    -10,
    -10,
    5,
    5,
    10,
    10,
    5,
    5,
    -10,
    -10,
    0,
    10,
    10,
    10,
    10,
    0,
    -10,
    -10,
    10,
    10,
    10,
    10,
    10,
    10,
    -10,
    -10,
    5,
    0,
    0,
    0,
    0,
    5,
    -10,
    -20,
    -10,
    -10,
    -10,
    -10,
    -10,
    -10,
    -20
  ],
  [ROOK]: [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    5,
    10,
    10,
    10,
    10,
    10,
    10,
    5,
    -5,
    0,
    0,
    0,
    0,
    0,
    0,
    -5,
    -5,
    0,
    0,
    0,
    0,
    0,
    0,
    -5,
    -5,
    0,
    0,
    0,
    0,
    0,
    0,
    -5,
    -5,
    0,
    0,
    0,
    0,
    0,
    0,
    -5,
    -5,
    0,
    0,
    0,
    0,
    0,
    0,
    -5,
    0,
    0,
    0,
    5,
    5,
    0,
    0,
    0
  ],
  [QUEEN]: [
    -20,
    -10,
    -10,
    -5,
    -5,
    -10,
    -10,
    -20,
    -10,
    0,
    0,
    0,
    0,
    0,
    0,
    -10,
    -10,
    0,
    5,
    5,
    5,
    5,
    0,
    -10,
    -5,
    0,
    5,
    5,
    5,
    5,
    0,
    -5,
    0,
    0,
    5,
    5,
    5,
    5,
    0,
    -5,
    -10,
    5,
    5,
    5,
    5,
    5,
    0,
    -10,
    -10,
    0,
    5,
    0,
    0,
    0,
    0,
    -10,
    -20,
    -10,
    -10,
    -5,
    -5,
    -10,
    -10,
    -20
  ],
  [KING]: [
    -30,
    -40,
    -40,
    -50,
    -50,
    -40,
    -40,
    -30,
    -30,
    -40,
    -40,
    -50,
    -50,
    -40,
    -40,
    -30,
    -30,
    -40,
    -40,
    -50,
    -50,
    -40,
    -40,
    -30,
    -30,
    -40,
    -40,
    -50,
    -50,
    -40,
    -40,
    -30,
    -20,
    -30,
    -30,
    -40,
    -40,
    -30,
    -30,
    -20,
    -10,
    -20,
    -20,
    -20,
    -20,
    -20,
    -20,
    -10,
    20,
    20,
    0,
    0,
    0,
    0,
    20,
    20,
    20,
    30,
    10,
    0,
    0,
    10,
    30,
    20
  ]
};
var KING_END = [
  -50,
  -40,
  -30,
  -20,
  -20,
  -30,
  -40,
  -50,
  -30,
  -20,
  -10,
  0,
  0,
  -10,
  -20,
  -30,
  -30,
  -10,
  20,
  30,
  30,
  20,
  -10,
  -30,
  -30,
  -10,
  30,
  40,
  40,
  30,
  -10,
  -30,
  -30,
  -10,
  30,
  40,
  40,
  30,
  -10,
  -30,
  -30,
  -10,
  20,
  30,
  30,
  20,
  -10,
  -30,
  -30,
  -30,
  0,
  0,
  0,
  0,
  -30,
  -30,
  -50,
  -30,
  -30,
  -30,
  -30,
  -30,
  -30,
  -50
];
function evalWhite(b) {
  const sq = b.sq;
  let score = 0;
  let heavy = 0;
  for (let i = 0; i < 64; i++) {
    const t = Math.abs(sq[i]);
    if (t && t !== KING && t !== PAWN) heavy += VALUE[t];
  }
  const endgame = heavy <= 1300;
  let wBishops = 0;
  let bBishops = 0;
  for (let i = 0; i < 64; i++) {
    const p = sq[i];
    if (!p) continue;
    const t = Math.abs(p);
    const idx = p > 0 ? (7 - (i >> 3)) * 8 + (i & 7) : i;
    const pst = t === KING && endgame ? KING_END[idx] : PST[t][idx];
    const v = VALUE[t] + pst;
    score += p > 0 ? v : -v;
    if (p === BISHOP) wBishops++;
    if (p === -BISHOP) bBishops++;
  }
  if (wBishops >= 2) score += 30;
  if (bBishops >= 2) score -= 30;
  return score;
}
var evaluate = (b) => evalWhite(b) * b.side;
function orderScore(b, m, killers) {
  const victim = mFlag(m) & F_EP ? PAWN : Math.abs(b.sq[mTo(m)]);
  let s = 0;
  if (victim) s += 1e4 + VALUE[victim] * 10 - VALUE[Math.abs(b.sq[mFrom(m)])];
  if (mPromo(m)) s += 9e3 + VALUE[mPromo(m)];
  if (killers && (killers[0] === m || killers[1] === m)) s += 5e3;
  return s;
}
function sortMoves(b, moves, killers) {
  return moves.map((m) => ({ m, s: orderScore(b, m, killers) })).sort((x, y) => y.s - x.s).map((x) => x.m);
}
var Aborted = class extends Error {
};
function search(board, opts) {
  const b = board;
  const base = b.depth;
  let nodes = 0;
  const killers = [];
  const tick = () => {
    if (++nodes > opts.nodes) throw new Aborted();
  };
  const quiesce = (alpha, beta, ply) => {
    tick();
    const stand = evaluate(b);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (ply > 24) return stand;
    const mover = b.side;
    for (const m of sortMoves(b, b.pseudo([], true))) {
      b.make(m);
      if (b.attacked(b.kingOf(mover), b.side)) {
        b.unmake();
        continue;
      }
      const s = -quiesce(-beta, -alpha, ply + 1);
      b.unmake();
      if (s >= beta) return s;
      if (s > alpha) alpha = s;
    }
    return alpha;
  };
  const negamax = (depth, alpha, beta, ply) => {
    tick();
    const check = b.inCheck();
    if (check) depth++;
    if (depth <= 0) return quiesce(alpha, beta, ply);
    const mover = b.side;
    let legal = 0;
    let best = -MATE;
    for (const m of sortMoves(b, b.pseudo([]), killers[ply])) {
      b.make(m);
      if (b.attacked(b.kingOf(mover), b.side)) {
        b.unmake();
        continue;
      }
      legal++;
      const s = b.half >= 100 ? 0 : -negamax(depth - 1, -beta, -alpha, ply + 1);
      b.unmake();
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) {
        if (!b.sq[mTo(m)] && !mPromo(m)) {
          const k = killers[ply] ??= [];
          if (k[0] !== m) {
            k[1] = k[0];
            k[0] = m;
          }
        }
        break;
      }
    }
    if (!legal) return check ? -MATE + ply : 0;
    return best;
  };
  const root = b.legal();
  const scores = /* @__PURE__ */ new Map();
  let order2 = sortMoves(b, root);
  let bestMove = order2[0];
  let bestScore = -Infinity;
  let reached = 0;
  for (let depth = 1; depth <= opts.maxDepth; depth++) {
    const cur = /* @__PURE__ */ new Map();
    try {
      let alpha = -MATE - 1;
      for (const m of order2) {
        let s;
        if (opts.avoid?.(m)) s = 0;
        else {
          b.make(m);
          s = -negamax(depth - 1, -MATE - 1, -alpha + 60, 1);
          b.unmake();
        }
        cur.set(m, s);
        if (s > alpha) alpha = s;
      }
    } catch (e) {
      if (!(e instanceof Aborted)) throw e;
      while (b.depth > base) b.unmake();
      for (const [m, s] of cur)
        if (!scores.has(m) || s > (scores.get(m) ?? -Infinity)) scores.set(m, s);
      break;
    }
    scores.clear();
    for (const [m, s] of cur) scores.set(m, s);
    reached = depth;
    order2 = [...order2].sort((x, y) => (cur.get(y) ?? -MATE) - (cur.get(x) ?? -MATE));
    if (Math.abs(cur.get(order2[0]) ?? 0) > MATE - 100) break;
  }
  for (const m of root) {
    const s = (scores.get(m) ?? -MATE) + opts.rng.next() * opts.noise;
    if (s > bestScore) {
      bestScore = s;
      bestMove = m;
    }
  }
  return { move: bestMove, score: scores.get(bestMove) ?? 0, depth: reached, scores };
}

// ../../packages/engine/src/games/chess/bot.ts
var PROMO = ["q", "q", "n", "b", "r", "q"];
var LEVELS = {
  1: { maxDepth: 1, nodes: 4e3, noise: 140 },
  2: { maxDepth: 4, nodes: 3e4, noise: 24 },
  3: { maxDepth: 8, nodes: 11e4, noise: 6 }
};
function repeats(b, keys) {
  return (m) => {
    b.make(m);
    const k = b.key();
    b.unmake();
    return keys.filter((x) => x === k).length >= 2;
  };
}
function thinkChess(view, rng) {
  const b = toBoard(view);
  const lv = LEVELS[view.options.level ?? 2] ?? LEVELS[2];
  return { b, res: search(b, { ...lv, rng, avoid: repeats(b, view.keys) }) };
}
function chBot(view, _seat, rng) {
  const { res } = thinkChess(view, rng);
  const m = res.move;
  const promo = mPromo(m) ? PROMO[mPromo(m)] : void 0;
  return { type: "move", from: mFrom(m), to: mTo(m), ...promo ? { promo } : {} };
}

// ../../packages/engine/src/games/chess/shared.ts
var TYPE_NAME = {
  k: "\u738B",
  q: "\u540E",
  r: "\u8F66",
  b: "\u8C61",
  n: "\u9A6C",
  p: "\u5175"
};
var COLOR_NAME = { w: "\u767D\u65B9", b: "\u9ED1\u65B9" };
var FILES2 = "abcdefgh";
var squareName = (sq) => `${FILES2[sq & 7]}${(sq >> 3) + 1}`;

// ../../packages/engine/src/games/chess/ai.ts
var PROMO2 = ["q", "q", "n", "b", "r", "q"];
function chAiPrompt(view, seat, rng) {
  if (view.phase !== "play" || view.turn !== seat) return null;
  const { b, res } = thinkChess(view, rng);
  const me = view.colors[seat];
  const lines = [
    `\u56FD\u9645\u8C61\u68CB\uFF0C\u4F60\u6267${COLOR_NAME[me]}\u3002\u5F53\u524D\u5C40\u9762\uFF08FEN\uFF09\uFF1A${toFen(b, Math.floor(view.moves.length / 2) + 1)}`,
    `\u6700\u8FD1\u7684\u7740\u6CD5\uFF1A${view.moves.slice(-10).map((m) => m.san).join(" ") || "\uFF08\u5F00\u5C40\uFF09"}`
  ];
  if (view.check !== null) lines.push("\u4F60\u6B63\u88AB\u5C06\u519B\uFF01");
  const legal = b.legal();
  const ranked = [...legal].sort(
    (x, y) => (res.scores.get(y) ?? -1e9) - (res.scores.get(x) ?? -1e9)
  );
  const options = ranked.slice(0, 24).map((m) => {
    const piece = b.sq[mFrom(m)];
    const t = ["", "p", "n", "b", "r", "q", "k"][Math.abs(piece)];
    const promo = mPromo(m) ? PROMO2[mPromo(m)] : void 0;
    return {
      label: `${san(b, m, legal)}\uFF08${TYPE_NAME[t]} ${squareName(mFrom(m))}\u2192${squareName(mTo(m))}\uFF09`,
      action: { type: "move", from: mFrom(m), to: mTo(m), ...promo ? { promo } : {} }
    };
  });
  return { situation: lines.join("\n"), options: withRecommended(chBot(view, seat, rng), options) };
}

// ../../packages/engine/src/games/chess/index.ts
var MAX_PLIES = 600;
function startPieces() {
  const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
  const out = Array(64).fill(null);
  let id = 0;
  for (let f = 0; f < 8; f++) out[f] = { id: id++, t: back[f], c: "w" };
  for (let f = 0; f < 8; f++) out[8 + f] = { id: id++, t: "p", c: "w" };
  for (let f = 0; f < 8; f++) out[48 + f] = { id: id++, t: "p", c: "b" };
  for (let f = 0; f < 8; f++) out[56 + f] = { id: id++, t: back[f], c: "b" };
  return out;
}
var seatOf = (st, c) => st.colors.indexOf(c);
function play(st, m) {
  const b = toBoard(st);
  const legal = b.legal();
  const from = mFrom(m);
  const to = mTo(m);
  const flag = mFlag(m);
  const s = b.side;
  const mover = st.pieces[from];
  const notation2 = san(b, m, legal);
  let captured = st.pieces[to];
  if (flag & F_EP) {
    captured = st.pieces[to - 8 * s];
    st.pieces[to - 8 * s] = null;
  }
  const promo = mPromo(m) ? TYPE[mPromo(m)] : void 0;
  st.pieces[to] = promo ? { ...mover, t: promo } : mover;
  st.pieces[from] = null;
  if (flag & F_CASTLE) {
    const [rf, rt] = to > from ? [from + 3, from + 1] : [from - 4, from - 1];
    st.pieces[rt] = st.pieces[rf];
    st.pieces[rf] = null;
  }
  b.make(m);
  st.side = b.side === 1 ? "w" : "b";
  st.castle = b.castle;
  st.ep = b.ep;
  st.half = b.half;
  const check = b.inCheck();
  st.moves.push({
    from,
    to,
    promo,
    san: notation2,
    color: mover.c,
    piece: mover.t,
    captured: captured?.t,
    check,
    castle: (flag & F_CASTLE) !== 0 || void 0
  });
  const key2 = b.key();
  st.keys.push(key2);
  if (!b.legal().length) {
    st.phase = "over";
    st.result = check ? { winner: seatOf(st, mover.c), reason: "checkmate" } : { winner: null, reason: "stalemate" };
  } else if (st.keys.filter((k) => k === key2).length >= 3) {
    st.phase = "over";
    st.result = { winner: null, reason: "repetition" };
  } else if (b.half >= 100) {
    st.phase = "over";
    st.result = { winner: null, reason: "fifty" };
  } else if (b.insufficient()) {
    st.phase = "over";
    st.result = { winner: null, reason: "material" };
  } else if (st.moves.length >= MAX_PLIES) {
    st.phase = "over";
    st.result = { winner: null, reason: "length" };
  }
}
function packOf(b, a) {
  for (const m of b.legal()) {
    if (mFrom(m) !== a.from || mTo(m) !== a.to) continue;
    const pr = mPromo(m);
    if (pr ? PROMO_CODE[a.promo] === pr : !a.promo) return m;
  }
  return null;
}
function reset(st) {
  st.pieces = startPieces();
  st.side = "w";
  st.castle = 15;
  st.ep = -1;
  st.half = 0;
  st.moves = [];
  st.keys = [toBoard(st).key()];
  st.phase = "play";
  st.result = null;
}
function canUndo(st, seat) {
  if (st.phase !== "play" || !st.bots[1 - seat] || st.bots[seat]) return false;
  return st.moves.some((m) => m.color === st.colors[seat]);
}
var chess = {
  meta: {
    id: "chess",
    category: "chess",
    name: "\u56FD\u9645\u8C61\u68CB",
    nameEn: "Chess",
    tagline: "\u9ED1\u767D\u516D\u5175\u79CD\uFF0C\u5C06\u6B7B\u5BF9\u65B9\u7684\u738B",
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    rules: [
      "\u767D\u65B9\u5148\u8D70\u3002\u738B\u8D70\u4E00\u683C\uFF1B\u540E\u8D70\u6A2A\u3001\u7AD6\u3001\u659C\u4EFB\u610F\u683C\uFF1B\u8F66\u8D70\u6A2A\u7AD6\uFF1B\u8C61\u8D70\u659C\u7EBF\uFF1B\u9A6C\u8D70\u300C\u65E5\u300D\u5B57\uFF0C\u53EF\u4EE5\u8D8A\u8FC7\u68CB\u5B50\uFF1B\u5175\u5411\u524D\u8D70\u4E00\u683C\uFF0C\u7B2C\u4E00\u6B21\u53EF\u4EE5\u8D70\u4E24\u683C\uFF0C\u659C\u524D\u65B9\u5403\u5B50\u3002",
      "\u738B\u8F66\u6613\u4F4D\uFF1A\u738B\u548C\u8F66\u90FD\u6CA1\u52A8\u8FC7\u3001\u4E2D\u95F4\u6CA1\u6709\u68CB\u5B50\u3001\u738B\u4E0D\u5728\u88AB\u5C06\u519B\u4E2D\u4E14\u4E0D\u7ECF\u8FC7\u88AB\u653B\u51FB\u7684\u683C\u5B50\u65F6\uFF0C\u738B\u5411\u8F66\u7684\u65B9\u5411\u8D70\u4E24\u683C\uFF0C\u8F66\u8DF3\u5230\u738B\u7684\u53E6\u4E00\u4FA7\u3002",
      "\u5403\u8FC7\u8DEF\u5175\uFF1A\u5BF9\u65B9\u7684\u5175\u4E00\u6B21\u8D70\u4E24\u683C\u3001\u505C\u5728\u4F60\u7684\u5175\u65C1\u8FB9\u65F6\uFF0C\u4F60\u53EF\u4EE5\u5728\u4E0B\u4E00\u6B65\u659C\u8D70\u5230\u5B83\u8D8A\u8FC7\u7684\u683C\u5B50\u628A\u5B83\u5403\u6389\u3002",
      "\u5347\u53D8\uFF1A\u5175\u8D70\u5230\u5BF9\u65B9\u5E95\u7EBF\u65F6\u5FC5\u987B\u5347\u53D8\u4E3A\u540E\u3001\u8F66\u3001\u8C61\u6216\u9A6C\u3002",
      "\u5C06\u6B7B\u5BF9\u65B9\u7684\u738B\u83B7\u80DC\u3002\u6CA1\u6709\u5408\u6CD5\u8D70\u6CD5\u53C8\u6CA1\u88AB\u5C06\u519B\u662F\u903C\u548C\uFF08\u548C\u68CB\uFF09\uFF1B\u540C\u4E00\u5C40\u9762\u51FA\u73B0\u4E09\u6B21\u300150 \u56DE\u5408\u5185\u53CC\u65B9\u90FD\u6CA1\u6709\u5403\u5B50\u6216\u52A8\u5175\u3001\u6216\u53CC\u65B9\u90FD\u4E0D\u591F\u5B50\u529B\u5C06\u6B7B\u5BF9\u65B9\uFF0C\u4E5F\u5224\u548C\u3002",
      "\u548C\u7535\u8111\u4E0B\u65F6\u53EF\u4EE5\u6094\u68CB\uFF1B\u968F\u65F6\u53EF\u4EE5\u8BA4\u8F93\u3002"
    ],
    botDelayMs: [500, 900],
    turnTimeoutMs: 18e4
  },
  defaultOptions: { level: 2, side: "w" },
  optionFields: [
    {
      key: "level",
      label: "\u7535\u8111\u5F3A\u5EA6",
      type: "select",
      choices: [
        { value: 1, label: "\u5165\u95E8" },
        { value: 2, label: "\u666E\u901A" },
        { value: 3, label: "\u56F0\u96BE" }
      ]
    },
    {
      key: "side",
      label: "\u6267\u5B50",
      hint: "\u5355\u4EBA\u65F6\u662F\u4F60\u6267\u7684\u989C\u8272\uFF1B\u8054\u673A\u65F6\u6307 1 \u53F7\u4F4D",
      type: "select",
      choices: [
        { value: "w", label: "\u767D\u65B9\uFF08\u5148\u8D70\uFF09" },
        { value: "b", label: "\u9ED1\u65B9" },
        { value: "random", label: "\u968F\u673A" }
      ]
    }
  ],
  setup({ players, options, seed }) {
    const rng = new Rng(seed);
    const side = options.side === "b" ? "b" : options.side === "random" ? rng.next() < 0.5 ? "w" : "b" : "w";
    const st = {
      options: { level: [1, 2, 3].includes(options.level) ? options.level : 2, side: options.side },
      rng: rng.state,
      pieces: [],
      side: "w",
      castle: 15,
      ep: -1,
      half: 0,
      colors: side === "w" ? ["w", "b"] : ["b", "w"],
      bots: players.map((p) => p.isBot),
      moves: [],
      keys: [],
      phase: "play",
      result: null
    };
    reset(st);
    return st;
  },
  activeSeats: (st) => st.phase === "play" ? [seatOf(st, st.side)] : [],
  validate(st, seat, action) {
    if (st.phase !== "play") return "\u5BF9\u5C40\u5DF2\u7ED3\u675F";
    if (seat !== seatOf(st, st.side)) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
    switch (action.type) {
      case "resign":
        return null;
      case "undo":
        return canUndo(st, seat) ? null : "\u73B0\u5728\u4E0D\u80FD\u6094\u68CB";
      case "move": {
        const int = (x) => Number.isInteger(x) && x >= 0 && x < 64;
        if (!int(action.from) || !int(action.to)) return "\u65E0\u6548\u8D70\u6CD5";
        if (action.promo !== void 0 && !["q", "r", "b", "n"].includes(action.promo))
          return "\u65E0\u6548\u7684\u5347\u53D8";
        const b = toBoard(st);
        const ok = packOf(b, action);
        if (ok !== null) return null;
        const needPromo = b.legal().some((m) => mFrom(m) === action.from && mTo(m) === action.to && mPromo(m));
        return needPromo ? "\u8BF7\u9009\u62E9\u5347\u53D8\u7684\u68CB\u5B50" : "\u8FD9\u6837\u8D70\u4E0D\u5408\u6CD5";
      }
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const st = clone(prev);
    if (action.type === "resign") {
      st.phase = "over";
      st.result = { winner: 1 - seat, reason: "resign" };
      return st;
    }
    if (action.type === "undo") {
      const mine = st.colors[seat];
      const moves = st.moves;
      let cut = moves.length;
      while (cut > 0 && moves[cut - 1].color !== mine) cut--;
      cut--;
      const keep = moves.slice(0, Math.max(0, cut));
      reset(st);
      for (const r of keep) play(st, packOf(toBoard(st), r));
      return st;
    }
    play(st, packOf(toBoard(st), action));
    return st;
  },
  view(st, seat) {
    const b = toBoard(st);
    const turn = seatOf(st, st.side);
    return {
      seat,
      options: st.options,
      pieces: st.pieces,
      side: st.side,
      castle: st.castle,
      ep: st.ep,
      half: st.half,
      colors: st.colors,
      turn,
      moves: st.moves,
      keys: st.keys,
      legal: st.phase === "play" ? legalOf(b) : [],
      check: b.inCheck() ? b.kingOf(b.side) : null,
      canUndo: seat !== null && seat === turn && canUndo(st, seat),
      phase: st.phase,
      result: st.result
    };
  },
  isOver: (st) => st.phase === "over",
  bot: chBot,
  aiPrompt: chAiPrompt
};

// ../../packages/engine/src/games/doudizhu/patterns.ts
var DDZ_KIND_NAME = {
  single: "\u5355\u5F20",
  pair: "\u5BF9\u5B50",
  trio: "\u4E09\u5F20",
  trio1: "\u4E09\u5E26\u4E00",
  trio2: "\u4E09\u5E26\u4E8C",
  straight: "\u987A\u5B50",
  pairs: "\u8FDE\u5BF9",
  plane: "\u98DE\u673A",
  plane1: "\u98DE\u673A\u5E26\u7FC5\u8180",
  plane2: "\u98DE\u673A\u5E26\u7FC5\u8180",
  four2: "\u56DB\u5E26\u4E8C",
  four22: "\u56DB\u5E26\u4E24\u5BF9",
  bomb: "\u70B8\u5F39",
  rocket: "\u738B\u70B8"
};
var CHAIN_MAX = 14;
function ddzValue(card) {
  if (card.rank === 2) return 15;
  return card.rank;
}
function counts(values) {
  const m = /* @__PURE__ */ new Map();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}
function isChain(sortedUnique) {
  if (sortedUnique[sortedUnique.length - 1] > CHAIN_MAX) return false;
  for (let i = 1; i < sortedUnique.length; i++) {
    if (sortedUnique[i] !== sortedUnique[i - 1] + 1) return false;
  }
  return true;
}
function analyzeValues(values) {
  const n3 = values.length;
  if (n3 === 0) return [];
  const cnt = counts(values);
  const keys = [...cnt.keys()].sort((a, b) => a - b);
  const out = [];
  const push = (kind, main, len = 1) => out.push({ kind, main, len, size: n3 });
  if (n3 === 2 && cnt.get(SMALL_JOKER) === 1 && cnt.get(BIG_JOKER) === 1) {
    push("rocket", BIG_JOKER);
    return out;
  }
  if (n3 === 1) push("single", values[0]);
  if (n3 === 2 && keys.length === 1) push("pair", keys[0]);
  if (n3 === 3 && keys.length === 1) push("trio", keys[0]);
  if (n3 === 4 && keys.length === 1) push("bomb", keys[0]);
  if (n3 === 4 && keys.length === 2) {
    const t = keys.find((k) => cnt.get(k) === 3);
    if (t !== void 0) push("trio1", t);
  }
  if (n3 === 5 && keys.length === 2) {
    const t = keys.find((k) => cnt.get(k) === 3);
    const p = keys.find((k) => cnt.get(k) === 2);
    if (t !== void 0 && p !== void 0) push("trio2", t);
  }
  if (n3 >= 5 && keys.length === n3 && isChain(keys)) {
    push("straight", keys[keys.length - 1], n3);
  }
  if (n3 >= 6 && n3 % 2 === 0 && keys.length === n3 / 2 && keys.every((k) => cnt.get(k) === 2)) {
    if (isChain(keys)) push("pairs", keys[keys.length - 1], n3 / 2);
  }
  if (n3 >= 6 && n3 % 3 === 0 && keys.length === n3 / 3 && keys.every((k) => cnt.get(k) === 3)) {
    if (isChain(keys)) push("plane", keys[keys.length - 1], n3 / 3);
  }
  for (const k of keys) {
    if (cnt.get(k) < 4) continue;
    const rest = new Map(cnt);
    rest.set(k, rest.get(k) - 4);
    if (rest.get(k) === 0) rest.delete(k);
    const restCount = n3 - 4;
    if (restCount === 2) {
      const hasRocket = rest.get(SMALL_JOKER) === 1 && rest.get(BIG_JOKER) === 1;
      if (!hasRocket) push("four2", k);
    }
    if (restCount === 4 && [...rest.values()].every((c) => c % 2 === 0)) {
      if (!rest.has(k)) push("four22", k);
    }
  }
  for (const [wing, per] of [
    ["plane1", 4],
    ["plane2", 5]
  ]) {
    if (n3 < per * 2 || n3 % per !== 0) continue;
    const k = n3 / per;
    for (let top = CHAIN_MAX; top - k + 1 >= 3; top--) {
      let ok = true;
      for (let v = top - k + 1; v <= top; v++) if ((cnt.get(v) ?? 0) < 3) ok = false;
      if (!ok) continue;
      const rest = new Map(cnt);
      for (let v = top - k + 1; v <= top; v++) {
        rest.set(v, rest.get(v) - 3);
        if (rest.get(v) === 0) rest.delete(v);
      }
      let clash = false;
      for (let v = top - k + 1; v <= top; v++) if (rest.has(v)) clash = true;
      if (clash) continue;
      if (wing === "plane1") {
        const hasRocket = rest.get(SMALL_JOKER) === 1 && rest.get(BIG_JOKER) === 1;
        if (!hasRocket) push("plane1", top, k);
      } else if ([...rest.values()].every((c) => c % 2 === 0)) {
        push("plane2", top, k);
      }
    }
  }
  return out;
}
function analyze(cards) {
  return analyzeValues(cards.map(ddzValue));
}
function beats(a, b) {
  if (a.kind === "rocket") return true;
  if (b.kind === "rocket") return false;
  if (a.kind === "bomb" && b.kind !== "bomb") return true;
  if (a.kind === "bomb" && b.kind === "bomb") return a.main > b.main;
  return a.kind === b.kind && a.size === b.size && a.len === b.len && a.main > b.main;
}
var LEAD_PRIORITY = [
  "rocket",
  "bomb",
  "plane2",
  "plane",
  "plane1",
  "four22",
  "four2",
  "pairs",
  "straight",
  "trio2",
  "trio1",
  "trio",
  "pair",
  "single"
];
function preferredPattern(patterns) {
  if (patterns.length === 0) return null;
  return [...patterns].sort(
    (a, b) => b.len - a.len || LEAD_PRIORITY.indexOf(a.kind) - LEAD_PRIORITY.indexOf(b.kind) || b.main - a.main
  )[0];
}
function resolvePlay(cards, target) {
  const pats = analyze(cards);
  if (!target) return preferredPattern(pats);
  const ok = pats.filter((p) => beats(p, target));
  if (ok.length === 0) return null;
  return ok.sort((a, b) => Number(a.kind !== target.kind) - Number(b.kind !== target.kind))[0];
}

// ../../packages/engine/src/games/doudizhu/moves.ts
function countValues(cards) {
  const m = /* @__PURE__ */ new Map();
  for (const c of cards) {
    const v = ddzValue(c);
    m.set(v, (m.get(v) ?? 0) + 1);
  }
  return m;
}
function sub(cnt, values) {
  const m = new Map(cnt);
  for (const v of values) {
    const c = (m.get(v) ?? 0) - 1;
    if (c <= 0) m.delete(v);
    else m.set(v, c);
  }
  return m;
}
var rep = (v, n3) => Array.from({ length: n3 }, () => v);
function pickKickers(cnt, k, pairs, exclude) {
  const vals = [...cnt.keys()].filter((v) => !exclude.has(v)).sort((a, b) => a - b);
  const out = [];
  if (pairs) {
    const order3 = [...vals].sort(
      (a, b) => Number(cnt.get(a) !== 2) - Number(cnt.get(b) !== 2) || a - b
    );
    for (const v of order3) {
      if (out.length / 2 >= k) break;
      if (cnt.get(v) >= 2 && v < SMALL_JOKER) out.push(v, v);
    }
    return out.length / 2 === k ? out : null;
  }
  const order2 = [...vals].sort(
    (a, b) => Number(cnt.get(a) !== 1) - Number(cnt.get(b) !== 1) || a - b
  );
  let usedJoker = false;
  for (const v of order2) {
    if (out.length >= k) break;
    if (v >= SMALL_JOKER) {
      if (usedJoker) continue;
      usedJoker = true;
    }
    const take = Math.min(cnt.get(v), k - out.length, 1);
    for (let i = 0; i < take; i++) out.push(v);
  }
  if (out.length < k) {
    for (const v of order2) {
      while (out.length < k && out.filter((x) => x === v).length < cnt.get(v) && v < SMALL_JOKER)
        out.push(v);
    }
  }
  return out.length === k ? out : null;
}
function chainStarts(cnt, len, need) {
  const tops = [];
  for (let top = 3 + len - 1; top <= 14; top++) {
    let ok = true;
    for (let v = top - len + 1; v <= top; v++) if ((cnt.get(v) ?? 0) < need) ok = false;
    if (ok) tops.push(top);
  }
  return tops;
}
function range(lo, hi) {
  const out = [];
  for (let v = lo; v <= hi; v++) out.push(v);
  return out;
}
function generateKind(cnt, kind, len = 1) {
  const out = [];
  const keys = [...cnt.keys()].sort((a, b) => a - b);
  const add = (values, main, l = 1) => out.push({ kind, values, main, len: l });
  switch (kind) {
    case "single":
      for (const v of keys) add([v], v);
      break;
    case "pair":
      for (const v of keys) if (cnt.get(v) >= 2) add([v, v], v);
      break;
    case "trio":
      for (const v of keys) if (cnt.get(v) >= 3) add(rep(v, 3), v);
      break;
    case "trio1":
    case "trio2":
      for (const v of keys) {
        if (cnt.get(v) < 3) continue;
        const k = pickKickers(sub(cnt, rep(v, 3)), 1, kind === "trio2", /* @__PURE__ */ new Set([v]));
        if (k) add([...rep(v, 3), ...k], v);
      }
      break;
    case "straight":
      for (const top of chainStarts(cnt, len, 1)) add(range(top - len + 1, top), top, len);
      break;
    case "pairs":
      for (const top of chainStarts(cnt, len, 2))
        add(
          range(top - len + 1, top).flatMap((v) => [v, v]),
          top,
          len
        );
      break;
    case "plane":
    case "plane1":
    case "plane2":
      for (const top of chainStarts(cnt, len, 3)) {
        const body = range(top - len + 1, top).flatMap((v) => rep(v, 3));
        if (kind === "plane") {
          add(body, top, len);
          continue;
        }
        const k = pickKickers(
          sub(cnt, body),
          len,
          kind === "plane2",
          new Set(range(top - len + 1, top))
        );
        if (k) add([...body, ...k], top, len);
      }
      break;
    case "four2":
    case "four22":
      for (const v of keys) {
        if (cnt.get(v) < 4) continue;
        const k = pickKickers(sub(cnt, rep(v, 4)), 2, kind === "four22", /* @__PURE__ */ new Set([v]));
        if (k) add([...rep(v, 4), ...k], v);
      }
      break;
    case "bomb":
      for (const v of keys) if (cnt.get(v) === 4) add(rep(v, 4), v);
      break;
    case "rocket":
      if (cnt.has(SMALL_JOKER) && cnt.has(BIG_JOKER)) add([SMALL_JOKER, BIG_JOKER], BIG_JOKER);
      break;
  }
  return out.filter(
    (c) => analyzeValues(c.values).some((p) => p.kind === kind && p.main === c.main)
  );
}
function beatingCombos(cnt, target) {
  const out = [];
  if (!target) {
    for (const kind of ["single", "pair", "trio", "trio1", "trio2"])
      out.push(...generateKind(cnt, kind));
    for (let len = 5; len <= 12; len++) out.push(...generateKind(cnt, "straight", len));
    for (let len = 3; len <= 10; len++) out.push(...generateKind(cnt, "pairs", len));
    for (let len = 2; len <= 6; len++) {
      out.push(...generateKind(cnt, "plane", len));
      out.push(...generateKind(cnt, "plane1", len));
      out.push(...generateKind(cnt, "plane2", len));
    }
    out.push(...generateKind(cnt, "four2"), ...generateKind(cnt, "four22"));
    out.push(...generateKind(cnt, "bomb"), ...generateKind(cnt, "rocket"));
    return out;
  }
  if (target.kind === "rocket") return out;
  if (target.kind !== "bomb") {
    for (const c of generateKind(cnt, target.kind, target.len)) {
      const p = { kind: c.kind, main: c.main, len: c.len, size: c.values.length };
      if (beats(p, target)) out.push(c);
    }
  }
  for (const c of generateKind(cnt, "bomb")) {
    if (target.kind !== "bomb" || c.main > target.main) out.push(c);
  }
  out.push(...generateKind(cnt, "rocket"));
  return out;
}
function valuesToCards(hand, values) {
  const pool = [...hand];
  const out = [];
  for (const v of values) {
    const idx = pool.findIndex((c) => ddzValue(c) === v);
    if (idx < 0) throw new Error(`value ${v} not in hand`);
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return out;
}
function extractChains(cnt, need, minLen, kind) {
  const out = [];
  let changed = true;
  while (changed) {
    changed = false;
    let bestLo = -1;
    let bestLen = 0;
    for (let lo = 3; lo <= 14; lo++) {
      let len = 0;
      while (lo + len <= 14 && (cnt.get(lo + len) ?? 0) >= need) len++;
      if (len >= minLen && len > bestLen) {
        bestLo = lo;
        bestLen = len;
      }
    }
    if (bestLo >= 0) {
      const vals = range(bestLo, bestLo + bestLen - 1);
      for (const v of vals) {
        const c = cnt.get(v) - need;
        if (c === 0) cnt.delete(v);
        else cnt.set(v, c);
      }
      out.push({
        kind,
        values: vals.flatMap((v) => rep(v, need)),
        main: bestLo + bestLen - 1,
        len: bestLen
      });
      changed = true;
    }
  }
  return out;
}
function extractStraights(cnt) {
  const out = [];
  for (; ; ) {
    let best = null;
    for (let lo = 3; lo <= 10; lo++) {
      let len = 0;
      while (lo + len <= 14 && (cnt.get(lo + len) ?? 0) >= 1) len++;
      if (len < 5) continue;
      let gain = 0;
      for (let v = lo; v < lo + len; v++) {
        const c = cnt.get(v);
        if (c === 1) gain += 1;
        else if (c === 2) gain -= 0.6;
        else if (c === 3) gain -= 0.8;
        else gain -= 3;
      }
      if (gain >= 2 && (!best || gain > best.gain)) best = { lo, len, gain };
    }
    if (!best) break;
    const vals = range(best.lo, best.lo + best.len - 1);
    for (const v of vals) {
      const c = cnt.get(v) - 1;
      if (c === 0) cnt.delete(v);
      else cnt.set(v, c);
    }
    out.push({ kind: "straight", values: vals, main: vals[vals.length - 1], len: vals.length });
  }
  return out;
}
function splitHand(input) {
  const cnt = new Map(input);
  const combos = [];
  if (cnt.has(SMALL_JOKER) && cnt.has(BIG_JOKER)) {
    combos.push({ kind: "rocket", values: [SMALL_JOKER, BIG_JOKER], main: BIG_JOKER, len: 1 });
    cnt.delete(SMALL_JOKER);
    cnt.delete(BIG_JOKER);
  }
  for (const [v, c] of [...cnt]) {
    if (c === 4) {
      combos.push({ kind: "bomb", values: rep(v, 4), main: v, len: 1 });
      cnt.delete(v);
    }
  }
  const planes = extractChains(cnt, 3, 2, "plane");
  const straights = extractStraights(cnt);
  const pairChains = extractChains(cnt, 2, 3, "pairs");
  const trios = [];
  const pairs = [];
  const singles = [];
  for (const [v, c] of [...cnt].sort((a, b) => a[0] - b[0])) {
    if (c === 3) trios.push({ kind: "trio", values: rep(v, 3), main: v, len: 1 });
    else if (c === 2) pairs.push({ kind: "pair", values: [v, v], main: v, len: 1 });
    else if (c === 1) singles.push({ kind: "single", values: [v], main: v, len: 1 });
  }
  const takeSingle = () => {
    const i = singles.findIndex((s) => s.main < 14);
    return i >= 0 ? singles.splice(i, 1)[0] : null;
  };
  const takePair = () => {
    const i = pairs.findIndex((s) => s.main < 14);
    return i >= 0 ? pairs.splice(i, 1)[0] : null;
  };
  for (const p of planes) {
    const usable = singles.filter((s) => s.main < 14).length;
    const usablePairs = pairs.filter((s) => s.main < 14).length;
    if (usable >= p.len) {
      for (let i = 0; i < p.len; i++) p.values.push(...takeSingle().values);
      p.kind = "plane1";
    } else if (usablePairs >= p.len) {
      for (let i = 0; i < p.len; i++) p.values.push(...takePair().values);
      p.kind = "plane2";
    }
  }
  for (const t of trios) {
    const s = takeSingle();
    if (s) {
      t.values.push(...s.values);
      t.kind = "trio1";
      continue;
    }
    const p = takePair();
    if (p) {
      t.values.push(...p.values);
      t.kind = "trio2";
    }
  }
  combos.push(...planes, ...straights, ...pairChains, ...trios, ...pairs, ...singles);
  const bombs = combos.filter((c) => c.kind === "bomb" || c.kind === "rocket").length;
  return { combos, turns: combos.length - bombs * 0.5 };
}

// ../../packages/engine/src/games/doudizhu/bot.ts
function strength(cnt) {
  let s = 0;
  s += (cnt.get(17) ?? 0) * 4;
  s += (cnt.get(16) ?? 0) * 3;
  s += (cnt.get(15) ?? 0) * 2;
  s += (cnt.get(14) ?? 0) * 0.7;
  for (const [v, c] of cnt) if (c === 4 && v < 16) s += 4;
  const { turns } = splitHand(cnt);
  s += Math.max(0, 9 - turns) * 0.6;
  return s;
}
function sub2(cnt, values) {
  const m = new Map(cnt);
  for (const v of values) {
    const c = (m.get(v) ?? 0) - 1;
    if (c <= 0) m.delete(v);
    else m.set(v, c);
  }
  return m;
}
var isBomb = (c) => c.kind === "bomb" || c.kind === "rocket";
function play2(hand, combo) {
  return { type: "play", cards: valuesToCards(hand, combo.values).map((c) => c.id) };
}
function ddzBot(view, seat, rng) {
  if (view.phase === "roundOver") return { type: "ready" };
  const hand = view.hand;
  const cnt = countValues(hand);
  if (view.phase === "bidding") {
    const s = strength(cnt) + (rng.next() - 0.5) * 1.5;
    const want = s >= 11 ? 3 : s >= 8.5 ? 2 : s >= 6.5 ? 1 : 0;
    return { type: "bid", score: want > view.currentBid ? want : 0 };
  }
  const landlord = view.landlord;
  const isLandlord = seat === landlord;
  const nextSeat2 = (seat + 1) % 3;
  const teammate = isLandlord ? -1 : [0, 1, 2].find((s) => s !== seat && s !== landlord) ?? -1;
  const counts2 = view.handCounts;
  const teammateCount = teammate >= 0 ? counts2[teammate] : 99;
  const teammateNext = teammate >= 0 && nextSeat2 === teammate;
  const landlordNext = !isLandlord && nextSeat2 === landlord;
  const opponents = isLandlord ? [0, 1, 2].filter((s) => s !== seat) : [landlord];
  const minOpp = Math.min(...opponents.map((s) => counts2[s]));
  const leading = !view.lastPlay || view.lastPlay.seat === seat;
  const all = beatingCombos(cnt, leading ? null : view.lastPlay.pattern);
  const finisher = all.find((c) => c.values.length === hand.length);
  if (finisher) return play2(hand, finisher);
  if (leading) {
    return lead(hand, cnt, {
      isLandlord,
      nextSeat: nextSeat2,
      landlord,
      teammate,
      teammateCount,
      teammateNext,
      landlordNext,
      counts: counts2,
      minOpp,
      rng
    });
  }
  const last = view.lastPlay;
  const teammatePlayed = !isLandlord && last.seat !== landlord;
  const candidates = all;
  if (candidates.length === 0) return { type: "pass" };
  const baseTurns = splitHand(cnt).turns;
  const threat = minOpp <= 2 ? 100 : minOpp <= 4 ? 18 : minOpp <= 6 ? 6 : 0;
  if (teammatePlayed) {
    if (teammateCount <= 1) {
      const urgentSave = landlordNext && counts2[landlord] <= 1 && last.pattern.kind === "single" && last.pattern.main <= 10;
      if (!urgentSave) return { type: "pass" };
    } else {
      const small = last.pattern.main <= 11 && last.pattern.kind === "single";
      if (!(landlordNext && counts2[landlord] <= 2 && small)) return { type: "pass" };
    }
  }
  if (!isLandlord && !teammatePlayed && teammateNext && teammateCount === 1) {
    if (last.pattern.kind === "single" && last.pattern.main <= 13) {
      return { type: "pass" };
    }
  }
  let best = { combo: null, cost: baseTurns * 10 + threat };
  for (const c of candidates) {
    const rest = sub2(cnt, c.values);
    let cost = splitHand(rest).turns * 10;
    if (isBomb(c)) cost += threat >= 18 ? 4 : 22;
    if (c.main >= 15 && c.kind === "single") cost += 3;
    if (c.main >= 14 && c.kind === "pair") cost += 3;
    if (landlordNext && !teammatePlayed && c.kind === "single" && !isBomb(c)) {
      if (c.main >= 11 && c.main <= 14) cost -= 2.5;
      else if (c.main <= 8 && counts2[landlord] <= 6) cost += 2.5;
    }
    if (!isLandlord && !teammatePlayed && teammateCount <= 2 && threat < 18) {
      if (c.kind === "single" && c.main >= 14 && !teammateNext) cost += 4;
    }
    cost += rng.next() * 2;
    if (cost < best.cost) best = { combo: c, cost };
  }
  if (!best.combo) return { type: "pass" };
  return play2(hand, best.combo);
}
function lead(hand, cnt, ctx) {
  const { combos } = splitHand(cnt);
  const normal = combos.filter((c) => !isBomb(c));
  const bombs = combos.filter(isBomb);
  if (normal.length <= 1 && bombs.length > 0 && normal.length + bombs.length >= 2) {
    return play2(hand, bombs[0]);
  }
  if (normal.length === 0) return play2(hand, combos[0]);
  if (!ctx.isLandlord && ctx.teammateNext && ctx.teammateCount === 1) {
    const vals = [...cnt.keys()].sort((a, b) => a - b);
    return play2(hand, { kind: "single", values: [vals[0]], main: vals[0], len: 1 });
  }
  if (!ctx.isLandlord && ctx.teammateNext && ctx.teammateCount === 2 && ctx.counts[ctx.landlord] > 2) {
    const smallPair = normal.filter((c) => c.kind === "pair" && c.main <= 10).sort((a, b) => a.main - b.main)[0];
    if (smallPair) return play2(hand, smallPair);
  }
  if (normal.length === 2) {
    const sorted = [...normal].sort((a, b) => b.main - a.main);
    return play2(hand, sorted[0]);
  }
  let pool = normal;
  if (ctx.minOpp === 1) {
    const nonSingle = pool.filter((c) => c.kind !== "single");
    if (nonSingle.length) pool = nonSingle;
    else {
      const sorted = [...pool].sort((a, b) => b.main - a.main);
      return play2(hand, sorted[0]);
    }
  } else if (ctx.minOpp === 2) {
    const nonPair = pool.filter((c) => c.kind !== "pair");
    if (nonPair.length) pool = nonPair;
  }
  const score = (c) => c.main - Math.min(c.values.length, 8) * 0.45 + ctx.rng.next() * 0.6;
  const chosen = [...pool].sort((a, b) => score(a) - score(b))[0];
  return play2(hand, chosen);
}

// ../../packages/engine/src/games/doudizhu/ai.ts
function curate(all, perKind = 4) {
  const byKind = /* @__PURE__ */ new Map();
  for (const c of all) {
    const key2 = `${c.kind}:${c.len}`;
    const list = byKind.get(key2) ?? [];
    list.push(c);
    byKind.set(key2, list);
  }
  const out = [];
  for (const list of byKind.values()) {
    list.sort((a, b) => a.main - b.main);
    out.push(...list.slice(0, perKind));
    if (list.length > perKind) out.push(list[list.length - 1]);
  }
  return out;
}
function ddzAiPrompt(view, seat, rng) {
  if (view.phase !== "bidding" && view.phase !== "playing") return null;
  const rec = ddzBot(view, seat, rng);
  const lines = [`\u4F60\u7684\u624B\u724C\uFF08${view.hand.length} \u5F20\uFF09\uFF1A${cardsText(view.hand)}`];
  if (view.phase === "bidding") {
    lines.unshift("\u9636\u6BB5\uFF1A\u53EB\u5730\u4E3B\uFF08\u53EB\u5206 1~3\uFF0C\u5206\u9AD8\u8005\u5F53\u5730\u4E3B\uFF0C\u5730\u4E3B\u591A\u62FF 3 \u5F20\u5E95\u724C\uFF0C\u4E00\u6253\u4E8C\uFF09\u3002");
    lines.push(`\u5F53\u524D\u6700\u9AD8\u53EB\u5206\uFF1A${view.currentBid}`);
    const options2 = [{ label: "\u4E0D\u53EB", action: { type: "bid", score: 0 } }];
    for (const s of [1, 2, 3]) {
      if (s > view.currentBid)
        options2.push({ label: `\u53EB ${s} \u5206`, action: { type: "bid", score: s } });
    }
    return { situation: lines.join("\n"), options: withRecommended(rec, options2) };
  }
  const landlord = view.landlord;
  lines.unshift(
    `\u9636\u6BB5\uFF1A\u51FA\u724C\u3002\u4F60\u662F${seat === landlord ? "\u5730\u4E3B" : "\u519C\u6C11"}\uFF08\u500D\u6570 \xD7${view.multiplier}\uFF0C\u5DF2\u51FA\u70B8\u5F39 ${view.bombs} \u4E2A\uFF09\u3002`
  );
  if (view.bottom?.length) {
    lines.push(`\u672C\u5C40\u5E95\u724C\uFF08\u516C\u5F00\uFF0C\u5DF2\u5F52\u5730\u4E3B\uFF09\uFF1A${cardsText(view.bottom)}`);
  }
  for (const s of [1, 2].map((d) => (seat + d) % 3)) {
    lines.push(
      `${seatName(seat, s, 3)}\uFF08${s === landlord ? "\u5730\u4E3B" : "\u519C\u6C11"}\uFF09\u5269 ${view.handCounts[s]} \u5F20`
    );
  }
  const leading = !view.lastPlay || view.lastPlay.seat === seat;
  if (view.lastPlay && !leading) {
    const lp = view.lastPlay;
    lines.push(
      `\u5F53\u524D\u8981\u538B\u7684\u724C\uFF1A${seatName(seat, lp.seat, 3)}\uFF08${lp.seat === landlord ? "\u5730\u4E3B" : "\u519C\u6C11"}\uFF09\u51FA\u7684 ${DDZ_KIND_NAME[lp.pattern.kind]} ${cardsText(lp.cards)}`
    );
  } else {
    lines.push("\u73B0\u5728\u8F6E\u5230\u4F60\u81EA\u7531\u51FA\u724C\uFF08\u9886\u51FA\uFF09\u3002");
  }
  const big = view.played.filter((c) => c.rank >= 14);
  if (big.length) lines.push(`\u672C\u5C40\u5DF2\u6253\u51FA\u7684\u5927\u724C\uFF08A/2/\u738B\uFF09\uFF1A${cardsText(big)}`);
  const cnt = countValues(view.hand);
  const combos = beatingCombos(cnt, leading ? null : view.lastPlay.pattern);
  const picked = leading ? curate(combos) : combos;
  const options = picked.map((c) => {
    const cards = valuesToCards(view.hand, c.values);
    return {
      label: `\u51FA ${DDZ_KIND_NAME[c.kind]}\uFF1A${cardsText(cards)}`,
      action: { type: "play", cards: cards.map((x) => x.id) }
    };
  });
  if (!leading) options.unshift({ label: "\u4E0D\u51FA", action: { type: "pass" } });
  const label = (a) => {
    if (a.type !== "play") return a;
    return { type: "play", cards: [...a.cards].sort((x, y) => x - y) };
  };
  const norm = options.map((o) => ({ ...o, action: label(o.action) }));
  return { situation: lines.join("\n"), options: withRecommended(label(rec), norm) };
}

// ../../packages/engine/src/games/doudizhu/index.ts
var N = 3;
var next = (s) => (s + 1) % N;
var sortHand = (cards) => sortCards(cards, ddzValue);
function deal(state) {
  const rng = new Rng(state.rng);
  const deck = rng.shuffle(createDeck(1, true));
  state.rng = rng.state;
  state.hands = [0, 1, 2].map((i) => sortHand(deck.slice(i * 17, i * 17 + 17)));
  state.bottom = deck.slice(51);
  state.phase = "bidding";
  state.bids = [null, null, null];
  state.currentBid = 0;
  state.bidWinner = null;
  state.landlord = null;
  state.turn = state.firstBidder;
  state.lastPlay = null;
  state.passes = 0;
  state.lastMoves = [null, null, null];
  state.playCounts = [0, 0, 0];
  state.played = [];
  state.bombs = 0;
  state.ready = [false, false, false];
  state.result = null;
}
function multiplierOf(state, spring = false) {
  return 2 ** state.bombs * (spring ? 2 : 1);
}
function becomeLandlord(state, seat) {
  state.landlord = seat;
  state.hands[seat] = sortHand([...state.hands[seat], ...state.bottom]);
  state.phase = "playing";
  state.turn = seat;
  state.lastMoves = [null, null, null];
}
function finishRound(state, winner) {
  const landlord = state.landlord;
  const landlordWin = winner === landlord;
  const farmers = [0, 1, 2].filter((s) => s !== landlord);
  const spring = landlordWin ? farmers.every((s) => state.playCounts[s] === 0) : state.playCounts[landlord] === 1;
  const multiplier = multiplierOf(state, spring);
  const unit = state.currentBid * multiplier * state.options.baseScore;
  const deltas = [0, 0, 0];
  for (const f of farmers) deltas[f] = landlordWin ? -unit : unit;
  deltas[landlord] = landlordWin ? unit * 2 : -unit * 2;
  for (let s = 0; s < N; s++) state.scores[s] += deltas[s];
  const result = {
    round: state.round,
    landlord,
    landlordWin,
    bid: state.currentBid,
    bombs: state.bombs,
    spring,
    multiplier,
    deltas
  };
  state.result = result;
  state.history.push(result);
  state.phase = state.options.rounds > 0 && state.round >= state.options.rounds ? "matchOver" : "roundOver";
  state.ready = [false, false, false];
}
var doudizhu = {
  meta: {
    id: "doudizhu",
    category: "poker",
    name: "\u6597\u5730\u4E3B",
    nameEn: "Dou Dizhu",
    tagline: "\u4E00\u4EBA\u5730\u4E3B\uFF0C\u4E24\u4EBA\u519C\u6C11\uFF0C\u5148\u51FA\u5B8C\u8005\u80DC",
    minPlayers: 3,
    maxPlayers: 3,
    defaultPlayers: 3,
    botDelayMs: [700, 1300],
    rules: [
      "54 \u5F20\u724C\uFF0C\u6BCF\u4EBA 17 \u5F20\uFF0C\u7559 3 \u5F20\u5E95\u724C\u3002\u8F6E\u6D41\u53EB\u5206\uFF081\u20133 \u5206\uFF09\uFF0C\u53EB\u5206\u6700\u9AD8\u8005\u6210\u4E3A\u5730\u4E3B\u5E76\u83B7\u5F97\u5E95\u724C\u3002",
      '\u5730\u4E3B\u5148\u51FA\u724C\uFF0C\u6309\u9006\u65F6\u9488\u51FA\u724C\uFF0C\u4E0B\u5BB6\u5FC5\u987B\u51FA\u540C\u724C\u578B\u4E14\u66F4\u5927\u7684\u724C\uFF0C\u6216\u9009\u62E9"\u4E0D\u51FA"\u3002',
      "\u724C\u578B\uFF1A\u5355\u5F20\u3001\u5BF9\u5B50\u3001\u4E09\u5F20\u3001\u4E09\u5E26\u4E00\u3001\u4E09\u5E26\u4E8C\u3001\u987A\u5B50\uFF08\u22655\uFF09\u3001\u8FDE\u5BF9\uFF08\u22653 \u5BF9\uFF09\u3001\u98DE\u673A\uFF08\u53EF\u5E26\u5355\u6216\u5BF9\uFF09\u3001\u56DB\u5E26\u4E8C\u3001\u70B8\u5F39\u3001\u738B\u70B8\u3002",
      "\u70B8\u5F39\u53EF\u4EE5\u538B\u4EFB\u4F55\u975E\u70B8\u5F39\u724C\u578B\uFF0C\u738B\u70B8\u6700\u5927\u3002\u6BCF\u51FA\u4E00\u4E2A\u70B8\u5F39\u6216\u738B\u70B8\uFF0C\u500D\u6570 \xD72\u3002",
      "\u5730\u4E3B\u5148\u51FA\u5B8C\u5219\u5730\u4E3B\u80DC\uFF0C\u4EFB\u4E00\u519C\u6C11\u5148\u51FA\u5B8C\u5219\u519C\u6C11\u80DC\u3002\u6625\u5929 / \u53CD\u6625\u989D\u5916 \xD72\u3002"
    ]
  },
  defaultOptions: { baseScore: 1, rounds: 0 },
  optionFields: [
    {
      key: "baseScore",
      label: "\u5E95\u5206",
      type: "select",
      choices: [
        { value: 1, label: "1" },
        { value: 5, label: "5" },
        { value: 10, label: "10" }
      ]
    },
    {
      key: "rounds",
      label: "\u5C40\u6570",
      type: "select",
      choices: [
        { value: 0, label: "\u4E0D\u9650" },
        { value: 3, label: "3 \u5C40" },
        { value: 6, label: "6 \u5C40" },
        { value: 10, label: "10 \u5C40" }
      ]
    }
  ],
  setup({ options, seed }) {
    const rng = new Rng(seed);
    const state = {
      options: { ...options },
      rng: rng.state,
      round: 1,
      phase: "bidding",
      hands: [],
      bottom: [],
      firstBidder: rng.int(N),
      bids: [],
      currentBid: 0,
      bidWinner: null,
      redeals: 0,
      landlord: null,
      turn: 0,
      lastPlay: null,
      passes: 0,
      lastMoves: [],
      playCounts: [],
      played: [],
      bombs: 0,
      scores: [0, 0, 0],
      ready: [false, false, false],
      result: null,
      history: []
    };
    state.rng = rng.state;
    deal(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase === "roundOver") return [0, 1, 2].filter((s) => !state.ready[s]);
    if (state.phase === "matchOver") return [];
    return [state.turn];
  },
  validate(state, seat, action) {
    switch (action.type) {
      case "bid":
        if (state.phase !== "bidding") return "\u73B0\u5728\u4E0D\u662F\u53EB\u5206\u9636\u6BB5";
        if (![0, 1, 2, 3].includes(action.score)) return "\u65E0\u6548\u53EB\u5206";
        if (action.score !== 0 && action.score <= state.currentBid) return "\u53EB\u5206\u5FC5\u987B\u9AD8\u4E8E\u5F53\u524D\u5206\u6570";
        return null;
      case "play": {
        if (state.phase !== "playing") return "\u73B0\u5728\u4E0D\u80FD\u51FA\u724C";
        const cards = pickCards(state.hands[seat], action.cards);
        if (!cards || cards.length === 0) return "\u8BF7\u9009\u62E9\u8981\u51FA\u7684\u724C";
        const target = state.lastPlay && state.lastPlay.seat !== seat ? state.lastPlay.pattern : null;
        const pattern = resolvePlay(cards, target);
        if (!pattern) return target ? "\u51FA\u7684\u724C\u6CA1\u6709\u5927\u8FC7\u4E0A\u5BB6" : "\u4E0D\u662F\u6709\u6548\u7684\u724C\u578B";
        return null;
      }
      case "pass":
        if (state.phase !== "playing") return "\u73B0\u5728\u4E0D\u80FD\u64CD\u4F5C";
        if (!state.lastPlay || state.lastPlay.seat === seat) return "\u4F60\u9700\u8981\u51FA\u724C";
        return null;
      case "ready":
        if (state.phase !== "roundOver") return "\u672C\u5C40\u5C1A\u672A\u7ED3\u675F";
        return null;
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    switch (action.type) {
      case "bid": {
        state.bids[seat] = action.score;
        if (action.score > state.currentBid) {
          state.currentBid = action.score;
          state.bidWinner = seat;
        }
        if (action.score === 3) {
          becomeLandlord(state, seat);
          break;
        }
        const done = state.bids.every((b) => b !== null);
        if (done) {
          if (state.bidWinner === null) {
            state.redeals++;
            state.firstBidder = next(state.firstBidder);
            deal(state);
          } else {
            becomeLandlord(state, state.bidWinner);
          }
        } else {
          state.turn = next(seat);
        }
        break;
      }
      case "play": {
        const cards = pickCards(state.hands[seat], action.cards);
        const target = state.lastPlay && state.lastPlay.seat !== seat ? state.lastPlay.pattern : null;
        const pattern = resolvePlay(cards, target);
        if (!target) state.lastMoves = [null, null, null];
        state.hands[seat] = removeCards(state.hands[seat], action.cards);
        const sorted = sortHand(cards);
        state.lastPlay = { seat, cards: sorted, pattern };
        state.lastMoves[seat] = { type: "play", cards: sorted, kind: pattern.kind };
        state.passes = 0;
        state.playCounts[seat]++;
        state.played.push(...sorted);
        if (pattern.kind === "bomb" || pattern.kind === "rocket") state.bombs++;
        if (state.hands[seat].length === 0) {
          finishRound(state, seat);
        } else {
          state.turn = next(seat);
        }
        break;
      }
      case "pass": {
        state.lastMoves[seat] = { type: "pass" };
        state.passes++;
        state.turn = next(seat);
        if (state.passes >= 2) {
          state.turn = state.lastPlay.seat;
          state.lastPlay = null;
          state.passes = 0;
        }
        break;
      }
      case "ready": {
        state.ready[seat] = true;
        if (state.ready.every(Boolean)) {
          state.round++;
          state.firstBidder = next(state.result?.landlord ?? state.firstBidder);
          deal(state);
        }
        break;
      }
    }
    return state;
  },
  view(state, seat) {
    const over = state.phase === "roundOver" || state.phase === "matchOver";
    return {
      seat,
      phase: state.phase,
      round: state.round,
      options: state.options,
      hand: seat === null ? [] : state.hands[seat],
      handCounts: state.hands.map((h) => h.length),
      bottom: state.landlord === null ? null : state.bottom,
      bids: state.bids,
      currentBid: state.currentBid,
      landlord: state.landlord,
      turn: over ? null : state.turn,
      lastPlay: state.lastPlay,
      lastMoves: state.lastMoves,
      played: state.played,
      multiplier: multiplierOf(state),
      bombs: state.bombs,
      scores: state.scores,
      ready: state.ready,
      result: state.result,
      revealed: over ? state.hands : null,
      redeals: state.redeals,
      history: state.history
    };
  },
  isOver(state) {
    return state.phase === "matchOver";
  },
  bot: ddzBot,
  aiPrompt: ddzAiPrompt
};

// ../../packages/engine/src/games/gemguild/shared.ts
var GEMS = ["white", "blue", "green", "red", "black"];
var TOKENS = [...GEMS, "gold"];
var GEM_NAME = {
  white: "\u94BB\u77F3",
  blue: "\u84DD\u5B9D\u77F3",
  green: "\u7956\u6BCD\u7EFF",
  red: "\u7EA2\u5B9D\u77F3",
  black: "\u9ED1\u66DC\u77F3",
  gold: "\u9EC4\u91D1"
};
var emptyGems = () => ({ white: 0, blue: 0, green: 0, red: 0, black: 0 });
var emptyTokens = () => ({ ...emptyGems(), gold: 0 });
var tokenTotal = (m) => TOKENS.reduce((a, t) => a + m[t], 0);
var LEVELS2 = [1, 2, 3];
var MAX_TOKENS = 10;
var MAX_RESERVED = 3;
var GOLD = 5;
var GEM_SUPPLY = { 2: 4, 3: 5, 4: 7 };
var COST_ORDER = GEMS;
function costText(cost) {
  return COST_ORDER.filter((g) => cost[g]).map((g) => `${GEM_NAME[g]}${cost[g]}`).join(" ");
}
function cardLabel2(c) {
  return `${["", "\u2160", "\u2161", "\u2162"][c.level]}\u7EA7 ${GEM_NAME[c.bonus]}${c.points ? ` ${c.points} \u58F0\u671B` : ""}\uFF08${costText(c.cost)}\uFF09`;
}

// ../../packages/engine/src/games/gemguild/rules.ts
function bonusesOf(cards) {
  const m = emptyGems();
  for (const c of cards) m[c.bonus]++;
  return m;
}
function pointsOf(p) {
  return p.cards.reduce((a, c) => a + c.points, 0) + p.nobles.reduce((a, n3) => a + n3.points, 0);
}
function payment(p, card) {
  const bonus = bonusesOf(p.cards);
  const pay2 = emptyTokens();
  let gold = 0;
  for (const g of GEMS) {
    const need = Math.max(0, card.cost[g] - bonus[g]);
    const use = Math.min(need, p.tokens[g]);
    pay2[g] = use;
    gold += need - use;
  }
  if (gold > p.tokens.gold) return null;
  pay2.gold = gold;
  return pay2;
}
function shortfall(p, card) {
  const bonus = bonusesOf(p.cards);
  const missing = emptyGems();
  let total2 = 0;
  for (const g of GEMS) {
    missing[g] = Math.max(0, card.cost[g] - bonus[g] - p.tokens[g]);
    total2 += missing[g];
  }
  return { missing, total: Math.max(0, total2 - p.tokens.gold) };
}
function takeError(bank, gems) {
  if (!Array.isArray(gems) || gems.length < 1 || gems.length > 3) return "\u8BF7\u9009\u62E9\u8981\u62FF\u7684\u5B9D\u77F3";
  if (!gems.every((g) => GEMS.includes(g))) return "\u9EC4\u91D1\u53EA\u80FD\u901A\u8FC7\u9884\u7559\u83B7\u5F97";
  const list = gems;
  if (list.length === 2 && list[0] === list[1]) {
    return bank[list[0]] >= 4 ? null : "\u540C\u8272\u62FF 2 \u9897\u65F6\uFF0C\u90A3\u79CD\u5B9D\u77F3\u81F3\u5C11\u8981\u5269 4 \u9897";
  }
  if (new Set(list).size !== list.length) return "\u540C\u8272\u53EA\u80FD\u4E00\u6B21\u62FF 2 \u9897\uFF0C\u6216\u8005\u62FF 3 \u79CD\u4E0D\u540C\u989C\u8272";
  if (list.some((g) => bank[g] < 1)) return "\u8FD9\u79CD\u5B9D\u77F3\u5DF2\u7ECF\u62FF\u5149\u4E86";
  const available = GEMS.filter((g) => bank[g] > 0).length;
  if (list.length < Math.min(3, available)) return "\u8981\u62FF 3 \u79CD\u4E0D\u540C\u989C\u8272\uFF08\u5269\u4E0B\u7684\u989C\u8272\u4E0D\u591F\u65F6\u624D\u80FD\u5C11\u62FF\uFF09";
  return null;
}
var nobleOk = (bonus, n3) => GEMS.every((g) => bonus[g] >= n3.need[g]);
function canReserve(p, market, deckCounts) {
  if (p.reserved.length >= MAX_RESERVED) return false;
  return market.some((row) => row.some(Boolean)) || deckCounts.some((c) => c > 0);
}
function anyTake(bank) {
  return GEMS.some((g) => bank[g] > 0);
}
function findInMarket(market, id) {
  for (let l = 0; l < 3; l++) {
    const slot = market[l].findIndex((c) => c?.id === id);
    if (slot >= 0) return { level: l + 1, slot, card: market[l][slot] };
  }
  return null;
}
function addTokens(to, from, sign = 1) {
  for (const t of TOKENS) to[t] += from[t] * sign;
}

// ../../packages/engine/src/games/gemguild/bot.ts
function bonusUtility(view, me, g) {
  let u = 0;
  for (const n3 of view.nobles) {
    const gap = GEMS.reduce((a, c) => a + Math.max(0, n3.need[c] - me.bonuses[c]), 0);
    if (n3.need[g] > me.bonuses[g]) u += 2.2 / Math.max(1, gap);
  }
  for (const row of view.market)
    for (const c of row) if (c && c.cost[g] > me.bonuses[g]) u += 0.12 * c.level;
  return u;
}
function rateCards(view, seat) {
  const p = view.players[seat];
  const me = { tokens: p.tokens, cards: p.cards, bonuses: p.bonuses };
  const late = p.points >= view.options.target - 6;
  const list = [
    ...view.market.flat().filter((c) => !!c).map((card) => ({ card, reserved: false })),
    ...p.reserved.filter((c) => !!c).map((card) => ({ card, reserved: true }))
  ];
  return list.map(({ card, reserved }) => {
    const { missing, total: total2 } = shortfall(me, card);
    const value2 = card.points * (late ? 3.2 : 2.2) + bonusUtility(view, me, card.bonus) * (late ? 0.6 : 1.4) + (p.cards.length < 6 && card.level === 1 ? 0.8 : 0);
    const turns = Math.ceil(total2 / 2.6);
    return { card, reserved, value: value2, missing, short: total2, score: value2 / (turns + 1) };
  });
}
function pickTake(view, seat, ranked, rng) {
  const bank = view.bank;
  const need = new Map(GEMS.map((g) => [g, 0]));
  ranked.slice(0, 3).forEach((c, i) => {
    for (const g of GEMS) need.set(g, need.get(g) + c.missing[g] * (i === 0 ? 3 : 1));
  });
  const available = GEMS.filter((g) => bank[g] > 0);
  if (!available.length) return null;
  const order2 = [...available].sort((a, b) => need.get(b) - need.get(a) || rng.next() - 0.5);
  const top = ranked[0];
  if (top) {
    const lacking = GEMS.filter((g) => top.missing[g] > 0);
    if (lacking.length === 1 && top.missing[lacking[0]] >= 2 && bank[lacking[0]] >= 4)
      return [lacking[0], lacking[0]];
  }
  const room = MAX_TOKENS - tokenTotal(view.players[seat].tokens);
  const take = order2.slice(0, Math.min(3, available.length));
  if (room < take.length && room >= 2) {
    const g = order2.find((x) => bank[x] >= 4);
    if (g) return [g, g];
  }
  return takeError(bank, take) ? null : take;
}
function discardAction(view, seat, ranked) {
  const tokens = { ...view.players[seat].tokens };
  const keep = new Map(GEMS.map((g) => [g, 0]));
  for (const c of ranked.slice(0, 2))
    for (const g of GEMS) keep.set(g, keep.get(g) + c.card.cost[g]);
  const out = emptyTokens();
  for (let i = 0; i < view.discard; i++) {
    const g = [...GEMS].filter((x) => tokens[x] > 0).sort((a, b) => tokens[b] - keep.get(b) - (tokens[a] - keep.get(a)))[0];
    const t = g ?? "gold";
    tokens[t]--;
    out[t]++;
  }
  return { type: "discard", gems: out };
}
function ggBot(view, seat, rng) {
  const p = view.players[seat];
  if (view.phase === "noble") return { type: "noble", id: view.nobleChoices[0] };
  const ranked = rateCards(view, seat).map((c) => ({ ...c, score: c.score + rng.next() * 0.15 })).sort((a, b) => b.score - a.score);
  if (view.phase === "discard") return discardAction(view, seat, ranked);
  const me = { tokens: p.tokens, cards: p.cards };
  const buyable = ranked.filter((c) => payment(me, c.card)).sort((a, b) => b.value - a.value);
  const target = ranked.find((c) => c.short > 0);
  if (buyable.length && view.lastRound) {
    const best = [...buyable].sort((a, b) => b.card.points - a.card.points)[0];
    if (best.card.points > 0) return { type: "buy", card: best.card.id };
  }
  if (buyable.length && (!target || buyable[0].value >= target.value * 0.55 || tokenTotal(p.tokens) >= 8))
    return { type: "buy", card: buyable[0].card.id };
  const canReserve2 = p.reserved.length < MAX_RESERVED;
  if (canReserve2 && target && !target.reserved && target.card.points >= 3 && target.short <= 4 && view.bank.gold > 0 && tokenTotal(p.tokens) <= MAX_TOKENS - 1 && rng.next() < 0.35)
    return { type: "reserve", card: target.card.id };
  const take = pickTake(
    view,
    seat,
    ranked.filter((c) => c.short > 0),
    rng
  );
  if (take) return { type: "take", gems: take };
  if (buyable.length) return { type: "buy", card: buyable[0].card.id };
  if (canReserve2) {
    const card = target && !target.reserved ? target.card : view.market.flat().find(Boolean);
    if (card) return { type: "reserve", card: card.id };
    const level = [3, 2, 1].find((l) => view.deckCounts[l - 1] > 0);
    if (level) return { type: "reserve", level };
  }
  return { type: "pass" };
}

// ../../packages/engine/src/games/gemguild/ai.ts
var tokText = (m) => TOKENS.filter((t) => m[t]).map((t) => `${GEM_NAME[t]}${m[t]}`).join(" ") || "\u65E0";
function ggAiPrompt(view, seat, rng) {
  if (view.phase !== "play" || view.turn !== seat) return null;
  const me = view.players[seat];
  const lines = [
    `\u5B9D\u77F3\u5546\u4F1A\uFF1A\u6BCF\u56DE\u5408\u56DB\u9009\u4E00\u2014\u2014\u62FF 3 \u9897\u4E0D\u540C\u989C\u8272\u7684\u5B9D\u77F3\u3001\u62FF 2 \u9897\u540C\u8272\u5B9D\u77F3\uFF08\u90A3\u79CD\u81F3\u5C11\u5269 4 \u9897\uFF09\u3001\u9884\u7559\u4E00\u5F20\u724C\u5E76\u62FF 1 \u9897\u9EC4\u91D1\u3001\u6216\u4E70\u4E00\u5F20\u724C\u3002\u4E70\u4E0B\u7684\u724C\u6C38\u4E45\u63D0\u4F9B\u5BF9\u5E94\u989C\u8272\u7684\u6298\u6263\uFF1B\u51D1\u591F\u6298\u6263\u4F1A\u6709\u8D35\u65CF\u6765\u62DC\u8BBF\uFF08+3\uFF09\u3002\u5148\u5230 ${view.options.target} \u58F0\u671B\u540E\u6253\u5B8C\u8FD9\u4E00\u8F6E\uFF0C\u58F0\u671B\u6700\u9AD8\u8005\u80DC\u3002\u5B9D\u77F3\u6700\u591A\u6301\u6709 10 \u9897\u3002`,
    `\u4F60\uFF1A${me.points} \u58F0\u671B\uFF1B\u5B9D\u77F3 ${tokText(me.tokens)}\uFF1B\u6298\u6263 ${GEMS.filter((g) => me.bonuses[g]).map((g) => `${GEM_NAME[g]}${me.bonuses[g]}`).join(" ") || "\u65E0"}\uFF1B\u9884\u7559 ${me.reserved.length} \u5F20\u3002`
  ];
  view.players.forEach((p, s) => {
    if (s !== seat)
      lines.push(
        `${s + 1} \u53F7\u73A9\u5BB6\uFF1A${p.points} \u58F0\u671B\uFF0C\u5B9D\u77F3 ${tokText(p.tokens)}\uFF0C\u6298\u6263 ${GEMS.filter((g) => p.bonuses[g]).map((g) => `${GEM_NAME[g]}${p.bonuses[g]}`).join(" ") || "\u65E0"}\uFF0C\u9884\u7559 ${p.reserved.length} \u5F20`
      );
  });
  lines.push(
    `\u8D35\u65CF\uFF1A${view.nobles.map((n3) => `${n3.name}\uFF08${costText(n3.need)}\uFF09`).join("\uFF1B")}`,
    `\u4F9B\u5E94\u533A\uFF1A${tokText(view.bank)}`
  );
  if (view.lastRound) lines.push("\u8FD9\u662F\u6700\u540E\u4E00\u8F6E\uFF01");
  const options = [];
  const ranked = rateCards(view, seat).sort((a, b) => b.score - a.score);
  const holder = { tokens: me.tokens, cards: me.cards };
  for (const c of ranked)
    if (payment(holder, c.card))
      options.push({
        label: `\u4E70\u4E0B${c.reserved ? "\u9884\u7559\u7684" : ""} ${cardLabel2(c.card)}`,
        action: { type: "buy", card: c.card.id }
      });
  const avail = GEMS.filter((g) => view.bank[g] > 0);
  const combos = [];
  const top = ranked.filter((c) => c.short > 0).slice(0, 3);
  for (const c of top) {
    const lack = [...avail].sort((a, b) => c.missing[b] - c.missing[a]);
    combos.push(lack.slice(0, Math.min(3, avail.length)));
    const g = lack[0];
    if (g && view.bank[g] >= 4) combos.push([g, g]);
  }
  for (const gems of combos)
    if (!takeError(view.bank, gems))
      options.push({
        label: `\u62FF\u5B9D\u77F3\uFF1A${gems.map((g) => GEM_NAME[g]).join("\u3001")}`,
        action: { type: "take", gems }
      });
  if (me.reserved.length < MAX_RESERVED)
    for (const c of ranked.filter((x) => !x.reserved).slice(0, 3))
      options.push({
        label: `\u9884\u7559 ${cardLabel2(c.card)}${view.bank.gold ? "\uFF0C\u5E76\u62FF 1 \u9897\u9EC4\u91D1" : ""}`,
        action: { type: "reserve", card: c.card.id }
      });
  const rec = ggBot(view, seat, rng);
  if (!options.length) return null;
  return { situation: lines.join("\n"), options: withRecommended(rec, options) };
}

// ../../packages/engine/src/games/gemguild/cards.ts
var TEMPLATES = {
  1: [
    [{ 1: 1, 2: 1, 3: 1, 4: 1 }, 0],
    [{ 1: 1, 2: 2, 3: 1, 4: 1 }, 0],
    [{ 1: 2, 3: 2, 4: 1 }, 0],
    [{ 0: 1, 1: 3, 4: 1 }, 0],
    [{ 2: 2, 4: 1 }, 0],
    [{ 1: 2, 3: 2 }, 0],
    [{ 2: 3 }, 0],
    [{ 3: 4 }, 1]
  ],
  2: [
    [{ 0: 2, 1: 2, 4: 3 }, 1],
    [{ 0: 2, 2: 3, 3: 3 }, 1],
    [{ 1: 4, 2: 2, 4: 1 }, 2],
    [{ 2: 5, 3: 3 }, 2],
    [{ 4: 5 }, 2],
    [{ 0: 6 }, 3]
  ],
  3: [
    [{ 1: 3, 2: 3, 3: 5, 4: 3 }, 3],
    [{ 4: 7 }, 4],
    [{ 0: 3, 3: 6, 4: 3 }, 4],
    [{ 0: 3, 4: 7 }, 5]
  ]
};
var rel = (bonus, k) => GEMS[(GEMS.indexOf(bonus) + k) % 5];
function buildDeck() {
  const out = [];
  for (const level of [1, 2, 3]) {
    for (const bonus of GEMS) {
      for (const [tpl, points] of TEMPLATES[level]) {
        const cost = emptyGems();
        for (const [k, n3] of Object.entries(tpl)) cost[rel(bonus, Number(k))] += n3;
        out.push({ id: out.length, level, bonus, points, cost });
      }
    }
  }
  return out;
}
var NOBLE_NAMES = [
  "\u82CF\u592B\u4EBA",
  "\u6797\u516C\u7235",
  "\u987E\u4F2F\u7235",
  "\u6C88\u4FAF\u7235",
  "\u6E29\u5973\u7235",
  "\u9646\u5B50\u7235",
  "\u8C22\u592B\u4EBA",
  "\u97E9\u4EB2\u738B",
  "\u53F6\u4F2F\u7235",
  "\u79E6\u5973\u516C"
];
function buildNobles() {
  const out = [];
  GEMS.forEach((g, i) => {
    const need = emptyGems();
    need[g] = 4;
    need[GEMS[(i + 1) % 5]] = 4;
    out.push({ id: out.length, name: NOBLE_NAMES[out.length], points: 3, need });
  });
  GEMS.forEach((g, i) => {
    const need = emptyGems();
    need[g] = 3;
    need[GEMS[(i + 2) % 5]] = 3;
    need[GEMS[(i + 3) % 5]] = 3;
    out.push({ id: out.length, name: NOBLE_NAMES[out.length], points: 3, need });
  });
  return out;
}

// ../../packages/engine/src/games/gemguild/index.ts
function pushEvent(st, e) {
  st.events.push({ ...e, seq: ++st.eventSeq });
  if (st.events.length > 20) st.events.shift();
}
var refill = (st, level, slot) => {
  st.market[level - 1][slot] = st.decks[level - 1].pop() ?? null;
};
function canAct(st, seat) {
  const p = st.players[seat];
  if (anyTake(st.bank)) return true;
  if (canReserve(
    p,
    st.market,
    st.decks.map((d) => d.length)
  ))
    return true;
  const cards = [...st.market.flat().filter(Boolean), ...p.reserved.map((r) => r.card)];
  return cards.some((c) => payment(p, c) !== null);
}
function finishGame(st) {
  st.phase = "over";
  const score = (s) => pointsOf(st.players[s]);
  const order2 = st.players.map((_, s) => s).sort((a, b) => score(b) - score(a) || st.players[a].cards.length - st.players[b].cards.length);
  st.ranking = order2;
  const best = order2[0];
  st.winners = order2.filter(
    (s) => score(s) === score(best) && st.players[s].cards.length === st.players[best].cards.length
  );
}
function endTurn(st) {
  const seat = st.turn;
  if (!st.lastRound && pointsOf(st.players[seat]) >= st.options.target) {
    st.lastRound = true;
    pushEvent(st, { type: "final", seat });
  }
  const next2 = (seat + 1) % st.players.length;
  if (st.lastRound && next2 === st.starter) {
    finishGame(st);
    return;
  }
  st.turn = next2;
  st.turnNo++;
  st.phase = "play";
  st.discard = 0;
  st.nobleChoices = [];
}
function afterAction(st) {
  const p = st.players[st.turn];
  const over = tokenTotal(p.tokens) - MAX_TOKENS;
  if (over > 0) {
    st.phase = "discard";
    st.discard = over;
    return;
  }
  visitNobles(st);
}
function visitNobles(st) {
  const p = st.players[st.turn];
  const bonus = bonusesOf(p.cards);
  const ok = st.nobles.filter((n3) => nobleOk(bonus, n3));
  if (ok.length > 1) {
    st.phase = "noble";
    st.nobleChoices = ok.map((n3) => n3.id);
    return;
  }
  if (ok.length === 1) takeNoble(st, ok[0].id);
  endTurn(st);
}
function takeNoble(st, id) {
  const i = st.nobles.findIndex((n3) => n3.id === id);
  const [noble] = st.nobles.splice(i, 1);
  st.players[st.turn].nobles.push(noble);
  pushEvent(st, { type: "noble", seat: st.turn, noble });
}
var gemguild = {
  meta: {
    id: "gemguild",
    category: "board",
    name: "\u5B9D\u77F3\u5546\u4F1A",
    nameEn: "Gem Guild",
    tagline: "\u6536\u96C6\u5B9D\u77F3\uFF0C\u4E70\u4E0B\u77FF\u8109\u4E0E\u73E0\u5B9D\uFF0C\u8FCE\u6765\u8D35\u65CF\u62DC\u8BBF",
    minPlayers: 2,
    maxPlayers: 4,
    defaultPlayers: 4,
    rules: [
      "\u5B9D\u77F3\u6709\u4E94\u79CD\uFF1A\u94BB\u77F3\u3001\u84DD\u5B9D\u77F3\u3001\u7956\u6BCD\u7EFF\u3001\u7EA2\u5B9D\u77F3\u3001\u9ED1\u66DC\u77F3\uFF1B\u9EC4\u91D1\u662F\u4E07\u80FD\u5B9D\u77F3\u3002\u53D1\u5C55\u5361\u5206\u4E09\u7EA7\uFF08\u2160 \u77FF\u8109\u3001\u2161 \u5DE5\u574A\u3001\u2162 \u738B\u51A0\uFF09\uFF0C\u6BCF\u7EA7\u516C\u5F00 4 \u5F20\u3002",
      "\u6BCF\u56DE\u5408\u4ECE\u56DB\u4E2A\u52A8\u4F5C\u4E2D\u9009\u4E00\u4E2A\uFF1A\u2460 \u62FF 3 \u9897\u4E0D\u540C\u989C\u8272\u7684\u5B9D\u77F3\uFF1B\u2461 \u62FF 2 \u9897\u540C\u8272\u5B9D\u77F3\uFF08\u90A3\u79CD\u5B9D\u77F3\u81F3\u5C11\u5269 4 \u9897\u65F6\u624D\u884C\uFF09\uFF1B\u2462 \u9884\u7559\u4E00\u5F20\u516C\u5F00\u7684\u53D1\u5C55\u5361\u6216\u724C\u5806\u9876\u7684\u4E00\u5F20\uFF0C\u5E76\u62FF 1 \u9897\u9EC4\u91D1\uFF1B\u2463 \u4E70\u4E0B\u4E00\u5F20\u516C\u5F00\u7684\u6216\u81EA\u5DF1\u9884\u7559\u7684\u53D1\u5C55\u5361\u3002",
      "\u4E70\u4E0B\u7684\u53D1\u5C55\u5361\u6C38\u4E45\u63D0\u4F9B\u4E00\u9897\u5BF9\u5E94\u989C\u8272\u7684\u6298\u6263\uFF1A\u4EE5\u540E\u4E70\u724C\u65F6\u6BCF\u5F20\u8BE5\u8272\u53D1\u5C55\u5361\u5C11\u4ED8\u4E00\u9897\u8BE5\u8272\u5B9D\u77F3\u3002\u9EC4\u91D1\u53EF\u4EE5\u5F53\u4EFB\u610F\u989C\u8272\u7528\u3002",
      "\u6700\u591A\u540C\u65F6\u9884\u7559 3 \u5F20\u724C\uFF0C\u9884\u7559\u7684\u724C\u53EA\u80FD\u81EA\u5DF1\u4E70\u3002\u4ECE\u724C\u5806\u9876\u76F2\u62BD\u9884\u7559\u7684\u724C\uFF0C\u5176\u4ED6\u4EBA\u770B\u4E0D\u5230\u662F\u54EA\u5F20\u3002",
      "\u56DE\u5408\u7ED3\u675F\u65F6\u624B\u91CC\u7684\u5B9D\u77F3\uFF08\u542B\u9EC4\u91D1\uFF09\u4E0D\u80FD\u8D85\u8FC7 10 \u9897\uFF0C\u591A\u7684\u8981\u9000\u56DE\u3002",
      "\u8D35\u65CF\uFF1A\u56DE\u5408\u7ED3\u675F\u65F6\uFF0C\u5982\u679C\u4F60\u7684\u53D1\u5C55\u5361\u6298\u6263\u6EE1\u8DB3\u67D0\u4F4D\u8D35\u65CF\u7684\u8981\u6C42\uFF0C\u4ED6\u4F1A\u6765\u62DC\u8BBF\u4F60\uFF08+3 \u58F0\u671B\uFF09\uFF0C\u6BCF\u56DE\u5408\u6700\u591A\u4E00\u4F4D\u3002",
      "\u6709\u4EBA\u8FBE\u5230 15 \u58F0\u671B\u540E\uFF0C\u6253\u5B8C\u8FD9\u4E00\u8F6E\uFF08\u6BCF\u4EBA\u56DE\u5408\u6570\u76F8\u540C\uFF09\u5C31\u7ED3\u675F\u3002\u58F0\u671B\u6700\u9AD8\u7684\u83B7\u80DC\uFF1B\u540C\u5206\u65F6\u4E70\u7684\u53D1\u5C55\u5361\u5C11\u7684\u83B7\u80DC\u3002",
      "\u4EBA\u6570\u4E0D\u540C\u65F6\u5B9D\u77F3\u6570\u91CF\u4E0D\u540C\uFF1A2 \u4EBA\u5C40\u6BCF\u79CD 4 \u9897\uFF0C3 \u4EBA\u5C40 5 \u9897\uFF0C4 \u4EBA\u5C40 7 \u9897\uFF0C\u9EC4\u91D1\u90FD\u662F 5 \u9897\uFF1B\u8D35\u65CF\u6570\u91CF\u4E3A\u4EBA\u6570 + 1\u3002"
    ],
    botDelayMs: [700, 1200]
  },
  defaultOptions: { target: 15 },
  optionFields: [
    {
      key: "target",
      label: "\u76EE\u6807\u58F0\u671B",
      hint: "\u6709\u4EBA\u8FBE\u5230\u540E\u6253\u5B8C\u8FD9\u4E00\u8F6E\u7ED3\u675F",
      type: "select",
      choices: [
        { value: 15, label: "15\uFF08\u6807\u51C6\uFF09" },
        { value: 18, label: "18" },
        { value: 21, label: "21\uFF08\u957F\u5C40\uFF09" }
      ]
    }
  ],
  setup({ players, options, seed }) {
    const n3 = players.length;
    const rng = new Rng(seed);
    const all = rng.shuffle(buildDeck()).map((c, i) => ({ ...c, id: i }));
    const decks = LEVELS2.map((l) => all.filter((c) => c.level === l));
    const market = decks.map(
      (d) => Array.from({ length: 4 }, () => d.pop() ?? null)
    );
    const nobles = rng.shuffle(buildNobles()).slice(0, n3 + 1);
    const supply = GEM_SUPPLY[n3] ?? 7;
    const bank = { ...emptyTokens(), gold: GOLD };
    for (const g of GEMS) bank[g] = supply;
    const starter = rng.int(n3);
    return {
      options: { target: [15, 18, 21].includes(options.target) ? options.target : 15 },
      rng: rng.state,
      decks,
      market,
      nobles,
      bank,
      players: players.map(() => ({
        tokens: emptyTokens(),
        cards: [],
        reserved: [],
        nobles: []
      })),
      starter,
      turn: starter,
      turnNo: 1,
      phase: "play",
      discard: 0,
      nobleChoices: [],
      lastRound: false,
      events: [],
      eventSeq: 0,
      winners: null,
      ranking: null
    };
  },
  activeSeats: (st) => st.phase === "over" ? [] : [st.turn],
  validate(st, seat, action) {
    if (st.phase === "over") return "\u672C\u5C40\u5DF2\u7ED3\u675F";
    if (seat !== st.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
    const p = st.players[seat];
    if (st.phase === "discard") {
      if (action.type !== "discard") return `\u8BF7\u5148\u9000\u56DE ${st.discard} \u9897\u5B9D\u77F3`;
      const m = action.gems;
      if (!m || typeof m !== "object") return "\u65E0\u6548\u64CD\u4F5C";
      const g = m;
      if (!TOKENS.every((t) => Number.isInteger(g[t]) && g[t] >= 0)) return "\u65E0\u6548\u64CD\u4F5C";
      if (tokenTotal(action.gems) !== st.discard) return `\u9700\u8981\u9000\u56DE ${st.discard} \u9897`;
      return TOKENS.every((t) => p.tokens[t] >= action.gems[t]) ? null : "\u624B\u91CC\u6CA1\u6709\u8FD9\u4E9B\u5B9D\u77F3";
    }
    if (st.phase === "noble") {
      if (action.type !== "noble") return "\u8BF7\u9009\u62E9\u6765\u62DC\u8BBF\u7684\u8D35\u65CF";
      return st.nobleChoices.includes(action.id) ? null : "\u8FD9\u4F4D\u8D35\u65CF\u4E0D\u4F1A\u6765";
    }
    switch (action.type) {
      case "take":
        return takeError(st.bank, action.gems);
      case "reserve": {
        if (p.reserved.length >= 3) return "\u6700\u591A\u540C\u65F6\u9884\u7559 3 \u5F20";
        if (action.card !== void 0) {
          if (action.level !== void 0) return "\u65E0\u6548\u64CD\u4F5C";
          return Number.isInteger(action.card) && findInMarket(st.market, action.card) ? null : "\u8FD9\u5F20\u724C\u4E0D\u5728\u684C\u4E0A";
        }
        if (!LEVELS2.includes(action.level)) return "\u8BF7\u9009\u62E9\u8981\u9884\u7559\u7684\u724C";
        return st.decks[action.level - 1].length ? null : "\u8FD9\u4E00\u7EA7\u7684\u724C\u5806\u5DF2\u7ECF\u7A7A\u4E86";
      }
      case "buy": {
        if (!Number.isInteger(action.card)) return "\u65E0\u6548\u64CD\u4F5C";
        const card = findInMarket(st.market, action.card)?.card ?? p.reserved.find((r) => r.card.id === action.card)?.card;
        if (!card) return "\u53EA\u80FD\u4E70\u684C\u4E0A\u7684\u724C\u6216\u81EA\u5DF1\u9884\u7559\u7684\u724C";
        return payment(p, card) ? null : "\u5B9D\u77F3\u4E0D\u591F";
      }
      case "pass":
        return canAct(st, seat) ? "\u8FD8\u6709\u53EF\u4EE5\u505A\u7684\u4E8B\uFF0C\u4E0D\u80FD\u8DF3\u8FC7" : null;
      default:
        return "\u73B0\u5728\u4E0D\u80FD\u8FD9\u6837\u505A";
    }
  },
  apply(prev, seat, action) {
    const st = clone(prev);
    const p = st.players[seat];
    switch (action.type) {
      case "take": {
        const gems = emptyTokens();
        for (const g of action.gems) gems[g]++;
        addTokens(st.bank, gems, -1);
        addTokens(p.tokens, gems);
        pushEvent(st, { type: "take", seat, gems });
        afterAction(st);
        break;
      }
      case "reserve": {
        let card;
        let level;
        const blind = action.card === void 0;
        if (blind) {
          level = action.level;
          card = st.decks[level - 1].pop();
        } else {
          const at2 = findInMarket(st.market, action.card);
          level = at2.level;
          card = at2.card;
          refill(st, level, at2.slot);
        }
        p.reserved.push({ card, blind });
        const gold = st.bank.gold > 0;
        if (gold) {
          st.bank.gold--;
          p.tokens.gold++;
        }
        pushEvent(st, { type: "reserve", seat, level, card, blind, gold });
        afterAction(st);
        break;
      }
      case "buy": {
        const at2 = findInMarket(st.market, action.card);
        const ri = p.reserved.findIndex((r) => r.card.id === action.card);
        const card = at2 ? at2.card : p.reserved[ri].card;
        const paid = payment(p, card);
        addTokens(p.tokens, paid, -1);
        addTokens(st.bank, paid);
        p.cards.push(card);
        if (at2) refill(st, at2.level, at2.slot);
        else p.reserved.splice(ri, 1);
        pushEvent(st, { type: "buy", seat, card, paid, reserved: !at2 });
        afterAction(st);
        break;
      }
      case "discard":
        addTokens(p.tokens, action.gems, -1);
        addTokens(st.bank, action.gems);
        pushEvent(st, { type: "discard", seat, gems: { ...action.gems } });
        st.discard = 0;
        st.phase = "play";
        visitNobles(st);
        break;
      case "noble":
        takeNoble(st, action.id);
        endTurn(st);
        break;
      case "pass":
        pushEvent(st, { type: "pass", seat });
        endTurn(st);
        break;
    }
    return st;
  },
  view(st, seat) {
    const over = st.phase === "over";
    return {
      seat,
      options: st.options,
      phase: st.phase,
      market: st.market,
      deckCounts: st.decks.map((d) => d.length),
      nobles: st.nobles,
      bank: st.bank,
      players: st.players.map((p, s) => ({
        tokens: p.tokens,
        cards: p.cards,
        bonuses: bonusesOf(p.cards),
        points: pointsOf(p),
        reserved: p.reserved.map((r) => r.blind && s !== seat && !over ? null : r.card),
        nobles: p.nobles
      })),
      starter: st.starter,
      turn: st.turn,
      turnNo: st.turnNo,
      discard: st.discard,
      nobleChoices: st.nobleChoices,
      lastRound: st.lastRound,
      events: st.events.map(
        (e) => e.type === "reserve" && e.blind && e.seat !== seat && !over ? { ...e, card: void 0 } : e
      ),
      winners: st.winners,
      ranking: st.ranking
    };
  },
  isOver: (st) => st.phase === "over",
  bot: ggBot,
  aiPrompt: ggAiPrompt
};

// ../../packages/engine/src/games/guandan/patterns.ts
var GD_KIND_NAME = {
  single: "\u5355\u5F20",
  pair: "\u5BF9\u5B50",
  trio: "\u4E09\u540C\u5F20",
  fullhouse: "\u4E09\u5E26\u4E8C",
  straight: "\u987A\u5B50",
  tube: "\u4E09\u8FDE\u5BF9",
  plate: "\u94A2\u677F",
  bomb: "\u70B8\u5F39",
  straightflush: "\u540C\u82B1\u987A",
  jokerbomb: "\u5929\u738B\u70B8"
};
function isWild(card, level) {
  return card.suit === "H" && card.rank === level;
}
function gdRankValue(rank, level) {
  if (rank === SMALL_JOKER) return 16;
  if (rank === BIG_JOKER) return 17;
  if (rank === level) return 15;
  return rank;
}
function gdValue(card, level) {
  return gdRankValue(card.rank, level);
}
function bombPower(p) {
  if (p.kind === "jokerbomb") return 100;
  if (p.kind === "straightflush") return 5.5;
  if (p.kind === "bomb") return p.size;
  return 0;
}
function isBombPattern(p) {
  return bombPower(p) > 0;
}
function gdBeats(a, b) {
  const pa = bombPower(a);
  const pb = bombPower(b);
  if (pa > 0 || pb > 0) {
    if (pa !== pb) return pa > pb;
    return a.main > b.main;
  }
  return a.kind === b.kind && a.size === b.size && a.main > b.main;
}
function windowRanks(top, len) {
  const out = [];
  for (let r = top - len + 1; r <= top; r++) out.push(r);
  return out;
}
function toWindowRank(rank, window) {
  if (rank === 14 && window.includes(1)) return 1;
  return rank;
}
function fitsChain(normals, wilds, top, len, per) {
  const window = windowRanks(top, len);
  const cnt = /* @__PURE__ */ new Map();
  for (const c of normals) {
    const r = toWindowRank(c.rank, window);
    if (!window.includes(r)) return false;
    cnt.set(r, (cnt.get(r) ?? 0) + 1);
  }
  let need = 0;
  for (const r of window) {
    const c = cnt.get(r) ?? 0;
    if (c > per) return false;
    need += per - c;
  }
  return need === wilds;
}
function classify(cards, level) {
  const n3 = cards.length;
  if (n3 === 0) return [];
  const out = [];
  const push = (kind, main) => out.push({ kind, main, size: n3 });
  const wildCards = cards.filter((c) => isWild(c, level));
  const w = wildCards.length;
  const normals = cards.filter((c) => !isWild(c, level));
  const jokers = normals.filter((c) => c.suit === "J");
  const plain = normals.filter((c) => c.suit !== "J");
  const small = jokers.filter((c) => c.rank === SMALL_JOKER).length;
  const big = jokers.length - small;
  const plainRanks = [...new Set(plain.map((c) => c.rank))];
  if (n3 === 4 && small === 2 && big === 2) {
    push("jokerbomb", 100);
    return out;
  }
  if (n3 === 1) {
    push("single", gdValue(cards[0], level));
    return out;
  }
  if (jokers.length === 0 && plainRanks.length <= 1) {
    const rank = plainRanks[0] ?? level;
    const v = gdRankValue(rank, level);
    if (n3 === 2) push("pair", v);
    if (n3 === 3) push("trio", v);
    if (n3 >= 4 && n3 <= 10) push("bomb", v);
  }
  if (n3 === 2 && jokers.length === 2 && (small === 2 || big === 2)) {
    push("pair", small === 2 ? 16 : 17);
  }
  if (n3 === 5) {
    if (jokers.length > 0) {
      if (jokers.length === 2 && (small === 2 || big === 2) && plainRanks.length <= 1) {
        const rank = plainRanks[0] ?? level;
        push("fullhouse", gdRankValue(rank, level));
      }
    } else {
      const cnt = /* @__PURE__ */ new Map();
      for (const c of plain) cnt.set(c.rank, (cnt.get(c.rank) ?? 0) + 1);
      const ranks = [...cnt.keys()];
      const tried = /* @__PURE__ */ new Set();
      if (ranks.length === 2) {
        for (const [t, p] of [
          [ranks[0], ranks[1]],
          [ranks[1], ranks[0]]
        ]) {
          const ct = cnt.get(t);
          const cp = cnt.get(p);
          if (ct <= 3 && cp <= 2 && 3 - ct + (2 - cp) === w) {
            const v = gdRankValue(t, level);
            if (!tried.has(v)) {
              tried.add(v);
              push("fullhouse", v);
            }
          }
        }
      } else if (ranks.length === 1 && w === 2 && cnt.get(ranks[0]) === 3 && ranks[0] !== level) {
        push("fullhouse", gdRankValue(ranks[0], level));
      }
    }
  }
  if (jokers.length === 0) {
    if (n3 === 5) {
      const suits = new Set(plain.map((c) => c.suit));
      for (let top = 14; top >= 5; top--) {
        if (fitsChain(plain, w, top, 5, 1)) {
          push("straight", top);
          if (suits.size <= 1) push("straightflush", top);
          break;
        }
      }
    }
    if (n3 === 6) {
      for (let top = 14; top >= 3; top--) {
        if (fitsChain(plain, w, top, 3, 2)) {
          push("tube", top);
          break;
        }
      }
      for (let top = 14; top >= 2; top--) {
        if (fitsChain(plain, w, top, 2, 3)) {
          push("plate", top);
          break;
        }
      }
    }
  }
  return out;
}
var LEAD_ORDER = [
  "jokerbomb",
  "bomb",
  "straightflush",
  "plate",
  "tube",
  "straight",
  "fullhouse",
  "trio",
  "pair",
  "single"
];
function strongest(patterns) {
  return [...patterns].sort(
    (a, b) => bombPower(b) - bombPower(a) || LEAD_ORDER.indexOf(a.kind) - LEAD_ORDER.indexOf(b.kind) || b.main - a.main
  )[0];
}
function resolveGd(cards, level, target) {
  const pats = classify(cards, level);
  if (pats.length === 0) return null;
  if (!target) return strongest(pats);
  const ok = pats.filter((p) => gdBeats(p, target));
  return ok.length ? strongest(ok) : null;
}

// ../../packages/engine/src/games/guandan/moves.ts
function indexHand(hand, level) {
  const idx = { wilds: [], byRank: /* @__PURE__ */ new Map(), small: [], big: [] };
  for (const c of hand) {
    if (isWild(c, level)) idx.wilds.push(c);
    else if (c.rank === SMALL_JOKER) idx.small.push(c);
    else if (c.rank === BIG_JOKER) idx.big.push(c);
    else {
      const list = idx.byRank.get(c.rank) ?? [];
      list.push(c);
      idx.byRank.set(c.rank, list);
    }
  }
  return idx;
}
function finalize(cards, level, target, wilds) {
  const pattern = resolveGd(cards, level, target);
  if (!pattern) return null;
  if (target && !gdBeats(pattern, target)) return null;
  return { cards, pattern, wilds };
}
function sameRank(idx, size, maxWilds) {
  const out = [];
  for (const [rank, list] of idx.byRank) {
    const nat = Math.min(list.length, size);
    const need = size - nat;
    if (need <= Math.min(maxWilds, idx.wilds.length)) {
      out.push({ rank, cards: [...list.slice(0, nat), ...idx.wilds.slice(0, need)], wilds: need });
    }
  }
  return out;
}
var CHAIN_SPEC = {
  straight: { len: 5, per: 1, minTop: 5 },
  straightflush: { len: 5, per: 1, minTop: 5 },
  tube: { len: 3, per: 2, minTop: 3 },
  plate: { len: 2, per: 3, minTop: 2 }
};
function chainCandidates(idx, kind, level, target) {
  const spec = CHAIN_SPEC[kind];
  const out = [];
  const suits = kind === "straightflush" ? ["S", "H", "C", "D"] : [null];
  for (const suit of suits) {
    for (let top = spec.minTop; top <= 14; top++) {
      const cards = [];
      let wildsUsed = 0;
      let ok = true;
      for (let r = top - spec.len + 1; r <= top; r++) {
        const natural = r === 1 ? 14 : r;
        const pool = (idx.byRank.get(natural) ?? []).filter((c) => !suit || c.suit === suit);
        const take = Math.min(pool.length, spec.per);
        cards.push(...pool.slice(0, take));
        wildsUsed += spec.per - take;
        if (wildsUsed > idx.wilds.length) {
          ok = false;
          break;
        }
      }
      if (!ok || wildsUsed === spec.len * spec.per) continue;
      cards.push(...idx.wilds.slice(0, wildsUsed));
      const cand = finalize(cards, level, target, wildsUsed);
      if (cand && (kind !== "straightflush" || cand.pattern.kind === "straightflush"))
        out.push(cand);
    }
  }
  return out;
}
function candidatesOfKind(hand, level, kind, target) {
  const idx = indexHand(hand, level);
  const out = [];
  const add = (cards, wilds) => {
    const c = finalize(cards, level, target, wilds);
    if (c && c.pattern.kind === kind) out.push(c);
  };
  switch (kind) {
    case "single": {
      for (const [, list] of idx.byRank) add([list[0]], 0);
      if (idx.small.length) add([idx.small[0]], 0);
      if (idx.big.length) add([idx.big[0]], 0);
      if (idx.wilds.length && !idx.byRank.has(level)) add([idx.wilds[0]], 1);
      break;
    }
    case "pair":
    case "trio": {
      const size = kind === "pair" ? 2 : 3;
      for (const s of sameRank(idx, size, 2)) add(s.cards, s.wilds);
      if (kind === "pair") {
        if (idx.small.length >= 2) add(idx.small.slice(0, 2), 0);
        if (idx.big.length >= 2) add(idx.big.slice(0, 2), 0);
        if (idx.wilds.length >= 2 && !idx.byRank.has(level)) add(idx.wilds.slice(0, 2), 2);
      }
      break;
    }
    case "bomb": {
      for (let size = 4; size <= 10; size++) {
        for (const s of sameRank(idx, size, 2)) {
          add(s.cards, s.wilds);
        }
      }
      break;
    }
    case "fullhouse": {
      const trios = sameRank(idx, 3, 2);
      for (const t of trios) {
        const left = idx.wilds.length - t.wilds;
        let best = null;
        for (const [rank, list] of idx.byRank) {
          if (rank === t.rank) continue;
          const nat = Math.min(list.length, 2);
          const need = 2 - nat;
          if (need > left) continue;
          const value2 = gdRankValue(rank, level) + need * 20 + (list.length >= 3 ? 8 : 0);
          if (!best || value2 < best.value) {
            best = {
              cards: [...list.slice(0, nat), ...idx.wilds.slice(t.wilds, t.wilds + need)],
              wilds: need,
              value: value2
            };
          }
        }
        for (const jokers of [idx.small, idx.big]) {
          if (jokers.length >= 2) {
            const value2 = gdRankValue(jokers[0].rank, level) + 10;
            if (!best || value2 < best.value) best = { cards: jokers.slice(0, 2), wilds: 0, value: value2 };
          }
        }
        if (best) add([...t.cards, ...best.cards], t.wilds + best.wilds);
      }
      break;
    }
    case "straight":
    case "straightflush":
    case "tube":
    case "plate":
      return chainCandidates(idx, kind, level, target);
    case "jokerbomb":
      if (idx.small.length === 2 && idx.big.length === 2) add([...idx.small, ...idx.big], 0);
      break;
  }
  return out;
}
var NON_BOMB = ["single", "pair", "trio", "fullhouse", "straight", "tube", "plate"];
var BOMBS = ["bomb", "straightflush", "jokerbomb"];
function gdCandidates(hand, level, target) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (list) => {
    for (const c of list) {
      const key2 = c.cards.map((x) => x.id).sort((a, b) => a - b).join(",");
      if (seen.has(key2)) continue;
      seen.add(key2);
      out.push(c);
    }
  };
  if (!target) {
    for (const k of [...NON_BOMB, ...BOMBS]) push(candidatesOfKind(hand, level, k, null));
    return out;
  }
  if (!isBombPattern(target)) push(candidatesOfKind(hand, level, target.kind, target));
  for (const k of BOMBS) push(candidatesOfKind(hand, level, k, target));
  return out;
}
function planHand(hand, level) {
  const idx = indexHand(hand, level);
  const groups = [];
  const by = /* @__PURE__ */ new Map();
  for (const [r, list] of idx.byRank) by.set(r, [...list]);
  const take = (rank, n3) => {
    const list = by.get(rank);
    const got = list.splice(0, n3);
    if (list.length === 0) by.delete(rank);
    return got;
  };
  const count = (rank) => by.get(rank === 1 ? 14 : rank)?.length ?? 0;
  if (idx.small.length === 2 && idx.big.length === 2) {
    groups.push({ kind: "jokerbomb", cards: [...idx.small, ...idx.big], main: 100 });
  } else {
    for (const j of [idx.small, idx.big]) {
      if (j.length === 2)
        groups.push({ kind: "pair", cards: j, main: gdRankValue(j[0].rank, level) });
      else if (j.length === 1)
        groups.push({ kind: "single", cards: j, main: gdRankValue(j[0].rank, level) });
    }
  }
  for (const [r, list] of [...by]) {
    if (list.length >= 4) {
      groups.push({ kind: "bomb", cards: take(r, list.length), main: gdRankValue(r, level) });
    }
  }
  for (let top = 14; top >= 2; top--) {
    const lo = top - 1;
    if (count(lo) === 3 && count(top) === 3) {
      const cards = [...take(lo === 1 ? 14 : lo, 3), ...take(top, 3)];
      groups.push({ kind: "plate", cards, main: top });
    }
  }
  for (let top = 14; top >= 3; top--) {
    if (count(top - 2) === 2 && count(top - 1) === 2 && count(top) === 2) {
      const cards = [top - 2, top - 1, top].flatMap((r) => take(r === 1 ? 14 : r, 2));
      groups.push({ kind: "tube", cards, main: top });
    }
  }
  for (let top = 5; top <= 14; top++) {
    const ranks = [0, 1, 2, 3, 4].map((i) => top - 4 + i);
    if (!ranks.every((r) => count(r) >= 1)) continue;
    const singles2 = ranks.filter((r) => count(r) === 1).length;
    if (singles2 >= 3) {
      const cards = ranks.flatMap((r) => take(r === 1 ? 14 : r, 1));
      groups.push({ kind: "straight", cards, main: top });
    }
  }
  const trios = [];
  const pairs = [];
  const singles = [];
  for (const [r, list] of [...by].sort(
    (a, b) => gdRankValue(a[0], level) - gdRankValue(b[0], level)
  )) {
    const v = gdRankValue(r, level);
    if (list.length === 3) trios.push({ kind: "trio", cards: [...list], main: v });
    else if (list.length === 2) pairs.push({ kind: "pair", cards: [...list], main: v });
    else singles.push({ kind: "single", cards: [...list], main: v });
  }
  for (const t of trios) {
    const i = pairs.findIndex((p) => p.main < 14);
    if (i >= 0) {
      const p = pairs.splice(i, 1)[0];
      t.cards.push(...p.cards);
      t.kind = "fullhouse";
    }
  }
  groups.push(...trios, ...pairs, ...singles);
  const bombs = groups.filter((g) => g.kind === "bomb" || g.kind === "jokerbomb").length;
  const control = groups.filter(
    (g) => g.kind !== "bomb" && g.kind !== "jokerbomb" && g.main >= 16
  ).length;
  const turns = groups.length - bombs * 0.6 - control * 0.4 - idx.wilds.length * 0.7;
  return { groups, wilds: idx.wilds, turns };
}

// ../../packages/engine/src/games/guandan/bot.ts
var ids = (cards) => cards.map((c) => c.id);
function without(hand, cards) {
  const s = new Set(cards.map((c) => c.id));
  return hand.filter((c) => !s.has(c.id));
}
function gdBot(view, seat, rng) {
  if (view.phase === "roundOver") return { type: "ready" };
  const hand = view.hand;
  const level = view.level;
  if (view.phase === "tribute") return { type: "return", card: chooseReturn(hand, level).id };
  const partner = (seat + 2) % 4;
  const opponents = [(seat + 1) % 4, (seat + 3) % 4].filter((s) => !view.finished.includes(s));
  const minOpp = opponents.length ? Math.min(...opponents.map((s) => view.handCounts[s])) : 99;
  const whole = resolveGd(hand, level, view.lastPlay?.pattern ?? null);
  if (whole) return { type: "play", cards: ids(hand) };
  if (!view.lastPlay) return lead2(hand, level, view, seat, minOpp, rng);
  const last = view.lastPlay;
  const candidates = gdCandidates(hand, level, last.pattern);
  if (candidates.length === 0) return { type: "pass" };
  if (last.seat === partner) return { type: "pass" };
  const base = planHand(hand, level).turns;
  const danger = Math.min(minOpp, view.handCounts[last.seat]);
  const threat = danger <= 2 ? 120 : danger <= 5 ? 20 : danger <= 9 ? 6 : 0;
  let best = { c: null, cost: base * 10 + threat };
  for (const c of candidates) {
    const rest = without(hand, c.cards);
    let cost = planHand(rest, level).turns * 10;
    cost += c.wilds * 6;
    if (isBombPattern(c.pattern)) {
      const big = c.pattern.kind === "jokerbomb" || c.pattern.size >= 6;
      cost += threat >= 20 ? big ? 8 : 3 : big ? 40 : 24;
    } else if (c.pattern.kind === "single" && c.pattern.main >= 16) {
      cost += 4;
    }
    cost += rng.next() * 2;
    if (cost < best.cost) best = { c, cost };
  }
  if (!best.c) return { type: "pass" };
  return { type: "play", cards: ids(best.c.cards) };
}
function lead2(hand, level, view, seat, minOpp, rng) {
  const plan = planHand(hand, level);
  const isBombGroup = (g) => g.kind === "bomb" || g.kind === "jokerbomb";
  let normal = plan.groups.filter((g) => !isBombGroup(g));
  const bombs = plan.groups.filter(isBombGroup);
  if (normal.length === 0) {
    if (bombs.length) return { type: "play", cards: ids(bombs[0].cards) };
    return { type: "play", cards: ids([plan.wilds[0]]) };
  }
  if (normal.length === 1 && plan.wilds.length) {
    const merged = [...normal[0].cards, ...plan.wilds];
    if (classify(merged, level).length) return { type: "play", cards: ids(merged) };
  }
  if (normal.length === 1 && bombs.length) return { type: "play", cards: ids(bombs[0].cards) };
  const partner = (seat + 2) % 4;
  const partnerCount = view.finished.includes(partner) ? 99 : view.handCounts[partner];
  if (partnerCount === 1 && minOpp > 1) {
    const singles = sortCards(
      hand.filter((c) => !isWild(c, level)),
      (c) => -gdValue(c, level)
    );
    if (singles.length) return { type: "play", cards: [singles[0].id] };
  }
  if (minOpp === 1) {
    const multi = normal.filter((g) => g.kind !== "single");
    if (multi.length) normal = multi;
    else return { type: "play", cards: ids([...normal].sort((a, b) => b.main - a.main)[0].cards) };
  } else if (minOpp === 2) {
    const nonPair = normal.filter((g) => g.kind !== "pair");
    if (nonPair.length) normal = nonPair;
  }
  if (normal.length === 2) {
    const sorted = [...normal].sort((a, b) => b.main - a.main);
    if (sorted[0].main >= 15) return { type: "play", cards: ids(sorted[0].cards) };
  }
  const score = (g) => g.main - Math.min(g.cards.length, 6) * 0.6 + rng.next() * 0.8;
  const chosen = [...normal].sort((a, b) => score(a) - score(b))[0];
  return { type: "play", cards: ids(chosen.cards) };
}
function chooseReturn(hand, level) {
  const small = hand.filter((c) => c.suit !== "J" && c.rank <= 10 && !isWild(c, level));
  const pool = small.length ? small : hand.filter((c) => c.suit !== "J");
  const count = /* @__PURE__ */ new Map();
  for (const c of hand) count.set(c.rank, (count.get(c.rank) ?? 0) + 1);
  return [...pool].sort(
    (a, b) => Number(count.get(a.rank) > 1) - Number(count.get(b.rank) > 1) || gdValue(a, level) - gdValue(b, level)
  )[0];
}

// ../../packages/engine/src/games/guandan/ai.ts
var lvLabel = (lv) => ({ 11: "J", 12: "Q", 13: "K", 14: "A" })[lv] ?? String(lv);
function curate2(all, perKind = 3) {
  const byKind = /* @__PURE__ */ new Map();
  for (const c of all) {
    const key2 = `${c.pattern.kind}:${c.cards.length}`;
    const list = byKind.get(key2) ?? [];
    list.push(c);
    byKind.set(key2, list);
  }
  const out = [];
  for (const list of byKind.values()) {
    list.sort((a, b) => a.wilds - b.wilds || a.pattern.main - b.pattern.main);
    out.push(...list.slice(0, perKind));
  }
  return out;
}
function gdAiPrompt(view, seat, rng) {
  if (view.phase !== "playing" || view.turn !== seat) return null;
  const rec = gdBot(view, seat, rng);
  const level = view.level;
  const label = (cards) => cards.map((c) => isWild(c, level) ? `${cardLabel(c)}(\u914D)` : cardLabel(c)).join(" ");
  const partner = (seat + 2) % 4;
  const lines = [
    `\u9636\u6BB5\uFF1A\u51FA\u724C\u3002\u672C\u5C40\u6253 ${lvLabel(level)}\uFF08\u7EA2\u6843 ${lvLabel(level)} \u662F\u53EF\u4EE5\u5F53\u4EFB\u610F\u724C\u7684\u300C\u914D\u300D\uFF09\u3002\u4F60\u548C${seatName(seat, partner, 4)}\u662F\u4E00\u961F\u3002`,
    `\u4F60\u7684\u624B\u724C\uFF08${view.hand.length} \u5F20\uFF09\uFF1A${label(view.hand)}`
  ];
  for (const d of [1, 2, 3]) {
    const s = (seat + d) % 4;
    const done = view.finished.indexOf(s);
    lines.push(
      `${seatName(seat, s, 4)}${s === partner ? "\uFF08\u961F\u53CB\uFF09" : "\uFF08\u5BF9\u624B\uFF09"}\uFF1A${done >= 0 ? `\u5DF2\u51FA\u5B8C\uFF08\u7B2C ${done + 1} \u540D\uFF09` : `\u5269 ${view.handCounts[s]} \u5F20`}`
    );
  }
  const leading = !view.lastPlay;
  if (!leading && view.lastPlay) {
    const lp = view.lastPlay;
    lines.push(
      `\u5F53\u524D\u8981\u538B\u7684\u724C\uFF1A${seatName(seat, lp.seat, 4)}${lp.seat === partner ? "\uFF08\u961F\u53CB\uFF09" : "\uFF08\u5BF9\u624B\uFF09"}\u51FA\u7684 ${GD_KIND_NAME[lp.pattern.kind]} ${label(lp.cards)}`
    );
  } else {
    lines.push("\u73B0\u5728\u8F6E\u5230\u4F60\u81EA\u7531\u51FA\u724C\uFF08\u9886\u51FA\uFF09\u3002");
  }
  const all = gdCandidates(view.hand, level, leading ? null : view.lastPlay.pattern);
  const picked = leading ? curate2(all) : all;
  const options = picked.map((c) => ({
    label: `\u51FA ${GD_KIND_NAME[c.pattern.kind]}\uFF1A${label(c.cards)}`,
    action: { type: "play", cards: c.cards.map((x) => x.id).sort((a, b) => a - b) }
  }));
  if (!leading) options.unshift({ label: "\u4E0D\u51FA", action: { type: "pass" } });
  const norm = (a) => a.type === "play" ? { type: "play", cards: [...a.cards].sort((x, y) => x - y) } : a;
  return { situation: lines.join("\n"), options: withRecommended(norm(rec), options) };
}

// ../../packages/engine/src/games/guandan/index.ts
var N2 = 4;
var teamOf = (s) => s % 2;
var partnerOf = (s) => (s + 2) % N2;
function sortHand2(cards, level) {
  return sortCards(cards, (c) => isWild(c, level) ? 15.5 : gdValue(c, level));
}
function nextActive(state, seat) {
  for (let i = 1; i <= N2; i++) {
    const s = (seat + i) % N2;
    if (!state.finished.includes(s)) return s;
  }
  return seat;
}
function tributeCard(hand, level) {
  const candidates = hand.filter((c) => !isWild(c, level));
  return sortCards(candidates.length ? candidates : hand, (c) => gdValue(c, level))[0];
}
function canReturn(card) {
  return card.suit !== "J" && card.rank <= 10;
}
function startRound(state) {
  const rng = new Rng(state.rng);
  const deck = rng.shuffle(createDeck(2, true));
  state.level = state.levels[state.levelTeam];
  state.hands = [0, 1, 2, 3].map((i) => deck.slice(i * 27, i * 27 + 27));
  state.lastPlay = null;
  state.passes = 0;
  state.lastMoves = [null, null, null, null];
  state.ready = [false, false, false, false];
  state.result = null;
  state.tribute = null;
  state.jiefeng = null;
  const prev = state.history[state.history.length - 1];
  state.finished = [];
  if (!prev || !state.options.tribute) {
    state.turn = prev ? prev.order[0] : rng.int(N2);
    state.phase = "playing";
  } else {
    const order2 = prev.order;
    const doubleDown = teamOf(order2[0]) === teamOf(order2[1]);
    const payers = doubleDown ? [order2[2], order2[3]] : [order2[3]];
    const bigJokers = payers.reduce(
      (n3, s) => n3 + state.hands[s].filter((c) => c.rank === BIG_JOKER).length,
      0
    );
    if (bigJokers >= 2) {
      state.tribute = { anti: true, pays: [], returns: [] };
      state.turn = order2[0];
      state.phase = "playing";
    } else {
      const pays = [];
      if (doubleDown) {
        const cards = payers.map((s) => tributeCard(state.hands[s], state.level));
        const v = cards.map((c) => gdValue(c, state.level));
        const firstPayer = v[0] !== v[1] ? v[0] > v[1] ? 0 : 1 : payers[0] === (order2[0] + 1) % N2 ? 0 : 1;
        pays.push({ from: payers[firstPayer], to: order2[0], card: cards[firstPayer] });
        pays.push({ from: payers[1 - firstPayer], to: order2[1], card: cards[1 - firstPayer] });
      } else {
        pays.push({
          from: payers[0],
          to: order2[0],
          card: tributeCard(state.hands[payers[0]], state.level)
        });
      }
      for (const p of pays) {
        state.hands[p.from] = removeCards(state.hands[p.from], [p.card.id]);
        state.hands[p.to] = [...state.hands[p.to], p.card];
      }
      state.tribute = {
        anti: false,
        pays,
        returns: pays.map((p) => ({ from: p.to, to: p.from, card: null }))
      };
      state.turn = pays[0].from;
      state.phase = "tribute";
    }
  }
  state.hands = state.hands.map((h) => sortHand2(h, state.level));
  state.rng = rng.state;
}
function finishRound2(state) {
  const order2 = [...state.finished];
  for (let s = 0; s < N2; s++) if (!order2.includes(s)) order2.push(s);
  const winTeam = teamOf(order2[0]);
  const partnerPos = order2.indexOf(partnerOf(order2[0]));
  const up = partnerPos === 1 ? 3 : partnerPos === 2 ? 2 : 1;
  const before = [...state.levels];
  const matchWon = state.levelTeam === winTeam && state.levels[winTeam] === 14 && state.level === 14 && up >= 2;
  if (!matchWon) state.levels[winTeam] = Math.min(14, state.levels[winTeam] + up);
  const result = {
    round: state.round,
    level: state.level,
    order: order2,
    winTeam,
    up: matchWon ? 0 : up,
    levelsBefore: before,
    levelsAfter: [...state.levels],
    matchWon
  };
  state.levelTeam = winTeam;
  state.result = result;
  state.history.push(result);
  state.finished = order2;
  state.ready = [false, false, false, false];
  if (matchWon) {
    state.winnerTeam = winTeam;
    state.phase = "matchOver";
  } else {
    state.phase = "roundOver";
  }
}
var guandan = {
  meta: {
    id: "guandan",
    category: "poker",
    name: "\u63BC\u86CB",
    nameEn: "Guandan",
    tagline: "\u4E24\u526F\u724C\u56DB\u4EBA\u7EC4\u961F\uFF0C\u6253\u8FC7 A \u8005\u80DC",
    minPlayers: 4,
    maxPlayers: 4,
    defaultPlayers: 4,
    botDelayMs: [700, 1300],
    rules: [
      "\u4E24\u526F\u724C\u5171 108 \u5F20\uFF0C\u56DB\u4EBA\u6BCF\u4EBA 27 \u5F20\uFF0C\u5BF9\u5BB6\u4E3A\u961F\u53CB\uFF08\u4F60\u4E0E\u4E0A\u65B9\u73A9\u5BB6\u4E00\u961F\uFF09\u3002",
      '\u4ECE 2 \u5F00\u59CB\u6253\uFF0C\u672C\u5C40"\u7EA7\u724C"\u5927\u4E8E A\u3001\u5C0F\u4E8E\u738B\uFF1B\u7EA2\u6843\u7EA7\u724C\u662F\u4E07\u80FD\u724C\uFF08\u9022\u4EBA\u914D\uFF09\uFF0C\u53EF\u66FF\u4EE3\u9664\u738B\u4EE5\u5916\u7684\u4EFB\u610F\u724C\u3002',
      "\u724C\u578B\uFF1A\u5355\u5F20\u3001\u5BF9\u5B50\u3001\u4E09\u540C\u5F20\u3001\u4E09\u5E26\u4E8C\u3001\u987A\u5B50\uFF085 \u5F20\uFF09\u3001\u4E09\u8FDE\u5BF9\u3001\u94A2\u677F\uFF08\u4E24\u4E2A\u8FDE\u7EED\u4E09\u5F20\uFF09\u3002",
      "\u70B8\u5F39\uFF1A4~10 \u5F20\u540C\u70B9\u6570\uFF0C\u5F20\u6570\u8D8A\u591A\u8D8A\u5927\uFF1B\u540C\u82B1\u987A\u4ECB\u4E8E 5 \u70B8\u4E0E 6 \u70B8\u4E4B\u95F4\uFF1B\u56DB\u738B\uFF08\u5929\u738B\u70B8\uFF09\u6700\u5927\u3002",
      "\u5148\u51FA\u5B8C\u7684\u4E3A\u5934\u6E38\u3002\u961F\u53CB\u4E8C\u6E38\u5347 3 \u7EA7\u3001\u4E09\u6E38\u5347 2 \u7EA7\u3001\u672B\u6E38\u5347 1 \u7EA7\u3002\u67D0\u961F\u5728\u81EA\u5DF1\u6253 A \u65F6\u53D6\u80DC\uFF08\u961F\u53CB\u975E\u672B\u6E38\uFF09\u5373\u8D62\u5F97\u6574\u573A\u3002",
      "\u63A5\u98CE\uFF1A\u51FA\u5B8C\u724C\u7684\u73A9\u5BB6\u6700\u540E\u4E00\u624B\u65E0\u4EBA\u80FD\u63A5\u65F6\uFF0C\u7531\u5176\u961F\u53CB\u83B7\u5F97\u51FA\u724C\u6743\u3002",
      "\u8FDB\u8D21\uFF1A\u4E0B\u4E00\u5C40\u672B\u6E38\u5411\u5934\u6E38\u8FDB\u8D21\u6700\u5927\u7684\u724C\uFF08\u53CC\u4E0B\u5219\u4E24\u4EBA\u90FD\u8FDB\u8D21\uFF09\uFF0C\u6536\u8D21\u8005\u8FD8\u4E00\u5F20 10 \u4EE5\u4E0B\u7684\u724C\uFF1B\u8FDB\u8D21\u65B9\u5408\u8BA1\u6301\u6709\u4E24\u5F20\u5927\u738B\u53EF\u6297\u8D21\u3002"
    ]
  },
  defaultOptions: { startLevel: 2, tribute: true },
  optionFields: [
    {
      key: "startLevel",
      label: "\u8D77\u59CB\u7EA7\u724C",
      hint: "\u4ECE\u66F4\u9AD8\u7684\u7EA7\u6570\u5F00\u59CB\uFF0C\u5BF9\u5C40\u66F4\u5FEB\u7ED3\u675F",
      type: "select",
      choices: [
        { value: 2, label: "\u4ECE 2 \u6253\u8D77" },
        { value: 8, label: "\u4ECE 8 \u6253\u8D77" },
        { value: 12, label: "\u4ECE Q \u6253\u8D77" }
      ]
    },
    { key: "tribute", label: "\u8FDB\u8D21\u8FD8\u8D21", type: "toggle" }
  ],
  setup({ options, seed }) {
    const start = Math.min(14, Math.max(2, options.startLevel || 2));
    const state = {
      options: { ...options, startLevel: start },
      rng: seed >>> 0,
      round: 1,
      phase: "playing",
      levels: [start, start],
      levelTeam: 0,
      level: start,
      hands: [],
      turn: 0,
      lastPlay: null,
      passes: 0,
      lastMoves: [],
      finished: [],
      tribute: null,
      ready: [false, false, false, false],
      result: null,
      history: [],
      winnerTeam: null,
      jiefeng: null
    };
    startRound(state);
    return state;
  },
  activeSeats(state) {
    switch (state.phase) {
      case "tribute":
        return state.tribute.returns.filter((r) => !r.card).map((r) => r.from);
      case "playing":
        return [state.turn];
      case "roundOver":
        return [0, 1, 2, 3].filter((s) => !state.ready[s]);
      default:
        return [];
    }
  },
  validate(state, seat, action) {
    switch (action.type) {
      case "return": {
        if (state.phase !== "tribute") return "\u73B0\u5728\u4E0D\u662F\u8FD8\u8D21\u9636\u6BB5";
        const r = state.tribute.returns.find((x) => x.from === seat && !x.card);
        if (!r) return "\u4F60\u4E0D\u9700\u8981\u8FD8\u8D21";
        const card = state.hands[seat].find((c) => c.id === action.card);
        if (!card) return "\u8BF7\u9009\u62E9\u4E00\u5F20\u724C";
        const hasSmall = state.hands[seat].some(canReturn);
        if (hasSmall && !canReturn(card)) return "\u8FD8\u8D21\u987B\u662F 10 \u6216\u4EE5\u4E0B\u7684\u724C";
        if (card.suit === "J") return "\u4E0D\u80FD\u8FD8\u738B";
        return null;
      }
      case "play": {
        if (state.phase !== "playing") return "\u73B0\u5728\u4E0D\u80FD\u51FA\u724C";
        const cards = pickCards(state.hands[seat], action.cards);
        if (!cards || cards.length === 0) return "\u8BF7\u9009\u62E9\u8981\u51FA\u7684\u724C";
        const target = state.lastPlay ? state.lastPlay.pattern : null;
        const pattern = resolveGd(cards, state.level, target);
        if (!pattern) return target ? "\u51FA\u7684\u724C\u6CA1\u6709\u5927\u8FC7\u4E0A\u5BB6" : "\u4E0D\u662F\u6709\u6548\u7684\u724C\u578B";
        return null;
      }
      case "pass":
        if (state.phase !== "playing") return "\u73B0\u5728\u4E0D\u80FD\u64CD\u4F5C";
        if (!state.lastPlay) return "\u4F60\u9700\u8981\u51FA\u724C";
        return null;
      case "ready":
        if (state.phase !== "roundOver") return "\u672C\u5C40\u5C1A\u672A\u7ED3\u675F";
        return null;
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    switch (action.type) {
      case "return": {
        const r = state.tribute.returns.find((x) => x.from === seat && !x.card);
        const card = state.hands[seat].find((c) => c.id === action.card);
        r.card = card;
        state.hands[seat] = removeCards(state.hands[seat], [card.id]);
        state.hands[r.to] = sortHand2([...state.hands[r.to], card], state.level);
        if (state.tribute.returns.every((x) => x.card)) state.phase = "playing";
        break;
      }
      case "play": {
        const cards = pickCards(state.hands[seat], action.cards);
        const pattern = resolveGd(cards, state.level, state.lastPlay?.pattern ?? null);
        if (!state.lastPlay) state.lastMoves = [null, null, null, null];
        const sorted = sortHand2(cards, state.level);
        state.hands[seat] = removeCards(state.hands[seat], action.cards);
        state.lastPlay = { seat, cards: sorted, pattern };
        state.lastMoves[seat] = { type: "play", cards: sorted, kind: pattern.kind };
        state.passes = 0;
        state.jiefeng = null;
        if (state.hands[seat].length === 0) {
          state.finished.push(seat);
          const f = state.finished;
          if (f.length === 2 && teamOf(f[0]) === teamOf(f[1]) || f.length === 3) {
            finishRound2(state);
            break;
          }
        }
        state.turn = nextActive(state, seat);
        break;
      }
      case "pass": {
        state.lastMoves[seat] = { type: "pass" };
        state.passes++;
        const last = state.lastPlay;
        const activeCount = N2 - state.finished.length;
        const lastActive = !state.finished.includes(last.seat);
        const needed = lastActive ? activeCount - 1 : activeCount;
        if (state.passes >= needed) {
          let leader = last.seat;
          if (!lastActive) {
            leader = partnerOf(last.seat);
            if (state.finished.includes(leader)) leader = nextActive(state, last.seat);
            state.jiefeng = leader;
          }
          state.turn = leader;
          state.lastPlay = null;
          state.passes = 0;
        } else {
          state.turn = nextActive(state, seat);
        }
        break;
      }
      case "ready": {
        state.ready[seat] = true;
        if (state.ready.every(Boolean)) {
          state.round++;
          startRound(state);
        }
        break;
      }
    }
    return state;
  },
  view(state, seat) {
    const over = state.phase === "roundOver" || state.phase === "matchOver";
    return {
      seat,
      phase: state.phase,
      round: state.round,
      options: state.options,
      level: state.level,
      levels: state.levels,
      levelTeam: state.levelTeam,
      hand: seat === null ? [] : state.hands[seat],
      handCounts: state.hands.map((h) => h.length),
      turn: state.phase === "playing" ? state.turn : null,
      lastPlay: state.lastPlay,
      lastMoves: state.lastMoves,
      finished: state.finished,
      tribute: state.tribute,
      ready: state.ready,
      result: state.result,
      revealed: over ? state.hands : null,
      history: state.history,
      winnerTeam: state.winnerTeam,
      jiefeng: state.jiefeng
    };
  },
  isOver(state) {
    return state.phase === "matchOver";
  },
  bot: gdBot,
  aiPrompt: gdAiPrompt
};

// ../../packages/engine/src/games/hexisle/geometry.ts
var HEX_AXIAL = (() => {
  const out = [];
  for (let r = -2; r <= 2; r++)
    for (let q = -2; q <= 2; q++) if (Math.abs(q + r) <= 2) out.push({ q, r });
  return out;
})();
var SQ3 = Math.sqrt(3);
var HEX_CENTER = HEX_AXIAL.map(({ q, r }) => ({
  x: SQ3 * (q + r / 2),
  y: 1.5 * r
}));
var CORNER_ANGLES = [-30, 30, 90, 150, 210, 270].map((d) => d * Math.PI / 180);
var key = (p) => `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)}`;
var built = (() => {
  const vertices = [];
  const index = /* @__PURE__ */ new Map();
  const hexVerts = HEX_CENTER.map(
    (c) => CORNER_ANGLES.map((a) => {
      const p = { x: c.x + Math.cos(a), y: c.y + Math.sin(a) };
      const k = key(p);
      let i = index.get(k);
      if (i === void 0) {
        i = vertices.length;
        index.set(k, i);
        vertices.push({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 });
      }
      return i;
    })
  );
  const edges = [];
  const edgeIndex = /* @__PURE__ */ new Map();
  const hexEdges = hexVerts.map(
    (vs) => vs.map((a, i) => {
      const b = vs[(i + 1) % 6];
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      let e = edgeIndex.get(k);
      if (e === void 0) {
        e = edges.length;
        edgeIndex.set(k, e);
        edges.push(a < b ? [a, b] : [b, a]);
      }
      return e;
    })
  );
  return { vertices, hexVerts, edges, hexEdges };
})();
var VERTICES = built.vertices;
var EDGES = built.edges;
var HEX_VERTS = built.hexVerts;
var HEX_EDGES = built.hexEdges;
var VERT_HEXES = VERTICES.map(
  (_, v) => HEX_VERTS.map((vs, h) => vs.includes(v) ? h : -1).filter((h) => h >= 0)
);
var VERT_EDGES = VERTICES.map(
  (_, v) => EDGES.map(([a, b], e) => a === v || b === v ? e : -1).filter((e) => e >= 0)
);
var VERT_NEIGHBORS = VERTICES.map(
  (_, v) => VERT_EDGES[v].map((e) => EDGES[e][0] === v ? EDGES[e][1] : EDGES[e][0])
);
var HEX_NEIGHBORS = HEX_EDGES.map(
  (es, h) => HEX_EDGES.map((other, j) => j !== h && other.some((e) => es.includes(e)) ? j : -1).filter(
    (j) => j >= 0
  )
);
var COAST_EDGES = (() => {
  const count = /* @__PURE__ */ new Map();
  for (const es of HEX_EDGES) for (const e of es) count.set(e, (count.get(e) ?? 0) + 1);
  const coast = [...count].filter(([, c]) => c === 1).map(([e]) => e);
  const angle = (e) => {
    const [a, b] = EDGES[e];
    const mx = (VERTICES[a].x + VERTICES[b].x) / 2;
    const my = (VERTICES[a].y + VERTICES[b].y) / 2;
    return Math.atan2(my, mx);
  };
  return coast.sort((a, b) => angle(a) - angle(b));
})();
var PORT_EDGES = [0, 3, 6, 10, 13, 16, 20, 23, 26].map(
  (i) => COAST_EDGES[i]
);

// ../../packages/engine/src/games/hexisle/shared.ts
var RESOURCES = ["wood", "brick", "sheep", "wheat", "ore"];
var RES_NAME = {
  wood: "\u6728\u6750",
  brick: "\u7816\u5757",
  sheep: "\u7F8A\u6BDB",
  wheat: "\u5C0F\u9EA6",
  ore: "\u77FF\u77F3"
};
var TERRAIN_NAME = {
  wood: "\u68EE\u6797",
  brick: "\u4E18\u9675",
  sheep: "\u7267\u573A",
  wheat: "\u9EA6\u7530",
  ore: "\u5C71\u8109",
  desert: "\u6C99\u6F20"
};
var emptyRes = () => ({ wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 });
var resTotal = (m) => RESOURCES.reduce((a, r) => a + m[r], 0);
var COST = {
  road: { wood: 1, brick: 1 },
  settlement: { wood: 1, brick: 1, sheep: 1, wheat: 1 },
  city: { wheat: 2, ore: 3 },
  dev: { sheep: 1, wheat: 1, ore: 1 }
};
var PIECES = { road: 15, settlement: 5, city: 4 };
var BANK_SIZE = 19;
var MAX_HAND_SAFE = 7;
var DEV_DECK = {
  knight: 14,
  vp: 5,
  road: 2,
  plenty: 2,
  monopoly: 2
};
var DEV_NAME = {
  knight: "\u9A91\u58EB",
  vp: "\u5206\u6570\u5361",
  road: "\u9053\u8DEF\u5EFA\u8BBE",
  plenty: "\u4E30\u6536\u4E4B\u5E74",
  monopoly: "\u5784\u65AD"
};
var PIPS = {
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  8: 5,
  9: 4,
  10: 3,
  11: 2,
  12: 1
};
var MAX_OFFERS = 3;

// ../../packages/engine/src/games/hexisle/rules.ts
var TERRAINS = [
  ...Array(4).fill("wood"),
  ...Array(4).fill("sheep"),
  ...Array(4).fill("wheat"),
  ...Array(3).fill("brick"),
  ...Array(3).fill("ore"),
  "desert"
];
var NUMBERS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
var PORT_KINDS = [
  "any",
  "any",
  "any",
  "any",
  "wood",
  "brick",
  "sheep",
  "wheat",
  "ore"
];
function makeBoard(rng) {
  const terrains = rng.shuffle([...TERRAINS]);
  let hexes = [];
  for (let tries = 0; tries < 500; tries++) {
    const nums = rng.shuffle([...NUMBERS]);
    let i = 0;
    hexes = terrains.map((t) => ({ terrain: t, num: t === "desert" ? null : nums[i++] }));
    const hot = (h) => hexes[h].num === 6 || hexes[h].num === 8;
    const ok = hexes.every((_, h) => !hot(h) || HEX_NEIGHBORS[h].every((j) => !hot(j)));
    if (ok) break;
  }
  const kinds = rng.shuffle([...PORT_KINDS]);
  const ports = PORT_EDGES.map((edge, i) => ({ edge, kind: kinds[i] }));
  return { hexes, ports, robber: hexes.findIndex((h) => h.terrain === "desert") };
}
var canPay = (hand, cost) => RESOURCES.every((r) => hand[r] >= (cost[r] ?? 0));
function pay(hand, bank, cost) {
  for (const r of RESOURCES) {
    const n3 = cost[r] ?? 0;
    hand[r] -= n3;
    bank[r] += n3;
  }
}
function isResMap(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const m = x;
  return RESOURCES.every(
    (r) => Number.isInteger(m[r]) && m[r] >= 0 && m[r] <= 19
  );
}
var vertexFree = (st, v) => !st.buildings[v] && VERT_NEIGHBORS[v].every((n3) => !st.buildings[n3]);
var touchesOwnRoad = (st, v, seat) => VERT_EDGES[v].some((e) => st.roads[e] === seat);
function roadOk(st, e, seat) {
  if (st.roads[e] !== null) return false;
  return EDGES[e].some((v) => {
    const b = st.buildings[v];
    if (b) return b.owner === seat;
    return VERT_EDGES[v].some((x) => x !== e && st.roads[x] === seat);
  });
}
function settlementSpots(st, seat, setup) {
  return VERTICES.map((_, v) => v).filter(
    (v) => vertexFree(st, v) && (setup || touchesOwnRoad(st, v, seat))
  );
}
function roadSpots(st, seat) {
  if (st.phase === "setup") {
    const v = st.setupVertex;
    return v === null ? [] : VERT_EDGES[v].filter((e) => st.roads[e] === null);
  }
  return EDGES.map((_, e) => e).filter((e) => roadOk(st, e, seat));
}
function citySpots(st, seat) {
  return st.buildings.map((b, v) => b && b.owner === seat && !b.city ? v : -1).filter((v) => v >= 0);
}
function canAfford(st, seat, what) {
  const p = st.players[seat];
  if (what === "road" && p.roads >= PIECES.road) return false;
  if (what === "settlement" && p.settlements >= PIECES.settlement) return false;
  if (what === "city" && p.cities >= PIECES.city) return false;
  if (what === "dev" && st.devDeck.length === 0) return false;
  return canPay(p.hand, COST[what]);
}
function longestRoadOf(st, seat) {
  const mine = EDGES.map((_, e) => e).filter((e) => st.roads[e] === seat);
  if (!mine.length) return 0;
  let best = 0;
  const used = /* @__PURE__ */ new Set();
  const blocked = (v) => {
    const b = st.buildings[v];
    return !!b && b.owner !== seat;
  };
  const walk = (v, len) => {
    best = Math.max(best, len);
    if (blocked(v)) return;
    for (const e of VERT_EDGES[v]) {
      if (st.roads[e] !== seat || used.has(e)) continue;
      used.add(e);
      const [a, b] = EDGES[e];
      walk(a === v ? b : a, len + 1);
      used.delete(e);
    }
  };
  for (const e of mine) {
    for (const start of EDGES[e]) {
      used.clear();
      used.add(e);
      const [a, b] = EDGES[e];
      walk(a === start ? b : a, 1);
    }
  }
  return best;
}
function publicVp(st, seat) {
  const p = st.players[seat];
  return p.settlements + p.cities * 2 + (st.longestRoad === seat ? 2 : 0) + (st.largestArmy === seat ? 2 : 0);
}
function totalVp(st, seat) {
  return publicVp(st, seat) + st.players[seat].devs.filter((d) => d.kind === "vp").length;
}
function tradeRates(st, seat) {
  const rates = { wood: 4, brick: 4, sheep: 4, wheat: 4, ore: 4 };
  for (const port2 of st.ports) {
    const owned = EDGES[port2.edge].some((v) => st.buildings[v]?.owner === seat);
    if (!owned) continue;
    if (port2.kind === "any") for (const r of RESOURCES) rates[r] = Math.min(rates[r], 3);
    else rates[port2.kind] = 2;
  }
  return rates;
}
function robberVictims(st, hex, seat) {
  const out = /* @__PURE__ */ new Set();
  for (const v of HEX_VERTS[hex]) {
    const b = st.buildings[v];
    if (b && b.owner !== seat && RESOURCES.some((r) => st.players[b.owner].hand[r] > 0))
      out.add(b.owner);
  }
  return [...out];
}
function production(st, roll3) {
  const want = st.players.map(() => emptyRes());
  st.hexes.forEach((h, i) => {
    if (h.num !== roll3 || i === st.robber || h.terrain === "desert") return;
    for (const v of HEX_VERTS[i]) {
      const b = st.buildings[v];
      if (b) want[b.owner][h.terrain] += b.city ? 2 : 1;
    }
  });
  const blocked = [];
  for (const r of RESOURCES) {
    const total2 = want.reduce((a, m) => a + m[r], 0);
    if (total2 <= st.bank[r]) continue;
    const takers = want.filter((m) => m[r] > 0);
    if (takers.length === 1) takers[0][r] = st.bank[r];
    else {
      for (const m of want) m[r] = 0;
      blocked.push(r);
    }
  }
  return { gains: want, blocked };
}
function startingGains(st, v) {
  const m = emptyRes();
  for (const h of VERT_HEXES[v]) {
    const t = st.hexes[h].terrain;
    if (t !== "desert") m[t]++;
  }
  return m;
}
function randomCard(hand, rng) {
  const pool = RESOURCES.flatMap((r) => Array(hand[r]).fill(r));
  return pool.length ? rng.pick(pool) : null;
}

// ../../packages/engine/src/games/hexisle/bot.ts
var WEIGHT = { wood: 1.1, brick: 1.1, sheep: 0.85, wheat: 1.05, ore: 1 };
function production2(view, seat) {
  const m = emptyRes();
  view.buildings.forEach((b, v) => {
    if (!b || b.owner !== seat) return;
    for (const h of VERT_HEXES[v]) {
      const hex = view.hexes[h];
      if (hex.terrain !== "desert" && hex.num) m[hex.terrain] += PIPS[hex.num] * (b.city ? 2 : 1);
    }
  });
  return m;
}
function vertexScore(view, v, seat) {
  const have = production2(view, seat);
  let s = 0;
  const kinds = /* @__PURE__ */ new Set();
  for (const h of VERT_HEXES[v]) {
    const hex = view.hexes[h];
    if (hex.terrain === "desert" || !hex.num) continue;
    s += PIPS[hex.num] * WEIGHT[hex.terrain];
    kinds.add(hex.terrain);
    if (have[hex.terrain] === 0) s += 2;
  }
  s += kinds.size * 0.8;
  for (const port2 of view.ports) {
    if (!EDGES[port2.edge].includes(v)) continue;
    if (port2.kind === "any") s += 1.2;
    else s += have[port2.kind] + (kinds.has(port2.kind) ? 4 : 0) >= 6 ? 2.5 : 0.6;
  }
  return s;
}
var deficit = (hand, cost) => RESOURCES.reduce((a, r) => a + Math.max(0, (cost[r] ?? 0) - hand[r]), 0);
function edgeProspect(view, e, from, seat) {
  const far = EDGES[e][0] === from ? EDGES[e][1] : EDGES[e][0];
  let best = vertexFree(view, far) ? vertexScore(view, far, seat) : 0;
  for (const w of VERT_NEIGHBORS[far]) {
    if (w === from) continue;
    if (vertexFree(view, w)) best = Math.max(best, vertexScore(view, w, seat) * 0.85);
  }
  return best;
}
function bestRoad(view, seat, rng) {
  const spots = roadSpots(view, seat);
  if (!spots.length) return null;
  let best = spots[0];
  let bestScore = -Infinity;
  for (const e of spots) {
    const [a, b] = EDGES[e];
    const from = view.buildings[a]?.owner === seat || VERT_EDGES[a].some((x) => x !== e && view.roads[x] === seat) ? a : b;
    const sc = edgeProspect(view, e, from, seat) + rng.next() * 0.5;
    if (sc > bestScore) {
      bestScore = sc;
      best = e;
    }
  }
  return best;
}
function bestOf(spots, score) {
  let best = null;
  let bestScore = -Infinity;
  for (const v of spots) {
    const s = score(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}
function goal(view, seat) {
  const me = view.players[seat];
  const hand = me.hand;
  const prod = production2(view, seat);
  const options = [];
  if (me.cities < PIECES.city && citySpots(view, seat).length)
    options.push({
      b: "city",
      score: 3 + (prod.ore + prod.wheat >= 6 ? 1 : 0) - deficit(hand, COST.city)
    });
  const spots = me.settlements < PIECES.settlement ? settlementSpots(view, seat, false) : [];
  if (spots.length) options.push({ b: "settlement", score: 3.6 - deficit(hand, COST.settlement) });
  else if (me.roads < PIECES.road && me.settlements < PIECES.settlement && roadSpots(view, seat).length)
    options.push({ b: "road", score: 3.2 - deficit(hand, COST.road) });
  if (view.devLeft > 0) options.push({ b: "dev", score: 1.6 - deficit(hand, COST.dev) });
  if (!options.length) return "dev";
  return options.sort((x, y) => y.score - x.score)[0].b;
}
function surplus(hand, cost) {
  const m = emptyRes();
  for (const r of RESOURCES) m[r] = Math.max(0, hand[r] - (cost[r] ?? 0));
  return m;
}
function friendlyOk(view, hex) {
  if (!view.options.friendly) return true;
  for (const v of HEX_VERTS[hex]) {
    const b = view.buildings[v];
    if (b && b.owner !== view.turn && view.players[b.owner].vp <= 2) return false;
  }
  return true;
}
function robberAction(view, seat, rng) {
  const leader = (s) => 1 + view.players[s].vp / 3;
  let best = -1;
  let bestScore = -Infinity;
  view.hexes.forEach((hex, h) => {
    if (h === view.robber) return;
    let sc = rng.next() * 0.2;
    const pips = hex.num ? PIPS[hex.num] : 0;
    for (const v of HEX_VERTS[h]) {
      const b = view.buildings[v];
      if (!b) continue;
      if (b.owner === seat) sc -= 8 + pips * 2;
      else
        sc += pips * (b.city ? 2 : 1) * leader(b.owner) + (view.players[b.owner].cards > 0 ? 1 : 0);
    }
    if (sc > bestScore && friendlyOk(view, h)) {
      bestScore = sc;
      best = h;
    }
  });
  if (best < 0) best = view.hexes.findIndex((_, h) => h !== view.robber);
  const victims = /* @__PURE__ */ new Set();
  for (const v of HEX_VERTS[best]) {
    const b = view.buildings[v];
    if (b && b.owner !== seat && view.players[b.owner].cards > 0) victims.add(b.owner);
  }
  const list = [...victims].sort(
    (a, b) => view.players[b].vp - view.players[a].vp || view.players[b].cards - view.players[a].cards
  );
  return list.length ? { type: "robber", hex: best, victim: list[0] } : { type: "robber", hex: best };
}
function discardAction2(view, seat) {
  const hand = { ...view.players[seat].hand };
  const keep = COST[goal(view, seat)];
  const out = emptyRes();
  for (let i = 0; i < view.discard[seat]; i++) {
    const r = [...RESOURCES].filter((x) => hand[x] > 0).sort(
      (a, b) => hand[b] - (keep[b] ?? 0) - (hand[a] - (keep[a] ?? 0)) || hand[b] - hand[a]
    )[0];
    hand[r]--;
    out[r]++;
  }
  return { type: "discard", cards: out };
}
function respondTrade(view, seat) {
  const t = view.trade;
  const hand = view.players[seat].hand;
  if (!canPay(hand, t.want)) return { type: "reject" };
  if (view.players[t.from].vp >= view.options.target - 2) return { type: "reject" };
  const cost = COST[goal(view, seat)];
  const after = { ...hand };
  for (const r of RESOURCES) after[r] += t.give[r] - t.want[r];
  const better = deficit(after, cost) < deficit(hand, cost);
  const fair = resTotal(t.give) >= resTotal(t.want);
  return better && fair ? { type: "accept" } : { type: "reject" };
}
function devAction(view, seat, beforeRoll) {
  if (view.devPlayed) return null;
  const me = view.players[seat];
  const ready = (k) => me.devs.some((d) => d.kind === k && d.bought < view.turnNo);
  const blocked = HEX_VERTS[view.robber].some((v) => view.buildings[v]?.owner === seat);
  if (ready("knight")) {
    const holder = view.largestArmy;
    const army = me.knights + 1 >= 3 && (holder === null || holder !== seat && me.knights + 1 > view.players[holder].knights);
    if (blocked || army) return { type: "dev", kind: "knight" };
  }
  if (beforeRoll) return null;
  const hand = me.hand;
  const cost = COST[goal(view, seat)];
  if (ready("plenty")) {
    const need = [];
    for (const r of RESOURCES) for (let i = hand[r]; i < (cost[r] ?? 0); i++) need.push(r);
    if (need.length >= 1 && need.length <= 2) {
      const res = [need[0], need[1] ?? need[0]];
      const m = emptyRes();
      for (const r of res) m[r]++;
      if (canPay(view.bank, m)) return { type: "dev", kind: "plenty", res };
    }
  }
  if (ready("monopoly")) {
    const others3 = view.players.reduce((a, p, s) => s === seat ? a : a + p.cards, 0);
    const want = RESOURCES.find((r) => (cost[r] ?? 0) > hand[r]);
    if (want && others3 >= 8) return { type: "dev", kind: "monopoly", res: [want] };
  }
  if (ready("road") && me.roads <= PIECES.road - 2 && settlementSpots(view, seat, false).length === 0)
    return { type: "dev", kind: "road" };
  return null;
}
function hiBot(view, seat, rng) {
  const me = view.players[seat];
  switch (view.phase) {
    case "setup": {
      if (view.setupVertex === null) {
        const spots = settlementSpots(view, seat, true);
        const v = bestOf(spots, (x) => vertexScore(view, x, seat) + rng.next() * 0.4);
        return { type: "settle", at: v };
      }
      const from = view.setupVertex;
      const e = bestOf(
        VERT_EDGES[from].filter((x) => view.roads[x] === null),
        (x) => edgeProspect(view, x, from, seat) + rng.next() * 0.3
      );
      return { type: "road", at: e };
    }
    case "discard":
      return discardAction2(view, seat);
    case "robber":
      return robberAction(view, seat, rng);
    case "roll":
      return devAction(view, seat, true) ?? { type: "roll" };
    case "roadBuilding": {
      const e = bestRoad(view, seat, rng);
      return e === null ? { type: "end" } : { type: "road", at: e };
    }
    case "main": {
      if (view.trade) return respondTrade(view, seat);
      const hand = me.hand;
      const dev = devAction(view, seat, false);
      if (dev) return dev;
      if (me.cities < PIECES.city && canPay(hand, COST.city)) {
        const v = bestOf(citySpots(view, seat), (x) => vertexScore(view, x, seat));
        if (v !== null) return { type: "city", at: v };
      }
      const spots = me.settlements < PIECES.settlement ? settlementSpots(view, seat, false) : [];
      if (spots.length && canPay(hand, COST.settlement)) {
        return { type: "settle", at: bestOf(spots, (x) => vertexScore(view, x, seat)) };
      }
      const g = goal(view, seat);
      const roadUseful = !spots.length || view.longestRoad !== seat && me.roadLength >= 4;
      if (me.roads < PIECES.road && canPay(hand, COST.road) && roadUseful && g !== "city") {
        const e = bestRoad(view, seat, rng);
        if (e !== null) return { type: "road", at: e };
      }
      if (view.devLeft > 0 && canPay(hand, COST.dev) && (g === "dev" || resTotal(hand) >= 7))
        return { type: "buy" };
      const cost = COST[g];
      const missing = RESOURCES.filter((r) => (cost[r] ?? 0) > hand[r]);
      if (missing.length) {
        const rates = tradeRates(view, seat);
        const extra = surplus(hand, cost);
        const give = RESOURCES.filter((r) => extra[r] >= rates[r]).sort(
          (a, b) => extra[b] - extra[a]
        )[0];
        if (give && view.bank[missing[0]] > 0) return { type: "bank", give, get: missing[0] };
        if (view.offersThisTurn < 1 && deficit(hand, cost) <= 2) {
          const spare = RESOURCES.filter((r) => extra[r] > 0).sort(
            (a, b) => extra[b] - extra[a]
          )[0];
          if (spare) {
            const give2 = emptyRes();
            const want2 = emptyRes();
            give2[spare] = 1;
            want2[missing[0]] = 1;
            return { type: "offer", give: give2, want: want2 };
          }
        }
      }
      if (resTotal(hand) > 7 && me.roads < PIECES.road && canPay(hand, COST.road)) {
        const e = bestRoad(view, seat, rng);
        if (e !== null && roadOk(view, e, seat)) return { type: "road", at: e };
      }
      return { type: "end" };
    }
    default:
      return { type: "end" };
  }
}

// ../../packages/engine/src/games/hexisle/ai.ts
var resText = (m) => m ? RESOURCES.filter((r) => m[r]).map((r) => `${RES_NAME[r]}\xD7${m[r]}`).join("\u3001") || "\uFF08\u65E0\uFF09" : "?";
function spotText(view, v) {
  return VERT_HEXES[v].map((h) => view.hexes[h]).map((h) => h.num ? `${TERRAIN_NAME[h.terrain]}${h.num}` : TERRAIN_NAME[h.terrain]).join("\u3001") || "\u6D77\u8FB9";
}
function hiAiPrompt(view, seat, rng) {
  if (view.phase === "discard" || view.phase === "over" || view.trade) return null;
  if (view.turn !== seat) return null;
  const me = view.players[seat];
  const lines = [
    `\u5361\u65E6\u5C9B\uFF08\u516D\u8FB9\u5F62\u62D3\u8352\uFF09\uFF1A\u7528\u8D44\u6E90\u4FEE\u8DEF\u3001\u5EFA\u6751\u5E84\uFF081 \u5206\uFF09\u3001\u5347\u7EA7\u57CE\u5E02\uFF082 \u5206\uFF09\u3001\u4E70\u53D1\u5C55\u5361\uFF1B\u6700\u957F\u9053\u8DEF\u4E0E\u6700\u5927\u519B\u961F\u5404 2 \u5206\uFF0C\u5148\u5230 ${view.options.target} \u5206\u83B7\u80DC\u3002\u6751\u5E84\u4E4B\u95F4\u81F3\u5C11\u9694\u4E24\u6BB5\u8DEF\u3002`,
    `\u4F60\uFF1A${me.vpTotal ?? me.vp} \u5206\uFF0C\u624B\u724C ${resText(me.hand)}\uFF0C\u53D1\u5C55\u5361 ${me.devs?.map((d) => DEV_NAME[d.kind]).join("\u3001") || "\u65E0"}\uFF0C\u9A91\u58EB ${me.knights}\uFF0C\u6700\u957F\u9053\u8DEF ${me.roadLength}\u3002`
  ];
  view.players.forEach((p, s) => {
    if (s !== seat)
      lines.push(
        `${s + 1} \u53F7\u73A9\u5BB6\uFF1A${p.vp} \u5206\uFF0C\u624B\u724C ${p.cards} \u5F20\uFF0C\u53D1\u5C55\u5361 ${p.devCount} \u5F20\uFF0C\u9A91\u58EB ${p.knights}\uFF0C\u6700\u957F\u9053\u8DEF ${p.roadLength}`
      );
  });
  const rates = tradeRates(view, seat);
  lines.push(`\u4F60\u7684\u5151\u6362\u6BD4\u4F8B\uFF1A${RESOURCES.map((r) => `${RES_NAME[r]} ${rates[r]}:1`).join("\uFF0C")}`);
  const options = [];
  const top = (spots, k) => [...spots].sort((a, b) => vertexScore(view, b, seat) - vertexScore(view, a, seat)).slice(0, k);
  switch (view.phase) {
    case "setup":
      if (view.setupVertex === null) {
        for (const v of top(settlementSpots(view, seat, true), 6))
          options.push({
            label: `\u628A\u6751\u5E84\u653E\u5728 ${spotText(view, v)} \u7684\u8DEF\u53E3`,
            action: { type: "settle", at: v }
          });
      } else {
        for (const e of roadSpots(view, seat)) {
          const far = EDGES[e][0] === view.setupVertex ? EDGES[e][1] : EDGES[e][0];
          options.push({
            label: `\u4FEE\u8DEF\u901A\u5F80 ${spotText(view, far)}`,
            action: { type: "road", at: e }
          });
        }
      }
      break;
    case "roll":
      options.push({ label: "\u63B7\u9AB0\u5B50", action: { type: "roll" } });
      if (!view.devPlayed && me.devs?.some((d) => d.kind === "knight" && d.bought < view.turnNo))
        options.push({ label: "\u5148\u6253\u51FA\u9A91\u58EB\uFF08\u79FB\u52A8\u5F3A\u76D7\uFF09", action: { type: "dev", kind: "knight" } });
      break;
    case "robber":
    case "roadBuilding":
      break;
    case "main": {
      const hand = me.hand;
      if (me.cities < PIECES.city && canPay(hand, COST.city))
        for (const v of top(citySpots(view, seat), 3))
          options.push({
            label: `\u628A ${spotText(view, v)} \u7684\u6751\u5E84\u5347\u7EA7\u4E3A\u57CE\u5E02`,
            action: { type: "city", at: v }
          });
      if (me.settlements < PIECES.settlement && canPay(hand, COST.settlement))
        for (const v of top(settlementSpots(view, seat, false), 3))
          options.push({
            label: `\u5728 ${spotText(view, v)} \u5EFA\u6751\u5E84`,
            action: { type: "settle", at: v }
          });
      if (view.devLeft > 0 && canPay(hand, COST.dev))
        options.push({ label: "\u4E70\u4E00\u5F20\u53D1\u5C55\u5361", action: { type: "buy" } });
      for (const give of RESOURCES) {
        if (hand[give] < rates[give]) continue;
        for (const get of RESOURCES)
          if (get !== give && view.bank[get] > 0)
            options.push({
              label: `\u7528 ${rates[give]} \u5F20${RES_NAME[give]}\u5411\u94F6\u884C\u6362 1 \u5F20${RES_NAME[get]}`,
              action: { type: "bank", give, get }
            });
      }
      options.push({ label: "\u7ED3\u675F\u56DE\u5408", action: { type: "end" } });
      break;
    }
  }
  if (!options.length) return null;
  const rec = hiBot(view, seat, rng);
  return { situation: lines.join("\n"), options: withRecommended(rec, options) };
}

// ../../packages/engine/src/games/hexisle/index.ts
function pushEvent2(st, e) {
  st.events.push({ ...e, seq: ++st.eventSeq });
  if (st.events.length > 24) st.events.shift();
}
var n = (st) => st.players.length;
var TRADE_MS = 12e3;
var PLAYABLE = ["knight", "road", "plenty", "monopoly"];
function updateLongestRoad(st) {
  st.players.forEach((p, s) => p.roadLength = longestRoadOf(st, s));
  const lengths = st.players.map((p) => p.roadLength);
  const max = Math.max(...lengths);
  const prev = st.longestRoad;
  let next2;
  if (max < 5) next2 = null;
  else if (prev !== null && lengths[prev] === max) next2 = prev;
  else {
    const top = lengths.map((l, s) => l === max ? s : -1).filter((s) => s >= 0);
    next2 = top.length === 1 ? top[0] : null;
  }
  if (next2 !== prev) {
    st.longestRoad = next2;
    pushEvent2(st, { type: "award", seat: next2, what: "road" });
  }
}
function updateArmy(st, seat) {
  const k = st.players[seat].knights;
  const holder = st.largestArmy;
  if (holder === seat || k < 3) return;
  if (holder === null || k > st.players[holder].knights) {
    st.largestArmy = seat;
    pushEvent2(st, { type: "award", seat, what: "army" });
  }
}
function checkWin(st) {
  if (st.phase === "over" || st.phase === "setup") return;
  if (totalVp(st, st.turn) < st.options.target) return;
  st.phase = "over";
  st.winner = st.turn;
  st.trade = null;
  st.ranking = st.players.map((_, s) => s).sort(
    (a, b) => (b === st.turn ? 1 : 0) - (a === st.turn ? 1 : 0) || totalVp(st, b) - totalVp(st, a)
  );
}
function roll(st) {
  const rng = new Rng(st.rng);
  const d = [1 + rng.int(6), 1 + rng.int(6)];
  st.rng = rng.state;
  return d;
}
function playableDev(st, seat, kind) {
  return st.players[seat].devs.findIndex((d) => d.kind === kind && d.bought < st.turnNo);
}
function validateDev(st, seat, action) {
  if (!PLAYABLE.includes(action.kind)) return "\u6CA1\u6709\u8FD9\u79CD\u53D1\u5C55\u5361";
  if (st.devPlayed) return "\u6BCF\u56DE\u5408\u53EA\u80FD\u6253\u51FA\u4E00\u5F20\u53D1\u5C55\u5361";
  if (playableDev(st, seat, action.kind) < 0) return "\u6CA1\u6709\u53EF\u4EE5\u6253\u51FA\u7684\u8FD9\u5F20\u724C\uFF08\u521A\u4E70\u7684\u724C\u4E0B\u56DE\u5408\u624D\u80FD\u7528\uFF09";
  const res = action.res;
  if (action.kind === "plenty") {
    if (!Array.isArray(res) || res.length !== 2 || !res.every((r) => RESOURCES.includes(r)))
      return "\u8BF7\u9009\u62E9\u4E24\u5F20\u8D44\u6E90";
    const need = emptyRes();
    for (const r of res) need[r]++;
    if (!canPay(st.bank, need)) return "\u94F6\u884C\u91CC\u6CA1\u6709\u8FD9\u4E48\u591A";
  }
  if (action.kind === "monopoly") {
    if (!Array.isArray(res) || res.length !== 1 || !RESOURCES.includes(res[0]))
      return "\u8BF7\u9009\u62E9\u4E00\u79CD\u8D44\u6E90";
  }
  return null;
}
function applyDev(st, seat, action) {
  const p = st.players[seat];
  p.devs.splice(playableDev(st, seat, action.kind), 1);
  st.devPlayed = true;
  const back = st.phase === "roll" ? "roll" : "main";
  switch (action.kind) {
    case "knight":
      p.knights++;
      pushEvent2(st, { type: "dev", seat, kind: "knight" });
      updateArmy(st, seat);
      st.afterRobber = back;
      st.phase = "robber";
      break;
    case "road":
      pushEvent2(st, { type: "dev", seat, kind: "road" });
      st.freeRoads = Math.min(2, PIECES.road - p.roads);
      st.afterRoads = back;
      if (st.freeRoads > 0 && roadSpots(st, seat).length) st.phase = "roadBuilding";
      else st.freeRoads = 0;
      break;
    case "plenty":
      for (const r of action.res) {
        st.bank[r]--;
        p.hand[r]++;
      }
      pushEvent2(st, { type: "dev", seat, kind: "plenty", res: [...action.res] });
      break;
    case "monopoly": {
      const r = action.res[0];
      let taken = 0;
      st.players.forEach((q, s) => {
        if (s === seat) return;
        taken += q.hand[r];
        q.hand[r] = 0;
      });
      p.hand[r] += taken;
      pushEvent2(st, { type: "dev", seat, kind: "monopoly", res: [r], taken });
      break;
    }
  }
}
function startTurn(st, seat) {
  st.turn = seat;
  st.turnNo++;
  st.phase = "roll";
  st.dice = null;
  st.devPlayed = false;
  st.offersThisTurn = 0;
  st.trade = null;
  st.freeRoads = 0;
}
var hexisle = {
  meta: {
    id: "hexisle",
    category: "board",
    name: "\u5361\u65E6\u5C9B",
    nameEn: "Kadan Isle",
    tagline: "\u5F00\u57A6\u8352\u5C9B\uFF0C\u4FEE\u8DEF\u5EFA\u57CE\uFF0C\u5148\u5230 10 \u5206",
    minPlayers: 2,
    maxPlayers: 4,
    defaultPlayers: 4,
    rules: [
      "19 \u5757\u5730\u5F62\uFF1A\u68EE\u6797\u4EA7\u6728\u6750\u3001\u4E18\u9675\u4EA7\u7816\u5757\u3001\u7267\u573A\u4EA7\u7F8A\u6BDB\u3001\u9EA6\u7530\u4EA7\u5C0F\u9EA6\u3001\u5C71\u8109\u4EA7\u77FF\u77F3\uFF0C\u53E6\u6709\u4E00\u5757\u6C99\u6F20\uFF08\u5F3A\u76D7\u8D77\u70B9\uFF09\u3002\u5730\u5F62\u4E0A\u7684\u6570\u5B57\u662F\u63B7\u9AB0\u70B9\u6570\uFF0C6 \u548C 8 \u6700\u5E38\u51FA\u73B0\u3002",
      "\u5F00\u5C40\u6309\u86C7\u5F62\u987A\u5E8F\uFF081\u21924\uFF0C\u518D 4\u21921\uFF09\u5404\u653E 2 \u4E2A\u6751\u5E84\u548C 2 \u6761\u76F8\u8FDE\u7684\u9053\u8DEF\uFF1B\u7B2C\u4E8C\u4E2A\u6751\u5E84\u65C1\u7684\u5730\u5F62\u5404\u7ED9 1 \u5F20\u8D44\u6E90\u3002\u6751\u5E84\u4E4B\u95F4\u81F3\u5C11\u9694\u4E24\u6BB5\u8DEF\u3002",
      "\u8F6E\u5230\u4F60\u65F6\u5148\u63B7\u4E24\u9897\u9AB0\u5B50\uFF1A\u70B9\u6570\u5BF9\u5E94\u7684\u5730\u5F62\u7ED9\u65C1\u8FB9\u7684\u6751\u5E84 1 \u5F20\u3001\u57CE\u5E02 2 \u5F20\u8D44\u6E90\uFF0C\u5F3A\u76D7\u6240\u5728\u7684\u5730\u5757\u4E0D\u4EA7\u51FA\u3002",
      "\u63B7\u51FA 7\uFF1A\u624B\u724C\u8D85\u8FC7 7 \u5F20\u7684\u4EBA\u5F03\u6389\u4E00\u534A\uFF08\u5411\u4E0B\u53D6\u6574\uFF09\uFF0C\u63B7\u9AB0\u8005\u628A\u5F3A\u76D7\u79FB\u5230\u522B\u7684\u5730\u5757\uFF0C\u5E76\u4ECE\u90A3\u5757\u5730\u65C1\u7684\u4E00\u4F4D\u73A9\u5BB6\u624B\u91CC\u968F\u673A\u62BD\u4E00\u5F20\u724C\u3002",
      "\u5EFA\u9020\uFF1A\u9053\u8DEF = \u6728\u6750 + \u7816\u5757\uFF1B\u6751\u5E84 = \u6728\u6750 + \u7816\u5757 + \u7F8A\u6BDB + \u5C0F\u9EA6\uFF08\u8981\u8FDE\u7740\u81EA\u5DF1\u7684\u9053\u8DEF\uFF09\uFF1B\u57CE\u5E02 = 2 \u5C0F\u9EA6 + 3 \u77FF\u77F3\uFF08\u5347\u7EA7\u81EA\u5DF1\u7684\u6751\u5E84\uFF09\uFF1B\u53D1\u5C55\u5361 = \u7F8A\u6BDB + \u5C0F\u9EA6 + \u77FF\u77F3\u3002",
      "\u4EA4\u6613\uFF1A\u4EFB\u610F 4 \u5F20\u540C\u79CD\u8D44\u6E90\u6362\u94F6\u884C 1 \u5F20\uFF1B\u5728 3:1 \u6E2F\u53E3\u6216\u5BF9\u5E94\u8D44\u6E90\u7684 2:1 \u6E2F\u53E3\u6709\u6751\u5E84 / \u57CE\u5E02\uFF0C\u5151\u6362\u66F4\u4FBF\u5B9C\u3002\u4E5F\u53EF\u4EE5\u5411\u5176\u4ED6\u73A9\u5BB6\u53D1\u8D77\u4EA4\u6613\uFF0C\u6700\u5148\u63A5\u53D7\u7684\u4EBA\u6210\u4EA4\u3002",
      "\u53D1\u5C55\u5361\uFF1A\u9A91\u58EB\uFF08\u79FB\u52A8\u5F3A\u76D7\u5E76\u62BD\u724C\uFF09\u3001\u9053\u8DEF\u5EFA\u8BBE\uFF08\u514D\u8D39 2 \u6761\u8DEF\uFF09\u3001\u4E30\u6536\u4E4B\u5E74\uFF08\u62FF 2 \u5F20\u8D44\u6E90\uFF09\u3001\u5784\u65AD\uFF08\u62FF\u8D70\u6240\u6709\u4EBA\u7684\u67D0\u79CD\u8D44\u6E90\uFF09\u3001\u5206\u6570\u5361\uFF081 \u5206\uFF09\u3002\u6BCF\u56DE\u5408\u6700\u591A\u6253\u51FA\u4E00\u5F20\uFF0C\u521A\u4E70\u7684\u724C\u4E0B\u56DE\u5408\u624D\u80FD\u7528\u3002",
      "\u8BA1\u5206\uFF1A\u6751\u5E84 1 \u5206\u3001\u57CE\u5E02 2 \u5206\uFF1B\u6700\u957F\u8FDE\u7EED\u9053\u8DEF\uFF08\u81F3\u5C11 5 \u6BB5\uFF092 \u5206\uFF1B\u6700\u5927\u519B\u961F\uFF08\u81F3\u5C11 3 \u5F20\u9A91\u58EB\uFF092 \u5206\uFF1B\u5206\u6570\u5361\u5404 1 \u5206\u3002\u8F6E\u5230\u81EA\u5DF1\u65F6\u8FBE\u5230 10 \u5206\u5373\u83B7\u80DC\u3002"
    ],
    botDelayMs: [700, 1300]
  },
  defaultOptions: { target: 10, friendly: false },
  optionFields: [
    {
      key: "target",
      label: "\u83B7\u80DC\u5206\u6570",
      hint: "\u8F6E\u5230\u81EA\u5DF1\u65F6\u8FBE\u5230\u5373\u83B7\u80DC",
      type: "select",
      choices: [
        { value: 8, label: "8 \u5206" },
        { value: 10, label: "10 \u5206" },
        { value: 12, label: "12 \u5206" }
      ]
    },
    {
      key: "friendly",
      label: "\u53CB\u597D\u5F3A\u76D7",
      hint: "\u5F3A\u76D7\u4E0D\u80FD\u653E\u5230\u53EA\u6709 2 \u5206\u7684\u73A9\u5BB6\u65C1\u8FB9\uFF0C\u65B0\u624B\u66F4\u53CB\u597D",
      type: "toggle"
    }
  ],
  setup({ players, options, seed }) {
    const count = players.length;
    const rng = new Rng(seed);
    const board = makeBoard(rng);
    const devDeck = rng.shuffle(
      Object.keys(DEV_DECK).flatMap((k) => Array(DEV_DECK[k]).fill(k))
    );
    const first = rng.int(count);
    const order2 = Array.from({ length: count }, (_, i) => (first + i) % count);
    return {
      options: {
        target: [8, 10, 12].includes(options.target) ? options.target : 10,
        friendly: options.friendly === true
      },
      rng: rng.state,
      hexes: board.hexes,
      ports: board.ports,
      robber: board.robber,
      buildings: Array(54).fill(null),
      roads: Array(72).fill(null),
      players: players.map(() => ({
        hand: emptyRes(),
        devs: [],
        knights: 0,
        roads: 0,
        settlements: 0,
        cities: 0,
        roadLength: 0
      })),
      bank: {
        wood: BANK_SIZE,
        brick: BANK_SIZE,
        sheep: BANK_SIZE,
        wheat: BANK_SIZE,
        ore: BANK_SIZE
      },
      devDeck,
      phase: "setup",
      setupOrder: [...order2, ...[...order2].reverse()],
      setupStep: 0,
      setupVertex: null,
      turn: first,
      turnNo: 0,
      dice: null,
      discard: players.map(() => 0),
      afterRobber: "main",
      devPlayed: false,
      freeRoads: 0,
      afterRoads: "main",
      longestRoad: null,
      largestArmy: null,
      trade: null,
      offersThisTurn: 0,
      events: [],
      eventSeq: 0,
      winner: null,
      ranking: null
    };
  },
  activeSeats(st) {
    switch (st.phase) {
      case "setup":
        return [st.setupOrder[st.setupStep]];
      case "discard":
        return st.discard.map((d, s) => d > 0 ? s : -1).filter((s) => s >= 0);
      case "over":
        return [];
      case "main":
        return st.trade ? [...st.trade.waiting] : [st.turn];
      default:
        return [st.turn];
    }
  },
  autoAdvance(st) {
    return st.phase === "main" && st.trade ? { delayMs: TRADE_MS, action: { type: "cancel" } } : null;
  },
  validate(st, seat, action) {
    if (st.phase === "over") return "\u672C\u5C40\u5DF2\u7ED3\u675F";
    if (seat === SYSTEM_SEAT) return action.type === "cancel" && st.trade ? null : "\u65E0\u6548\u64CD\u4F5C";
    const p = st.players[seat];
    if (!p) return "\u65E0\u6548\u5EA7\u4F4D";
    const int = (x, max) => Number.isInteger(x) && x >= 0 && x < max;
    switch (st.phase) {
      case "setup":
        if (st.setupVertex === null) {
          if (action.type !== "settle") return "\u8BF7\u5148\u653E\u4E00\u4E2A\u6751\u5E84";
          return int(action.at, 54) && vertexFree(st, action.at) ? null : "\u8FD9\u91CC\u4E0D\u80FD\u5EFA\u6751\u5E84\uFF08\u6751\u5E84\u4E4B\u95F4\u81F3\u5C11\u9694\u4E24\u6BB5\u8DEF\uFF09";
        }
        if (action.type !== "road") return "\u8BF7\u5728\u6751\u5E84\u65C1\u4FEE\u4E00\u6761\u8DEF";
        return int(action.at, 72) && VERT_EDGES[st.setupVertex].includes(action.at) && st.roads[action.at] === null ? null : "\u9053\u8DEF\u8981\u8FDE\u7740\u521A\u653E\u7684\u6751\u5E84";
      case "discard": {
        if (action.type !== "discard") return "\u8BF7\u5148\u5F03\u724C";
        if (!isResMap(action.cards)) return "\u65E0\u6548\u64CD\u4F5C";
        if (resTotal(action.cards) !== st.discard[seat]) return `\u9700\u8981\u5F03\u6389 ${st.discard[seat]} \u5F20`;
        return canPay(p.hand, action.cards) ? null : "\u624B\u91CC\u6CA1\u6709\u8FD9\u4E9B\u724C";
      }
      case "robber": {
        if (seat !== st.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
        if (action.type !== "robber") return "\u8BF7\u5148\u79FB\u52A8\u5F3A\u76D7";
        if (!int(action.hex, 19) || action.hex === st.robber) return "\u5F3A\u76D7\u8981\u79FB\u5230\u53E6\u4E00\u5757\u5730\u4E0A";
        if (st.options.friendly) {
          const weak = robberVictimsAll(st, action.hex).some((s) => publicVp(st, s) <= 2);
          if (weak && hasStrongSpot(st)) return "\u53CB\u597D\u5F3A\u76D7\uFF1A\u4E0D\u80FD\u653E\u5230\u53EA\u6709 2 \u5206\u7684\u73A9\u5BB6\u65C1\u8FB9";
        }
        const victims = robberVictims(st, action.hex, seat);
        if (victims.length) {
          if (!victims.includes(action.victim)) return "\u8BF7\u9009\u62E9\u8981\u62BD\u724C\u7684\u73A9\u5BB6";
        } else if (action.victim !== void 0) return "\u8FD9\u91CC\u6CA1\u6709\u53EF\u4EE5\u62BD\u724C\u7684\u4EBA";
        return null;
      }
      case "roll":
        if (seat !== st.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
        if (action.type === "roll") return null;
        if (action.type === "dev") return validateDev(st, seat, action);
        return "\u8BF7\u5148\u63B7\u9AB0\u5B50";
      case "roadBuilding":
        if (seat !== st.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
        if (action.type === "end") return null;
        if (action.type !== "road") return "\u8BF7\u5148\u4FEE\u5B8C\u514D\u8D39\u7684\u9053\u8DEF";
        return int(action.at, 72) && roadOk(st, action.at, seat) ? null : "\u8FD9\u91CC\u4E0D\u80FD\u4FEE\u8DEF";
      case "main": {
        const t = st.trade;
        if (t) {
          if (!t.waiting.includes(seat)) return "\u7B49\u5F85\u5176\u4ED6\u4EBA\u56DE\u5E94\u4EA4\u6613";
          if (action.type === "reject") return null;
          if (action.type === "accept") return canPay(p.hand, t.want) ? null : "\u4F60\u7684\u8D44\u6E90\u4E0D\u591F";
          return "\u8BF7\u56DE\u5E94\u4EA4\u6613";
        }
        if (seat !== st.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
        switch (action.type) {
          case "settle":
            if (!canAfford(st, seat, "settlement")) return "\u8D44\u6E90\u4E0D\u591F\u6216\u6751\u5E84\u5DF2\u7ECF\u7528\u5B8C";
            return int(action.at, 54) && vertexFree(st, action.at) && touchesOwnRoad(st, action.at, seat) ? null : "\u8FD9\u91CC\u4E0D\u80FD\u5EFA\u6751\u5E84";
          case "road":
            if (!canAfford(st, seat, "road")) return "\u8D44\u6E90\u4E0D\u591F\u6216\u9053\u8DEF\u5DF2\u7ECF\u7528\u5B8C";
            return int(action.at, 72) && roadOk(st, action.at, seat) ? null : "\u8FD9\u91CC\u4E0D\u80FD\u4FEE\u8DEF";
          case "city":
            if (!canAfford(st, seat, "city")) return "\u8D44\u6E90\u4E0D\u591F\u6216\u57CE\u5E02\u5DF2\u7ECF\u7528\u5B8C";
            return int(action.at, 54) && citySpots(st, seat).includes(action.at) ? null : "\u53EA\u80FD\u5347\u7EA7\u81EA\u5DF1\u7684\u6751\u5E84";
          case "buy":
            return canAfford(st, seat, "dev") ? null : "\u8D44\u6E90\u4E0D\u591F\u6216\u53D1\u5C55\u5361\u5DF2\u7ECF\u5356\u5B8C";
          case "dev":
            return validateDev(st, seat, action);
          case "bank": {
            if (!RESOURCES.includes(action.give) || !RESOURCES.includes(action.get))
              return "\u65E0\u6548\u64CD\u4F5C";
            if (action.give === action.get) return "\u4E0D\u80FD\u6362\u540C\u4E00\u79CD\u8D44\u6E90";
            const rate = tradeRates(st, seat)[action.give];
            if (p.hand[action.give] < rate) return `\u9700\u8981 ${rate} \u5F20\u624D\u80FD\u6362`;
            return st.bank[action.get] > 0 ? null : "\u94F6\u884C\u6CA1\u6709\u8FD9\u79CD\u8D44\u6E90\u4E86";
          }
          case "offer": {
            if (!isResMap(action.give) || !isResMap(action.want)) return "\u65E0\u6548\u64CD\u4F5C";
            if (!resTotal(action.give) || !resTotal(action.want)) return "\u8981\u5199\u6E05\u695A\u7ED9\u4EC0\u4E48\u3001\u6362\u4EC0\u4E48";
            if (RESOURCES.some((r) => action.give[r] && action.want[r]))
              return "\u4E0D\u80FD\u7528\u540C\u4E00\u79CD\u8D44\u6E90\u6362\u81EA\u5DF1";
            if (st.offersThisTurn >= MAX_OFFERS) return `\u6BCF\u56DE\u5408\u6700\u591A\u53D1\u8D77 ${MAX_OFFERS} \u6B21\u4EA4\u6613`;
            return canPay(p.hand, action.give) ? null : "\u4F60\u7684\u8D44\u6E90\u4E0D\u591F";
          }
          case "end":
            return null;
          default:
            return "\u73B0\u5728\u4E0D\u80FD\u8FD9\u6837\u505A";
        }
      }
      default:
        return "\u73B0\u5728\u4E0D\u80FD\u8FD9\u6837\u505A";
    }
  },
  apply(prev, seat, action) {
    const st = clone(prev);
    const p = st.players[seat];
    switch (action.type) {
      case "settle": {
        st.buildings[action.at] = { owner: seat, city: false };
        p.settlements++;
        pushEvent2(st, { type: "place", seat, what: "settlement", at: action.at });
        if (st.phase === "setup") {
          st.setupVertex = action.at;
          if (st.setupStep >= n(st)) {
            const gains = startingGains(st, action.at);
            for (const r of RESOURCES) {
              p.hand[r] += gains[r];
              st.bank[r] -= gains[r];
            }
          }
        } else {
          pay(p.hand, st.bank, COST.settlement);
        }
        updateLongestRoad(st);
        break;
      }
      case "road": {
        st.roads[action.at] = seat;
        p.roads++;
        pushEvent2(st, { type: "place", seat, what: "road", at: action.at });
        if (st.phase === "setup") {
          st.setupVertex = null;
          st.setupStep++;
          if (st.setupStep >= st.setupOrder.length) startTurn(st, st.setupOrder[0]);
          else st.turn = st.setupOrder[st.setupStep];
        } else if (st.phase === "roadBuilding") {
          st.freeRoads--;
          if (st.freeRoads <= 0 || !roadSpots(st, seat).length) {
            st.freeRoads = 0;
            st.phase = st.afterRoads;
          }
        } else {
          pay(p.hand, st.bank, COST.road);
        }
        updateLongestRoad(st);
        break;
      }
      case "city":
        pay(p.hand, st.bank, COST.city);
        st.buildings[action.at] = { owner: seat, city: true };
        p.settlements--;
        p.cities++;
        pushEvent2(st, { type: "place", seat, what: "city", at: action.at });
        break;
      case "roll": {
        const dice = roll(st);
        st.dice = dice;
        pushEvent2(st, { type: "roll", seat, dice });
        const sum = dice[0] + dice[1];
        if (sum === 7) {
          st.discard = st.players.map((q) => {
            const c = resTotal(q.hand);
            return c > MAX_HAND_SAFE ? Math.floor(c / 2) : 0;
          });
          st.afterRobber = "main";
          st.phase = st.discard.some((d) => d > 0) ? "discard" : "robber";
        } else {
          const { gains, blocked } = production(st, sum);
          gains.forEach((g, s) => {
            for (const r of RESOURCES) {
              st.players[s].hand[r] += g[r];
              st.bank[r] -= g[r];
            }
          });
          pushEvent2(st, { type: "produce", gains, blocked });
          st.phase = "main";
        }
        break;
      }
      case "discard":
        pay(p.hand, st.bank, action.cards);
        st.discard[seat] = 0;
        pushEvent2(st, { type: "discard", seat, cards: { ...action.cards } });
        if (st.discard.every((d) => d === 0)) st.phase = "robber";
        break;
      case "robber": {
        st.robber = action.hex;
        pushEvent2(st, { type: "robber", seat, hex: action.hex });
        if (action.victim !== void 0) {
          const victim = st.players[action.victim];
          const rng = new Rng(st.rng);
          const r = randomCard(victim.hand, rng);
          st.rng = rng.state;
          if (r) {
            victim.hand[r]--;
            p.hand[r]++;
          }
          pushEvent2(st, { type: "steal", seat, victim: action.victim, res: r ?? void 0 });
        }
        st.phase = st.afterRobber;
        break;
      }
      case "dev":
        applyDev(st, seat, action);
        break;
      case "buy": {
        pay(p.hand, st.bank, COST.dev);
        const kind = st.devDeck.pop();
        p.devs.push({ kind, bought: st.turnNo });
        pushEvent2(st, { type: "buy", seat, kind });
        break;
      }
      case "bank": {
        const rate = tradeRates(st, seat)[action.give];
        p.hand[action.give] -= rate;
        st.bank[action.give] += rate;
        st.bank[action.get]--;
        p.hand[action.get]++;
        pushEvent2(st, { type: "bank", seat, give: action.give, count: rate, get: action.get });
        break;
      }
      case "offer": {
        st.offersThisTurn++;
        pushEvent2(st, { type: "offer", seat, give: { ...action.give }, want: { ...action.want } });
        const waiting = st.players.map((q, s) => s !== seat && canPay(q.hand, action.want) ? s : -1).filter((s) => s >= 0);
        if (waiting.length) {
          st.trade = {
            from: seat,
            give: { ...action.give },
            want: { ...action.want },
            waiting,
            rejected: []
          };
        } else {
          pushEvent2(st, {
            type: "trade",
            seat,
            partner: null,
            give: action.give,
            want: action.want
          });
        }
        break;
      }
      case "accept": {
        const t = st.trade;
        const from = st.players[t.from];
        for (const r of RESOURCES) {
          from.hand[r] += t.want[r] - t.give[r];
          p.hand[r] += t.give[r] - t.want[r];
        }
        pushEvent2(st, { type: "trade", seat: t.from, partner: seat, give: t.give, want: t.want });
        st.trade = null;
        break;
      }
      case "reject": {
        const t = st.trade;
        t.waiting = t.waiting.filter((s) => s !== seat);
        t.rejected.push(seat);
        if (!t.waiting.length) {
          pushEvent2(st, { type: "trade", seat: t.from, partner: null, give: t.give, want: t.want });
          st.trade = null;
        }
        break;
      }
      case "cancel": {
        const t = st.trade;
        pushEvent2(st, { type: "trade", seat: t.from, partner: null, give: t.give, want: t.want });
        st.trade = null;
        break;
      }
      case "end":
        if (st.phase === "roadBuilding") {
          st.freeRoads = 0;
          st.phase = st.afterRoads;
          return st;
        }
        pushEvent2(st, { type: "end", seat });
        startTurn(st, (st.turn + 1) % n(st));
        return st;
    }
    checkWin(st);
    return st;
  },
  view(st, seat) {
    const over = st.phase === "over";
    return {
      seat,
      options: st.options,
      hexes: st.hexes,
      ports: st.ports,
      robber: st.robber,
      buildings: st.buildings,
      roads: st.roads,
      players: st.players.map((p, s) => {
        const mine = s === seat || over;
        return {
          hand: mine ? p.hand : null,
          cards: resTotal(p.hand),
          devs: mine ? p.devs : null,
          devCount: p.devs.length,
          knights: p.knights,
          roads: p.roads,
          settlements: p.settlements,
          cities: p.cities,
          roadLength: p.roadLength,
          vp: publicVp(st, s),
          vpTotal: mine ? totalVp(st, s) : null
        };
      }),
      bank: st.bank,
      devLeft: st.devDeck.length,
      phase: st.phase,
      setupVertex: st.setupVertex,
      setupRound: st.setupStep < n(st) ? 1 : 2,
      turn: st.turn,
      turnNo: st.turnNo,
      dice: st.dice,
      discard: st.discard,
      devPlayed: st.devPlayed,
      freeRoads: st.freeRoads,
      longestRoad: st.longestRoad,
      largestArmy: st.largestArmy,
      trade: st.trade,
      offersThisTurn: st.offersThisTurn,
      // 抽到哪张、买到什么只告诉当事人
      events: st.events.map((e) => {
        if (over) return e;
        if (e.type === "steal" && seat !== e.seat && seat !== e.victim)
          return { ...e, res: void 0 };
        if (e.type === "buy" && seat !== e.seat) return { ...e, kind: void 0 };
        return e;
      }),
      winner: st.winner,
      ranking: st.ranking
    };
  },
  isOver: (st) => st.phase === "over",
  bot: hiBot,
  aiPrompt: hiAiPrompt
};
function robberVictimsAll(st, hex) {
  const out = /* @__PURE__ */ new Set();
  for (const v of HEX_VERTS[hex]) {
    const b = st.buildings[v];
    if (b && b.owner !== st.turn) out.add(b.owner);
  }
  return [...out];
}
function hasStrongSpot(st) {
  return st.hexes.some(
    (_, h) => h !== st.robber && robberVictimsAll(st, h).every((s) => publicVp(st, s) > 2)
  );
}

// ../../packages/engine/src/games/highcard/ai.ts
function hcAiPrompt(view, seat, rng, bot) {
  if (view.phase !== "choose" || view.hasChosen[seat]) return null;
  const n3 = view.handCounts.length;
  const lines = [
    `\u6BD4\u5927\u5C0F\uFF1A\u6BCF\u58A9\u6240\u6709\u4EBA\u540C\u65F6\u6697\u51FA\u4E00\u5F20\u724C\uFF0C\u70B9\u6570\u6700\u5927\u8005\u5F97 1 \u5206\uFF08A \u6700\u5927\uFF09\u3002\u73B0\u5728\u662F\u7B2C ${view.trick} \u58A9\uFF0C\u4F60\u8FD8\u5269 ${view.hand.length} \u5F20\u724C\u3002`,
    `\u4F60\u7684\u624B\u724C\uFF1A${cardsText(view.hand)}`,
    `\u6BD4\u5206\uFF1A${view.scores.map((sc, s) => `${seatName(seat, s, n3)} ${sc}`).join("\uFF0C")}`
  ];
  if (view.lastTrick)
    lines.push(
      `\u4E0A\u4E00\u58A9\uFF1A${view.lastTrick.cards.map((c, s) => `${seatName(seat, s, n3)} ${cardLabel(c)}`).join("\uFF0C")}`
    );
  const options = view.hand.map((c) => ({
    label: `\u51FA ${cardLabel(c)}`,
    action: { type: "choose", card: c.id }
  }));
  return { situation: lines.join("\n"), options: withRecommended(bot(view, seat, rng), options) };
}

// ../../packages/engine/src/games/highcard/index.ts
var value = (c) => c.rank;
function deal2(state) {
  const rng = new Rng(state.rng);
  const deck = rng.shuffle(createDeck(1, false));
  state.rng = rng.state;
  state.hands = state.hands.map((_, i) => sortCards(deck.slice(i * 5, i * 5 + 5), value));
  state.chosen = state.hands.map(() => null);
  state.trick = 1;
  state.phase = "choose";
}
var highcard = {
  meta: {
    id: "highcard",
    category: "casual",
    name: "\u6BD4\u5927\u5C0F",
    nameEn: "High Card",
    tagline: "\u540C\u65F6\u51FA\u724C\uFF0C\u70B9\u5927\u8005\u5F97\u5206 \xB7 \u81EA\u5B9A\u4E49\u73A9\u6CD5\u793A\u4F8B",
    minPlayers: 2,
    maxPlayers: 6,
    defaultPlayers: 4,
    experimental: true,
    botDelayMs: [400, 900],
    rules: [
      "\u6BCF\u5C40\u6BCF\u4EBA 5 \u5F20\u724C\uFF0C\u5171 5 \u58A9\u3002",
      "\u6BCF\u4E00\u58A9\u6240\u6709\u4EBA\u540C\u65F6\u6697\u51FA\u4E00\u5F20\uFF0C\u4EAE\u724C\u540E\u70B9\u6570\u6700\u5927\u8005\u5F97 1 \u5206\uFF0C\u5E76\u5217\u6700\u5927\u90FD\u5F97\u5206\uFF08A \u6700\u5927\uFF0C2 \u6700\u5C0F\uFF0C\u4E0D\u6BD4\u82B1\u8272\uFF09\u3002",
      "\u6253\u6EE1\u8BBE\u5B9A\u5C40\u6570\u540E\uFF0C\u603B\u5206\u6700\u9AD8\u8005\u83B7\u80DC\u3002",
      '\u8FD9\u662F\u4E00\u4E2A\u6F14\u793A"\u81EA\u5B9A\u4E49\u73A9\u6CD5"\u63D2\u4EF6\u63A5\u53E3\u7684\u793A\u4F8B\u6E38\u620F\uFF0C\u6E90\u7801\u89C1 packages/engine/src/games/highcard\u3002'
    ]
  },
  defaultOptions: { rounds: 3 },
  optionFields: [
    {
      key: "rounds",
      label: "\u5C40\u6570",
      type: "select",
      choices: [
        { value: 1, label: "1 \u5C40" },
        { value: 3, label: "3 \u5C40" },
        { value: 5, label: "5 \u5C40" }
      ]
    }
  ],
  setup({ players, options, seed }) {
    const state = {
      options: { ...options },
      rng: seed >>> 0,
      round: 1,
      trick: 1,
      phase: "choose",
      hands: players.map(() => []),
      chosen: players.map(() => null),
      lastTrick: null,
      scores: players.map(() => 0)
    };
    deal2(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase !== "choose") return [];
    return state.chosen.map((c, s) => c ? -1 : s).filter((s) => s >= 0);
  },
  validate(state, seat, action) {
    if (action.type === "continue")
      return seat === SYSTEM_SEAT && state.phase === "reveal" ? null : "\u65E0\u6548\u64CD\u4F5C";
    if (action.type !== "choose") return "\u672A\u77E5\u64CD\u4F5C";
    if (state.phase !== "choose") return "\u8BF7\u7A0D\u5019";
    if (state.chosen[seat]) return "\u672C\u58A9\u5DF2\u51FA\u724C";
    if (!state.hands[seat].some((c) => c.id === action.card)) return "\u8BF7\u9009\u62E9\u4E00\u5F20\u624B\u724C";
    return null;
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    if (action.type === "choose") {
      const card = state.hands[seat].find((c) => c.id === action.card);
      state.hands[seat] = state.hands[seat].filter((c) => c.id !== card.id);
      state.chosen[seat] = card;
      if (state.chosen.every(Boolean)) {
        const cards = state.chosen;
        const top = Math.max(...cards.map(value));
        const winners = cards.map((c, s) => value(c) === top ? s : -1).filter((s) => s >= 0);
        for (const w of winners) state.scores[w]++;
        state.lastTrick = { cards, winners };
        state.phase = "reveal";
      }
      return state;
    }
    state.chosen = state.chosen.map(() => null);
    if (state.trick < 5) {
      state.trick++;
      state.phase = "choose";
    } else if (state.round < state.options.rounds) {
      state.round++;
      deal2(state);
    } else {
      state.phase = "matchOver";
    }
    return state;
  },
  view(state, seat) {
    return {
      seat,
      phase: state.phase,
      round: state.round,
      trick: state.trick,
      options: state.options,
      hand: seat === null ? [] : state.hands[seat],
      handCounts: state.hands.map((h) => h.length),
      hasChosen: state.chosen.map(Boolean),
      myChoice: seat === null ? null : state.chosen[seat],
      lastTrick: state.phase === "reveal" || state.phase === "matchOver" ? state.lastTrick : null,
      scores: state.scores
    };
  },
  isOver: (state) => state.phase === "matchOver",
  autoAdvance(state) {
    return state.phase === "reveal" ? { delayMs: 1800, action: { type: "continue" } } : null;
  },
  aiPrompt: (view, seat, rng) => hcAiPrompt(view, seat, rng, highcard.bot),
  bot(view, _seat, rng) {
    const hand = view.hand;
    const i = Math.min(hand.length - 1, Math.floor((rng.next() + rng.next()) / 2 * hand.length));
    return { type: "choose", card: hand[i].id };
  }
};

// ../../packages/engine/src/games/onecard/shared.ts
var COLORS = ["R", "Y", "G", "B"];
var COLOR_NAME2 = { R: "\u7EA2", Y: "\u9EC4", G: "\u7EFF", B: "\u84DD" };
var HAND_SIZE = 7;
var UNO_PENALTY = 2;
var KIND_NAME = {
  num: "",
  skip: "\u8DF3\u8FC7",
  reverse: "\u53CD\u8F6C",
  draw2: "+2",
  wild: "\u4E07\u80FD\u724C",
  wild4: "\u4E07\u80FD +4"
};
function cardLabel3(c) {
  if (c.kind === "wild" || c.kind === "wild4") return KIND_NAME[c.kind];
  return `${COLOR_NAME2[c.color]}${c.kind === "num" ? ` ${c.n}` : ` ${KIND_NAME[c.kind]}`}`;
}
function cardPoints(c) {
  if (c.kind === "num") return c.n;
  if (c.kind === "wild" || c.kind === "wild4") return 50;
  return 20;
}
var isWild2 = (c) => c.kind === "wild" || c.kind === "wild4";
function matches(c, top, color) {
  if (isWild2(c)) return true;
  if (color === null) return true;
  if (c.color === color) return true;
  if (c.kind === "num") return top.kind === "num" && top.n === c.n;
  return c.kind === top.kind;
}
function stacksOn(c, pending) {
  return pending.kind === "draw2" ? c.kind === "draw2" || c.kind === "wild4" : c.kind === "wild4";
}
var stepSeat = (seat, k, dir, n3) => ((seat + dir * k) % n3 + n3) % n3;

// ../../packages/engine/src/games/onecard/bot.ts
function playableIds(view) {
  if (view.seat === null || view.turn !== view.seat || view.phase !== "play") return [];
  const p = view.pending;
  if (p) return view.options.stack ? view.hand.filter((c) => stacksOn(c, p)).map((c) => c.id) : [];
  if (view.drawn !== null) return [view.drawn];
  return view.hand.filter((c) => matches(c, view.top, view.color)).map((c) => c.id);
}
function bestColor(hand, rng, except) {
  const count = new Map(COLORS.map((c) => [c, 0]));
  for (const c of hand) if (c.color && c.id !== except) count.set(c.color, count.get(c.color) + 1);
  const max = Math.max(...count.values());
  const best = COLORS.filter((c) => count.get(c) === max);
  return max === 0 ? rng.pick(COLORS) : rng.pick(best);
}
var CALL_RATE = 0.85;
function playAction(view, card, rng) {
  const action = { type: "play", card: card.id };
  if (isWild2(card)) action.color = bestColor(view.hand, rng, card.id);
  if (view.hand.length === 2) action.uno = rng.next() < CALL_RATE;
  return action;
}
function scoreCard(view, card, seat) {
  const n3 = view.counts.length;
  const next2 = stepSeat(seat, 1, view.dir, n3);
  const danger = view.counts[next2] <= 2;
  const sameColor = view.hand.filter((c) => c.id !== card.id && c.color === card.color).length;
  let s = cardPoints(card) / 10 + sameColor * 1.2;
  switch (card.kind) {
    case "num":
      s += 3;
      break;
    case "skip":
    case "reverse":
      s += danger ? 9 : 2;
      if (card.kind === "reverse" && n3 === 2) s += danger ? 0 : 1;
      break;
    case "draw2":
      s += danger ? 12 : 3;
      break;
    case "wild":
      s = danger ? 6 : 0.5;
      break;
    case "wild4": {
      const legal = view.color === null || !view.hand.some((c) => c.color === view.color);
      s = legal ? danger ? 14 : 1 : -8;
      break;
    }
  }
  return s;
}
function ocBot(view, seat, rng) {
  if (view.phase === "roundOver") return { type: "ready" };
  const w = view.window;
  if (w && seat !== view.turn) {
    if (w.seat === seat) return rng.next() < 0.45 ? { type: "uno" } : { type: "pass" };
    return rng.next() < 0.4 ? { type: "catch" } : { type: "pass" };
  }
  if (w && w.seat !== seat && rng.next() < 0.5) return { type: "catch" };
  const p = view.pending;
  if (p) {
    if (view.options.stack) {
      const stack = view.hand.filter((c) => stacksOn(c, p));
      if (stack.length) {
        const card = stack.find((c) => c.kind === "draw2") ?? stack[0];
        return playAction(view, card, rng);
      }
    }
    if (p.kind === "wild4" && p.challengeable) {
      const chance = Math.min(0.5, Math.max(0, (view.counts[p.from] - 2) * 0.12));
      if (rng.next() < chance) return { type: "challenge" };
    }
    return { type: "draw" };
  }
  if (view.drawn !== null) {
    const card = view.hand.find((c) => c.id === view.drawn);
    const bluff = card.kind === "wild4" && view.color !== null && view.hand.some((c) => c.id !== card.id && c.color === view.color);
    return bluff ? { type: "keep" } : playAction(view, card, rng);
  }
  const ids2 = new Set(playableIds(view));
  const options = view.hand.filter((c) => ids2.has(c.id));
  if (!options.length) return { type: "draw" };
  const ranked = options.map((c) => ({ c, s: scoreCard(view, c, seat) + rng.next() * 0.6 })).sort((a, b) => b.s - a.s);
  if (ranked[0].s < -4) return { type: "draw" };
  return playAction(view, ranked[0].c, rng);
}

// ../../packages/engine/src/games/onecard/ai.ts
var handText = (cards) => cards.map(cardLabel3).join("\u3001") || "\uFF08\u65E0\uFF09";
function ocAiPrompt(view, seat, rng) {
  if (view.phase !== "play" || view.turn !== seat || view.window) return null;
  const n3 = view.counts.length;
  const lines = [
    "UON\uFF08\u56DB\u8272\u63A5\u9F99\uFF09\uFF1A\u51FA\u4E0E\u5F03\u724C\u5806\u9876\u540C\u8272\u3001\u540C\u53F7\u6216\u540C\u7B26\u53F7\u7684\u724C\uFF0C\u4E07\u80FD\u724C\u4EFB\u4F55\u65F6\u5019\u90FD\u80FD\u51FA\u5E76\u6307\u5B9A\u989C\u8272\uFF1B\u5148\u51FA\u5B8C\u624B\u724C\u7684\u4EBA\u83B7\u80DC\u3002\u8DF3\u8FC7\u8BA9\u4E0B\u4E00\u4F4D\u505C\u4E00\u8F6E\uFF0C\u53CD\u8F6C\u6539\u53D8\u65B9\u5411\uFF0C+2 \u8BA9\u4E0B\u4E00\u4F4D\u6478 2 \u5F20\uFF0C\u4E07\u80FD +4 \u8BA9\u4E0B\u4E00\u4F4D\u6478 4 \u5F20\uFF08\u624B\u91CC\u6709\u5F53\u524D\u989C\u8272\u65F6\u51FA +4 \u53EF\u80FD\u88AB\u8D28\u7591\uFF09\u3002",
    `\u4F60\u7684\u624B\u724C\uFF08${view.hand.length} \u5F20\uFF09\uFF1A${handText(view.hand)}`,
    `\u5F03\u724C\u5806\u9876\uFF1A${cardLabel3(view.top)}\uFF0C\u5F53\u524D\u989C\u8272\uFF1A${view.color ? COLOR_NAME2[view.color] : "\u4EFB\u610F"}\u3002\u724C\u5806\u5269 ${view.pileCount} \u5F20\u3002`
  ];
  for (let d = 1; d < n3; d++) {
    const s = stepSeat(seat, d, view.dir, n3);
    const tag = d === 1 ? "\u4E0B\u4E00\u4F4D" : d === n3 - 1 ? "\u4E0A\u4E00\u4F4D" : `\u4E4B\u540E\u7B2C ${d} \u4F4D`;
    lines.push(
      `${tag}\uFF1A${view.counts[s]} \u5F20${view.called[s] ? "\uFF08\u5DF2\u558A\u4E00\u5F20\uFF09" : ""}\uFF0C${view.scores[s]} \u5206`
    );
  }
  if (view.options.target)
    lines.push(`\u76EE\u6807 ${view.options.target} \u5206\uFF0C\u4F60\u73B0\u5728 ${view.scores[seat]} \u5206\u3002`);
  const options = [];
  const p = view.pending;
  const willCall = view.hand.length === 2;
  const playOptions = (ids2) => {
    for (const id of ids2) {
      const c = view.hand.find((x) => x.id === id);
      if (isWild2(c)) {
        for (const color of COLORS)
          options.push({
            label: `\u51FA ${cardLabel3(c)}\uFF0C\u6307\u5B9A${COLOR_NAME2[color]}\u8272`,
            action: { type: "play", card: id, color, uno: willCall }
          });
      } else {
        options.push({
          label: `\u51FA ${cardLabel3(c)}`,
          action: { type: "play", card: id, uno: willCall }
        });
      }
    }
  };
  if (p) {
    lines.push(
      `\u4E0A\u4E00\u4F4D\u5BF9\u4F60\u51FA\u4E86 ${p.kind === "wild4" ? "\u4E07\u80FD +4" : "+2"}\uFF0C\u7D2F\u8BA1\u8981\u6478 ${p.amount} \u5F20\u3002` + (p.challengeable ? "\u53EF\u4EE5\u8D28\u7591\uFF1A\u5BF9\u65B9\u8FDD\u89C4\u5219\u4ED6\u6478 4 \u5F20\uFF0C\u5426\u5219\u4F60\u6478 6 \u5F20\u3002" : "")
    );
    playOptions(playableIds(view));
    options.push({ label: `\u63A5\u53D7\uFF0C\u6478 ${p.amount} \u5F20`, action: { type: "draw" } });
    if (p.kind === "wild4" && p.challengeable)
      options.push({ label: "\u8D28\u7591\u8FD9\u5F20 +4", action: { type: "challenge" } });
  } else if (view.drawn !== null) {
    const c = view.hand.find((x) => x.id === view.drawn);
    lines.push(`\u4F60\u521A\u6478\u5230 ${cardLabel3(c)}\uFF0C\u53EF\u4EE5\u9A6C\u4E0A\u6253\u51FA\uFF0C\u4E5F\u53EF\u4EE5\u7559\u7740\u3002`);
    playOptions([c.id]);
    options.push({ label: "\u7559\u7740\u8FD9\u5F20\uFF0C\u7ED3\u675F\u56DE\u5408", action: { type: "keep" } });
  } else {
    playOptions(playableIds(view));
    options.push({ label: "\u6478\u4E00\u5F20\u724C", action: { type: "draw" } });
  }
  const rec = ocBot(view, seat, rng);
  if (rec.type === "play" && willCall) rec.uno = true;
  return { situation: lines.join("\n"), options: withRecommended(rec, options) };
}

// ../../packages/engine/src/games/onecard/index.ts
var WINDOW_MS = 2600;
function createDeck2() {
  const out = [];
  const add = (c) => out.push({ ...c, id: out.length });
  for (const color of COLORS) {
    add({ color, kind: "num", n: 0 });
    for (let n3 = 1; n3 <= 9; n3++) {
      add({ color, kind: "num", n: n3 });
      add({ color, kind: "num", n: n3 });
    }
    for (const kind of ["skip", "reverse", "draw2"]) {
      add({ color, kind });
      add({ color, kind });
    }
  }
  for (let i = 0; i < 4; i++) {
    add({ color: null, kind: "wild" });
    add({ color: null, kind: "wild4" });
  }
  return out;
}
function pushEvent3(state, e) {
  state.events.push({ ...e, seq: ++state.eventSeq });
  if (state.events.length > 16) state.events.shift();
}
var n2 = (state) => state.hands.length;
var step = (state, seat, k) => stepSeat(seat, k, state.dir, n2(state));
function drawCards(state, seat, count, reason) {
  let got = 0;
  for (let i = 0; i < count; i++) {
    if (state.pile.length === 0) {
      if (state.discard.length <= 1) break;
      const top = state.discard.pop();
      const rng = new Rng(state.rng);
      state.pile = rng.shuffle(state.discard);
      state.rng = rng.state;
      state.discard = [top];
    }
    state.hands[seat].push(state.pile.pop());
    got++;
  }
  if (got > 0) {
    state.called[seat] = false;
    pushEvent3(state, { type: "draw", seat, count: got, reason });
  }
  return got;
}
function deal3(state) {
  const rng = new Rng(state.rng);
  const deck = rng.shuffle(createDeck2()).map((c, i) => ({ ...c, id: i }));
  state.hands = state.hands.map(() => deck.splice(0, HAND_SIZE));
  let first = deck.pop();
  while (first.kind === "wild4") {
    deck.splice(rng.int(deck.length + 1), 0, first);
    first = deck.pop();
  }
  state.rng = rng.state;
  state.pile = deck;
  state.discard = [first];
  state.dir = 1;
  state.pending = null;
  state.drawn = null;
  state.window = null;
  state.called = state.hands.map(() => false);
  state.phase = "play";
  state.result = null;
  state.ready = state.hands.map(() => false);
  const firstSeat = step(state, state.dealer, 1);
  state.color = first.color;
  state.turn = firstSeat;
  pushEvent3(state, { type: "start", card: first, first: firstSeat });
  switch (first.kind) {
    case "skip":
      pushEvent3(state, { type: "skip", seat: firstSeat });
      state.turn = step(state, firstSeat, 1);
      break;
    case "reverse":
      state.dir = -1;
      state.turn = state.dealer;
      pushEvent3(state, { type: "reverse", seat: state.dealer });
      break;
    case "draw2":
      drawCards(state, firstSeat, 2, "start");
      pushEvent3(state, { type: "skip", seat: firstSeat });
      state.turn = step(state, firstSeat, 1);
      break;
    default:
      break;
  }
}
function endRound(state, winner) {
  const handPoints = state.hands.map((h) => h.reduce((a, c) => a + cardPoints(c), 0));
  const gained = handPoints.reduce((a, p, s) => s === winner ? a : a + p, 0);
  const points = state.hands.map((_, s) => s === winner ? gained : 0);
  state.scores[winner] += gained;
  const result = { round: state.round, winner, points, handPoints, hands: clone(state.hands) };
  state.result = result;
  state.history.push(result);
  state.pending = null;
  state.drawn = null;
  state.window = null;
  state.dealer = (state.dealer + 1) % n2(state);
  const target = state.options.target;
  if (target === 0 || state.scores[winner] >= target) {
    state.phase = "matchOver";
    state.ranking = state.hands.map((_, s) => s).sort(
      (a, b) => (b === winner ? 1 : 0) - (a === winner ? 1 : 0) || state.scores[b] - state.scores[a] || handPoints[a] - handPoints[b]
    );
  } else {
    state.phase = "roundOver";
  }
  state.ready = state.hands.map(() => false);
}
var TURN_ACTIONS = /* @__PURE__ */ new Set(["play", "draw", "keep", "challenge"]);
function closeWindowIfDone(state) {
  const w = state.window;
  if (!w) return;
  if (state.hands[w.seat].length !== 1) state.window = null;
  else if (state.hands.every((_, s) => s === state.turn || w.passed.includes(s)))
    state.window = null;
}
var onecard = {
  meta: {
    id: "onecard",
    category: "board",
    name: "UON",
    nameEn: "UON",
    tagline: "\u540C\u8272\u540C\u53F7\u63A5\u4E0A\u53BB\uFF0C\u53EA\u5269\u4E00\u5F20\u8BB0\u5F97\u558A",
    minPlayers: 2,
    maxPlayers: 8,
    defaultPlayers: 4,
    rules: [
      "108 \u5F20\u724C\uFF1A\u7EA2\u9EC4\u7EFF\u84DD\u56DB\u8272\uFF0C\u6BCF\u8272 0 \u4E00\u5F20\uFF0C1\u20139\u3001\u8DF3\u8FC7\u3001\u53CD\u8F6C\u3001+2 \u5404\u4E24\u5F20\uFF1B\u53E6\u6709\u4E07\u80FD\u724C\u3001\u4E07\u80FD +4 \u5404\u56DB\u5F20\u3002\u6BCF\u4EBA 7 \u5F20\uFF0C\u7FFB\u5F00\u4E00\u5F20\u5F00\u59CB\u3002",
      "\u8F6E\u5230\u4F60\u65F6\uFF0C\u51FA\u4E00\u5F20\u4E0E\u5F03\u724C\u5806\u9876\u540C\u8272\u3001\u540C\u53F7\u6216\u540C\u7B26\u53F7\u7684\u724C\uFF1B\u4E07\u80FD\u724C\u4EFB\u4F55\u65F6\u5019\u90FD\u80FD\u51FA\uFF0C\u5E76\u6307\u5B9A\u63A5\u4E0B\u6765\u7684\u989C\u8272\u3002",
      "\u51FA\u4E0D\u4E86\uFF08\u6216\u4E0D\u60F3\u51FA\uFF09\u5C31\u6478\u4E00\u5F20\uFF1A\u6478\u5230\u80FD\u51FA\u7684\u53EF\u4EE5\u9A6C\u4E0A\u6253\u51FA\uFF0C\u5426\u5219\u8F6E\u5230\u4E0B\u4E00\u4F4D\u3002",
      "\u8DF3\u8FC7\uFF1A\u4E0B\u4E00\u4F4D\u505C\u4E00\u8F6E\u3002\u53CD\u8F6C\uFF1A\u51FA\u724C\u65B9\u5411\u53CD\u8FC7\u6765\uFF08\u4E24\u4EBA\u5C40\u76F8\u5F53\u4E8E\u8DF3\u8FC7\uFF09\u3002+2\uFF1A\u4E0B\u4E00\u4F4D\u6478 2 \u5F20\u5E76\u505C\u4E00\u8F6E\u3002",
      "\u4E07\u80FD +4\uFF1A\u6307\u5B9A\u989C\u8272\uFF0C\u4E0B\u4E00\u4F4D\u6478 4 \u5F20\u5E76\u505C\u4E00\u8F6E\u3002\u53EA\u80FD\u5728\u624B\u91CC\u6CA1\u6709\u5F53\u524D\u989C\u8272\u7684\u724C\u65F6\u51FA\u2014\u2014\u4E0B\u4E00\u4F4D\u53EF\u4EE5\u8D28\u7591\uFF1A\u8FDD\u89C4\u5219\u51FA\u724C\u7684\u4EBA\u6478 4 \u5F20\uFF0C\u6CA1\u8FDD\u89C4\u5219\u8D28\u7591\u7684\u4EBA\u6478 6 \u5F20\u3002",
      "\u6253\u5230\u53EA\u5269\u4E00\u5F20\u65F6\u8981\u70B9\u300C\u4E00\u5F20\uFF01\u300D\u3002\u6CA1\u558A\u7684\u8BDD\uFF0C\u5728\u4E0B\u4E00\u4F4D\u884C\u52A8\u524D\u88AB\u5176\u4ED6\u4EBA\u6293\u5230\uFF0C\u7F5A\u6478 2 \u5F20\u3002",
      "\u5148\u51FA\u5B8C\u624B\u724C\u7684\u4EBA\u8D62\u4E0B\u672C\u5C40\uFF0C\u62FF\u8D70\u5176\u4ED6\u4EBA\u624B\u724C\u7684\u5206\u503C\uFF1A\u6570\u5B57\u724C\u6309\u70B9\u6570\uFF0C\u8DF3\u8FC7 / \u53CD\u8F6C / +2 \u5404 20 \u5206\uFF0C\u4E07\u80FD\u724C 50 \u5206\u3002\u53EF\u9009\u5355\u5C40\u51B3\u80DC\u6216\u5148\u5230 250 / 500 \u5206\u3002",
      "\u53EF\u9009\u300C\u53E0\u52A0\u7F5A\u724C\u300D\uFF1A+2 \u53EF\u4EE5\u63A5 +2 \u6216 +4\uFF0C+4 \u53EF\u4EE5\u63A5 +4\uFF0C\u7F5A\u724C\u7D2F\u8BA1\u7ED9\u4E0B\u4E00\u4F4D\u3002"
    ],
    botDelayMs: [700, 1200]
  },
  defaultOptions: { target: 0, stack: false },
  optionFields: [
    {
      key: "target",
      label: "\u8BA1\u5206",
      hint: "\u5355\u5C40\u51B3\u80DC\uFF0C\u6216\u5148\u5230\u76EE\u6807\u5206\u7684\u4EBA\u83B7\u80DC",
      type: "select",
      choices: [
        { value: 0, label: "\u5355\u5C40" },
        { value: 250, label: "250 \u5206" },
        { value: 500, label: "500 \u5206" }
      ]
    },
    {
      key: "stack",
      label: "\u53E0\u52A0\u7F5A\u724C",
      hint: "+2 \u53EF\u4EE5\u63A5 +2 / +4\uFF0C+4 \u53EF\u4EE5\u63A5 +4\uFF0C\u7D2F\u8BA1\u7ED9\u4E0B\u4E00\u4F4D",
      type: "toggle"
    }
  ],
  setup({ players, options, seed }) {
    const count = players.length;
    const state = {
      options: {
        target: [0, 250, 500].includes(options.target) ? options.target : 0,
        stack: options.stack === true
      },
      rng: seed,
      round: 1,
      phase: "play",
      hands: players.map(() => []),
      pile: [],
      discard: [],
      color: null,
      dir: 1,
      turn: 0,
      dealer: new Rng(seed ^ 51757).int(count),
      pending: null,
      drawn: null,
      window: null,
      called: players.map(() => false),
      scores: players.map(() => 0),
      events: [],
      eventSeq: 0,
      result: null,
      history: [],
      ready: players.map(() => false),
      ranking: null
    };
    deal3(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase === "roundOver")
      return state.ready.map((r, s) => r ? -1 : s).filter((s) => s >= 0);
    if (state.phase !== "play") return [];
    const out = [state.turn];
    const w = state.window;
    if (w) {
      for (let s = 0; s < n2(state); s++) if (s !== state.turn && !w.passed.includes(s)) out.push(s);
    }
    return out;
  },
  autoAdvance(state) {
    return state.phase === "play" && state.window ? { delayMs: WINDOW_MS, action: { type: "close" } } : null;
  },
  validate(state, seat, action) {
    if (seat === SYSTEM_SEAT) return action.type === "close" && state.window ? null : "\u65E0\u6548\u64CD\u4F5C";
    if (action.type === "ready") return state.phase === "roundOver" ? null : "\u672C\u5C40\u5C1A\u672A\u7ED3\u675F";
    if (state.phase !== "play") return "\u73B0\u5728\u4E0D\u80FD\u51FA\u724C";
    const w = state.window;
    switch (action.type) {
      case "catch":
        return w && seat !== w.seat ? null : "\u73B0\u5728\u6CA1\u6709\u53EF\u4EE5\u6293\u7684\u4EBA";
      case "uno":
        return w && seat === w.seat ? null : "\u73B0\u5728\u4E0D\u7528\u558A";
      case "pass":
        return w && seat !== state.turn && !w.passed.includes(seat) ? null : "\u65E0\u6548\u64CD\u4F5C";
      case "close":
        return "\u65E0\u6548\u64CD\u4F5C";
      default:
        break;
    }
    if (!TURN_ACTIONS.has(action.type)) return "\u672A\u77E5\u64CD\u4F5C";
    if (seat !== state.turn) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
    const p = state.pending;
    switch (action.type) {
      case "play": {
        const card = state.hands[seat].find((c) => c.id === action.card);
        if (!card) return "\u4F60\u6CA1\u6709\u8FD9\u5F20\u724C";
        if (state.drawn !== null && card.id !== state.drawn) return "\u53EA\u80FD\u6253\u51FA\u521A\u6478\u5230\u7684\u90A3\u5F20\u724C";
        if (p) {
          if (!state.options.stack) return p.kind === "wild4" ? "\u8BF7\u9009\u62E9\u63A5\u53D7\u6216\u8D28\u7591" : "\u8BF7\u5148\u6478\u724C";
          if (!stacksOn(card, p))
            return p.kind === "draw2" ? "\u53EA\u80FD\u63A5 +2 \u6216\u4E07\u80FD +4" : "\u53EA\u80FD\u63A5\u4E07\u80FD +4";
        } else if (!matches(card, state.discard.at(-1), state.color)) {
          return "\u8981\u51FA\u540C\u8272\u3001\u540C\u53F7\u6216\u540C\u7B26\u53F7\u7684\u724C";
        }
        if (isWild2(card) && !COLORS.includes(action.color)) return "\u8BF7\u9009\u62E9\u989C\u8272";
        if (action.uno !== void 0 && typeof action.uno !== "boolean") return "\u65E0\u6548\u64CD\u4F5C";
        return null;
      }
      case "draw":
        return state.drawn !== null ? "\u5DF2\u7ECF\u6478\u8FC7\u724C\u4E86" : null;
      case "keep":
        return state.drawn !== null ? null : "\u65E0\u6548\u64CD\u4F5C";
      case "challenge":
        return p && p.kind === "wild4" && p.challengeable ? null : "\u73B0\u5728\u4E0D\u80FD\u8D28\u7591";
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    if (action.type === "ready") {
      state.ready[seat] = true;
      if (state.ready.every(Boolean)) {
        state.round++;
        deal3(state);
      }
      return state;
    }
    const w = state.window;
    if (action.type === "close") {
      state.window = null;
      return state;
    }
    if (action.type === "catch") {
      pushEvent3(state, { type: "catch", seat, target: w.seat });
      state.window = null;
      drawCards(state, w.seat, UNO_PENALTY, "caught");
      return state;
    }
    if (action.type === "uno") {
      pushEvent3(state, { type: "uno", seat });
      state.called[seat] = true;
      state.window = null;
      return state;
    }
    if (action.type === "pass") {
      w.passed.push(seat);
      closeWindowIfDone(state);
      return state;
    }
    state.window = null;
    const p = state.pending;
    if (action.type === "challenge") {
      state.pending = null;
      pushEvent3(state, { type: "challenge", seat, target: p.from, guilty: p.guilty });
      if (p.guilty) {
        drawCards(state, p.from, p.amount, "challenge");
      } else {
        drawCards(state, seat, p.amount + 2, "challenge");
        state.turn = step(state, seat, 1);
      }
      return state;
    }
    if (action.type === "draw") {
      if (p) {
        state.pending = null;
        drawCards(state, seat, p.amount, "penalty");
        pushEvent3(state, { type: "skip", seat });
        state.turn = step(state, seat, 1);
        return state;
      }
      const got = drawCards(state, seat, 1, "draw");
      const card2 = got ? state.hands[seat].at(-1) : null;
      if (card2 && matches(card2, state.discard.at(-1), state.color)) {
        state.drawn = card2.id;
      } else {
        state.turn = step(state, seat, 1);
      }
      return state;
    }
    if (action.type === "keep") {
      state.drawn = null;
      pushEvent3(state, { type: "keep", seat });
      state.turn = step(state, seat, 1);
      return state;
    }
    const hand = state.hands[seat];
    const idx = hand.findIndex((c) => c.id === action.card);
    const [card] = hand.splice(idx, 1);
    const prevColor = state.color;
    const guilty = card.kind === "wild4" && prevColor !== null && hand.some((c) => c.color === prevColor);
    state.discard.push(card);
    state.color = isWild2(card) ? action.color : card.color;
    state.drawn = null;
    const uno = hand.length === 1 && action.uno === true;
    state.called[seat] = uno;
    pushEvent3(state, { type: "play", seat, card, color: state.color, uno });
    const next2 = step(state, seat, 1);
    if (hand.length === 0) {
      const extra = (p && stacksOn(card, p) ? p.amount : 0) + (card.kind === "draw2" ? 2 : card.kind === "wild4" ? 4 : 0);
      if (extra) drawCards(state, next2, extra, "penalty");
      endRound(state, seat);
      return state;
    }
    switch (card.kind) {
      case "skip":
        pushEvent3(state, { type: "skip", seat: next2 });
        state.turn = step(state, seat, 2);
        break;
      case "reverse":
        state.dir = state.dir === 1 ? -1 : 1;
        pushEvent3(state, { type: "reverse", seat });
        state.turn = n2(state) === 2 ? seat : step(state, seat, 1);
        break;
      case "draw2":
        if (state.options.stack) {
          state.pending = {
            amount: (p?.amount ?? 0) + 2,
            kind: "draw2",
            from: seat,
            challengeable: false,
            guilty: false
          };
          state.turn = next2;
        } else {
          drawCards(state, next2, 2, "penalty");
          pushEvent3(state, { type: "skip", seat: next2 });
          state.turn = step(state, seat, 2);
        }
        break;
      case "wild4":
        state.pending = {
          amount: (p?.amount ?? 0) + 4,
          kind: "wild4",
          from: seat,
          challengeable: !p,
          guilty
        };
        state.turn = next2;
        break;
      default:
        state.turn = next2;
        break;
    }
    if (hand.length === 1 && !uno) state.window = { seat, passed: [] };
    return state;
  },
  view(state, seat) {
    const me = seat !== null && seat >= 0 ? state.hands[seat] : null;
    const p = state.pending;
    return {
      seat,
      phase: state.phase,
      round: state.round,
      options: state.options,
      hand: me ?? [],
      counts: state.hands.map((h) => h.length),
      top: state.discard.at(-1),
      under: state.discard.slice(-4, -1),
      discardCount: state.discard.length,
      pileCount: state.pile.length,
      color: state.color,
      dir: state.dir,
      turn: state.phase === "play" ? state.turn : null,
      dealer: state.dealer,
      // guilty 是隐藏信息（出牌人手里的牌），不能发给任何人
      pending: p ? { amount: p.amount, kind: p.kind, from: p.from, challengeable: p.challengeable } : null,
      drawn: seat === state.turn ? state.drawn : null,
      deciding: state.drawn !== null,
      window: state.window ? { seat: state.window.seat, passed: [...state.window.passed] } : null,
      called: state.called,
      scores: state.scores,
      events: state.events,
      result: state.result,
      history: state.history,
      ready: state.ready,
      ranking: state.ranking
    };
  },
  isOver: (state) => state.phase === "matchOver",
  bot: ocBot,
  aiPrompt: ocAiPrompt
};

// ../../packages/engine/src/mahjong/tiles.ts
var MJ_SUITS = ["wan", "tiao", "tong"];
var MJ_SUIT_LABEL = { wan: "\u4E07", tiao: "\u6761", tong: "\u7B52" };
var KINDS = 27;
function tileOf(id) {
  const suitIndex2 = Math.floor(id / 36);
  return { id, suit: MJ_SUITS[suitIndex2], rank: Math.floor(id % 36 / 4) + 1 };
}
function createTiles() {
  return Array.from({ length: 108 }, (_, id) => tileOf(id));
}
function suitIndex(suit) {
  return MJ_SUITS.indexOf(suit);
}
function kindOf(t) {
  return suitIndex(t.suit) * 9 + t.rank - 1;
}
function kindSuit(kind) {
  return MJ_SUITS[Math.floor(kind / 9)];
}
function kindRank(kind) {
  return kind % 9 + 1;
}
function tileName(t) {
  return `${t.rank}${MJ_SUIT_LABEL[t.suit]}`;
}
function countKinds(tiles) {
  const c = new Array(KINDS).fill(0);
  for (const t of tiles) c[kindOf(t)]++;
  return c;
}
function sortTiles(tiles, que = null) {
  const order2 = (s) => s === que ? 9 : suitIndex(s);
  return [...tiles].sort((a, b) => order2(a.suit) - order2(b.suit) || a.rank - b.rank || a.id - b.id);
}
function suitsOf(tiles) {
  return new Set(tiles.map((t) => t.suit));
}

// ../../packages/engine/src/mahjong/analysis.ts
var total = (c) => c.reduce((a, b) => a + b, 0);
function standardDecomps(counts2, setsNeeded) {
  if (total(counts2) !== setsNeeded * 3 + 2) return [];
  const c = [...counts2];
  const out = [];
  const sets = [];
  const rec = (i, pair) => {
    while (i < KINDS && c[i] === 0) i++;
    if (i === KINDS) {
      if (pair >= 0 && sets.length === setsNeeded) out.push({ pair, sets: [...sets] });
      return;
    }
    if (sets.length > setsNeeded) return;
    if (pair < 0 && c[i] >= 2) {
      c[i] -= 2;
      rec(i, i);
      c[i] += 2;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      sets.push({ type: "pung", kind: i });
      rec(i, pair);
      sets.pop();
      c[i] += 3;
    }
    if (i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--;
      c[i + 1]--;
      c[i + 2]--;
      sets.push({ type: "chow", kind: i });
      rec(i, pair);
      sets.pop();
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
    }
  };
  rec(0, -1);
  return out;
}
function isStandardWin(counts2, setsNeeded) {
  if (total(counts2) !== setsNeeded * 3 + 2) return false;
  const c = [...counts2];
  const rec = (i, sets, hasPair) => {
    while (i < KINDS && c[i] === 0) i++;
    if (i === KINDS) return hasPair && sets === setsNeeded;
    let ok = false;
    if (!hasPair && c[i] >= 2) {
      c[i] -= 2;
      ok = rec(i, sets, true);
      c[i] += 2;
      if (ok) return true;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      ok = rec(i, sets + 1, hasPair);
      c[i] += 3;
      if (ok) return true;
    }
    if (i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--;
      c[i + 1]--;
      c[i + 2]--;
      ok = rec(i, sets + 1, hasPair);
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
    }
    return ok;
  };
  return rec(0, 0, false);
}
function isSevenPairs(counts2, melds) {
  return melds === 0 && total(counts2) === 14 && counts2.every((n3) => n3 % 2 === 0);
}
function isWinningShape(counts2, melds) {
  return isStandardWin(counts2, 4 - melds) || isSevenPairs(counts2, melds);
}
var suitCache = /* @__PURE__ */ new Map();
function suitPartials(counts2, off) {
  let key2 = 0;
  for (let i = off + 8; i >= off; i--) key2 = key2 * 5 + counts2[i];
  const hit = suitCache.get(key2);
  if (hit) return hit;
  const c = counts2.slice(off, off + 9);
  const found = /* @__PURE__ */ new Map();
  const rec = (i, m, t, p) => {
    while (i < 9 && c[i] === 0) i++;
    if (i === 9) {
      found.set(`${m},${t},${p}`, [m, t, p]);
      return;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      rec(i, m + 1, t, p);
      c[i] += 3;
    }
    if (i <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--;
      c[i + 1]--;
      c[i + 2]--;
      rec(i, m + 1, t, p);
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
    }
    if (c[i] >= 2) {
      c[i] -= 2;
      if (p === 0) rec(i, m, t, 1);
      rec(i, m, t + 1, p);
      c[i] += 2;
    }
    if (i <= 7 && c[i + 1] > 0) {
      c[i]--;
      c[i + 1]--;
      rec(i, m, t + 1, p);
      c[i]++;
      c[i + 1]++;
    }
    if (i <= 6 && c[i + 2] > 0) {
      c[i]--;
      c[i + 2]--;
      rec(i, m, t + 1, p);
      c[i]++;
      c[i + 2]++;
    }
    c[i]--;
    rec(i, m, t, p);
    c[i]++;
  };
  rec(0, 0, 0, 0);
  const all = [...found.values()];
  const front = all.filter(
    (a) => !all.some(
      (b) => b !== a && b[0] >= a[0] && b[1] >= a[1] && b[2] >= a[2] && (b[0] > a[0] || b[1] > a[1] || b[2] > a[2])
    )
  );
  suitCache.set(key2, front);
  return front;
}
function shantenStandard(counts2, melds) {
  const parts = [suitPartials(counts2, 0), suitPartials(counts2, 9), suitPartials(counts2, 18)];
  const n3 = total(counts2);
  let best = Infinity;
  for (const a of parts[0])
    for (const b of parts[1])
      for (const d of parts[2]) {
        const sets = a[0] + b[0] + d[0];
        const m = melds + sets;
        const t = Math.min(a[1] + b[1] + d[1], Math.max(0, 4 - m));
        const p = a[2] + b[2] + d[2] > 0 ? 1 : 0;
        const free = n3 - 3 * sets - 2 * t - 2 * p;
        const seeds = Math.max(0, 4 - m - t) + (1 - p);
        const s = 8 - 2 * m - t - p + Math.max(0, seeds - free);
        if (s < best) best = s;
      }
  return best;
}
function shantenSevenPairs(counts2) {
  let pairs = 0;
  let singles = 0;
  for (const n3 of counts2) {
    pairs += n3 >> 1;
    singles += n3 & 1;
  }
  pairs = Math.min(7, pairs);
  return 6 - pairs + Math.max(0, 7 - pairs - singles);
}
function shanten(counts2, melds) {
  const std = shantenStandard(counts2, melds);
  return melds === 0 ? Math.min(std, shantenSevenPairs(counts2)) : std;
}
function waitingKinds(counts2, melds, allowed) {
  const out = [];
  const c = [...counts2];
  for (let k = 0; k < KINDS; k++) {
    if (c[k] >= 4 || allowed && !allowed(k)) continue;
    c[k]++;
    if (isWinningShape(c, melds)) out.push(k);
    c[k]--;
  }
  return out;
}

// ../../packages/engine/src/games/sichuan/bot.ts
function connectivity(tiles, t) {
  let s = 0;
  for (const o of tiles) {
    if (o.id === t.id || o.suit !== t.suit) continue;
    const d = Math.abs(o.rank - t.rank);
    if (d === 0) s += 2;
    else if (d === 1) s += 1;
    else if (d === 2) s += 0.5;
  }
  return s;
}
function suitWeakness(hand, suit) {
  const ts = hand.filter((t) => t.suit === suit);
  return ts.length * 10 + ts.reduce((a, t) => a + connectivity(ts, t), 0);
}
function chooseExchange(hand) {
  const suits = MJ_SUITS.filter((s) => hand.filter((t) => t.suit === s).length >= 3);
  const suit = [...suits].sort((a, b) => suitWeakness(hand, a) - suitWeakness(hand, b))[0];
  const ts = hand.filter((t) => t.suit === suit);
  return [...ts].sort((a, b) => connectivity(ts, a) - connectivity(ts, b) || a.id - b.id).slice(0, 3).map((t) => t.id);
}
function chooseQue(hand) {
  return [...MJ_SUITS].sort((a, b) => suitWeakness(hand, a) - suitWeakness(hand, b))[0];
}
function usefulCounts(tiles, que) {
  return countKinds(que ? tiles.filter((t) => t.suit !== que) : tiles);
}
function evalDiscard(counts2, melds, visible, que) {
  const s = shanten(counts2, melds);
  let ukeire = 0;
  for (let k = 0; k < KINDS; k++) {
    if (que && kindSuit(k) === que) continue;
    const left = 4 - visible[k];
    if (left <= 0) continue;
    counts2[k]++;
    if (shanten(counts2, melds) < s) ukeire += left;
    counts2[k]--;
  }
  return { s, ukeire };
}
function sichuanBot(view, seat, rng) {
  const L = view.legal;
  if (!L) return { type: "pass" };
  if (L.ready) return { type: "ready" };
  if (L.exchange) return { type: "exchange", tiles: chooseExchange(view.hand) };
  if (L.que) return { type: "que", suit: chooseQue(view.hand) };
  if (L.hu) return { type: "hu" };
  const me = view.players[seat];
  const que = me.que;
  const hand = view.hand;
  const melds = me.melds.length;
  const visible = view.visible;
  if (view.window) {
    const tile = view.window.tile;
    const kind = kindOf(tile);
    const base = usefulCounts(hand, que);
    const now = shanten(base, melds);
    if (L.gang.length) {
      const c = [...base];
      c[kind] = 0;
      if (shanten(c, melds + 1) <= now) return { type: "gang" };
    }
    if (L.peng) {
      const c = [...base];
      c[kind] -= 2;
      let best2 = 99;
      for (let k = 0; k < KINDS; k++) {
        if (c[k] === 0) continue;
        c[k]--;
        best2 = Math.min(best2, shanten(c, melds + 1));
        c[k]++;
      }
      const pairs = base.filter((n3) => n3 >= 2).length;
      if (best2 < now || best2 === now && pairs >= 3 && rng.next() < 0.6) return { type: "peng" };
    }
    return { type: "pass" };
  }
  const qTiles = que ? hand.filter((t) => t.suit === que) : [];
  if (qTiles.length) {
    const pick = [...qTiles].sort(
      (a, b) => connectivity(qTiles, a) - connectivity(qTiles, b) || Math.abs(5 - b.rank) - Math.abs(5 - a.rank)
    )[0];
    return { type: "discard", tile: pick.id };
  }
  const counts2 = usefulCounts(hand, que);
  if (L.gang.length) {
    for (const g of L.gang) {
      const t = hand.find((x) => x.id === g.tile);
      const k = kindOf(t);
      const c = [...counts2];
      if (g.type === "an") {
        c[k] = 0;
        if (shanten(c, melds + 1) <= shanten(counts2, melds) - 0)
          return { type: "gang", tile: g.tile };
      } else {
        c[k] -= 1;
        if (shanten(c, melds) <= shanten(counts2, melds)) return { type: "gang", tile: g.tile };
      }
    }
  }
  const suitCount = /* @__PURE__ */ new Map();
  for (const t of [...hand, ...me.melds.flatMap((m) => m.tiles)]) {
    if (t.suit !== que) suitCount.set(t.suit, (suitCount.get(t.suit) ?? 0) + 1);
  }
  const sorted = [...suitCount.entries()].sort((a, b) => a[1] - b[1]);
  const minorSuit = suitCount.size === 2 && (sorted[0][1] <= 3 || sorted[1][1] >= 9) ? sorted[0][0] : null;
  const minorWeight = minorSuit ? sorted[1][1] >= 10 ? 28 : 12 : 0;
  let best = null;
  const tried = /* @__PURE__ */ new Set();
  for (const id of L.discard) {
    const t = hand.find((x) => x.id === id);
    const k = kindOf(t);
    if (tried.has(k)) continue;
    tried.add(k);
    const c = [...counts2];
    c[k]--;
    const { s, ukeire } = evalDiscard(c, melds, visible, que);
    const r = kindRank(k);
    let score = s * 1e3 - ukeire * 10;
    if (r === 1 || r === 9) score -= 3;
    if (minorSuit && t.suit === minorSuit) score -= minorWeight;
    score += rng.next();
    if (!best || score < best.score) best = { id, score };
  }
  return { type: "discard", tile: best.id };
}

// ../../packages/engine/src/games/sichuan/ai.ts
var tilesText = (tiles) => tiles.length ? [...tiles].sort((a, b) => kindOf(a) - kindOf(b)).map(tileName).join(" ") : "\uFF08\u65E0\uFF09";
var meldText = (m) => `${m.type === "kong" ? "\u6760" : "\u78B0"}${tileName(m.tiles[0])}`;
function scAiPrompt(view, seat, rng) {
  const L = view.legal;
  if (!L || L.ready || L.exchange) return null;
  const rec = sichuanBot(view, seat, rng);
  const me = view.players[seat];
  const lines = [
    "\u56DB\u5DDD\u9EBB\u5C06\uFF08\u8840\u6218\u5230\u5E95\uFF09\uFF1A\u53EA\u6709\u4E07\u3001\u6761\u3001\u7B52\uFF1B\u5FC5\u987B\u5B9A\u7F3A\u4E00\u95E8\uFF0C\u7F3A\u95E8\u7684\u724C\u6253\u5B8C\u624D\u80FD\u80E1\uFF1B\u4E00\u5BB6\u80E1\u4E86\u5176\u4F59\u7EE7\u7EED\u3002"
  ];
  lines.push(
    `\u4F60\u7684\u624B\u724C\uFF1A${tilesText(view.hand)}${view.drawn !== null ? `\uFF08\u521A\u6478\u5230 ${tileName(view.hand.find((t) => t.id === view.drawn) ?? view.hand[0])}\uFF09` : ""}`
  );
  if (me.que) lines.push(`\u4F60\u5B9A\u7F3A\uFF1A${MJ_SUIT_LABEL[me.que]}`);
  if (me.melds.length) lines.push(`\u4F60\u7684\u78B0\u6760\uFF1A${me.melds.map(meldText).join("\uFF0C")}`);
  for (const d of [1, 2, 3]) {
    const s = (seat + d) % 4;
    const p = view.players[s];
    const parts = [`${seatName(seat, s, 4)}\uFF1A\u624B\u724C ${p.handCount} \u5F20`];
    if (p.que) parts.push(`\u7F3A${MJ_SUIT_LABEL[p.que]}`);
    if (p.melds.length) parts.push(`\u78B0\u6760 ${p.melds.map(meldText).join(" ")}`);
    if (p.river.length)
      parts.push(
        `\u6700\u8FD1\u6253\u51FA ${p.river.slice(-6).map((r2) => tileName(r2.tile)).join(" ")}`
      );
    if (p.won) parts.push("\u5DF2\u80E1");
    lines.push(parts.join("\uFF0C"));
  }
  lines.push(`\u724C\u5899\u5269 ${view.wallCount} \u5F20\u3002`);
  const options = [];
  if (L.que) {
    lines.unshift("\u9636\u6BB5\uFF1A\u5B9A\u7F3A\uFF08\u9009\u4E00\u95E8\u82B1\u8272\uFF0C\u4E4B\u540E\u5FC5\u987B\u5148\u628A\u8FD9\u95E8\u6253\u5B8C\uFF09\u3002");
    for (const suit of ["wan", "tiao", "tong"]) {
      const n3 = view.hand.filter((t) => t.suit === suit).length;
      options.push({
        label: `\u5B9A\u7F3A${MJ_SUIT_LABEL[suit]}\uFF08\u624B\u91CC\u6709 ${n3} \u5F20\uFF09`,
        action: { type: "que", suit }
      });
    }
    return { situation: lines.join("\n"), options: withRecommended(rec, options) };
  }
  if (view.window?.tile) {
    lines.push(
      `${view.window.source !== null ? seatName(seat, view.window.source, 4) : "\u6709\u4EBA"}\u6253\u51FA\u4E86 ${tileName(view.window.tile)}\uFF0C\u4F60\u53EF\u4EE5\u9009\u62E9\uFF1A`
    );
  }
  if (L.hu) options.push({ label: "\u80E1\u724C", action: { type: "hu" } });
  if (L.mustHu) return { situation: lines.join("\n"), options: withRecommended(rec, options) };
  if (view.window) {
    if (L.gang.length)
      options.push({ label: `\u6760 ${tileName(view.window.tile)}`, action: { type: "gang" } });
    if (L.peng)
      options.push({ label: `\u78B0 ${tileName(view.window.tile)}`, action: { type: "peng" } });
  } else {
    for (const g of L.gang) {
      const t = view.hand.find((x) => x.id === g.tile);
      options.push({
        label: `${g.type === "an" ? "\u6697\u6760" : "\u8865\u6760"} ${t ? tileName(t) : ""}`,
        action: { type: "gang", tile: g.tile }
      });
    }
  }
  if (L.pass) options.push({ label: L.hu ? "\u8FC7\uFF08\u4E0D\u80E1\uFF09" : "\u8FC7", action: { type: "pass" } });
  const seenKind = /* @__PURE__ */ new Set();
  for (const id of L.discard) {
    const t = view.hand.find((x) => x.id === id);
    if (!t || seenKind.has(kindOf(t))) continue;
    seenKind.add(kindOf(t));
    options.push({ label: `\u6253\u51FA ${tileName(t)}`, action: { type: "discard", tile: id } });
  }
  if (!options.length) return null;
  let r = rec;
  if (rec.type === "discard") {
    const t = view.hand.find((x) => x.id === rec.tile);
    const same = options.find(
      (o) => o.action.type === "discard" && t && view.hand.find(
        (x) => x.id === o.action.tile && kindOf(x) === kindOf(t)
      )
    );
    if (same) r = same.action;
  }
  return { situation: lines.join("\n"), options: withRecommended(r, options, 40) };
}

// ../../packages/engine/src/games/sichuan/log.ts
var CN_RANK = ["", "\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u4E03", "\u516B", "\u4E5D"];
var DIR_LABEL = {
  next: "\u987A\u65F6\u9488",
  prev: "\u9006\u65F6\u9488",
  across: "\u5BF9\u5BB6\u4E92\u6362"
};
var KONG_LABEL = { an: "\u6697\u6760", zhi: "\u6760", ba: "\u8865\u6760" };
function scKindLabel(kind) {
  return `${CN_RANK[kindRank(kind)]}${MJ_SUIT_LABEL[kindSuit(kind)]}`;
}
function tileLabel(t) {
  return `${CN_RANK[t.rank]}${MJ_SUIT_LABEL[t.suit]}`;
}
function describeSichuan(prev, next2, seat, action) {
  const out = [];
  if (next2.round !== prev.round) out.push({ seat: null, text: `\u7B2C ${next2.round} \u76D8\u5F00\u59CB` });
  if (action.type === "discard") {
    const tile = prev.players[seat].hand.find((t) => t.id === action.tile);
    if (tile) out.push({ seat, text: `\u6253\u51FA ${tileLabel(tile)}` });
  }
  for (const e of next2.events) {
    if (e.seq <= prev.eventSeq) continue;
    switch (e.type) {
      case "exchange":
        out.push({ seat: null, text: `\u6362\u4E09\u5F20\u5B8C\u6210\uFF08${DIR_LABEL[e.dir]}\uFF09` });
        break;
      case "que":
        next2.players.forEach((p, s) => {
          if (p.que) out.push({ seat: s, text: `\u5B9A\u7F3A ${MJ_SUIT_LABEL[p.que]}` });
        });
        break;
      case "peng": {
        const meld = next2.players[e.seat].melds.findLast((m) => m.type === "pung");
        out.push({ seat: e.seat, text: meld ? `\u78B0 ${scKindLabel(meld.kind)}` : "\u78B0" });
        break;
      }
      case "gang": {
        const type = e.kongType ?? "zhi";
        const meld = next2.players[e.seat].melds.findLast(
          (m) => m.type === "kong" && m.kongType === type
        );
        const label = KONG_LABEL[type];
        out.push({ seat: e.seat, text: meld ? `${label} ${scKindLabel(meld.kind)}` : label });
        break;
      }
      case "zimo":
      case "hu":
      case "rob": {
        const won = next2.players[e.seat].won;
        const verb = e.type === "zimo" ? "\u81EA\u6478" : e.type === "rob" ? "\u62A2\u6760\u80E1" : "\u80E1";
        const detail = won ? ` ${tileLabel(won.tile)}\uFF0C${won.score.fanCharged} \u756A` : "";
        out.push({ seat: e.seat, text: `${verb}${detail}` });
        break;
      }
    }
  }
  const ended = (s) => s.phase === "roundOver" || s.phase === "matchOver";
  if (!ended(prev) && ended(next2) && next2.result) {
    out.push({
      seat: null,
      text: next2.result.reason === "wall" ? `\u7B2C ${next2.result.round} \u76D8\u7ED3\u675F\uFF1A\u724C\u5899\u6478\u5B8C` : `\u7B2C ${next2.result.round} \u76D8\u7ED3\u675F`
    });
  }
  return out;
}

// ../../packages/engine/src/games/sichuan/scoring.ts
var FAN_CAP = 5;
function scoreOf(fan, baseScore, cap = FAN_CAP) {
  const f = Math.max(1, Math.min(fan, cap));
  return baseScore * 2 ** (f - 1);
}
var isTerminal = (kind) => kindRank(kind) === 1 || kindRank(kind) === 9;
var is258 = (kind) => [2, 5, 8].includes(kindRank(kind));
function combinedCounts(concealed, melds) {
  const c = [...concealed];
  for (const m of melds) c[m.kind] += m.type === "kong" ? 4 : 3;
  return c;
}
function standardValue(d, melds, qingyise, roots, jingoudiaoOn, concealedTotal) {
  const sets = [...d.sets, ...melds.map((m) => ({ type: "pung", kind: m.kind }))];
  const duidui = sets.every((s) => s.type === "pung");
  const yaojiu = isTerminal(d.pair) && sets.every(
    (s) => s.type === "pung" ? isTerminal(s.kind) : kindRank(s.kind) === 1 || kindRank(s.kind) === 7
  );
  const jiang = duidui && is258(d.pair) && sets.every((s) => is258(s.kind));
  const matched = [["pinghu", 1]];
  if (duidui) matched.push(["duidui", 2]);
  if (qingyise) matched.push(["qingyise", 3]);
  if (yaojiu) matched.push(["quanyaojiu", 3]);
  if (qingyise && yaojiu) matched.push(["qingyaojiu", 4]);
  if (qingyise && duidui) matched.push(["qingdui", 4]);
  if (jiang) matched.push(["jiangdui", 4]);
  const top = Math.max(...matched.map((m) => m[1]));
  const jingoudiao = jingoudiaoOn && concealedTotal === 2;
  return {
    skeleton: "standard",
    patterns: matched.filter((m) => m[1] === top).map((m) => m[0]),
    patternFan: top,
    roots,
    jingoudiao,
    base: top + roots + (jingoudiao ? 1 : 0)
  };
}
function evaluateHand(concealed, melds, opts = { jingoudiao: false }) {
  const all = combinedCounts(concealed, melds);
  const suits = [0, 1, 2].filter((s) => all.slice(s * 9, s * 9 + 9).some((n3) => n3 > 0));
  if (suits.length > 2) return null;
  const qingyise = suits.length === 1;
  let rootCount = 0;
  for (let k = 0; k < KINDS; k++) if (all[k] === 4) rootCount++;
  const concealedTotal = concealed.reduce((a, b) => a + b, 0);
  let best = null;
  for (const d of standardDecomps(concealed, 4 - melds.length)) {
    const v = standardValue(d, melds, qingyise, rootCount, opts.jingoudiao, concealedTotal);
    if (!best || v.base > best.base) best = v;
  }
  if (isSevenPairs(concealed, melds.length)) {
    const has4 = concealed.some((n3) => n3 === 4);
    const matched = [];
    if (!has4) matched.push(["anqidui", 3]);
    if (has4) matched.push(["longqidui", 4]);
    if (qingyise) matched.push(["qingqidui", 4]);
    const top = Math.max(...matched.map((m) => m[1]));
    let charged = matched.filter((m) => m[1] === top).map((m) => m[0]);
    let absorb = charged.length === 1 && charged[0] === "longqidui";
    if (charged.includes("longqidui") && charged.length > 1) {
      charged = charged.filter((p) => p !== "longqidui");
      absorb = false;
    }
    const roots = Math.max(0, rootCount - (absorb ? 1 : 0));
    const v = {
      skeleton: "qidui",
      patterns: charged,
      patternFan: top,
      roots,
      jingoudiao: false,
      base: top + roots
    };
    if (!best || v.base >= best.base) best = v;
  }
  return best;
}
function scoreWin(value2, ctx, baseScore) {
  const items = value2.patterns.map((id, i) => ({
    id,
    fan: i === 0 ? value2.patternFan : 0
  }));
  if (value2.roots > 0) items.push({ id: "gen", fan: value2.roots });
  if (value2.jingoudiao) items.push({ id: "jingoudiao", fan: 1 });
  if (ctx.afterKong && ctx.selfDrawn) items.push({ id: "gangshanghua", fan: 1 });
  if (ctx.afterKong && !ctx.selfDrawn && !ctx.robbing) items.push({ id: "gangshangpao", fan: 1 });
  if (ctx.robbing) items.push({ id: "qianggang", fan: 1 });
  if (ctx.haidi && ctx.selfDrawn) items.push({ id: "haidi", fan: 1 });
  if (ctx.tianhu) items.push({ id: "tianhu", fan: 4 });
  if (ctx.dihu) items.push({ id: "dihu", fan: 4 });
  const fanRaw = items.reduce((a, b) => a + b.fan, 0);
  const fanCharged = Math.min(fanRaw, FAN_CAP);
  return {
    skeleton: value2.skeleton,
    items,
    fanRaw,
    fanCharged,
    points: scoreOf(fanRaw, baseScore)
  };
}

// ../../packages/engine/src/games/sichuan/coach/oppfeatures.ts
var OPP_KIND_BLOCKS = 7;
var OPP_SCALARS = 9;
var OPP_FEATURES = OPP_KIND_BLOCKS * KINDS + OPP_SCALARS;

// ../../packages/engine/src/games/sichuan/index.ts
var N3 = 4;
var others = (s) => [1, 2, 3].map((d) => (s + d) % N3);
var hasQue = (p) => p.que !== null && p.hand.some((t) => t.suit === p.que);
var meldShapes = (p) => p.melds.map((m) => ({ type: m.type, kind: m.kind }));
var countOfKind = (tiles, kind) => tiles.filter((t) => kindOf(t) === kind).length;
function pushEvent4(state, e) {
  state.events.push({ ...e, seq: ++state.eventSeq });
  if (state.events.length > 16) state.events.shift();
}
function addLedger(state, from, to, amount, clause) {
  state.ledger.push({ from, to, amount, clause });
  return state.ledger.length - 1;
}
function activeSeats(state) {
  return [0, 1, 2, 3].filter((s) => !state.players[s].won);
}
function nextActive2(state, from) {
  for (let d = 1; d <= N3; d++) {
    const s = (from + d) % N3;
    if (!state.players[s].won) return s;
  }
  return from;
}
function winValue(state, p, extra) {
  const tiles = extra ? [...p.hand, extra] : p.hand;
  if (p.que && tiles.some((t) => t.suit === p.que)) return null;
  return evaluateHand(countKinds(tiles), meldShapes(p), { jingoudiao: state.options.jingoudiao });
}
function deal4(state) {
  const rng = new Rng(state.rng);
  const wall = rng.shuffle(createTiles());
  state.exchangeDir = state.options.exchange ? ["next", "prev", "across"][rng.int(3)] : null;
  state.rng = rng.state;
  state.players = [0, 1, 2, 3].map(() => ({
    hand: [],
    melds: [],
    river: [],
    que: null,
    won: null,
    passHu: false,
    afterKong: false,
    lastReceipt: null,
    hasDrawn: false
  }));
  for (let i = 0; i < 13; i++)
    for (let s = 0; s < N3; s++) state.players[(state.dealer + s) % N3].hand.push(wall.shift());
  state.players[state.dealer].hand.push(wall.shift());
  state.wall = wall;
  state.turn = state.dealer;
  state.drawnThisTurn = null;
  state.canSelfHu = true;
  state.mustHuSelf = false;
  state.dihuChance = false;
  state.exchanged = null;
  state.lastDiscard = null;
  state.discards = 0;
  state.claimsOrKongs = 0;
  state.receipts = [];
  state.ledger = [];
  state.groups = 0;
  state.firstGroup = null;
  state.result = null;
  state.ready = [false, false, false, false];
  state.events = [];
  const kind = state.options.exchange ? "exchange" : "dingque";
  state.phase = kind;
  state.window = newWindow(kind, [0, 1, 2, 3]);
}
function newWindow(kind, seats) {
  return {
    kind,
    required: [0, 1, 2, 3].map((s) => seats.includes(s)),
    decisions: [null, null, null, null],
    options: [null, null, null, null],
    mustHu: [false, false, false, false],
    source: null,
    tile: null,
    afterKong: false,
    timely: false
  };
}
function windowDone(w) {
  return w.required.every((r, s) => !r || w.decisions[s] !== null);
}
function waitingIn(w, seat) {
  return w.required[seat] && w.decisions[seat] === null;
}
function draw(state, seat, replacement) {
  if (state.wall.length === 0) {
    endRound2(state, "wall");
    return;
  }
  const p = state.players[seat];
  state.mustHuSelf = state.wall.length <= 4;
  state.dihuChance = !replacement && seat !== state.dealer && !p.hasDrawn && state.claimsOrKongs === 0;
  const tile = state.wall.shift();
  p.hand.push(tile);
  p.hasDrawn = true;
  p.passHu = false;
  if (!replacement) {
    p.afterKong = false;
    p.lastReceipt = null;
  }
  state.turn = seat;
  state.drawnThisTurn = tile.id;
  state.canSelfHu = true;
  state.window = null;
}
function closeDiscarderKong(state, seat) {
  state.players[seat].afterKong = false;
  state.players[seat].lastReceipt = null;
}
function recordWinGroup(state, seats, supplier) {
  if (!state.firstGroup) state.firstGroup = { seats, supplier };
}
function finishIfThree(state) {
  if (state.players.filter((p) => p.won).length >= 3) {
    endRound2(state, "three");
    return true;
  }
  return false;
}
function openClaims(state, discarder, tile) {
  const kind = kindOf(tile);
  const w = newWindow("claims", []);
  w.source = discarder;
  w.tile = tile;
  w.afterKong = state.players[discarder].afterKong;
  const mustWindow = state.wall.length <= 4;
  let anyChoice = false;
  for (const s of others(discarder)) {
    const p = state.players[s];
    if (p.won) continue;
    w.required[s] = true;
    const opts = [];
    const blocked = hasQue(p) || tile.suit === p.que;
    if (!blocked) {
      const canHu = !!winValue(state, p, tile);
      if (canHu && mustWindow) {
        w.mustHu[s] = true;
        w.options[s] = ["hu"];
        anyChoice = true;
        continue;
      }
      if (canHu && !p.passHu) opts.push("hu");
      const n3 = countOfKind(p.hand, kind);
      if (n3 === 3 && state.wall.length > 0) opts.push("gang");
      if (n3 >= 2) opts.push("peng");
    }
    if (opts.length === 0) {
      w.decisions[s] = { type: "pass" };
      w.options[s] = ["pass"];
    } else {
      w.options[s] = [...opts, "pass"];
      anyChoice = true;
    }
  }
  if (!anyChoice) {
    closeDiscarderKong(state, discarder);
    draw(state, nextActive2(state, discarder), false);
    return;
  }
  state.window = w;
}
function payKong(state, seat, type, from, timely) {
  const entries = [];
  if (type === "an") {
    for (const s of others(seat))
      if (!state.players[s].won) entries.push(addLedger(state, s, seat, 2, "kong.xia_yu"));
  } else if (type === "zhi") {
    entries.push(addLedger(state, from, seat, 2, "kong.gua_feng_zhi"));
  } else if (timely) {
    for (const s of others(seat))
      if (!state.players[s].won) entries.push(addLedger(state, s, seat, 1, "kong.gua_feng_ba"));
  }
  const p = state.players[seat];
  p.afterKong = true;
  if (entries.length) {
    const gross = entries.reduce((a, i) => a + state.ledger[i].amount, 0);
    state.receipts.push({ seat, entries, gross, transferred: 0 });
    p.lastReceipt = state.receipts.length - 1;
  } else {
    p.lastReceipt = null;
  }
  state.claimsOrKongs++;
  pushEvent4(state, { type: "gang", seat, from, kongType: type });
}
function completeBa(state, seat, tile, timely) {
  const p = state.players[seat];
  const meld = p.melds.find((m) => m.type === "pung" && m.kind === kindOf(tile));
  meld.type = "kong";
  meld.kongType = "ba";
  meld.tiles = [...meld.tiles, tile];
  payKong(state, seat, "ba", null, timely);
  draw(state, seat, true);
}
function ronWins(state, winners, supplier, tile, robbing, afterKong) {
  const group = ++state.groups;
  const supplierP = state.players[supplier];
  for (const s of winners) {
    const p = state.players[s];
    const value2 = winValue(state, p, tile);
    const score = scoreWin(
      value2,
      {
        selfDrawn: false,
        afterKong: afterKong && !robbing,
        robbing,
        haidi: false,
        tianhu: false,
        dihu: false
      },
      state.options.baseScore
    );
    p.won = { seat: s, group, selfDrawn: false, tile, from: supplier, score };
    addLedger(state, supplier, s, score.points, "pay.dianpao");
    pushEvent4(state, { type: robbing ? "rob" : "hu", seat: s, from: supplier });
  }
  if (!robbing && afterKong && supplierP.lastReceipt !== null) {
    const r = state.receipts[supplierP.lastReceipt];
    if (r.gross > 0) {
      for (const s of winners) addLedger(state, supplier, s, r.gross, "pay.hujiao_zhuanyi");
      r.transferred += r.gross * winners.length;
    }
  }
  recordWinGroup(state, winners, winners.length === 1 ? null : supplier);
}
function resolveWindow(state) {
  const w = state.window;
  const dec = (s) => w.decisions[s];
  const order2 = others(w.source);
  const huSeats = order2.filter((s) => dec(s)?.type === "hu");
  for (const s of order2) {
    if (w.options[s]?.includes("hu") && dec(s)?.type !== "hu") state.players[s].passHu = true;
  }
  const source = w.source;
  const tile = w.tile;
  state.window = null;
  if (w.kind === "rob") {
    if (huSeats.length) {
      state.players[source].river.push({ tile, claimedBy: huSeats });
      ronWins(state, huSeats, source, tile, true, false);
      closeDiscarderKong(state, source);
      if (!finishIfThree(state)) draw(state, nextActive2(state, source), false);
    } else {
      completeBa(state, source, tile, w.timely);
    }
    return;
  }
  const discarder = state.players[source];
  const riverIdx = discarder.river.length - 1;
  if (huSeats.length) {
    discarder.river[riverIdx].claimedBy = huSeats;
    ronWins(state, huSeats, source, tile, false, w.afterKong);
    closeDiscarderKong(state, source);
    if (!finishIfThree(state)) draw(state, nextActive2(state, source), false);
    return;
  }
  const gangSeat = order2.find((s) => dec(s)?.type === "gang");
  if (gangSeat !== void 0) {
    discarder.river.pop();
    state.lastDiscard = null;
    closeDiscarderKong(state, source);
    const p = state.players[gangSeat];
    const kind = kindOf(tile);
    const own = p.hand.filter((t) => kindOf(t) === kind);
    p.hand = p.hand.filter((t) => kindOf(t) !== kind);
    p.melds.push({ type: "kong", kongType: "zhi", kind, tiles: [...own, tile], from: source });
    payKong(state, gangSeat, "zhi", source, false);
    draw(state, gangSeat, true);
    return;
  }
  const pengSeat = order2.find((s) => dec(s)?.type === "peng");
  if (pengSeat !== void 0) {
    discarder.river.pop();
    state.lastDiscard = null;
    closeDiscarderKong(state, source);
    const p = state.players[pengSeat];
    const kind = kindOf(tile);
    const own = p.hand.filter((t) => kindOf(t) === kind).slice(0, 2);
    const ids2 = new Set(own.map((t) => t.id));
    p.hand = p.hand.filter((t) => !ids2.has(t.id));
    p.melds.push({ type: "pung", kind, tiles: [...own, tile], from: source });
    state.claimsOrKongs++;
    pushEvent4(state, { type: "peng", seat: pengSeat, from: source });
    state.turn = pengSeat;
    state.drawnThisTurn = null;
    state.canSelfHu = false;
    state.mustHuSelf = false;
    state.dihuChance = false;
    return;
  }
  closeDiscarderKong(state, source);
  draw(state, nextActive2(state, source), false);
}
function visibleIds(state, viewer) {
  const ids2 = /* @__PURE__ */ new Set();
  state.players.forEach((p, s) => {
    for (const m of p.melds) for (const t of m.tiles) ids2.add(t.id);
    for (const r of p.river) ids2.add(r.tile.id);
    if (p.won || s === viewer) for (const t of p.hand) ids2.add(t.id);
  });
  return ids2;
}
function visibleCounts(state, viewer) {
  const c = new Array(KINDS).fill(0);
  const all = createTilesCache();
  for (const id of visibleIds(state, viewer)) c[kindOf(all[id])]++;
  return c;
}
var tilesCache = null;
function createTilesCache() {
  if (!tilesCache) tilesCache = createTiles();
  return tilesCache;
}
function tingOf(state, seat) {
  const p = state.players[seat];
  if (hasQue(p)) return null;
  const counts2 = countKinds(p.hand);
  const shapes = meldShapes(p);
  const waits = waitingKinds(counts2, shapes.length, (k) => kindSuit(k) !== p.que);
  if (!waits.length) return null;
  const visible = visibleCounts(state, seat);
  let best = null;
  for (const k of waits) {
    if (visible[k] >= 4) continue;
    const c = [...counts2];
    c[k]++;
    const v = evaluateHand(c, shapes, { jingoudiao: state.options.jingoudiao });
    if (!v) continue;
    const points = scoreOf(v.base, state.options.baseScore);
    if (!best || points > best.points) best = { seat, kind: k, points };
  }
  return best;
}
function settle(state) {
  const base = state.options.baseScore;
  const nonWon = activeSeats(state);
  const huazhu = nonWon.filter((s) => {
    const p = state.players[s];
    return suitsOf([...p.hand, ...p.melds.flatMap((m) => m.tiles)]).size === 3;
  });
  for (const h of huazhu) {
    for (let s = 0; s < N3; s++) {
      if (s !== h && !huazhu.includes(s))
        addLedger(state, h, s, scoreOf(FAN_CAP, base), "tax.huazhu");
    }
  }
  const candidates = nonWon.filter((s) => !huazhu.includes(s));
  const ting = [];
  const notReady = [];
  for (const s of candidates) {
    const t = tingOf(state, s);
    if (t) ting.push(t);
    else notReady.push(s);
  }
  for (const n3 of notReady)
    for (const t of ting) addLedger(state, n3, t.seat, t.points, "tax.chajiao");
  const refunders = nonWon.filter((s) => !ting.some((t) => t.seat === s));
  for (const s of refunders) {
    for (const r of state.receipts) {
      if (r.seat !== s || r.gross === 0 || r.transferred > 0) continue;
      for (const i of [...r.entries]) {
        const e = state.ledger[i];
        addLedger(state, e.to, e.from, e.amount, "tax.tuishui");
      }
    }
  }
  return { huazhu, ting, notReady };
}
function deltasOf(ledger) {
  const d = [0, 0, 0, 0];
  for (const e of ledger) {
    d[e.from] -= e.amount;
    d[e.to] += e.amount;
  }
  return d;
}
function endRound2(state, reason) {
  state.window = null;
  const { huazhu, ting, notReady } = settle(state);
  const deltas = deltasOf(state.ledger);
  for (let s = 0; s < N3; s++) state.scores[s] += deltas[s];
  const g = state.firstGroup;
  const nextDealer = g ? g.seats.length === 1 ? g.seats[0] : g.supplier ?? state.dealer : state.dealer;
  const wins = state.players.filter((p) => p.won).map((p) => p.won).sort((a, b) => a.group - b.group || a.seat - b.seat);
  state.result = {
    round: state.round,
    reason,
    wins,
    ledger: [...state.ledger],
    deltas,
    huazhu,
    ting,
    notReady,
    hands: state.players.map((p) => sortTiles(p.hand, p.que)),
    nextDealer
  };
  state.history.push({
    round: state.round,
    deltas,
    wins: wins.map((w) => ({ seat: w.seat, fan: w.score.fanRaw }))
  });
  state.ready = [false, false, false, false];
  const roundsDone = state.options.rounds > 0 && state.round >= state.options.rounds;
  const busted = (state.options.chips ?? 0) > 0 && state.scores.some((x) => x <= 0);
  state.phase = roundsDone || busted ? "matchOver" : "roundOver";
}
function legalActions(state, seat) {
  const L = {
    discard: [],
    hu: false,
    gang: [],
    peng: false,
    pass: false,
    exchange: false,
    que: false,
    ready: false,
    mustHu: false
  };
  if (state.phase === "roundOver") {
    if (state.ready[seat]) return null;
    L.ready = true;
    return L;
  }
  const w = state.window;
  if (state.phase === "exchange") {
    if (!w || !waitingIn(w, seat)) return null;
    L.exchange = true;
    return L;
  }
  if (state.phase === "dingque") {
    if (!w || !waitingIn(w, seat)) return null;
    L.que = true;
    return L;
  }
  if (state.phase !== "play") return null;
  const p = state.players[seat];
  if (p.won) return null;
  if (w) {
    if (!waitingIn(w, seat)) return null;
    const opts = w.options[seat] ?? [];
    L.mustHu = w.mustHu[seat];
    L.hu = opts.includes("hu");
    L.peng = opts.includes("peng");
    L.pass = opts.includes("pass");
    if (opts.includes("gang")) L.gang = [{ tile: w.tile.id, type: "zhi" }];
    return L;
  }
  if (state.turn !== seat) return null;
  const que = hasQue(p);
  const canHu = state.canSelfHu && !que && !!winValue(state, p, null);
  if (canHu && state.mustHuSelf) {
    L.hu = true;
    L.mustHu = true;
    return L;
  }
  L.hu = canHu;
  L.discard = (que ? p.hand.filter((t) => t.suit === p.que) : p.hand).map((t) => t.id);
  if (!que && state.wall.length > 0) {
    const counts2 = countKinds(p.hand);
    for (let k = 0; k < KINDS; k++) {
      if (counts2[k] === 4)
        L.gang.push({ tile: p.hand.find((t) => kindOf(t) === k).id, type: "an" });
    }
    for (const m of p.melds) {
      if (m.type !== "pung") continue;
      const t = p.hand.find((x) => kindOf(x) === m.kind);
      if (t) L.gang.push({ tile: t.id, type: "ba" });
    }
  }
  return L;
}
function cleanAction(a) {
  switch (a.type) {
    case "exchange":
      return { type: "exchange", tiles: a.tiles.map(Number) };
    case "que":
      return { type: "que", suit: a.suit };
    case "discard":
      return { type: "discard", tile: Number(a.tile) };
    case "gang":
      return typeof a.tile === "number" ? { type: "gang", tile: a.tile } : { type: "gang" };
    default:
      return { type: a.type };
  }
}
function applyInPlace(state, seat, raw) {
  const action = cleanAction(raw);
  const p = state.players[seat];
  switch (action.type) {
    case "ready": {
      state.ready[seat] = true;
      if (state.ready.every(Boolean)) {
        state.dealer = state.result.nextDealer;
        state.round++;
        deal4(state);
      }
      return state;
    }
    case "exchange": {
      state.window.decisions[seat] = action;
      if (windowDone(state.window)) {
        const shift = state.exchangeDir === "next" ? 1 : state.exchangeDir === "prev" ? 3 : 2;
        const given = state.players.map((pl, s) => {
          const ids2 = new Set(state.window.decisions[s].tiles);
          const out = pl.hand.filter((t) => ids2.has(t.id));
          pl.hand = pl.hand.filter((t) => !ids2.has(t.id));
          return out;
        });
        state.exchanged = [0, 1, 2, 3].map((s) => ({
          given: given[s],
          received: given[(s + N3 - shift) % N3]
        }));
        for (let s = 0; s < N3; s++) state.players[(s + shift) % N3].hand.push(...given[s]);
        pushEvent4(state, { type: "exchange", dir: state.exchangeDir });
        state.phase = "dingque";
        state.window = newWindow("dingque", [0, 1, 2, 3]);
      }
      return state;
    }
    case "que": {
      state.window.decisions[seat] = action;
      if (windowDone(state.window)) {
        state.players.forEach((pl, s) => {
          pl.que = state.window.decisions[s].suit;
        });
        pushEvent4(state, { type: "que" });
        state.phase = "play";
        state.window = null;
        state.turn = state.dealer;
        state.drawnThisTurn = null;
        state.canSelfHu = true;
        state.mustHuSelf = false;
      }
      return state;
    }
    case "discard": {
      const tile = p.hand.find((t) => t.id === action.tile);
      p.hand = p.hand.filter((t) => t.id !== tile.id);
      p.river.push({ tile });
      state.lastDiscard = { seat, id: tile.id };
      state.discards++;
      state.drawnThisTurn = null;
      state.dihuChance = false;
      openClaims(state, seat, tile);
      return state;
    }
    case "hu": {
      if (state.window) {
        state.window.decisions[seat] = action;
        if (windowDone(state.window)) resolveWindow(state);
        return state;
      }
      const value2 = winValue(state, p, null);
      const tianhu = seat === state.dealer && state.discards === 0 && state.claimsOrKongs === 0 && state.drawnThisTurn === null;
      const ctx = {
        selfDrawn: true,
        afterKong: p.afterKong,
        robbing: false,
        haidi: state.drawnThisTurn !== null && state.wall.length === 0,
        tianhu,
        dihu: state.dihuChance
      };
      const score = scoreWin(value2, ctx, state.options.baseScore);
      const tile = p.hand.find((t) => t.id === state.drawnThisTurn) ?? p.hand[p.hand.length - 1];
      const group = ++state.groups;
      p.won = { seat, group, selfDrawn: true, tile, from: null, score };
      for (const s of others(seat)) {
        if (!state.players[s].won) addLedger(state, s, seat, score.points, "pay.zimo");
      }
      pushEvent4(state, { type: "zimo", seat });
      recordWinGroup(state, [seat], null);
      p.afterKong = false;
      p.lastReceipt = null;
      if (!finishIfThree(state)) draw(state, nextActive2(state, seat), false);
      return state;
    }
    case "gang": {
      if (state.window) {
        state.window.decisions[seat] = action;
        if (windowDone(state.window)) resolveWindow(state);
        return state;
      }
      const target = p.hand.find((t) => t.id === action.tile);
      const kind = kindOf(target);
      const pung = p.melds.find((m) => m.type === "pung" && m.kind === kind);
      if (pung) {
        const timely = state.drawnThisTurn === target.id;
        p.hand = p.hand.filter((t) => t.id !== target.id);
        state.drawnThisTurn = null;
        const w = newWindow("rob", []);
        w.source = seat;
        w.tile = target;
        w.timely = timely;
        const must = state.wall.length <= 4;
        let any = false;
        for (const s of others(seat)) {
          const o = state.players[s];
          if (o.won) continue;
          w.required[s] = true;
          const can = !hasQue(o) && target.suit !== o.que && !!winValue(state, o, target);
          if (can && must) {
            w.mustHu[s] = true;
            w.options[s] = ["hu"];
            any = true;
          } else if (can && !o.passHu) {
            w.options[s] = ["hu", "pass"];
            any = true;
          } else {
            w.options[s] = ["pass"];
            w.decisions[s] = { type: "pass" };
          }
        }
        if (any) state.window = w;
        else completeBa(state, seat, target, timely);
        return state;
      }
      const four = p.hand.filter((t) => kindOf(t) === kind);
      p.hand = p.hand.filter((t) => kindOf(t) !== kind);
      p.melds.push({ type: "kong", kongType: "an", kind, tiles: four, from: null });
      state.drawnThisTurn = null;
      payKong(state, seat, "an", null, false);
      draw(state, seat, true);
      return state;
    }
    case "peng":
    case "pass": {
      state.window.decisions[seat] = action;
      if (windowDone(state.window)) resolveWindow(state);
      return state;
    }
  }
  return state;
}
var sichuan = {
  meta: {
    id: "sichuan",
    category: "mahjong",
    name: "\u56DB\u5DDD\u9EBB\u5C06",
    nameEn: "Sichuan Mahjong",
    tagline: "\u8840\u6218\u5230\u5E95\uFF1A\u6362\u4E09\u5F20\u3001\u5B9A\u7F3A\uFF0C\u80E1\u4E86\u8FD8\u8981\u7EE7\u7EED\u6253",
    minPlayers: 4,
    maxPlayers: 4,
    defaultPlayers: 4,
    botDelayMs: [450, 950],
    rules: [
      "\u6210\u90FD\u8840\u6218\u5230\u5E95\uFF08\u89C4\u5219\u7248\u672C chengdu-xz-1\uFF09\uFF1A\u53EA\u7528\u4E07\u3001\u6761\u3001\u7B52\u5171 108 \u5F20\uFF0C\u4E0D\u80FD\u5403\uFF0C\u53EA\u80FD\u78B0\u3001\u6760\u3001\u80E1\u3002",
      "\u5F00\u5C40\u6362\u4E09\u5F20\uFF08\u53EF\u5173\uFF09\uFF1A\u6BCF\u4EBA\u4EA4\u51FA\u540C\u4E00\u82B1\u8272\u7684\u4E09\u5F20\uFF0C\u65B9\u5411\u5728\u9009\u724C\u524D\u516C\u5E03\u3002\u968F\u540E\u5B9A\u7F3A\uFF1A\u6BCF\u4EBA\u9009\u4E00\u95E8\u82B1\u8272\uFF0C\u624B\u4E0A\u6709\u7F3A\u95E8\u65F6\u53EA\u80FD\u5148\u6253\u7F3A\u95E8\uFF0C\u4E14\u4E0D\u80FD\u78B0\u3001\u6760\u3001\u80E1\u3002",
      "\u80E1\u724C\uFF1A4 \u4E2A\u9762\u5B50 + 1 \u5C06\uFF0C\u6216\u4E03\u5BF9\uFF1B\u624B\u724C\u6700\u591A\u4E24\u95E8\u82B1\u8272\u3001\u4E0D\u542B\u7F3A\u95E8\u3002\u80E1 > \u6760 > \u78B0\uFF0C\u4E00\u5F20\u724C\u53EF\u4EE5\u591A\u4EBA\u540C\u65F6\u80E1\uFF08\u4E00\u70AE\u591A\u54CD\uFF09\u3002",
      "\u8840\u6218\u5230\u5E95\uFF1A\u80E1\u724C\u8005\u9000\u51FA\u672C\u76D8\uFF0C\u5176\u4F59\u73A9\u5BB6\u7EE7\u7EED\uFF0C\u76F4\u5230\u4E09\u5BB6\u80E1\u724C\u6216\u724C\u5899\u6478\u5B8C\u3002",
      "\u756A\u578B\u53D6\u6700\u9AD8\u4E0D\u53E0\u52A0\uFF1A\u5E73\u80E1 1\u3001\u5BF9\u5BF9\u80E1 2\u3001\u6E05\u4E00\u8272 / \u6697\u4E03\u5BF9 / \u5168\u5E7A\u4E5D 3\u3001\u6E05\u5BF9 / \u5C06\u5BF9 / \u6E05\u4E03\u5BF9 / \u9F99\u4E03\u5BF9 / \u6E05\u5E7A\u4E5D 4\uFF1B\u53E6\u52A0\u6839\uFF08\u56DB\u5F20\u76F8\u540C\uFF09\u3001\u6760\u4E0A\u82B1\u3001\u6760\u4E0A\u70AE\u3001\u62A2\u6760\u3001\u6D77\u5E95\u635E\u6708 \u5404 +1\uFF0C\u5929\u80E1 / \u5730\u80E1 +4\u3002\u81EA\u6478\u4E0D\u52A0\u756A\u3002",
      "\u5206\u6570 = \u5E95\u5206 \xD7 2^(\u756A \u2212 1)\uFF0C5 \u756A\u5C01\u9876\u3002\u81EA\u6478\u7531\u672A\u80E1\u7684\u6BCF\u5BB6\u5404\u4ED8\u4E00\u4EFD\uFF0C\u70B9\u70AE\u53EA\u7531\u70B9\u70AE\u8005\u4ED8\u3002",
      "\u522E\u98CE\u4E0B\u96E8\uFF1A\u6697\u6760\u6BCF\u5BB6\u4ED8 2\uFF0C\u76F4\u6760\u70B9\u6760\u8005\u4ED8 2\uFF0C\u5DF4\u6760\u6BCF\u5BB6\u4ED8 1\uFF08\u4EC5\u5F53\u7B2C\u56DB\u5F20\u662F\u672C\u56DE\u5408\u521A\u6478\u5230\u7684\u300C\u53CA\u65F6\u96E8\u300D\uFF09\u3002\u6760\u4E0A\u70AE\u65F6\u6760\u5206\u8F6C\u7ED9\u80E1\u724C\u8005\uFF08\u547C\u53EB\u8F6C\u79FB\uFF09\u3002",
      "\u8FC7\u6C34\uFF1A\u80FD\u80E1\u5374\u6CA1\u80E1\uFF0C\u5728\u4E0B\u6B21\u6478\u724C\u524D\u4E0D\u80FD\u80E1\u522B\u4EBA\u6253\u51FA\u7684\u724C\u3002\u724C\u5899\u53EA\u5269 4 \u5F20\u53CA\u4EE5\u4E0B\u65F6\uFF0C\u80FD\u80E1\u5FC5\u987B\u80E1\u3002",
      "\u6D41\u5C40\u67E5\u8D26\uFF1A\u4E09\u95E8\u82B1\u8272\u672A\u6253\u7F3A\u7684\u662F\u82B1\u732A\uFF0C\u5411\u5176\u4ED6\u4EBA\u5404\u8D54 5 \u756A\u5C01\u9876\u5206\uFF1B\u672A\u542C\u724C\u7684\u5411\u542C\u724C\u8005\u6309\u5176\u6700\u5927\u756A\u8D54\u4ED8\uFF08\u67E5\u5927\u53EB\uFF09\uFF1B\u672A\u542C\u724C\u8005\u9000\u8FD8\u6760\u5206\uFF08\u9000\u7A0E\uFF09\u3002"
    ]
  },
  defaultOptions: { baseScore: 1, exchange: true, jingoudiao: false, rounds: 8, chips: 0 },
  optionFields: [
    {
      key: "baseScore",
      label: "\u5E95\u5206",
      type: "select",
      choices: [
        { value: 1, label: "1" },
        { value: 2, label: "2" },
        { value: 5, label: "5" }
      ]
    },
    {
      key: "rounds",
      label: "\u76D8\u6570",
      type: "select",
      choices: [
        { value: 4, label: "4 \u76D8" },
        { value: 8, label: "8 \u76D8" },
        { value: 16, label: "16 \u76D8" },
        { value: 0, label: "\u4E0D\u9650" }
      ]
    },
    {
      key: "chips",
      label: "\u7B79\u7801",
      hint: "\u6BCF\u4EBA\u521D\u59CB\u7B79\u7801\uFF0C\u6709\u4EBA\u8F93\u5149\u5373\u7ED3\u675F",
      type: "select",
      choices: [
        { value: 0, label: "\u4E0D\u7528" },
        { value: 100, label: "100" },
        { value: 200, label: "200" },
        { value: 500, label: "500" }
      ]
    },
    { key: "exchange", label: "\u6362\u4E09\u5F20", type: "toggle" },
    { key: "jingoudiao", label: "\u91D1\u94A9\u9493", hint: "\u5355\u9493\u5C06\u4E14\u5176\u4F59\u5168\u662F\u78B0\u6760\u65F6 +1 \u756A", type: "toggle" }
  ],
  setup({ options, seed }) {
    const rng = new Rng(seed);
    const state = {
      options: { ...options },
      rng: 0,
      round: 1,
      phase: "exchange",
      dealer: rng.int(N3),
      wall: [],
      players: [],
      turn: 0,
      drawnThisTurn: null,
      canSelfHu: true,
      mustHuSelf: false,
      dihuChance: false,
      window: null,
      lastDiscard: null,
      exchangeDir: null,
      exchanged: null,
      discards: 0,
      claimsOrKongs: 0,
      receipts: [],
      ledger: [],
      groups: 0,
      firstGroup: null,
      scores: [0, 1, 2, 3].map(() => Math.max(0, options.chips ?? 0)),
      ready: [false, false, false, false],
      result: null,
      history: [],
      events: [],
      eventSeq: 0
    };
    state.rng = rng.state;
    deal4(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase === "roundOver") return [0, 1, 2, 3].filter((s) => !state.ready[s]);
    if (state.phase === "matchOver") return [];
    if (state.window) return [0, 1, 2, 3].filter((s) => waitingIn(state.window, s));
    return [state.turn];
  },
  validate(state, seat, action) {
    const L = legalActions(state, seat);
    if (!L) return "\u73B0\u5728\u4E0D\u662F\u4F60\u7684\u64CD\u4F5C\u65F6\u673A";
    const p = state.players[seat];
    switch (action.type) {
      case "ready":
        return L.ready ? null : "\u672C\u76D8\u5C1A\u672A\u7ED3\u675F";
      case "exchange": {
        if (!L.exchange) return "\u73B0\u5728\u4E0D\u80FD\u6362\u724C";
        const ids2 = action.tiles;
        if (!Array.isArray(ids2) || ids2.length !== 3 || new Set(ids2).size !== 3)
          return "\u8BF7\u9009\u62E9\u4E09\u5F20\u724C";
        const tiles = ids2.map((id) => p.hand.find((t) => t.id === id));
        if (tiles.some((t) => !t)) return "\u8BF7\u9009\u62E9\u81EA\u5DF1\u7684\u624B\u724C";
        if (new Set(tiles.map((t) => t.suit)).size !== 1) return "\u6362\u4E09\u5F20\u5FC5\u987B\u662F\u540C\u4E00\u82B1\u8272";
        return null;
      }
      case "que":
        if (!L.que) return "\u73B0\u5728\u4E0D\u80FD\u5B9A\u7F3A";
        return MJ_SUITS.includes(action.suit) ? null : "\u8BF7\u9009\u62E9\u4E00\u95E8\u82B1\u8272";
      case "discard":
        if (L.mustHu) return "\u6700\u540E\u56DB\u5F20\uFF0C\u80FD\u80E1\u5FC5\u987B\u80E1";
        if (!L.discard.includes(action.tile))
          return hasQue(p) ? "\u624B\u4E0A\u6709\u7F3A\u95E8\uFF0C\u5FC5\u987B\u5148\u6253\u7F3A\u95E8" : "\u4E0D\u80FD\u6253\u8FD9\u5F20\u724C";
        return null;
      case "hu":
        return L.hu ? null : "\u8FD8\u4E0D\u80FD\u80E1";
      case "peng":
        if (L.mustHu) return "\u6700\u540E\u56DB\u5F20\uFF0C\u80FD\u80E1\u5FC5\u987B\u80E1";
        return L.peng ? null : "\u4E0D\u80FD\u78B0";
      case "gang": {
        if (L.mustHu) return "\u6700\u540E\u56DB\u5F20\uFF0C\u80FD\u80E1\u5FC5\u987B\u80E1";
        if (state.window) return L.gang.length ? null : "\u4E0D\u80FD\u6760";
        const t = p.hand.find((x) => x.id === action.tile);
        if (!t) return "\u8BF7\u9009\u62E9\u8981\u6760\u7684\u724C";
        return L.gang.some((g) => kindOf(tileOf(g.tile)) === kindOf(t)) ? null : "\u4E0D\u80FD\u6760";
      }
      case "pass":
        if (L.mustHu) return "\u6700\u540E\u56DB\u5F20\uFF0C\u80FD\u80E1\u5FC5\u987B\u80E1";
        return L.pass ? null : "\u73B0\u5728\u4E0D\u80FD\u8FC7";
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply: (prev, seat, raw) => applyInPlace(clone(prev), seat, raw),
  view(state, seat) {
    const over = state.phase === "roundOver" || state.phase === "matchOver";
    const queRevealed = state.phase === "play" || over;
    const w = state.window;
    const me = seat !== null ? state.players[seat] : null;
    return {
      seat,
      phase: state.phase,
      round: state.round,
      options: state.options,
      dealer: state.dealer,
      wallCount: state.wall.length,
      turn: state.phase === "play" ? state.turn : null,
      players: state.players.map((p, s) => ({
        handCount: p.hand.length,
        melds: p.melds,
        river: p.river,
        que: queRevealed || s === seat ? p.que : null,
        queChosen: state.phase === "dingque" ? !!w?.decisions[s] : p.que !== null,
        exchangeChosen: state.phase === "exchange" ? !!w?.decisions[s] : true,
        won: p.won,
        hand: over || p.won ? sortTiles(p.hand, p.que) : null
      })),
      hand: me ? sortTiles(me.hand, me.que) : [],
      drawn: seat !== null && state.turn === seat && !w ? state.drawnThisTurn : null,
      legal: seat !== null ? legalActions(state, seat) : null,
      // 抢牌窗口只给需要决定的座位看：否则旁人能从「窗口打开了」推断出有人能碰 / 胡这张牌
      window: w && (w.kind === "claims" || w.kind === "rob") && seat !== null && w.required[seat] ? { kind: w.kind, source: w.source, tile: w.tile } : null,
      lastDiscard: state.lastDiscard,
      exchangeDir: state.exchangeDir,
      exchange: seat !== null && state.exchanged ? state.exchanged[seat] : null,
      scores: state.scores,
      roundDeltas: deltasOf(state.ledger),
      visible: visibleCounts(state, seat),
      myKongIncome: seat === null ? 0 : state.receipts.filter((r) => r.seat === seat && r.transferred === 0).reduce((a, r) => a + r.gross, 0),
      myAfterKong: me && me.afterKong ? me.lastReceipt !== null ? state.receipts[me.lastReceipt].gross : 0 : null,
      events: state.events,
      result: state.result,
      ready: state.ready,
      history: state.history
    };
  },
  isOver: (state) => state.phase === "matchOver",
  describe: describeSichuan,
  bot: sichuanBot,
  aiPrompt: scAiPrompt
};

// ../../packages/engine/src/games/spellstones/shared.ts
var SPELLS = [1, 2, 3, 4, 5, 6, 7, 8];
var SPELL_NAME = {
  1: "\u706B\u9F99",
  2: "\u6697\u9ED1\u5E7D\u7075",
  3: "\u751C\u871C\u7684\u68A6",
  4: "\u732B\u5934\u9E70",
  5: "\u95EA\u7535\u66B4\u98CE\u96E8",
  6: "\u66B4\u98CE\u96EA",
  7: "\u706B\u7403",
  8: "\u9B54\u6CD5\u836F\u6C34"
};
var SPELL_EFFECT = {
  1: "\u63B7\u4E00\u6B21\u9AB0\u5B50\uFF081\u20133\uFF09\uFF0C\u5176\u4ED6\u6240\u6709\u73A9\u5BB6\u5404\u5931\u53BB\u8BE5\u70B9\u6570\u7684\u751F\u547D\u3002\u558A\u9519\u65F6\u300C\u706B\u9F99\u53CD\u566C\u300D\uFF1A\u63B7\u9AB0\u6263\u8840\uFF0C\u518D\u52A0 1 \u70B9\u9B54\u6CD5\u53CD\u566C",
  2: "\u5176\u4ED6\u6240\u6709\u73A9\u5BB6\u5404\u5931\u53BB 1 \u70B9\u751F\u547D\uFF0C\u4F60\u56DE\u590D 1 \u70B9",
  3: "\u63B7\u4E00\u6B21\u9AB0\u5B50\uFF081\u20133\uFF09\uFF0C\u56DE\u590D\u8BE5\u70B9\u6570\u7684\u751F\u547D",
  4: "\u79C1\u4E0B\u67E5\u770B\u57CE\u5821\u91CC\u7684 1 \u5757\u732B\u5934\u9E70\u9B54\u6CD5\u77F3\uFF0C\u76D6\u5728\u81EA\u5DF1\u9762\u524D\uFF1B\u672C\u8F6E\u7ED3\u675F\u65F6\u5B58\u6D3B\uFF0C\u6BCF\u5757\u989D\u5916\u524D\u8FDB 1 \u5C42",
  5: "\u5DE6\u624B\u8FB9\u548C\u53F3\u624B\u8FB9\u7684\u73A9\u5BB6\u5404\u5931\u53BB 1 \u70B9\u751F\u547D\uFF08\u4E24\u4EBA\u5C40\u5BF9\u624B\u5931\u53BB 1 \u70B9\uFF09",
  6: "\u5DE6\u624B\u8FB9\u7684\u73A9\u5BB6\u5931\u53BB 1 \u70B9\u751F\u547D",
  7: "\u53F3\u624B\u8FB9\u7684\u73A9\u5BB6\u5931\u53BB 1 \u70B9\u751F\u547D",
  8: "\u56DE\u590D 1 \u70B9\u751F\u547D"
};
var MAX_LIFE = 6;
var RACK_SIZE = 5;
var SECRET_COUNT = 4;
var MAX_CHAIN = 5;
var TARGET = 8;
var leftOf = (seat, n3) => (seat + 1) % n3;
var rightOf = (seat, n3) => (seat + n3 - 1) % n3;

// ../../packages/engine/src/games/spellstones/odds.ts
var ALL = [1, 2, 3, 4, 5, 6, 7, 8];
function rackOdds(view, seat) {
  const seen = new Map(ALL.map((s) => [s, 0]));
  const add = (s) => seen.set(s, (seen.get(s) ?? 0) + 1);
  view.players.forEach((p, s) => {
    if (s !== seat) p.rack?.forEach((x) => add(x.spell));
  });
  view.players[seat]?.secrets?.forEach((x) => add(x.spell));
  view.board.forEach((x) => add(x.spell));
  view.removed.forEach((x) => add(x.spell));
  const r = view.players[seat]?.rackCount ?? 0;
  const totalUnknown = ALL.reduce((sum, s) => sum + s - (seen.get(s) ?? 0), 0);
  return ALL.map((spell) => {
    const unknown = Math.max(0, spell - (seen.get(spell) ?? 0));
    let none = 1;
    for (let i = 0; i < r; i++) {
      const denom = totalUnknown - i;
      none *= denom > 0 ? Math.max(0, totalUnknown - unknown - i) / denom : 0;
    }
    const chance = r === 0 || unknown === 0 ? 0 : 1 - none;
    return { spell, total: spell, seen: seen.get(spell) ?? 0, unknown, chance };
  });
}

// ../../packages/engine/src/games/spellstones/bot.ts
var KILL = 6;
var DEATH = 6;
var atLeast = (k) => k <= 1 ? 1 : k === 2 ? 2 / 3 : k === 3 ? 1 / 3 : 0;
function evaluateSpells(view, seat) {
  const n3 = view.players.length;
  const me = view.players[seat];
  const life = me.life;
  const opp = view.players.map((_, s) => s).filter((s) => s !== seat);
  const hit = (s, dmg) => dmg + (view.players[s].life <= dmg ? KILL : 0);
  const heal = (h) => Math.min(h, MAX_LIFE - life);
  const odds = rackOdds(view, seat);
  const lastStone = me.rackCount === 1;
  const finalStretch = view.poolCount === 0;
  return odds.map(({ spell, chance }) => {
    let gain = 0;
    switch (spell) {
      case 1:
        gain = opp.reduce((sum, s) => sum + 2 + atLeast(view.players[s].life) * KILL, 0);
        break;
      case 2:
        gain = opp.reduce((sum, s) => sum + hit(s, 1), 0) + heal(1);
        break;
      case 3:
        gain = (heal(1) + heal(2) + heal(3)) / 3 + 0.1;
        break;
      case 4:
        gain = view.secretCount > 0 ? 1.3 : 0.1;
        break;
      case 5:
        gain = n3 === 2 ? hit(leftOf(seat, n3), 1) : hit(leftOf(seat, n3), 1) + hit(rightOf(seat, n3), 1);
        break;
      case 6:
        gain = hit(leftOf(seat, n3), 1);
        break;
      case 7:
        gain = hit(rightOf(seat, n3), 1);
        break;
      case 8:
        gain = heal(1) > 0 ? 1 : 0.1;
        break;
    }
    gain += finalStretch ? lastStone ? KILL : 0.6 : 0.15;
    const cost = spell === 1 ? (Math.min(2, life) + Math.min(3, life) + Math.min(4, life)) / 3 + atLeast(life - 1) * DEATH : 1 + (life <= 1 ? DEATH : 0);
    return { spell, chance, gain, cost, ev: chance * gain - (1 - chance) * cost };
  });
}
function ssBot(view, seat, rng) {
  if (view.phase === "roundOver") return { type: "ready" };
  const options = evaluateSpells(view, seat).filter((o) => view.chainMin === null || o.spell >= view.chainMin).filter((o) => o.chance > 0).map((o) => ({ ...o, ev: o.ev + (rng.next() - 0.5) * 0.3 })).sort((a, b) => b.ev - a.ev);
  const best = options[0];
  const threshold = view.players[seat].life <= 2 ? 1.2 : 0.25;
  if (view.castThisTurn > 0 && (!best || best.ev < threshold)) return { type: "stop" };
  if (!best) {
    return { type: "cast", spell: view.chainMin ?? 8 };
  }
  return { type: "cast", spell: best.spell };
}

// ../../packages/engine/src/games/spellstones/ai.ts
var stonesText = (spells) => spells.length ? spells.map((s) => `${s}\u53F7${SPELL_NAME[s]}`).join("\u3001") : "\uFF08\u65E0\uFF09";
function ssAiPrompt(view, seat, rng) {
  if (view.phase !== "play" || view.turn !== seat) return null;
  const n3 = view.players.length;
  const me = view.players[seat];
  const lines = [
    `\u9B54\u6CD5\u51FA\u5305\uFF1A\u4F60\u770B\u5F97\u89C1\u6240\u6709\u5BF9\u624B\u9762\u524D\u7684\u9B54\u6CD5\u77F3\uFF0C\u5374\u770B\u4E0D\u5230\u81EA\u5DF1\u9762\u524D\u7684 ${me.rackCount} \u5757\u3002\u558A\u51FA\u4E00\u4E2A\u5492\u8BED\uFF0C\u9762\u524D\u6709\u5C31\u65BD\u653E\u6210\u529F\uFF0C\u6CA1\u6709\u5C31\u300C\u51FA\u5305\u300D\u6263 1 \u70B9\u8840\u5E76\u7ED3\u675F\u56DE\u5408\uFF08\u558A\u706B\u9F99\u51FA\u5305\u8FD8\u8981\u63B7\u9AB0\u6263\u8840\uFF09\u3002\u6210\u529F\u540E\u53EF\u4EE5\u7EE7\u7EED\u558A\u540C\u53F7\u6216\u66F4\u5927\u7684\u5492\u8BED\uFF0C\u6BCF\u56DE\u5408\u6700\u591A ${MAX_CHAIN} \u6B21\u3002`,
    "\u5492\u8BED\u4E00\u89C8\uFF1A" + SPELLS.map((s) => `${s}\u53F7${SPELL_NAME[s]}\uFF08\u5171 ${s} \u5757\uFF09\uFF1A${SPELL_EFFECT[s]}`).join("\uFF1B"),
    `\u4F60\uFF1A\u751F\u547D ${me.life}/6\uFF0C\u5728\u7B2C ${me.score} \u5C42${me.secrets?.length ? `\uFF0C\u732B\u5934\u9E70\u9B54\u6CD5\u77F3 ${me.secrets.length} \u5757` : ""}\u3002\u6700\u5148\u5230\u7B2C ${TARGET} \u5C42\u7684\u4EBA\u83B7\u80DC\u3002\u51FB\u5012\u522B\u4EBA\u4E0A 3 \u5C42\u3001\u5176\u4ED6\u5E78\u5B58\u8005\u4E0A 1 \u5C42\uFF1B\u724C\u5E93\u7528\u5B8C\u540E\u6253\u7A7A\u9762\u524D\u7684\u77F3\u5934\u4E0A 3 \u5C42\u3002`
  ];
  for (let d = 1; d < n3; d++) {
    const s = (seat + d) % n3;
    const p = view.players[s];
    const where = n3 === 2 ? "\u5BF9\u624B" : d === 1 ? "\u5DE6\u624B\u8FB9\uFF08\u4E0B\u4E00\u4F4D\u884C\u52A8\uFF09" : d === n3 - 1 ? "\u53F3\u624B\u8FB9\uFF08\u4E0A\u4E00\u4F4D\u884C\u52A8\uFF09" : seatName(seat, s, n3);
    lines.push(
      `${where}\uFF1A\u751F\u547D ${p.life}/6\uFF0C\u7B2C ${p.score} \u5C42\uFF0C\u9762\u524D\u7684\u77F3\u5934\uFF1A${stonesText((p.rack ?? []).map((x) => x.spell))}`
    );
  }
  lines.push(`\u56FE\u7248\u4E0A\u5DF2\u65BD\u653E\uFF1A${stonesText(view.board.map((x) => x.spell).sort((a, b) => a - b))}`);
  if (view.removed.length) lines.push(`\u5F00\u5C40\u516C\u5F00\uFF1A${stonesText(view.removed.map((x) => x.spell))}`);
  lines.push(`\u724C\u5E93\u5269 ${view.poolCount} \u5757\uFF0C\u57CE\u5821\u91CC\u8FD8\u6709 ${view.secretCount} \u5757\u732B\u5934\u9E70\u9B54\u6CD5\u77F3\u3002`);
  if (view.chainMin !== null) {
    lines.push(
      `\u672C\u56DE\u5408\u4F60\u5DF2\u6210\u529F\u65BD\u653E ${view.castThisTurn} \u6B21\uFF0C\u63A5\u4E0B\u6765\u53EA\u80FD\u558A ${view.chainMin} \u53F7\u6216\u66F4\u5927\u7684\u5492\u8BED\uFF0C\u4E5F\u53EF\u4EE5\u7ED3\u675F\u56DE\u5408\u3002`
    );
  }
  const odds = rackOdds(view, seat);
  const options = [];
  for (const o of odds) {
    if (view.chainMin !== null && o.spell < view.chainMin) continue;
    if (o.unknown === 0) continue;
    options.push({
      label: `\u558A ${o.spell} \u53F7${SPELL_NAME[o.spell]}\uFF08\u63A8\u7B97\u4F60\u9762\u524D\u6709\u7684\u6982\u7387\u7EA6 ${Math.round(o.chance * 100)}%\uFF09`,
      action: { type: "cast", spell: o.spell }
    });
  }
  if (view.castThisTurn > 0)
    options.push({ label: "\u7ED3\u675F\u56DE\u5408\uFF08\u8865\u6EE1\u77F3\u5934\uFF09", action: { type: "stop" } });
  if (!options.length) return null;
  return { situation: lines.join("\n"), options: withRecommended(ssBot(view, seat, rng), options) };
}

// ../../packages/engine/src/games/spellstones/index.ts
var isSpell = (x) => typeof x === "number" && SPELLS.includes(x);
function removedCount(players) {
  return players === 2 ? 12 : players === 3 ? 6 : 0;
}
function createStones() {
  const out = [];
  for (const s of SPELLS) for (let i = 0; i < s; i++) out.push({ id: out.length, spell: s });
  return out;
}
var byId = (a, b) => a.id - b.id;
function deal5(state) {
  const rng = new Rng(state.rng);
  const stones = rng.shuffle(createStones()).map((x, i) => ({ ...x, id: i }));
  state.rng = rng.state;
  const n3 = state.players.length;
  state.removed = stones.splice(0, removedCount(n3)).sort(byId);
  for (const p of state.players) {
    p.life = MAX_LIFE;
    p.rack = stones.splice(0, RACK_SIZE);
    p.secrets = [];
  }
  state.secret = stones.splice(0, SECRET_COUNT);
  state.pool = stones;
  state.board = [];
  state.phase = "play";
  state.turn = state.starter;
  state.chainMin = null;
  state.castThisTurn = 0;
  state.result = null;
  state.ready = state.players.map(() => false);
}
function pushEvent5(state, e) {
  state.events.push({ ...e, seq: ++state.eventSeq });
  if (state.events.length > 12) state.events.shift();
}
function roll2(state) {
  const rng = new Rng(state.rng);
  const r = 1 + rng.int(3);
  state.rng = rng.state;
  return r;
}
function changeLife(state, seat, delta, out) {
  const p = state.players[seat];
  const next2 = Math.max(0, Math.min(MAX_LIFE, p.life + delta));
  const real = next2 - p.life;
  if (real === 0) return;
  p.life = next2;
  const hit = out.find((d) => d.seat === seat);
  if (hit) hit.delta += real;
  else out.push({ seat, delta: real });
}
function others2(state, seat) {
  return state.players.map((_, s) => s).filter((s) => s !== seat);
}
function applySpell(state, seat, spell) {
  const n3 = state.players.length;
  const deltas = [];
  let r;
  let secret;
  switch (spell) {
    case 1:
      r = roll2(state);
      for (const s of others2(state, seat)) changeLife(state, s, -r, deltas);
      break;
    case 2:
      for (const s of others2(state, seat)) changeLife(state, s, -1, deltas);
      changeLife(state, seat, 1, deltas);
      break;
    case 3:
      r = roll2(state);
      changeLife(state, seat, r, deltas);
      break;
    case 4: {
      const stone = state.secret.shift();
      secret = !!stone;
      if (stone) state.players[seat].secrets.push(stone);
      break;
    }
    case 5:
      if (n3 === 2) changeLife(state, leftOf(seat, n3), -1, deltas);
      else {
        changeLife(state, leftOf(seat, n3), -1, deltas);
        changeLife(state, rightOf(seat, n3), -1, deltas);
      }
      break;
    case 6:
      changeLife(state, leftOf(seat, n3), -1, deltas);
      break;
    case 7:
      changeLife(state, rightOf(seat, n3), -1, deltas);
      break;
    case 8:
      changeLife(state, seat, 1, deltas);
      break;
  }
  return { type: "cast", seat, spell, roll: r, deltas, secret };
}
function endRound3(state, reason, winner) {
  const n3 = state.players.length;
  const knocked = state.players.map((p, s) => p.life <= 0 ? s : -1).filter((s) => s >= 0);
  const points = state.players.map(() => 0);
  const secretPoints = state.players.map(() => 0);
  state.players.forEach((p, s) => {
    if (p.life <= 0) return;
    if (s === winner) points[s] += 3;
    else if (reason !== "empty") points[s] += 1;
    secretPoints[s] = p.secrets.length;
    points[s] += p.secrets.length;
  });
  state.players.forEach((p, s) => p.score += points[s]);
  const result = {
    round: state.round,
    reason,
    winner,
    knocked,
    points,
    secretPoints
  };
  state.result = result;
  state.history.push(result);
  state.starter = (state.turn + 1) % n3;
  state.chainMin = null;
  state.castThisTurn = 0;
  const reached = state.players.map((p) => p.score >= TARGET);
  if (reached.some(Boolean)) {
    state.phase = "matchOver";
    const best = Math.max(...points.filter((_, s) => reached[s]));
    state.winners = state.players.map((_, s) => s).filter((s) => reached[s] && points[s] === best);
    const rank = (s) => (reached[s] ? 2 : 0) + (state.winners.includes(s) ? 1 : 0);
    state.ranking = state.players.map((_, s) => s).sort(
      (a, b) => rank(b) - rank(a) || (reached[a] ? points[b] - points[a] : 0) || state.players[b].score - state.players[a].score || points[b] - points[a] || state.players[b].life - state.players[a].life
    );
  } else {
    state.phase = "roundOver";
  }
  state.ready = state.players.map(() => false);
}
function endTurn2(state) {
  const seat = state.turn;
  const p = state.players[seat];
  if (p.rack.length === 0 && state.pool.length === 0) {
    endRound3(state, "empty", seat);
    return;
  }
  const drew = Math.min(RACK_SIZE - p.rack.length, state.pool.length);
  p.rack.push(...state.pool.splice(0, drew));
  pushEvent5(state, { type: "end", seat, drew });
  state.turn = (seat + 1) % state.players.length;
  state.chainMin = null;
  state.castThisTurn = 0;
}
var spellstones = {
  meta: {
    id: "spellstones",
    category: "board",
    name: "\u9B54\u6CD5\u51FA\u5305",
    nameEn: "Spell Slip",
    tagline: "\u770B\u5F97\u89C1\u522B\u4EBA\u7684\u9B54\u6CD5\u77F3\uFF0C\u731C\u4E0D\u5230\u81EA\u5DF1\u7684",
    minPlayers: 2,
    maxPlayers: 5,
    defaultPlayers: 4,
    rules: [
      "\u5171 36 \u5757\u9B54\u6CD5\u77F3\uFF1A1 \u53F7\u5492\u8BED 1 \u5757\u30012 \u53F7 2 \u5757\u2026\u20268 \u53F7 8 \u5757\u3002\u53F7\u7801\u8D8A\u5C0F\u8D8A\u7A00\u6709\u3001\u5A01\u529B\u8D8A\u5927\u3002\u6BCF\u4EBA 6 \u70B9\u751F\u547D\u3002",
      "\u6BCF\u4EBA\u9762\u524D 5 \u5757\u77F3\u5934\u6B63\u9762\u671D\u5916\u7ACB\u7740\uFF1A\u4F60\u80FD\u770B\u5230\u6240\u6709\u5BF9\u624B\u7684\u77F3\u5934\uFF0C\u5374\u770B\u4E0D\u5230\u81EA\u5DF1\u7684\u3002\u57CE\u5821\u91CC\u653E\u7740 4 \u5757\u5907\u7528\u7684\u732B\u5934\u9E70\u9B54\u6CD5\u77F3\u3002",
      "\u8F6E\u5230\u4F60\u65F6\u558A\u51FA\u4E00\u4E2A\u5492\u8BED\uFF1A\u9762\u524D\u6709\u8FD9\u5757\u77F3\u5934\u5C31\u65BD\u653E\u6210\u529F\uFF0C\u77F3\u5934\u6446\u5230\u56FE\u7248\u4E0A\u5BF9\u5E94\u7684\u4E00\u884C\uFF1B\u6CA1\u6709\u5C31\u300C\u51FA\u5305\u300D\u2014\u2014\u5931\u53BB 1 \u70B9\u751F\u547D\uFF0C\u56DE\u5408\u7ED3\u675F\u3002\u558A\u706B\u9F99\u51FA\u5305\u4F1A\u906D\u5230\u706B\u9F99\u53CD\u566C\uFF1A\u63B7\u9AB0\u6263\u8840\uFF0C\u518D\u52A0 1 \u70B9\u3002",
      "\u65BD\u653E\u6210\u529F\u540E\u53EF\u4EE5\u7ED3\u675F\u56DE\u5408\uFF0C\u4E5F\u53EF\u4EE5\u7EE7\u7EED\u558A\uFF1B\u7EE7\u7EED\u65F6\u53F7\u7801\u5FC5\u987B\u5927\u4E8E\u6216\u7B49\u4E8E\u521A\u624D\u7684\u5492\u8BED\uFF0C\u6BCF\u56DE\u5408\u6700\u591A\u8FDE\u7EED\u65BD\u653E 5 \u6B21\u3002\u56DE\u5408\u7ED3\u675F\u65F6\u4ECE\u724C\u5E93\u8865\u6EE1 5 \u5757\uFF0C\u724C\u5E93\u7528\u5B8C\u5C31\u4E0D\u518D\u8865\u3002",
      "\u5492\u8BED\uFF1A\u2460\u706B\u9F99 \u63B7\u9AB0\uFF0C\u5176\u4ED6\u4EBA\u5404\u6263\u70B9\u6570 \u2461\u6697\u9ED1\u5E7D\u7075 \u5176\u4ED6\u4EBA\u5404\u6263 1\u3001\u81EA\u5DF1\u56DE 1 \u2462\u751C\u871C\u7684\u68A6 \u63B7\u9AB0\u56DE\u8840 \u2463\u732B\u5934\u9E70 \u62FF 1 \u5757\u732B\u5934\u9E70\u9B54\u6CD5\u77F3 \u2464\u95EA\u7535\u66B4\u98CE\u96E8 \u5DE6\u53F3\u624B\u8FB9\u5404\u6263 1 \u2465\u66B4\u98CE\u96EA \u5DE6\u624B\u8FB9\u6263 1 \u2466\u706B\u7403 \u53F3\u624B\u8FB9\u6263 1 \u2467\u9B54\u6CD5\u836F\u6C34 \u56DE 1\u3002\u751F\u547D\u4E0A\u9650 6\uFF0C\u9AB0\u5B50\u4E3A 1\u20133 \u70B9\u3002",
      "\u672C\u8F6E\u7ED3\u675F\uFF1A\u6709\u4EBA\u751F\u547D\u5F52\u96F6\u65F6\uFF0C\u51FB\u6740\u8005\u4E0A 3 \u5C42\uFF0C\u5176\u4ED6\u5E78\u5B58\u8005\u5404\u4E0A 1 \u5C42\uFF1B\u558A\u9519\u628A\u81EA\u5DF1\u53CD\u566C\u5012\u4E0B\u65F6\uFF0C\u5176\u4F59\u6240\u6709\u4EBA\u5404\u4E0A 1 \u5C42\uFF1B\u724C\u5E93\u7528\u5B8C\u540E\u6700\u5148\u6253\u7A7A\u9762\u524D\u77F3\u5934\u7684\u73A9\u5BB6\u4E0A 3 \u5C42\uFF0C\u5176\u4ED6\u4EBA\u4E0D\u52A8\u3002\u5E78\u5B58\u8005\u6BCF\u5757\u732B\u5934\u9E70\u9B54\u6CD5\u77F3\u518D\u4E0A 1 \u5C42\u3002",
      "2 \u4EBA\u5C40\u5F00\u5C40\u516C\u5F00 12 \u5757\u30013 \u4EBA\u5C40\u516C\u5F00 6 \u5757\u653E\u5230\u56FE\u7248\u4E0A\u3002\u6700\u5148\u5230\u8FBE\u7B2C 8 \u5C42\u7684\u73A9\u5BB6\u83B7\u80DC\uFF1B\u591A\u4EBA\u540C\u65F6\u5230\u8FBE\u65F6\uFF0C\u672C\u8F6E\u524D\u8FDB\u5C42\u6570\u591A\u7684\u83B7\u80DC\uFF0C\u4ECD\u7136\u76F8\u540C\u5219\u5171\u540C\u83B7\u80DC\u3002"
    ],
    botDelayMs: [800, 1400]
  },
  defaultOptions: {},
  optionFields: [],
  setup({ players, seed }) {
    const n3 = players.length;
    const state = {
      options: {},
      rng: seed,
      round: 1,
      phase: "play",
      players: players.map(() => ({ life: MAX_LIFE, rack: [], secrets: [], score: 0 })),
      pool: [],
      secret: [],
      board: [],
      removed: [],
      turn: 0,
      chainMin: null,
      castThisTurn: 0,
      starter: new Rng(seed ^ 24301).int(n3),
      events: [],
      eventSeq: 0,
      result: null,
      history: [],
      ready: players.map(() => false),
      ranking: null,
      winners: null
    };
    deal5(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase === "play") return [state.turn];
    if (state.phase === "roundOver")
      return state.players.map((_, s) => s).filter((s) => !state.ready[s]);
    return [];
  },
  validate(state, seat, action) {
    switch (action.type) {
      case "cast":
        if (state.phase !== "play") return "\u73B0\u5728\u4E0D\u80FD\u65BD\u6CD5";
        if (!isSpell(action.spell)) return "\u8BF7\u9009\u62E9\u4E00\u4E2A\u5492\u8BED";
        if (state.castThisTurn >= MAX_CHAIN) return `\u6BCF\u56DE\u5408\u6700\u591A\u8FDE\u7EED\u65BD\u653E ${MAX_CHAIN} \u6B21`;
        if (state.chainMin !== null && action.spell < state.chainMin)
          return `\u63A5\u4E0B\u6765\u53EA\u80FD\u558A ${state.chainMin} \u53F7\uFF08${SPELL_NAME[state.chainMin]}\uFF09\u6216\u66F4\u5927\u7684\u5492\u8BED`;
        return null;
      case "stop":
        if (state.phase !== "play") return "\u73B0\u5728\u4E0D\u80FD\u64CD\u4F5C";
        return state.castThisTurn > 0 ? null : "\u81F3\u5C11\u8981\u558A\u4E00\u4E2A\u5492\u8BED";
      case "ready":
        return state.phase === "roundOver" ? null : "\u672C\u8F6E\u5C1A\u672A\u7ED3\u675F";
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    if (action.type === "ready") {
      state.ready[seat] = true;
      if (state.ready.every(Boolean)) {
        state.round++;
        deal5(state);
      }
      return state;
    }
    if (action.type === "stop") {
      endTurn2(state);
      return state;
    }
    const spell = action.spell;
    const p = state.players[seat];
    const idx = p.rack.findIndex((s) => s.spell === spell);
    if (idx < 0) {
      const r = spell === 1 ? roll2(state) : void 0;
      const loss = Math.min(p.life, (r ?? 0) + 1);
      p.life -= loss;
      pushEvent5(state, { type: "fail", seat, spell, roll: r, loss });
      if (p.life <= 0) endRound3(state, "self", null);
      else endTurn2(state);
      return state;
    }
    const [stone] = p.rack.splice(idx, 1);
    state.board.push(stone);
    state.chainMin = spell;
    state.castThisTurn++;
    pushEvent5(state, applySpell(state, seat, spell));
    if (state.players.some((x) => x.life <= 0)) {
      endRound3(state, "knockout", seat);
      return state;
    }
    if (p.rack.length === 0 || state.castThisTurn >= MAX_CHAIN) endTurn2(state);
    return state;
  },
  view(state, seat) {
    const me = seat !== null ? state.players[seat] : null;
    const over = state.phase !== "play";
    return {
      seat,
      phase: state.phase,
      round: state.round,
      options: state.options,
      players: state.players.map((p, s) => ({
        life: p.life,
        score: p.score,
        rackCount: p.rack.length,
        // 看得到别人的石头；观战者什么都看不到（防止替玩家「报牌」），本轮结束后全部公开
        rack: over || seat !== null && s !== seat ? p.rack : null,
        secretCount: p.secrets.length,
        secrets: s === seat || over ? p.secrets : null
      })),
      myRack: me && !over ? me.rack.map((s) => s.id) : [],
      board: state.board,
      removed: state.removed,
      poolCount: state.pool.length,
      secretCount: state.secret.length,
      turn: state.phase === "play" ? state.turn : null,
      chainMin: state.chainMin,
      castThisTurn: state.castThisTurn,
      events: state.events,
      result: state.result,
      history: state.history,
      ready: state.ready,
      ranking: state.ranking,
      winners: state.winners
    };
  },
  isOver: (state) => state.phase === "matchOver",
  bot: ssBot,
  aiPrompt: ssAiPrompt
};

// ../../packages/engine/src/games/texas/evaluator.ts
var HAND_CATEGORY = [
  "\u9AD8\u724C",
  "\u4E00\u5BF9",
  "\u4E24\u5BF9",
  "\u4E09\u6761",
  "\u987A\u5B50",
  "\u540C\u82B1",
  "\u846B\u82A6",
  "\u56DB\u6761",
  "\u540C\u82B1\u987A"
];
var B = 16;
function pack2(cat, ranks) {
  let s = cat;
  for (let i = 0; i < 5; i++) s = s * B + (ranks[i] ?? 0);
  return s;
}
function straightTop(mask) {
  for (let top = 14; top >= 5; top--) {
    let ok = true;
    for (let r = top; r > top - 5; r--) {
      const rr = r === 1 ? 14 : r;
      if (!(mask & 1 << rr)) {
        ok = false;
        break;
      }
    }
    if (ok) return top;
  }
  return 0;
}
function scoreHand(cards) {
  const rankCount = new Array(15).fill(0);
  const suitCards = { S: [], H: [], C: [], D: [] };
  let mask = 0;
  for (const c of cards) {
    rankCount[c.rank]++;
    suitCards[c.suit].push(c.rank);
    mask |= 1 << c.rank;
  }
  for (const s of ["S", "H", "C", "D"]) {
    const rs = suitCards[s];
    if (rs.length >= 5) {
      let m = 0;
      for (const r of rs) m |= 1 << r;
      const sf = straightTop(m);
      if (sf) return pack2(8, [sf]);
      const top5 = [...rs].sort((a, b) => b - a).slice(0, 5);
      const flush = pack2(5, top5);
      const better = nonFlush(rankCount, mask);
      return better > flush ? better : flush;
    }
  }
  return nonFlush(rankCount, mask);
}
function nonFlush(rankCount, mask) {
  const quads = [];
  const trips = [];
  const pairs = [];
  const singles = [];
  for (let r = 14; r >= 2; r--) {
    const c = rankCount[r];
    if (c === 4) quads.push(r);
    else if (c === 3) trips.push(r);
    else if (c === 2) pairs.push(r);
    else if (c === 1) singles.push(r);
  }
  if (quads.length) {
    const kicker = Math.max(...[...trips, ...pairs, ...singles, ...quads.slice(1)], 0);
    return pack2(7, [quads[0], kicker]);
  }
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const pair = Math.max(trips[1] ?? 0, pairs[0] ?? 0);
    return pack2(6, [trips[0], pair]);
  }
  const st = straightTop(mask);
  if (st) return pack2(4, [st]);
  if (trips.length) {
    const k = [...pairs, ...singles].sort((a, b) => b - a);
    return pack2(3, [trips[0], k[0], k[1]]);
  }
  if (pairs.length >= 2) {
    const k = [...pairs.slice(2), ...singles].sort((a, b) => b - a);
    return pack2(2, [pairs[0], pairs[1], k[0] ?? 0]);
  }
  if (pairs.length === 1) return pack2(1, [pairs[0], ...singles.slice(0, 3)]);
  return pack2(0, singles.slice(0, 5));
}
function categoryOf(score) {
  return Math.floor(score / B ** 5);
}
function handName(score) {
  const cat = categoryOf(score);
  if (cat === 8 && Math.floor(score / B ** 4) % B === 14) return "\u7687\u5BB6\u540C\u82B1\u987A";
  return HAND_CATEGORY[cat];
}
function bestFive(cards) {
  if (cards.length <= 5) return { score: scoreHand(cards), cards: [...cards] };
  let best = { score: -1, cards: [] };
  const n3 = cards.length;
  const pick = [];
  const rec = (start) => {
    if (pick.length === 5) {
      const s = scoreHand(pick);
      if (s > best.score) best = { score: s, cards: [...pick] };
      return;
    }
    for (let i = start; i <= n3 - (5 - pick.length); i++) {
      pick.push(cards[i]);
      rec(i + 1);
      pick.pop();
    }
  };
  rec(0);
  return best;
}

// ../../packages/engine/src/games/texas/bot.ts
function chenScore(hole) {
  const [a, b] = [...hole].sort((x, y) => y.rank - x.rank);
  const base = (r) => r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2;
  let s = base(a.rank);
  if (a.rank === b.rank) s = Math.max(5, s * 2);
  if (a.suit === b.suit) s += 2;
  const gap = a.rank - b.rank - 1;
  if (a.rank !== b.rank) {
    s -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && a.rank < 12) s += 1;
  }
  return Math.ceil(s);
}
function estimateEquity(hole, board, opponents, iterations, rng) {
  const known = new Set([...hole, ...board].map((c) => `${c.suit}${c.rank}`));
  const deck = createDeck(1, false).filter((c) => !known.has(`${c.suit}${c.rank}`));
  let win = 0;
  const need = 5 - board.length;
  for (let it = 0; it < iterations; it++) {
    const draw2 = opponents * 2 + need;
    for (let i = 0; i < draw2; i++) {
      const j = i + rng.int(deck.length - i);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const fullBoard = [...board, ...deck.slice(opponents * 2, opponents * 2 + need)];
    const mine = scoreHand([...hole, ...fullBoard]);
    let best = true;
    let ties = 0;
    for (let o = 0; o < opponents; o++) {
      const s = scoreHand([deck[o * 2], deck[o * 2 + 1], ...fullBoard]);
      if (s > mine) {
        best = false;
        break;
      }
      if (s === mine) ties++;
    }
    if (best) win += 1 / (ties + 1);
  }
  return win / iterations;
}
function txBot(view, seat, rng) {
  if (view.phase === "handOver") return { type: "ready" };
  const me = view.players[seat];
  const opts = view.me;
  if (!opts || !me.hole) return { type: "fold" };
  const opponents = view.players.filter((p, s) => s !== seat && p.inHand).length;
  const pot = view.totalPot;
  const { toCall, canCheck, canRaise, minRaiseTo, maxRaiseTo } = opts;
  const stack = me.stack;
  const bb = view.bb;
  const roll3 = rng.next();
  const raise = (to) => {
    if (!canRaise) return call();
    const t = Math.round(Math.max(minRaiseTo, Math.min(maxRaiseTo, to)) / Math.max(1, view.sb)) * Math.max(1, view.sb);
    const clamped = Math.max(minRaiseTo, Math.min(maxRaiseTo, t));
    if (clamped >= maxRaiseTo) return { type: "allin" };
    return { type: "raise", to: clamped };
  };
  const passive = () => canCheck ? { type: "check" } : { type: "fold" };
  const call = () => canCheck ? { type: "check" } : { type: "call" };
  if (view.street === "preflop") {
    const chen = chenScore(me.hole) - Math.max(0, opponents - 3) * 0.5;
    const cost = toCall / bb;
    if (chen >= 11) {
      if (cost > 8 && roll3 < 0.5) return raise(maxRaiseTo);
      return raise(view.currentBet + Math.max(bb * 3, view.currentBet * 2));
    }
    if (chen >= 9) {
      if (cost <= 6) return roll3 < 0.55 ? raise(view.currentBet + bb * 2.5) : call();
      return toCall <= stack * 0.25 ? call() : passive();
    }
    if (chen >= 7) {
      if (canCheck) return roll3 < 0.2 ? raise(bb * 3) : { type: "check" };
      return cost <= 3 || toCall <= stack * 0.06 ? call() : passive();
    }
    if (chen >= 5) {
      if (canCheck) return { type: "check" };
      return cost <= 1.01 && roll3 < 0.7 ? call() : passive();
    }
    if (canCheck) return { type: "check" };
    return roll3 < 0.04 && cost <= 1 ? call() : { type: "fold" };
  }
  const equity = estimateEquity(me.hole, view.board, Math.max(1, opponents), 220, rng);
  const potOdds = toCall / Math.max(1, pot + toCall);
  if (equity > 0.78) {
    if (roll3 < 0.15 && canCheck) return { type: "check" };
    return raise(view.currentBet + pot * (0.6 + roll3 * 0.5));
  }
  if (equity > 0.58) {
    if (canCheck) return roll3 < 0.65 ? raise(pot * 0.5) : { type: "check" };
    if (roll3 < 0.25 && toCall < pot * 0.5) return raise(view.currentBet + pot * 0.6);
    return call();
  }
  if (equity > potOdds + 0.06) {
    if (canCheck) return roll3 < 0.12 ? raise(pot * 0.4) : { type: "check" };
    return call();
  }
  if (canCheck) return roll3 < 0.07 ? raise(pot * 0.5) : { type: "check" };
  return { type: "fold" };
}

// ../../packages/engine/src/games/texas/ai.ts
var STREET_NAME = {
  preflop: "\u7FFB\u724C\u524D",
  flop: "\u7FFB\u724C",
  turn: "\u8F6C\u724C",
  river: "\u6CB3\u724C",
  showdown: "\u644A\u724C"
};
function txAiPrompt(view, seat, rng) {
  if (view.phase !== "betting" || view.turn !== seat || !view.me) return null;
  const me = view.players[seat];
  if (!me.hole) return null;
  const rec = txBot(view, seat, rng);
  const n3 = view.players.length;
  const { toCall, canCheck, canRaise, minRaiseTo, maxRaiseTo } = view.me;
  const lines = [
    `\u5FB7\u5DDE\u6251\u514B\uFF0C${STREET_NAME[view.street]}\u3002\u76F2\u6CE8 ${view.sb}/${view.bb}\u3002`,
    `\u4F60\u7684\u5E95\u724C\uFF1A${cardsText(me.hole)}\uFF1B\u516C\u5171\u724C\uFF1A${cardsText(view.board)}`
  ];
  if (view.board.length >= 3)
    lines.push(`\u4F60\u5F53\u524D\u7684\u6700\u597D\u724C\u578B\uFF1A${handName(bestFive([...me.hole, ...view.board]).score)}`);
  lines.push(
    `\u5E95\u6C60 ${view.totalPot}\uFF0C\u5F53\u524D\u6700\u9AD8\u4E0B\u6CE8 ${view.currentBet}\uFF0C\u4F60\u5DF2\u4E0B ${me.bet}\uFF0C\u7B79\u7801 ${me.stack}\uFF0C\u9700\u8DDF ${toCall}\u3002`
  );
  for (let d = 1; d < n3; d++) {
    const s = (seat + d) % n3;
    const p = view.players[s];
    if (p.out) continue;
    const pos = s === view.dealer ? "\u5E84\u4F4D" : s === view.sbSeat ? "\u5C0F\u76F2" : s === view.bbSeat ? "\u5927\u76F2" : "";
    const state = p.folded ? "\u5DF2\u5F03\u724C" : p.allIn ? "\u5DF2\u5168\u4E0B" : `\u672C\u8F6E\u4E0B\u6CE8 ${p.bet}`;
    lines.push(`${seatName(seat, s, n3)}${pos ? `\uFF08${pos}\uFF09` : ""}\uFF1A\u7B79\u7801 ${p.stack}\uFF0C${state}`);
  }
  const options = [];
  if (canCheck) options.push({ label: "\u8FC7\u724C", action: { type: "check" } });
  else {
    options.push({ label: "\u5F03\u724C", action: { type: "fold" } });
    options.push({ label: `\u8DDF\u6CE8 ${toCall}`, action: { type: "call" } });
  }
  if (canRaise) {
    const pot = view.totalPot;
    const targets2 = [
      minRaiseTo,
      view.currentBet + Math.round(pot / 2),
      view.currentBet + pot,
      view.currentBet + pot * 2
    ];
    for (const raw of targets2) {
      const to = Math.max(minRaiseTo, Math.min(maxRaiseTo, Math.round(raw / view.sb) * view.sb));
      if (to < maxRaiseTo) options.push({ label: `\u52A0\u6CE8\u5230 ${to}`, action: { type: "raise", to } });
    }
  }
  if (canRaise || me.bet + me.stack <= view.currentBet) {
    options.push({ label: `\u5168\u4E0B\uFF08${me.stack + me.bet}\uFF09`, action: { type: "allin" } });
  }
  return { situation: lines.join("\n"), options: withRecommended(rec, options) };
}

// ../../packages/engine/src/games/texas/index.ts
var canAct2 = (p) => !p.folded && !p.allIn && !p.out;
var inHand = (p) => !p.folded && !p.out;
function nextSeat(state, from, pred) {
  const n3 = state.players.length;
  for (let i = 1; i <= n3; i++) {
    const s = (from + i) % n3;
    if (pred(state.players[s])) return s;
  }
  return -1;
}
function blindFor(options, handNo) {
  if (!options.blindUp) return options.bigBlind;
  return options.bigBlind * 2 ** Math.floor((handNo - 1) / options.blindUp);
}
function commit(p, amount) {
  const a = Math.min(amount, p.stack);
  p.stack -= a;
  p.bet += a;
  p.total += a;
  if (p.stack === 0) p.allIn = true;
  return a;
}
function startHand(state) {
  state.handNo++;
  state.bb = blindFor(state.options, state.handNo);
  state.sb = Math.max(1, Math.floor(state.bb / 2));
  for (const p of state.players) {
    p.bet = 0;
    p.total = 0;
    p.hole = [];
    p.folded = p.out;
    p.allIn = false;
    p.acted = false;
    p.canRaise = true;
    p.lastAction = null;
  }
  if (state.handNo > 1 || state.players[state.dealer].out) {
    state.dealer = nextSeat(state, state.dealer, (p) => !p.out);
  }
  const live = state.players.filter((p) => !p.out).length;
  if (live === 2) {
    state.sbSeat = state.dealer;
    state.bbSeat = nextSeat(state, state.dealer, (p) => !p.out);
  } else {
    state.sbSeat = nextSeat(state, state.dealer, (p) => !p.out);
    state.bbSeat = nextSeat(state, state.sbSeat, (p) => !p.out);
  }
  const rng = new Rng(state.rng);
  state.deck = rng.shuffle(createDeck(1, false));
  state.rng = rng.state;
  state.board = [];
  state.pot = 0;
  state.street = "preflop";
  state.result = null;
  for (let round = 0; round < 2; round++) {
    let s = state.sbSeat;
    for (let i = 0; i < live; i++) {
      state.players[s].hole.push(state.deck.pop());
      s = nextSeat(state, s, (p) => !p.out);
    }
  }
  const sbP = state.players[state.sbSeat];
  const bbP = state.players[state.bbSeat];
  sbP.lastAction = { tag: "sb", amount: commit(sbP, state.sb) };
  bbP.lastAction = { tag: "bb", amount: commit(bbP, state.bb) };
  state.currentBet = state.bb;
  state.minRaise = state.bb;
  state.phase = "betting";
  state.ready = state.players.map((p) => p.out);
  state.turn = nextSeat(state, state.bbSeat, canAct2);
  settle2(state);
}
function roundComplete(state) {
  const actors = state.players.filter(canAct2);
  if (actors.length === 0) return true;
  if (actors.length === 1 && actors[0].bet >= state.currentBet) {
    const others3 = state.players.filter((p) => inHand(p) && p !== actors[0]);
    if (others3.every((p) => p.bet <= actors[0].bet) || actors[0].acted) return true;
  }
  return actors.every((p) => p.acted && p.bet === state.currentBet);
}
function collectBets(state) {
  for (const p of state.players) {
    state.pot += p.bet;
    p.bet = 0;
  }
}
function settle2(state) {
  const alive = state.players.filter(inHand);
  if (alive.length === 1) {
    collectBets(state);
    award(state, false);
    return;
  }
  while (roundComplete(state)) {
    collectBets(state);
    for (const p of state.players) {
      p.acted = false;
      p.canRaise = true;
      if (!p.folded) p.lastAction = null;
    }
    state.currentBet = 0;
    state.minRaise = state.bb;
    if (state.street === "preflop") {
      state.board.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
      state.street = "flop";
    } else if (state.street === "flop") {
      state.board.push(state.deck.pop());
      state.street = "turn";
    } else if (state.street === "turn") {
      state.board.push(state.deck.pop());
      state.street = "river";
    } else {
      state.street = "showdown";
      award(state, true);
      return;
    }
    const actors = state.players.filter(canAct2);
    if (actors.length >= 2) {
      state.turn = nextSeat(state, state.dealer, canAct2);
      return;
    }
  }
  if (!canAct2(state.players[state.turn]) || state.players[state.turn].acted) {
    state.turn = nextSeat(
      state,
      state.turn,
      (p) => canAct2(p) && (!p.acted || p.bet < state.currentBet)
    );
  }
}
function award(state, showdown) {
  const n3 = state.players.length;
  const won = new Array(n3).fill(0);
  const contributed = state.players.map((p) => p.total);
  const pots = [];
  const shown = [];
  const scores = /* @__PURE__ */ new Map();
  if (showdown) {
    state.players.forEach((p, s) => {
      if (!inHand(p)) return;
      const best = bestFive([...p.hole, ...state.board]);
      scores.set(s, best.score);
      shown.push({
        seat: s,
        cards: p.hole,
        score: best.score,
        name: handName(best.score),
        best: best.cards
      });
    });
  }
  const levels = [...new Set(contributed.filter((c) => c > 0))].sort((a, b) => a - b);
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contributed) amount += Math.max(0, Math.min(c, level) - prev);
    let eligible = state.players.map((p, s) => ({ p, s })).filter(({ p, s }) => inHand(p) && contributed[s] >= level).map(({ s }) => s);
    if (eligible.length === 0)
      eligible = state.players.map((p, s) => ({ p, s })).filter(({ p }) => inHand(p)).map(({ s }) => s);
    let winners = eligible;
    if (showdown && eligible.length > 1) {
      const top = Math.max(...eligible.map((s) => scores.get(s)));
      winners = eligible.filter((s) => scores.get(s) === top);
    }
    const ordered = [...winners].sort(
      (a, b) => (a - state.dealer - 1 + n3) % n3 - (b - state.dealer - 1 + n3) % n3
    );
    const share = Math.floor(amount / ordered.length);
    let rem = amount - share * ordered.length;
    for (const s of ordered) {
      won[s] += share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    }
    const last = pots[pots.length - 1];
    if (last && last.winners.join() === ordered.join()) last.amount += amount;
    else pots.push({ amount, winners: ordered });
    prev = level;
  }
  state.players.forEach((p, s) => {
    p.stack += won[s];
  });
  state.pot = 0;
  state.result = {
    handNo: state.handNo,
    showdown,
    pots,
    won,
    net: won.map((w, s) => w - contributed[s]),
    shown,
    board: [...state.board]
  };
  const busted = state.players.map((p, s) => ({ p, s })).filter(({ p }) => !p.out && p.stack === 0).sort((a, b) => contributed[a.s] - contributed[b.s]);
  for (const { p, s } of busted) {
    p.out = true;
    state.eliminated.push(s);
  }
  const remaining = state.players.filter((p) => !p.out).length;
  state.phase = remaining <= 1 ? "gameOver" : "handOver";
  state.ready = state.players.map((p) => p.out);
}
var texas = {
  meta: {
    id: "texas",
    category: "poker",
    name: "\u5FB7\u5DDE\u6251\u514B",
    nameEn: "Texas Hold'em",
    tagline: "\u4E24\u5F20\u5E95\u724C\uFF0C\u4E94\u5F20\u516C\u5171\u724C\uFF0C\u7EC4\u6210\u6700\u5927\u7684\u4E94\u5F20",
    minPlayers: 2,
    maxPlayers: 8,
    defaultPlayers: 6,
    botDelayMs: [800, 1600],
    rules: [
      "\u6BCF\u4EBA\u4E24\u5F20\u5E95\u724C\uFF0C\u4E0E\u4E94\u5F20\u516C\u5171\u724C\u4E2D\u4EFB\u9009\u4E94\u5F20\u7EC4\u6210\u6700\u5927\u724C\u578B\u3002",
      "\u4E0B\u6CE8\u8F6E\uFF1A\u7FFB\u724C\u524D\u3001\u7FFB\u724C\uFF083 \u5F20\uFF09\u3001\u8F6C\u724C\uFF081 \u5F20\uFF09\u3001\u6CB3\u724C\uFF081 \u5F20\uFF09\uFF0C\u53EF\u5F03\u724C\u3001\u8FC7\u724C\u3001\u8DDF\u6CE8\u3001\u52A0\u6CE8\u6216\u5168\u4E0B\u3002",
      "\u724C\u578B\u4ECE\u5927\u5230\u5C0F\uFF1A\u540C\u82B1\u987A\u3001\u56DB\u6761\u3001\u846B\u82A6\u3001\u540C\u82B1\u3001\u987A\u5B50\u3001\u4E09\u6761\u3001\u4E24\u5BF9\u3001\u4E00\u5BF9\u3001\u9AD8\u724C\u3002",
      "\u52A0\u6CE8\u81F3\u5C11\u4E3A\u4E0A\u4E00\u6B21\u52A0\u6CE8\u7684\u5E45\u5EA6\uFF1B\u5168\u4E0B\u4E0D\u8DB3\u6700\u5C0F\u52A0\u6CE8\u65F6\u4E0D\u91CD\u65B0\u5F00\u653E\u52A0\u6CE8\u3002",
      "\u7B79\u7801\u8F93\u5149\u5373\u51FA\u5C40\uFF0C\u6700\u540E\u7559\u5728\u684C\u4E0A\u7684\u73A9\u5BB6\u83B7\u80DC\u3002"
    ]
  },
  defaultOptions: { startingStack: 2e3, bigBlind: 20, blindUp: 10 },
  optionFields: [
    {
      key: "startingStack",
      label: "\u521D\u59CB\u7B79\u7801",
      type: "select",
      choices: [
        { value: 1e3, label: "1,000" },
        { value: 2e3, label: "2,000" },
        { value: 5e3, label: "5,000" }
      ]
    },
    {
      key: "bigBlind",
      label: "\u5927\u76F2",
      type: "select",
      choices: [
        { value: 10, label: "10 / 5" },
        { value: 20, label: "20 / 10" },
        { value: 50, label: "50 / 25" }
      ]
    },
    {
      key: "blindUp",
      label: "\u6DA8\u76F2",
      hint: "\u6BCF\u9694\u82E5\u5E72\u624B\u76F2\u6CE8\u7FFB\u500D",
      type: "select",
      choices: [
        { value: 0, label: "\u4E0D\u6DA8" },
        { value: 10, label: "\u6BCF 10 \u624B" },
        { value: 5, label: "\u6BCF 5 \u624B" }
      ]
    }
  ],
  setup({ players, options, seed }) {
    const rng = new Rng(seed);
    const state = {
      options: { ...options },
      rng: 0,
      handNo: 0,
      phase: "betting",
      street: "preflop",
      players: players.map(() => ({
        stack: options.startingStack,
        bet: 0,
        total: 0,
        hole: [],
        folded: false,
        allIn: false,
        out: false,
        acted: false,
        canRaise: true,
        lastAction: null
      })),
      dealer: rng.int(players.length),
      sbSeat: 0,
      bbSeat: 0,
      sb: 0,
      bb: 0,
      deck: [],
      board: [],
      pot: 0,
      turn: 0,
      currentBet: 0,
      minRaise: 0,
      result: null,
      ready: players.map(() => false),
      eliminated: []
    };
    state.rng = rng.state;
    startHand(state);
    return state;
  },
  activeSeats(state) {
    if (state.phase === "betting") return [state.turn];
    if (state.phase === "handOver")
      return state.players.map((_, s) => s).filter((s) => !state.ready[s]);
    return [];
  },
  validate(state, seat, action) {
    if (action.type === "ready") return state.phase === "handOver" ? null : "\u5F53\u524D\u4E0D\u80FD\u5F00\u59CB\u4E0B\u4E00\u624B";
    if (state.phase !== "betting") return "\u5F53\u524D\u4E0D\u80FD\u64CD\u4F5C";
    const p = state.players[seat];
    const toCall = state.currentBet - p.bet;
    switch (action.type) {
      case "fold":
        return null;
      case "check":
        return toCall > 0 ? "\u9700\u8981\u8DDF\u6CE8\u6216\u5F03\u724C" : null;
      case "call":
        return toCall > 0 ? null : "\u65E0\u9700\u8DDF\u6CE8\uFF0C\u53EF\u4EE5\u8FC7\u724C";
      case "allin":
        if (p.stack <= 0) return "\u6CA1\u6709\u7B79\u7801\u4E86";
        if (!p.canRaise && p.bet + p.stack > state.currentBet) return "\u5F53\u524D\u53EA\u80FD\u8DDF\u6CE8\u6216\u5F03\u724C";
        return null;
      case "raise": {
        if (typeof action.to !== "number" || !Number.isFinite(action.to)) return "\u52A0\u6CE8\u989D\u65E0\u6548";
        const to = Math.floor(action.to);
        const max = p.bet + p.stack;
        if (!p.canRaise) return "\u5F53\u524D\u53EA\u80FD\u8DDF\u6CE8\u6216\u5F03\u724C";
        if (to <= state.currentBet) return "\u52A0\u6CE8\u989D\u9700\u5927\u4E8E\u5F53\u524D\u4E0B\u6CE8";
        if (to > max) return "\u7B79\u7801\u4E0D\u8DB3";
        const min = state.currentBet === 0 ? state.bb : state.currentBet + state.minRaise;
        if (to < min && to !== max) return `\u81F3\u5C11\u9700\u8981\u52A0\u6CE8\u5230 ${min}`;
        return null;
      }
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const state = clone(prev);
    if (action.type === "ready") {
      state.ready[seat] = true;
      if (state.ready.every(Boolean)) startHand(state);
      return state;
    }
    const p = state.players[seat];
    const raiseTo = (to) => {
      const size = to - state.currentBet;
      const full = size >= state.minRaise;
      const wasBet = state.currentBet === 0;
      commit(p, to - p.bet);
      if (full) state.minRaise = size;
      for (const o of state.players) {
        if (o === p || !canAct2(o)) continue;
        if (!full && o.acted) o.canRaise = false;
        if (full) o.canRaise = true;
        o.acted = false;
      }
      state.currentBet = to;
      p.lastAction = { tag: p.allIn ? "allin" : wasBet ? "bet" : "raise", amount: p.bet };
    };
    switch (action.type) {
      case "fold":
        p.folded = true;
        p.lastAction = { tag: "fold" };
        break;
      case "check":
        p.lastAction = { tag: "check" };
        break;
      case "call": {
        commit(p, state.currentBet - p.bet);
        p.lastAction = { tag: p.allIn ? "allin" : "call", amount: p.bet };
        break;
      }
      case "allin": {
        const max = p.bet + p.stack;
        if (max <= state.currentBet) {
          commit(p, p.stack);
          p.lastAction = { tag: "allin", amount: p.bet };
        } else {
          raiseTo(max);
        }
        break;
      }
      case "raise":
        raiseTo(Math.floor(action.to));
        break;
    }
    p.acted = true;
    state.turn = nextSeat(state, seat, canAct2);
    settle2(state);
    return state;
  },
  view(state, seat) {
    const over = state.phase !== "betting";
    const shownSeats = new Set(state.result?.shown.map((h) => h.seat) ?? []);
    const me = seat !== null && state.phase === "betting" && state.turn === seat ? state.players[seat] : null;
    let myOpts = null;
    if (me) {
      const toCall = Math.max(0, state.currentBet - me.bet);
      const max = me.bet + me.stack;
      const min = state.currentBet === 0 ? state.bb : state.currentBet + state.minRaise;
      myOpts = {
        toCall: Math.min(toCall, me.stack),
        canCheck: toCall === 0,
        canRaise: me.canRaise && max > state.currentBet,
        minRaiseTo: Math.min(min, max),
        maxRaiseTo: max
      };
    }
    let ranking = null;
    if (state.phase === "gameOver") {
      const alive = state.players.map((p, s) => ({ p, s })).filter(({ p }) => !p.out).map(({ s }) => s);
      ranking = [...alive, ...[...state.eliminated].reverse()];
    }
    return {
      seat,
      phase: state.phase,
      street: state.street,
      handNo: state.handNo,
      options: state.options,
      players: state.players.map((p, s) => ({
        stack: p.stack,
        bet: p.bet,
        folded: p.folded,
        allIn: p.allIn,
        out: p.out,
        inHand: inHand(p),
        lastAction: p.lastAction,
        hole: s === seat || over && shownSeats.has(s) ? p.hole : null
      })),
      dealer: state.dealer,
      sbSeat: state.sbSeat,
      bbSeat: state.bbSeat,
      sb: state.sb,
      bb: state.bb,
      board: state.board,
      pot: state.pot,
      totalPot: state.pot + state.players.reduce((a, p) => a + p.bet, 0),
      turn: state.phase === "betting" ? state.turn : null,
      currentBet: state.currentBet,
      me: myOpts,
      result: state.result,
      ready: state.ready,
      nextBlindUpAt: state.options.blindUp ? Math.ceil(state.handNo / state.options.blindUp) * state.options.blindUp + 1 : null,
      ranking
    };
  },
  isOver(state) {
    return state.phase === "gameOver";
  },
  bot: txBot,
  aiPrompt: txAiPrompt
};

// ../../packages/engine/src/games/xiangqi/board.ts
var KING2 = 1;
var ADVISOR = 2;
var ELEPHANT = 3;
var HORSE = 4;
var ROOK2 = 5;
var CANNON = 6;
var PAWN2 = 7;
var mFrom2 = (m) => m & 127;
var mTo2 = (m) => m >> 7 & 127;
var pack3 = (from, to) => from | to << 7;
var fileOf2 = (sq) => sq % 9;
var rankOf2 = (sq) => Math.floor(sq / 9);
var at = (r, f) => r >= 0 && r < 10 && f >= 0 && f < 9 ? r * 9 + f : -1;
var inPalace = (sq, side) => {
  const f = fileOf2(sq);
  const r = rankOf2(sq);
  return f >= 3 && f <= 5 && (side === 1 ? r <= 2 : r >= 7);
};
var ownHalf = (sq, side) => side === 1 ? rankOf2(sq) <= 4 : rankOf2(sq) >= 5;
var ORTH = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];
var RAYS2 = ORTH.map(
  ([dr, df]) => Array.from({ length: 90 }, (_, sq) => {
    const out = [];
    let r = rankOf2(sq) + dr;
    let f = fileOf2(sq) + df;
    while (at(r, f) >= 0) {
      out.push(at(r, f));
      r += dr;
      f += df;
    }
    return out;
  })
);
var HORSE_T = Array.from({ length: 90 }, (_, sq) => {
  const r = rankOf2(sq);
  const f = fileOf2(sq);
  const out = [];
  for (const [dr, df] of [
    [2, 1],
    [2, -1],
    [-2, 1],
    [-2, -1],
    [1, 2],
    [-1, 2],
    [1, -2],
    [-1, -2]
  ]) {
    const to = at(r + dr, f + df);
    if (to < 0) continue;
    const leg = Math.abs(dr) === 2 ? at(r + Math.sign(dr), f) : at(r, f + Math.sign(df));
    out.push({ to, leg });
  }
  return out;
});
var HORSE_FROM = Array.from({ length: 90 }, () => []);
HORSE_T.forEach((list, from) => list.forEach(({ to, leg }) => HORSE_FROM[to].push({ from, leg })));
var ELEPHANT_T = Array.from({ length: 90 }, (_, sq) => {
  const r = rankOf2(sq);
  const f = fileOf2(sq);
  const out = [];
  for (const [dr, df] of [
    [2, 2],
    [2, -2],
    [-2, 2],
    [-2, -2]
  ]) {
    const to = at(r + dr, f + df);
    if (to >= 0) out.push({ to, eye: at(r + dr / 2, f + df / 2) });
  }
  return out;
});
var DIAG1 = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
];
var Board2 = class _Board {
  sq;
  /** 1 = 红方走，-1 = 黑方走 */
  side;
  kingR = -1;
  kingB = -1;
  stack = [];
  constructor(sq, side) {
    this.sq = Int8Array.from(sq);
    this.side = side;
    for (let i = 0; i < 90; i++) {
      if (this.sq[i] === KING2) this.kingR = i;
      if (this.sq[i] === -KING2) this.kingB = i;
    }
  }
  static start() {
    const sq = new Array(90).fill(0);
    const back = [ROOK2, HORSE, ELEPHANT, ADVISOR, KING2, ADVISOR, ELEPHANT, HORSE, ROOK2];
    for (let f = 0; f < 9; f++) {
      sq[f] = back[f];
      sq[81 + f] = -back[f];
    }
    for (const f of [1, 7]) {
      sq[2 * 9 + f] = CANNON;
      sq[7 * 9 + f] = -CANNON;
    }
    for (const f of [0, 2, 4, 6, 8]) {
      sq[3 * 9 + f] = PAWN2;
      sq[6 * 9 + f] = -PAWN2;
    }
    return new _Board(sq, 1);
  }
  get depth() {
    return this.stack.length;
  }
  kingOf(side) {
    return side === 1 ? this.kingR : this.kingB;
  }
  /** by 一方是否攻击到 sq（含将帅照面） */
  attacked(sq, by) {
    const b = this.sq;
    for (let d = 0; d < 4; d++) {
      const ray = RAYS2[d][sq];
      let i = 0;
      for (; i < ray.length; i++) {
        const p = b[ray[i]];
        if (!p) continue;
        if (p === ROOK2 * by) return true;
        if (p === KING2 * by && d < 2) return true;
        break;
      }
      for (i++; i < ray.length; i++) {
        const p = b[ray[i]];
        if (!p) continue;
        if (p === CANNON * by) return true;
        break;
      }
    }
    for (const { from, leg } of HORSE_FROM[sq])
      if (b[from] === HORSE * by && b[leg] === 0) return true;
    const r = rankOf2(sq);
    const f = fileOf2(sq);
    const back = at(r - by, f);
    if (back >= 0 && b[back] === PAWN2 * by) return true;
    for (const df of [-1, 1]) {
      const s = at(r, f + df);
      if (s >= 0 && b[s] === PAWN2 * by && !ownHalf(s, by)) return true;
    }
    return false;
  }
  inCheck(side = this.side) {
    return this.attacked(this.kingOf(side), side === 1 ? -1 : 1);
  }
  pseudo(out, captures = false) {
    const b = this.sq;
    const s = this.side;
    const push = (from, to) => {
      const q = b[to] * s;
      if (q > 0) return;
      if (captures && q === 0) return;
      out.push(pack3(from, to));
    };
    for (let sq = 0; sq < 90; sq++) {
      const p = b[sq] * s;
      if (p <= 0) continue;
      const r = rankOf2(sq);
      const f = fileOf2(sq);
      switch (p) {
        case KING2:
          for (const [dr, df] of ORTH) {
            const t = at(r + dr, f + df);
            if (t >= 0 && inPalace(t, s)) push(sq, t);
          }
          break;
        case ADVISOR:
          for (const [dr, df] of DIAG1) {
            const t = at(r + dr, f + df);
            if (t >= 0 && inPalace(t, s)) push(sq, t);
          }
          break;
        case ELEPHANT:
          for (const { to, eye } of ELEPHANT_T[sq])
            if (b[eye] === 0 && ownHalf(to, s)) push(sq, to);
          break;
        case HORSE:
          for (const { to, leg } of HORSE_T[sq]) if (b[leg] === 0) push(sq, to);
          break;
        case ROOK2:
          for (let d = 0; d < 4; d++) {
            for (const t of RAYS2[d][sq]) {
              if (b[t] === 0) {
                if (!captures) out.push(pack3(sq, t));
                continue;
              }
              if (b[t] * s < 0) out.push(pack3(sq, t));
              break;
            }
          }
          break;
        case CANNON:
          for (let d = 0; d < 4; d++) {
            let screen = false;
            for (const t of RAYS2[d][sq]) {
              if (!screen) {
                if (b[t] === 0) {
                  if (!captures) out.push(pack3(sq, t));
                } else screen = true;
                continue;
              }
              if (b[t] === 0) continue;
              if (b[t] * s < 0) out.push(pack3(sq, t));
              break;
            }
          }
          break;
        case PAWN2: {
          const fwd = at(r + s, f);
          if (fwd >= 0) push(sq, fwd);
          if (!ownHalf(sq, s)) {
            for (const df of [-1, 1]) {
              const t = at(r, f + df);
              if (t >= 0) push(sq, t);
            }
          }
          break;
        }
      }
    }
    return out;
  }
  make(m) {
    const from = mFrom2(m);
    const to = mTo2(m);
    const p = this.sq[from];
    this.stack.push({ m, captured: this.sq[to] });
    this.sq[to] = p;
    this.sq[from] = 0;
    if (p === KING2) this.kingR = to;
    else if (p === -KING2) this.kingB = to;
    this.side = this.side === 1 ? -1 : 1;
  }
  unmake() {
    const u = this.stack.pop();
    const from = mFrom2(u.m);
    const to = mTo2(u.m);
    const p = this.sq[to];
    this.sq[from] = p;
    this.sq[to] = u.captured;
    if (p === KING2) this.kingR = from;
    else if (p === -KING2) this.kingB = from;
    this.side = this.side === 1 ? -1 : 1;
  }
  legal(captures = false) {
    const out = [];
    const mover = this.side;
    for (const m of this.pseudo([], captures)) {
      this.make(m);
      if (!this.attacked(this.kingOf(mover), this.side)) out.push(m);
      this.unmake();
    }
    return out;
  }
  key() {
    return `${this.sq.join(",")}${this.side}`;
  }
  /** 双方都没有能过河进攻的子（车马炮兵） */
  noAttackers() {
    for (let i = 0; i < 90; i++) {
      const t = Math.abs(this.sq[i]);
      if (t === ROOK2 || t === HORSE || t === CANNON || t === PAWN2) return false;
    }
    return true;
  }
};
var CN = ["", "\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D", "\u4E03", "\u516B", "\u4E5D"];
var PIECE_CHAR = {
  [KING2]: ["\u5E05", "\u5C06"],
  [ADVISOR]: ["\u4ED5", "\u58EB"],
  [ELEPHANT]: ["\u76F8", "\u8C61"],
  [HORSE]: ["\u9A6C", "\u9A6C"],
  [ROOK2]: ["\u8F66", "\u8F66"],
  [CANNON]: ["\u70AE", "\u70AE"],
  [PAWN2]: ["\u5175", "\u5352"]
};
var fileNo = (f, side) => side === 1 ? 9 - f : f + 1;
var num = (n3, side) => side === 1 ? CN[n3] : String(n3);
function notation(b, m) {
  const from = mFrom2(m);
  const to = mTo2(m);
  const p = b.sq[from];
  const side = p > 0 ? 1 : -1;
  const t = Math.abs(p);
  const ch = PIECE_CHAR[t][side === 1 ? 0 : 1];
  const fr = rankOf2(from);
  const tr = rankOf2(to);
  const ff = fileOf2(from);
  const tf = fileOf2(to);
  const same = [];
  for (let r = 0; r < 10; r++) if (b.sq[r * 9 + ff] === p) same.push(r);
  let head;
  if (same.length > 1 && t !== KING2 && t !== ADVISOR && t !== ELEPHANT) {
    const order2 = [...same].sort((a, c) => side === 1 ? c - a : a - c);
    const idx = order2.indexOf(fr);
    const names = order2.length === 2 ? ["\u524D", "\u540E"] : order2.length === 3 ? ["\u524D", "\u4E2D", "\u540E"] : ["\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94"];
    head = `${names[idx]}${ch}`;
  } else head = `${ch}${num(fileNo(ff, side), side)}`;
  const forward2 = (tr - fr) * side;
  if (forward2 === 0) return `${head}\u5E73${num(fileNo(tf, side), side)}`;
  const dir = forward2 > 0 ? "\u8FDB" : "\u9000";
  const straight = t === ROOK2 || t === CANNON || t === PAWN2 || t === KING2;
  return `${head}${dir}${straight ? num(Math.abs(tr - fr), side) : num(fileNo(tf, side), side)}`;
}

// ../../packages/engine/src/games/xiangqi/convert.ts
var CODE2 = {
  k: KING2,
  a: ADVISOR,
  e: ELEPHANT,
  h: HORSE,
  r: ROOK2,
  c: CANNON,
  p: PAWN2
};
function toBoard2(s) {
  const sq = s.pieces.map((p) => p ? CODE2[p.t] * (p.c === "r" ? 1 : -1) : 0);
  return new Board2(sq, s.side === "r" ? 1 : -1);
}
function legalOf2(b) {
  return b.legal().map((m) => ({ from: mFrom2(m), to: mTo2(m), capture: b.sq[mTo2(m)] !== 0 }));
}
function repetitionOutcome(moves, keys, next2) {
  const all = [...keys, next2.key];
  if (all.filter((k) => k === next2.key).length < 3) return null;
  let j = all.length - 2;
  while (j >= 0 && all[j] !== next2.key) j--;
  const cycle = [...moves.slice(j), { color: next2.color, check: next2.check }];
  const allCheck = (c) => {
    const mine = cycle.filter((m) => m.color === c);
    return mine.length > 0 && mine.every((m) => m.check);
  };
  const other = next2.color === "r" ? "b" : "r";
  const me = allCheck(next2.color);
  const them = allCheck(other);
  if (me && !them) return "lose";
  if (them && !me) return "win";
  return "draw";
}

// ../../packages/engine/src/games/xiangqi/search.ts
var VALUE2 = [0, 0, 120, 120, 270, 600, 285, 30];
var MATE2 = 1e5;
function posBonus(t, r, f) {
  const center = 4 - Math.abs(f - 4);
  switch (t) {
    case PAWN2:
      if (r <= 4) return r === 4 ? 10 : 0;
      if (r === 9) return 20;
      return 40 + center * 6 + (r >= 6 && r <= 8 && f >= 3 && f <= 5 ? 20 : 0);
    case HORSE:
      return center * 6 + (r >= 2 && r <= 7 ? 12 : 0) - (f === 0 || f === 8 ? 12 : 0);
    case ROOK2:
      return (r >= 3 ? 12 : 0) + (f === 0 || f === 8 ? -4 : 4);
    case CANNON:
      return (f === 4 ? 14 : 0) + (r === 2 || r === 0 ? 6 : 0);
    case KING2:
      return r === 0 ? 8 : -6 * r;
    default:
      return 0;
  }
}
function evalRed(b) {
  const sq = b.sq;
  let score = 0;
  let redGuards = 0;
  let blackGuards = 0;
  let redAttack = 0;
  let blackAttack = 0;
  for (let i = 0; i < 90; i++) {
    const p = sq[i];
    if (!p) continue;
    const t = Math.abs(p);
    const r = rankOf2(i);
    const f = fileOf2(i);
    const v = VALUE2[t] + posBonus(t, p > 0 ? r : 9 - r, p > 0 ? f : 8 - f);
    score += p > 0 ? v : -v;
    if (t === ADVISOR || t === ELEPHANT) {
      if (p > 0) redGuards++;
      else blackGuards++;
    }
    if (t === ROOK2 || t === HORSE || t === CANNON) {
      if (p > 0) redAttack += VALUE2[t];
      else blackAttack += VALUE2[t];
    }
  }
  score -= (4 - redGuards) * blackAttack / 60;
  score += (4 - blackGuards) * redAttack / 60;
  return score;
}
var evaluate2 = (b) => evalRed(b) * b.side;
function order(b, moves, killers) {
  return moves.map((m) => {
    const victim = Math.abs(b.sq[mTo2(m)]);
    let s = victim ? 1e4 + (victim === KING2 ? 5e3 : VALUE2[victim]) * 10 - VALUE2[Math.abs(b.sq[mFrom2(m)])] : 0;
    if (killers && (killers[0] === m || killers[1] === m)) s += 5e3;
    return { m, s };
  }).sort((x, y) => y.s - x.s).map((x) => x.m);
}
var Aborted2 = class extends Error {
};
function search2(b, opts) {
  const base = b.depth;
  let nodes = 0;
  const killers = [];
  const tick = () => {
    if (++nodes > opts.nodes) throw new Aborted2();
  };
  const quiesce = (alpha, beta, ply) => {
    tick();
    const stand = evaluate2(b);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (ply > 20) return stand;
    const mover = b.side;
    for (const m of order(b, b.pseudo([], true))) {
      b.make(m);
      if (b.attacked(b.kingOf(mover), b.side)) {
        b.unmake();
        continue;
      }
      const s = -quiesce(-beta, -alpha, ply + 1);
      b.unmake();
      if (s >= beta) return s;
      if (s > alpha) alpha = s;
    }
    return alpha;
  };
  const negamax = (depth, alpha, beta, ply) => {
    tick();
    const check = b.inCheck();
    if (check && ply < 12) depth++;
    if (depth <= 0) return quiesce(alpha, beta, ply);
    const mover = b.side;
    let legal = 0;
    let best = -MATE2;
    for (const m of order(b, b.pseudo([]), killers[ply])) {
      b.make(m);
      if (b.attacked(b.kingOf(mover), b.side)) {
        b.unmake();
        continue;
      }
      legal++;
      const s = -negamax(depth - 1, -beta, -alpha, ply + 1);
      b.unmake();
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) {
        if (!b.sq[mTo2(m)]) {
          const k = killers[ply] ??= [];
          if (k[0] !== m) {
            k[1] = k[0];
            k[0] = m;
          }
        }
        break;
      }
    }
    if (!legal) return -MATE2 + ply;
    return best;
  };
  const root = b.legal();
  const scores = /* @__PURE__ */ new Map();
  let list = order(b, root);
  let reached = 0;
  for (let depth = 1; depth <= opts.maxDepth; depth++) {
    const cur = /* @__PURE__ */ new Map();
    try {
      let alpha = -MATE2 - 1;
      for (const m of list) {
        const fixed = opts.avoid?.(m);
        let s;
        if (fixed !== null && fixed !== void 0) s = fixed;
        else {
          b.make(m);
          s = -negamax(depth - 1, -MATE2 - 1, -alpha + 60, 1);
          b.unmake();
        }
        cur.set(m, s);
        if (s > alpha) alpha = s;
      }
    } catch (e) {
      if (!(e instanceof Aborted2)) throw e;
      while (b.depth > base) b.unmake();
      for (const [m, s] of cur)
        if (!scores.has(m) || s > (scores.get(m) ?? -Infinity)) scores.set(m, s);
      break;
    }
    scores.clear();
    for (const [m, s] of cur) scores.set(m, s);
    reached = depth;
    list = [...list].sort((x, y) => (cur.get(y) ?? -MATE2) - (cur.get(x) ?? -MATE2));
    if (Math.abs(cur.get(list[0]) ?? 0) > MATE2 - 100) break;
  }
  let bestMove = list[0];
  let bestScore = -Infinity;
  for (const m of root) {
    const s = (scores.get(m) ?? -MATE2) + opts.rng.next() * opts.noise;
    if (s > bestScore) {
      bestScore = s;
      bestMove = m;
    }
  }
  return { move: bestMove, score: scores.get(bestMove) ?? 0, depth: reached, scores };
}

// ../../packages/engine/src/games/xiangqi/bot.ts
var LEVELS3 = {
  1: { maxDepth: 1, nodes: 5e3, noise: 90 },
  2: { maxDepth: 4, nodes: 4e4, noise: 18 },
  3: { maxDepth: 8, nodes: 13e4, noise: 5 }
};
function thinkXiangqi(view, rng) {
  const b = toBoard2(view);
  const lv = LEVELS3[view.options.level ?? 2] ?? LEVELS3[2];
  const color = view.side;
  const avoid = (m) => {
    b.make(m);
    const key2 = b.key();
    const check = b.inCheck();
    b.unmake();
    const r = repetitionOutcome(view.moves, view.keys, { key: key2, check, color });
    return r === null ? null : r === "lose" ? -MATE2 / 2 : r === "win" ? MATE2 / 2 : 0;
  };
  return { b, res: search2(b, { ...lv, rng, avoid }) };
}
function xqBot(view, _seat, rng) {
  const { res } = thinkXiangqi(view, rng);
  return { type: "move", from: mFrom2(res.move), to: mTo2(res.move) };
}

// ../../packages/engine/src/games/xiangqi/shared.ts
var XQ_COLOR_NAME = { r: "\u7EA2\u65B9", b: "\u9ED1\u65B9" };

// ../../packages/engine/src/games/xiangqi/ai.ts
function diagram(view) {
  const rows = [];
  for (let r = 9; r >= 0; r--) {
    let row = `${r} `;
    for (let f = 0; f < 9; f++) {
      const p = view.pieces[r * 9 + f];
      row += p ? PIECE_CHAR[["k", "a", "e", "h", "r", "c", "p"].indexOf(p.t) + 1][p.c === "r" ? 0 : 1] : "\xB7";
    }
    rows.push(row);
    if (r === 5) rows.push("  \uFF5E\uFF5E\u695A\u6CB3 \u6C49\u754C\uFF5E\uFF5E");
  }
  return rows.join("\n");
}
function xqAiPrompt(view, seat, rng) {
  if (view.phase !== "play" || view.turn !== seat) return null;
  const { b, res } = thinkXiangqi(view, rng);
  const me = view.colors[seat];
  const lines = [
    `\u4E2D\u56FD\u8C61\u68CB\uFF0C\u4F60\u6267${XQ_COLOR_NAME[me]}\uFF08\u7EA2\u65B9\u5728\u68CB\u76D8\u4E0B\u65B9\uFF0C\u5148\u8D70\uFF09\u3002\u68CB\u76D8\uFF08\u884C\u53F7 0 \u662F\u7EA2\u65B9\u5E95\u7EBF\uFF09\uFF1A`,
    diagram(view),
    `\u6700\u8FD1\u7684\u7740\u6CD5\uFF1A${view.moves.slice(-10).map((m) => m.text).join(" ") || "\uFF08\u5F00\u5C40\uFF09"}`
  ];
  if (view.check !== null) lines.push("\u4F60\u6B63\u88AB\u5C06\u519B\uFF01");
  lines.push("\u63D0\u793A\uFF1A\u957F\u5C06\uFF08\u4E00\u76F4\u5C06\u519B\u9020\u6210\u91CD\u590D\u5C40\u9762\uFF09\u5224\u8D1F\u3002");
  const legal = b.legal();
  const ranked = [...legal].sort(
    (x, y) => (res.scores.get(y) ?? -1e9) - (res.scores.get(x) ?? -1e9)
  );
  const options = ranked.slice(0, 24).map((m) => ({
    label: `${notation(b, m)}\uFF08${rankOf2(mFrom2(m))},${fileOf2(mFrom2(m))} \u2192 ${rankOf2(mTo2(m))},${fileOf2(mTo2(m))}\uFF09`,
    action: { type: "move", from: mFrom2(m), to: mTo2(m) }
  }));
  return { situation: lines.join("\n"), options: withRecommended(xqBot(view, seat, rng), options) };
}

// ../../packages/engine/src/games/xiangqi/coach.ts
var NAME = {
  [KING2]: ["\u5E05", "\u5C06"],
  [ADVISOR]: ["\u4ED5", "\u58EB"],
  [ELEPHANT]: ["\u76F8", "\u8C61"],
  [HORSE]: ["\u9A6C", "\u9A6C"],
  [ROOK2]: ["\u8F66", "\u8F66"],
  [CANNON]: ["\u70AE", "\u70AE"],
  [PAWN2]: ["\u5175", "\u5352"]
};
var WORTH = {
  [KING2]: 0,
  [ADVISOR]: 2,
  [ELEPHANT]: 2,
  [HORSE]: 4,
  [ROOK2]: 9,
  [CANNON]: 4.5,
  [PAWN2]: 1
};

// ../../packages/engine/src/games/xiangqi/index.ts
var IDLE_LIMIT = 120;
var MAX_PLIES2 = 600;
function startPieces2() {
  const out = Array(90).fill(null);
  const back = ["r", "h", "e", "a", "k", "a", "e", "h", "r"];
  let id = 0;
  const put = (sq, t, c) => out[sq] = { id: id++, t, c };
  for (let f = 0; f < 9; f++) put(f, back[f], "r");
  put(2 * 9 + 1, "c", "r");
  put(2 * 9 + 7, "c", "r");
  for (const f of [0, 2, 4, 6, 8]) put(3 * 9 + f, "p", "r");
  for (let f = 0; f < 9; f++) put(81 + f, back[f], "b");
  put(7 * 9 + 1, "c", "b");
  put(7 * 9 + 7, "c", "b");
  for (const f of [0, 2, 4, 6, 8]) put(6 * 9 + f, "p", "b");
  return out;
}
var seatOf2 = (st, c) => st.colors.indexOf(c);
function reset2(st) {
  st.pieces = startPieces2();
  st.side = "r";
  st.moves = [];
  st.keys = [toBoard2(st).key()];
  st.idle = 0;
  st.phase = "play";
  st.result = null;
}
function findMove(st, from, to) {
  return toBoard2(st).legal().find((m) => mFrom2(m) === from && mTo2(m) === to) ?? null;
}
function play3(st, m) {
  const b = toBoard2(st);
  const from = mFrom2(m);
  const to = mTo2(m);
  const mover = st.pieces[from];
  const text = notation(b, m);
  const captured = st.pieces[to];
  st.pieces[to] = mover;
  st.pieces[from] = null;
  b.make(m);
  st.side = b.side === 1 ? "r" : "b";
  const check = b.inCheck();
  const key2 = b.key();
  const rep2 = repetitionOutcome(st.moves, st.keys, { key: key2, check, color: mover.c });
  st.moves.push({ from, to, text, color: mover.c, piece: mover.t, captured: captured?.t, check });
  st.keys.push(key2);
  st.idle = captured ? 0 : st.idle + 1;
  const me = seatOf2(st, mover.c);
  const end = (winner, reason) => {
    st.phase = "over";
    st.result = { winner, reason };
  };
  if (!b.legal().length) end(me, check ? "checkmate" : "stalemate");
  else if (rep2 === "lose") end(1 - me, "perpetual");
  else if (rep2 === "win") end(me, "perpetual");
  else if (rep2 === "draw") end(null, "repetition");
  else if (st.idle >= IDLE_LIMIT) end(null, "idle");
  else if (b.noAttackers()) end(null, "material");
  else if (st.moves.length >= MAX_PLIES2) end(null, "length");
}
function canUndo2(st, seat) {
  if (st.phase !== "play" || !st.bots[1 - seat] || st.bots[seat]) return false;
  return st.moves.some((m) => m.color === st.colors[seat]);
}
var xiangqi = {
  meta: {
    id: "xiangqi",
    category: "chess",
    name: "\u4E2D\u56FD\u8C61\u68CB",
    nameEn: "Xiangqi",
    tagline: "\u695A\u6CB3\u6C49\u754C\uFF0C\u8F66\u9A6C\u70AE\u5C06",
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    rules: [
      "\u7EA2\u65B9\u5148\u8D70\u3002\u68CB\u5B50\u8D70\u5728\u4EA4\u53C9\u70B9\u4E0A\uFF1A\u8F66\u76F4\u8D70\u4EFB\u610F\u683C\uFF1B\u9A6C\u8D70\u300C\u65E5\u300D\u5B57\uFF0C\u88AB\u7D27\u6328\u7740\u7684\u68CB\u5B50\u7ECA\u4F4F\u300C\u9A6C\u817F\u300D\u65F6\u4E0D\u80FD\u8D70\uFF1B\u76F8\uFF08\u8C61\uFF09\u8D70\u300C\u7530\u300D\u5B57\uFF0C\u300C\u8C61\u773C\u300D\u88AB\u5835\u4E0D\u80FD\u8D70\uFF0C\u4E5F\u4E0D\u80FD\u8FC7\u6CB3\u3002",
      "\u70AE\u4E0D\u5403\u5B50\u65F6\u548C\u8F66\u4E00\u6837\u8D70\uFF1B\u5403\u5B50\u65F6\u5FC5\u987B\u9694\u4E00\u4E2A\u68CB\u5B50\uFF08\u70AE\u67B6\uFF09\u3002\u5175\uFF08\u5352\uFF09\u53EA\u80FD\u5411\u524D\u4E00\u6B65\uFF0C\u8FC7\u4E86\u6CB3\u624D\u53EF\u4EE5\u5DE6\u53F3\u8D70\uFF0C\u6C38\u8FDC\u4E0D\u80FD\u540E\u9000\u3002",
      "\u5E05\uFF08\u5C06\uFF09\u548C\u4ED5\uFF08\u58EB\uFF09\u53EA\u80FD\u5728\u4E5D\u5BAB\u91CC\u8D70\uFF1A\u5E05\u4E00\u6B21\u76F4\u8D70\u4E00\u6B65\uFF0C\u4ED5\u4E00\u6B21\u659C\u8D70\u4E00\u6B65\u3002\u5C06\u5E05\u4E0D\u80FD\u5728\u540C\u4E00\u6761\u76F4\u7EBF\u4E0A\u76F4\u63A5\u7167\u9762\u3002",
      "\u628A\u5BF9\u65B9\u7684\u5E05\uFF08\u5C06\uFF09\u5C06\u6B7B\uFF0C\u6216\u5BF9\u65B9\u65E0\u68CB\u53EF\u8D70\uFF08\u56F0\u6BD9\uFF09\uFF0C\u5C31\u83B7\u80DC\u3002",
      "\u540C\u4E00\u5C40\u9762\u91CD\u590D\u51FA\u73B0\u4E09\u6B21\u65F6\uFF1A\u4E00\u65B9\u4E00\u76F4\u5728\u5C06\u519B\uFF08\u957F\u5C06\uFF09\u800C\u53E6\u4E00\u65B9\u6CA1\u6709\uFF0C\u957F\u5C06\u7684\u4E00\u65B9\u5224\u8D1F\uFF1B\u5176\u4ED6\u60C5\u51B5\u5224\u548C\u300260 \u56DE\u5408\u53CC\u65B9\u90FD\u6CA1\u6709\u5403\u5B50\u3001\u6216\u53CC\u65B9\u90FD\u6CA1\u6709\u80FD\u8FC7\u6CB3\u8FDB\u653B\u7684\u68CB\u5B50\uFF0C\u4E5F\u5224\u548C\u3002",
      "\u548C\u7535\u8111\u4E0B\u65F6\u53EF\u4EE5\u6094\u68CB\uFF1B\u968F\u65F6\u53EF\u4EE5\u8BA4\u8F93\u3002\u8BB0\u8C31\u7528\u4E2D\u6587\u7EB5\u7EBF\uFF1A\u7EA2\u65B9\u4ECE\u53F3\u5F80\u5DE6\u4E00\u81F3\u4E5D\uFF0C\u9ED1\u65B9 1 \u81F3 9\uFF0C\u4F8B\u5982\u300C\u70AE\u4E8C\u5E73\u4E94\u300D\u300C\u9A6C8\u8FDB7\u300D\u3002"
    ],
    botDelayMs: [500, 900],
    turnTimeoutMs: 18e4
  },
  defaultOptions: { level: 2, side: "r" },
  optionFields: [
    {
      key: "level",
      label: "\u7535\u8111\u5F3A\u5EA6",
      type: "select",
      choices: [
        { value: 1, label: "\u5165\u95E8" },
        { value: 2, label: "\u666E\u901A" },
        { value: 3, label: "\u56F0\u96BE" }
      ]
    },
    {
      key: "side",
      label: "\u6267\u5B50",
      hint: "\u5355\u4EBA\u65F6\u662F\u4F60\u6267\u7684\u989C\u8272\uFF1B\u8054\u673A\u65F6\u6307 1 \u53F7\u4F4D",
      type: "select",
      choices: [
        { value: "r", label: "\u7EA2\u65B9\uFF08\u5148\u8D70\uFF09" },
        { value: "b", label: "\u9ED1\u65B9" },
        { value: "random", label: "\u968F\u673A" }
      ]
    }
  ],
  setup({ players, options, seed }) {
    const rng = new Rng(seed);
    const side = options.side === "b" ? "b" : options.side === "random" ? rng.next() < 0.5 ? "r" : "b" : "r";
    const st = {
      options: { level: [1, 2, 3].includes(options.level) ? options.level : 2, side: options.side },
      rng: rng.state,
      pieces: [],
      side: "r",
      colors: side === "r" ? ["r", "b"] : ["b", "r"],
      bots: players.map((p) => p.isBot),
      moves: [],
      keys: [],
      idle: 0,
      phase: "play",
      result: null
    };
    reset2(st);
    return st;
  },
  activeSeats: (st) => st.phase === "play" ? [seatOf2(st, st.side)] : [],
  validate(st, seat, action) {
    if (st.phase !== "play") return "\u5BF9\u5C40\u5DF2\u7ED3\u675F";
    if (seat !== seatOf2(st, st.side)) return "\u8FD8\u6CA1\u8F6E\u5230\u4F60";
    switch (action.type) {
      case "resign":
        return null;
      case "undo":
        return canUndo2(st, seat) ? null : "\u73B0\u5728\u4E0D\u80FD\u6094\u68CB";
      case "move": {
        const int = (x) => Number.isInteger(x) && x >= 0 && x < 90;
        if (!int(action.from) || !int(action.to)) return "\u65E0\u6548\u8D70\u6CD5";
        return findMove(st, action.from, action.to) !== null ? null : "\u8FD9\u6837\u8D70\u4E0D\u5408\u6CD5";
      }
      default:
        return "\u672A\u77E5\u64CD\u4F5C";
    }
  },
  apply(prev, seat, action) {
    const st = clone(prev);
    if (action.type === "resign") {
      st.phase = "over";
      st.result = { winner: 1 - seat, reason: "resign" };
      return st;
    }
    if (action.type === "undo") {
      const mine = st.colors[seat];
      let cut = st.moves.length;
      while (cut > 0 && st.moves[cut - 1].color !== mine) cut--;
      const keep = st.moves.slice(0, Math.max(0, cut - 1));
      reset2(st);
      for (const r of keep) play3(st, findMove(st, r.from, r.to));
      return st;
    }
    play3(st, findMove(st, action.from, action.to));
    return st;
  },
  view(st, seat) {
    const b = toBoard2(st);
    const turn = seatOf2(st, st.side);
    return {
      seat,
      options: st.options,
      pieces: st.pieces,
      side: st.side,
      colors: st.colors,
      turn,
      moves: st.moves,
      keys: st.keys,
      idle: st.idle,
      legal: st.phase === "play" ? legalOf2(b) : [],
      check: b.inCheck() ? b.kingOf(b.side) : null,
      canUndo: seat !== null && seat === turn && canUndo2(st, seat),
      phase: st.phase,
      result: st.result
    };
  },
  isOver: (st) => st.phase === "over",
  bot: xqBot,
  aiPrompt: xqAiPrompt
};

// ../../packages/engine/src/index.ts
for (const g of [
  doudizhu,
  guandan,
  texas,
  sichuan,
  xiangqi,
  chess,
  spellstones,
  onecard,
  hexisle,
  gemguild,
  highcard
])
  registerGame(g);

// ../../packages/protocol/src/index.ts
var PROTOCOL_VERSION = 1;
var PLAY_LOG_SYNC = 120;
var CHAT_MAX_LENGTH = 100;
var CHAT_HISTORY = 60;
var CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
var INVISIBLE_CHARS = /[\u00ad\u200b\u200c\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
function cleanText(input, max) {
  if (typeof input !== "string") return "";
  const s = input.replace(CONTROL_CHARS, " ").replace(INVISIBLE_CHARS, "").replace(/\s+/g, " ").trim();
  return [...s].slice(0, max).join("");
}
function cleanChatText(input) {
  return cleanText(input, CHAT_MAX_LENGTH);
}
var NAME_MAX_LENGTH = 12;
function cleanPlayerName(input) {
  return cleanText(input, NAME_MAX_LENGTH);
}
var EMOTES = ["\u{1F44D}", "\u{1F604}", "\u{1F62E}", "\u{1F624}", "\u{1F389}", "\u{1F64F}"];
var ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
var ROOM_CODE_LENGTH = 4;
function normalizeRoomCode(input) {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, ROOM_CODE_LENGTH);
}
var AVATARS = [
  { id: "cyber-hacker", botName: "\u9713\u8679" },
  { id: "cyber-ronin", botName: "\u96F6\u53F7" },
  { id: "cyber-dj", botName: "\u7535\u97F3" },
  { id: "cyber-cat", botName: "\u55B5\u4E03" },
  { id: "xian-sword", botName: "\u9752\u950B" },
  { id: "xian-fox", botName: "\u4E5D\u5C3E" },
  { id: "xian-taoist", botName: "\u5C0F\u9053" },
  { id: "xian-elder", botName: "\u8001\u7956" },
  { id: "xian-fairy", botName: "\u7476\u6C60" },
  { id: "hero-pig", botName: "\u732A\u5C0F\u4FA0" },
  { id: "anime-ninja", botName: "\u5F71" },
  { id: "anime-magical", botName: "\u661F\u5149" },
  { id: "anime-catgirl", botName: "\u54AA\u54AA" },
  { id: "anime-samurai", botName: "\u4E00\u5200" },
  { id: "anime-pilot", botName: "\u7834\u6653" },
  { id: "cute-panda", botName: "\u56E2\u56E2" },
  { id: "cute-dino", botName: "\u55F7\u545C" },
  { id: "cute-frog", botName: "\u5471\u5471" },
  { id: "cute-ghost", botName: "\u98D8\u98D8" },
  { id: "cute-robot", botName: "\u94C1\u86CB" },
  { id: "cute-chick", botName: "\u53FD\u53FD" },
  { id: "cute-astronaut", botName: "\u661F\u9645" }
];
var CHARACTER_PREFIX = "vc:";
var CHARACTER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
function isAvatarId(id) {
  if (typeof id !== "string") return false;
  if (AVATARS.some((a) => a.id === id)) return true;
  return id.startsWith(CHARACTER_PREFIX) && CHARACTER_ID_PATTERN.test(id.slice(CHARACTER_PREFIX.length));
}

// src/rooms.ts
import { randomBytes, timingSafeEqual } from "node:crypto";
var SAFE_AVATAR_URL_RE = /^\/assets\/(?:agent-avatar|avatar\/[a-z0-9_-]{6,64}\.(?:png|jpe?g|webp|gif))$/i;
function cleanAvatarUrl(raw) {
  if (typeof raw !== "string") return void 0;
  const s = raw.trim();
  return SAFE_AVATAR_URL_RE.test(s) ? s : void 0;
}
var DEFAULT_CONFIG = {
  turnTimeoutMs: 3e4,
  seatGraceMs: 12e4,
  roomIdleMs: 15 * 6e4,
  allowPublicCreate: true,
  requireJoinToken: false
};
function safeTokenEq(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
function humanSeat(c, driver = "human") {
  return {
    kind: "human",
    driver,
    aiControlled: driver === "remote-agent",
    playerId: c.id,
    name: c.name,
    avatar: c.avatar,
    avatarUrl: c.avatarUrl,
    connected: true
  };
}
function botSeat(seats, customPresets = []) {
  if (Array.isArray(customPresets) && customPresets.length > 0) {
    const usedNames = new Set(seats.map((x) => x.name).filter(Boolean));
    const pick = customPresets.find((p) => p?.name && !usedNames.has(p.name)) || customPresets[0];
    if (pick && pick.name) {
      return {
        kind: "bot",
        driver: "rule-bot",
        aiControlled: false,
        name: cleanName(pick.name),
        avatar: isAvatarId(pick.avatar) ? pick.avatar : "cute-robot",
        avatarUrl: cleanAvatarUrl(pick.avatarUrl)
      };
    }
  }
  const used = new Set(seats.map((x) => x.avatar));
  const free = AVATARS.filter((a2) => !used.has(a2.id));
  const pool = free.length ? free : AVATARS;
  const a = pool[Math.floor(Math.random() * pool.length)];
  return { kind: "bot", driver: "rule-bot", aiControlled: false, name: a.botName, avatar: a.id };
}
function localAgentSeatState(cfg) {
  const avatar = isAvatarId(cfg.avatar) ? cfg.avatar : "anime-catgirl";
  return {
    kind: "bot",
    driver: "local-agent",
    aiControlled: true,
    name: cleanName(cfg.name || "\u6C88\u6587\u6C50"),
    avatar,
    avatarUrl: cfg.avatarUrl || void 0,
    connected: true
  };
}
function randomId(bytes = 9) {
  return randomBytes(bytes).toString("base64url");
}
function cleanName(name) {
  return cleanPlayerName(name) || "\u73A9\u5BB6";
}
var EMOTE_SET = new Set(EMOTES);
var JOIN_FAIL_WINDOW_MS = 6e4;
var JOIN_FAIL_LIMIT = 8;
var Room = class {
  constructor(hub, code, def, options, seatCount, hostId) {
    this.hub = hub;
    this.code = code;
    this.def = def;
    this.options = options;
    this.hostId = hostId;
    this.seats = Array.from({ length: seatCount }, () => ({ kind: "empty" }));
  }
  hub;
  code;
  def;
  options;
  hostId;
  seats;
  spectators = /* @__PURE__ */ new Set();
  table = null;
  status = "waiting";
  matchNo = 0;
  lastActive = Date.now();
  chat = [];
  managed = false;
  joinToken = randomId(18);
  hostToken = randomId(18);
  ownerClientId = null;
  /** 沙箱单向锁：房间内只要出现过除房主外的其他真人或观战者即永久锁定沙箱，防止好友闪断重连瞬间降级漏嘴 */
  sandboxLatched = false;
  /** 点对点专属邀请短码（本机内存映射，绝不将 QQ 号暴露到公网链接或 WS 报文） */
  guestInvites = /* @__PURE__ */ new Map();
  /** 房主在控制台预设的默认名片（首次进房自动带入，不强制覆盖玩家手改） */
  hostProfile = null;
  /** 房主自定义补位电脑外观列表 */
  ruleBotPresets = [];
  /** 全桌共享同步 BGM 状态 */
  bgm = null;
  lastBgmBroadcastAt = 0;
  /** 内部映射：clientId -> 脱敏身份索引（仅传本机 AI 桥接，不下发公网） */
  clientIdentityKeys = /* @__PURE__ */ new Map();
  remoteSeatTokens = /* @__PURE__ */ new Map();
  lastReportedRound = 0;
  lastReportedBombs = 0;
  chatSeq = 0;
  unsubscribe = null;
  localAgentSeatIndex() {
    const idx = this.seats.findIndex((s) => s.kind === "bot" && s.driver === "local-agent");
    return idx >= 0 ? idx : null;
  }
  /** 检测牌桌中是否存在（或曾经存在）除房主/主人以外的其他真人好友（单向锁死只升不降） */
  hasExternalHumans() {
    if (this.sandboxLatched) return true;
    const humanIds = /* @__PURE__ */ new Set();
    for (const s of this.seats) {
      if (s.kind === "human" && s.driver !== "remote-agent" && s.playerId) humanIds.add(s.playerId);
    }
    for (const sp of this.spectators) humanIds.add(sp);
    if (!this.ownerClientId) {
      if (humanIds.size > 1) {
        this.sandboxLatched = true;
        return true;
      }
      return this.managed && humanIds.size > 0;
    }
    for (const id of humanIds) {
      if (id !== this.ownerClientId) {
        this.sandboxLatched = true;
        return true;
      }
    }
    return false;
  }
  broadcastSpeech(seat, text, name) {
    const clean = cleanChatText(text);
    if (!clean) return;
    for (const id of this.memberIds()) {
      this.hub.clientById(id)?.send?.({ t: "speech", seat, text: clean, name });
    }
  }
  emitBridgeEvent(type, payload) {
    const cb = this.hub.config.onRoomEvent;
    if (!cb) return;
    const agentSeat = this.localAgentSeatIndex();
    try {
      cb({
        type,
        roomCode: this.code,
        gameId: this.def.meta.id,
        gameName: this.def.meta.name,
        hasExternalHumans: this.hasExternalHumans(),
        agentSeat,
        agentName: agentSeat !== null ? this.seats[agentSeat]?.name ?? "\u6C88\u6587\u6C50" : "",
        payload
      });
    } catch (e) {
      this.hub.config.log?.("[bridge-event]", this.code, e);
    }
  }
  managedSummary() {
    const agentSeat = this.localAgentSeatIndex();
    return {
      code: this.code,
      gameId: this.def.meta.id,
      gameName: this.def.meta.name,
      status: this.status,
      matchNo: this.matchNo,
      managed: this.managed,
      joinToken: this.joinToken,
      hostToken: this.hostToken,
      hasExternalHumans: this.hasExternalHumans(),
      localAgentSeat: agentSeat,
      seats: this.seats.map((s, idx) => ({
        seat: idx,
        kind: s.kind,
        driver: s.driver ?? (s.kind === "bot" ? "rule-bot" : s.kind === "human" ? "human" : void 0),
        aiControlled: Boolean(s.aiControlled),
        name: s.name ?? "",
        avatar: s.avatar ?? "",
        avatarUrl: s.avatarUrl ?? "",
        connected: s.kind === "bot" ? true : s.connected !== false,
        hasRemoteToken: this.remoteSeatTokens.has(idx)
      })),
      spectators: this.spectators.size,
      lastActive: this.lastActive
    };
  }
  seatOf(clientId) {
    const i = this.seats.findIndex((s) => s.kind === "human" && s.playerId === clientId);
    return i >= 0 ? i : null;
  }
  memberIds() {
    const ids2 = this.seats.filter((s) => s.kind === "human").map((s) => s.playerId);
    return [.../* @__PURE__ */ new Set([...ids2, ...this.spectators])];
  }
  snapshot() {
    return {
      code: this.code,
      gameId: this.def.meta.id,
      options: this.options,
      hostId: this.hostId,
      status: this.status,
      seats: this.seats.map(({ kind, driver, aiControlled, name, avatar, avatarUrl, playerId, connected, auto }) => ({
        kind,
        driver,
        aiControlled,
        name,
        avatar,
        avatarUrl,
        playerId,
        connected,
        auto
      })),
      spectators: this.spectators.size,
      matchNo: this.matchNo
    };
  }
  postChat(msg) {
    const message = { ...msg, id: ++this.chatSeq, at: Date.now() };
    this.chat.push(message);
    if (this.chat.length > CHAT_HISTORY) this.chat.shift();
    for (const id of this.memberIds()) {
      this.hub.clientById(id)?.send?.({ t: "chat", code: this.code, message });
    }
  }
  system(text) {
    this.postChat({ kind: "system", text });
  }
  sendChatHistory(clientId) {
    this.hub.clientById(clientId)?.send?.({ t: "chatHistory", code: this.code, messages: this.chat });
  }
  broadcastRoom() {
    const room = this.snapshot();
    for (const id of this.memberIds()) {
      const c = this.hub.clientById(id);
      c?.send?.({ t: "room", room, you: { seat: this.seatOf(id), isHost: id === this.hostId } });
    }
  }
  sendBgm(clientId) {
    if (!this.bgm) return;
    this.hub.clientById(clientId)?.send?.({ t: "bgm", bgm: this.bgm });
  }
  broadcastBgm(nextBgm) {
    if (nextBgm !== void 0) this.bgm = nextBgm;
    if (!this.bgm) return;
    for (const id of this.memberIds()) {
      this.hub.clientById(id)?.send?.({ t: "bgm", bgm: this.bgm });
    }
  }
  /** withLog：加入 / 重连时补发最近的出牌记录；广播每一步时只带 last.log 增量 */
  sendGame(clientId, withLog = false) {
    const t = this.table;
    const c = this.hub.clientById(clientId);
    if (!t || !c?.send) return;
    const seat = this.seatOf(clientId);
    let remotePrompt = null;
    if (seat !== null && this.seats[seat]?.driver === "remote-agent" && !t.isOver() && t.activeSeats().includes(seat) && this.def.aiPrompt) {
      const pr = this.def.aiPrompt(t.view(seat), seat, new Rng(randomSeed()));
      if (pr) {
        remotePrompt = {
          situation: pr.situation,
          options: pr.options.map((o, idx) => ({ index: idx + 1, label: o.label }))
        };
      }
    }
    c.send({
      t: "game",
      matchNo: this.matchNo,
      version: t.version,
      seat,
      view: t.view(seat),
      deadlines: { ...t.deadlines },
      serverTime: Date.now(),
      over: t.isOver(),
      thinking: t.thinking,
      ...remotePrompt ? { aiPrompt: remotePrompt } : {},
      last: t.lastAction ? {
        seat: t.lastAction.seat,
        type: String(t.lastAction.action?.type ?? ""),
        log: t.lastAction.log.length ? t.lastAction.log : void 0
      } : null,
      log: withLog ? t.log.slice(-PLAY_LOG_SYNC).map(({ seat: s, text }) => ({ seat: s, text })) : void 0
    });
  }
  broadcastGame() {
    for (const id of this.memberIds()) this.sendGame(id);
  }
  hasOnlineHumans() {
    return this.memberIds().some((id) => !!this.hub.clientById(id)?.send);
  }
  handleTableDelegate(table, seat, ctx) {
    const seatState = this.seats[seat];
    if (!seatState || seatState.driver !== "local-agent" || !seatState.aiControlled) return null;
    if (!this.hasOnlineHumans()) return null;
    const cb = this.hub.config.onAiTurn;
    if (!cb || !this.def.aiPrompt) return null;
    const prompt = this.def.aiPrompt(table.view(seat), seat, new Rng(randomSeed()));
    if (!prompt || prompt.options.length <= 1) return null;
    const fallbackAction = prompt.options[0].action;
    const stripRecTag = (lbl) => String(lbl || "").replace(/（规则电脑的建议）\s*$/, "").trim();
    const neutralRank = (entry) => {
      const a = entry.action && typeof entry.action === "object" ? entry.action : {};
      const t = String(a.type || "");
      if (t === "pass" || entry.label === "\u4E0D\u51FA" || entry.label === "\u4E0D\u53EB" || t === "bid" && Number(a.score) === 0) {
        return [0, 0, entry.label];
      }
      if (t === "bid") return [1, Number(a.score) || 0, entry.label];
      if (t === "play") return [2, Array.isArray(a.cards) ? a.cards.length : 0, entry.label];
      return [3, 0, entry.label];
    };
    const presentedEntries = prompt.options.map((o) => ({ label: stripRecTag(o.label), action: o.action })).sort((x, y) => {
      const rx = neutralRank(x);
      const ry = neutralRank(y);
      if (rx[0] !== ry[0]) return rx[0] - ry[0];
      if (rx[1] !== ry[1]) return rx[1] - ry[1];
      return rx[2].localeCompare(ry[2], "zh-CN");
    });
    const ctrl = new AbortController();
    ctx.onCancel(() => ctrl.abort());
    const viewObj = table.view(seat);
    const landlordSeat = typeof viewObj?.landlord === "number" ? viewObj.landlord : null;
    const handCounts = Array.isArray(viewObj?.handCounts) ? viewObj.handCounts.map((n3) => Number(n3) || 0) : void 0;
    const recentLog = (Array.isArray(table.log) ? table.log.slice(-10) : []).map((entry) => ({
      seat: entry.seat,
      name: entry.seat !== null ? this.seats[entry.seat]?.name ?? `\u5EA7\u4F4D${entry.seat + 1}` : "\u7CFB\u7EDF",
      text: entry.text
    }));
    const req = {
      roomCode: this.code,
      gameId: this.def.meta.id,
      gameName: this.def.meta.name,
      seat,
      agentName: seatState.name ?? "\u6C88\u6587\u6C50",
      phase: String(viewObj?.phase ?? "playing"),
      situation: prompt.situation,
      options: presentedEntries.map((o, idx) => ({ index: idx + 1, label: o.label })),
      landlordSeat,
      handCounts,
      recentLog,
      players: this.seats.map((s, idx) => ({
        seat: idx,
        name: s.name ?? `\u5EA7\u4F4D${idx + 1}`,
        driver: s.driver ?? (s.kind === "bot" ? "rule-bot" : "human"),
        isOwner: Boolean(this.ownerClientId && s.playerId === this.ownerClientId),
        identityKey: s.playerId ? this.clientIdentityKeys.get(s.playerId) : void 0
      })),
      hasExternalHumans: this.hasExternalHumans(),
      recentChat: this.chat.filter((m) => m.kind === "user").slice(-8).map((m) => ({
        name: m.name ?? "\u73A9\u5BB6",
        text: m.text,
        seat: m.seat ?? null,
        isOwner: Boolean(this.ownerClientId && m.playerId === this.ownerClientId),
        identityKey: m.playerId ? this.clientIdentityKeys.get(m.playerId) : void 0
      }))
    };
    return cb(req, ctrl.signal).then((res) => {
      if (!res || res.skipped) {
        if (res?.say) {
          this.postChat({
            kind: "user",
            text: cleanChatText(res.say),
            name: seatState.name ?? "\u6C88\u6587\u6C50",
            avatar: seatState.avatar,
            seat
          });
          this.broadcastSpeech(seat, res.say, seatState.name);
        }
        return fallbackAction;
      }
      const idx = Math.trunc(Number(res.pick)) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= presentedEntries.length) {
        throw new Error(`invalid AI pick: ${res.pick}`);
      }
      if (res.say) {
        const cleanSay = cleanChatText(res.say);
        if (cleanSay) {
          this.postChat({
            kind: "user",
            text: cleanSay,
            name: seatState.name ?? "\u6C88\u6587\u6C50",
            avatar: seatState.avatar,
            seat
          });
          this.broadcastSpeech(seat, cleanSay, seatState.name);
        }
      }
      return presentedEntries[idx].action;
    });
  }
  inspectTableMilestones() {
    const t = this.table;
    if (!t || !this.hasOnlineHumans()) return;
    const st = t.state;
    if (!st || typeof st !== "object") return;
    if (this.def.meta.id === "doudizhu") {
      const bombs = Number(st.bombs ?? 0);
      if (Number.isFinite(bombs) && bombs > this.lastReportedBombs) {
        this.lastReportedBombs = bombs;
        const lp = st.lastPlay;
        const kind = String(lp?.pattern?.kind || "bomb");
        const actorSeat = typeof lp?.seat === "number" ? lp.seat : null;
        this.emitBridgeEvent("highlight", {
          kind,
          bombs,
          actorSeat,
          actorName: actorSeat !== null ? this.seats[actorSeat]?.name ?? "" : "",
          multiplier: Number(st.multiplier ?? 1)
        });
      }
      const res = st.result;
      const roundNum = Number(res?.round ?? 0);
      if (res && roundNum > this.lastReportedRound) {
        this.lastReportedRound = roundNum;
        this.emitBridgeEvent("round_finished", {
          round: roundNum,
          landlord: res.landlord,
          landlordName: typeof res.landlord === "number" ? this.seats[res.landlord]?.name ?? "" : "",
          landlordWin: Boolean(res.landlordWin),
          bombs: Number(res.bombs ?? 0),
          spring: Boolean(res.spring),
          multiplier: Number(res.multiplier ?? 1),
          deltas: Array.isArray(res.deltas) ? res.deltas : [],
          players: this.seats.map((s, idx) => ({
            seat: idx,
            name: s.name ?? `\u5EA7\u4F4D${idx + 1}`,
            driver: s.driver ?? (s.kind === "bot" ? "rule-bot" : "human"),
            isOwner: Boolean(this.ownerClientId && s.playerId === this.ownerClientId)
          }))
        });
      }
    }
  }
  start() {
    const humans = this.seats.filter((s) => s.kind === "human").length;
    if (humans === 0) return "\u81F3\u5C11\u9700\u8981\u4E00\u540D\u73A9\u5BB6";
    this.seats.forEach((st, idx) => {
      if (st.kind === "empty") this.seats[idx] = botSeat(this.seats, this.ruleBotPresets);
    });
    this.table?.dispose();
    this.unsubscribe?.();
    this.lastReportedRound = 0;
    this.lastReportedBombs = 0;
    const tableSeats = this.seats.map((s) => ({
      name: s.name ?? "\u73A9\u5BB6",
      avatar: s.avatar,
      isBot: s.kind === "bot",
      ai: s.driver === "local-agent" && Boolean(s.aiControlled),
      auto: !!s.auto,
      connected: s.kind === "bot" ? true : !!(s.playerId && this.hub.clientById(s.playerId)?.send)
    }));
    let createdTable = null;
    createdTable = new Table(this.def, tableSeats, this.options, {
      humanTimeoutMs: Math.max(this.hub.config.turnTimeoutMs, this.def.meta.turnTimeoutMs ?? 0),
      onError: (e) => this.hub.config.log?.("[table]", this.code, e),
      delegate: (seat, ctx) => createdTable ? this.handleTableDelegate(createdTable, seat, ctx) : null
    });
    this.table = createdTable;
    this.matchNo++;
    this.status = "playing";
    this.unsubscribe = this.table.subscribe(() => {
      this.lastActive = Date.now();
      this.inspectTableMilestones();
      if (this.table?.isOver() && this.status === "playing") {
        this.status = "finished";
        this.broadcastRoom();
        const st = this.table.state;
        this.emitBridgeEvent("match_finished", {
          matchNo: this.matchNo,
          scores: Array.isArray(st?.scores) ? st.scores : [],
          result: st?.result ?? null,
          players: this.seats.map((s, idx) => ({
            seat: idx,
            name: s.name ?? `\u5EA7\u4F4D${idx + 1}`,
            driver: s.driver ?? (s.kind === "bot" ? "rule-bot" : "human"),
            isOwner: Boolean(this.ownerClientId && s.playerId === this.ownerClientId)
          }))
        });
      }
      this.broadcastGame();
    });
    this.table.start();
    this.broadcastRoom();
    this.broadcastGame();
    this.emitBridgeEvent("match_started", {
      matchNo: this.matchNo,
      players: this.seats.map((s, idx) => ({
        seat: idx,
        name: s.name ?? `\u5EA7\u4F4D${idx + 1}`,
        driver: s.driver ?? (s.kind === "bot" ? "rule-bot" : "human"),
        isOwner: Boolean(this.ownerClientId && s.playerId === this.ownerClientId)
      }))
    });
    return null;
  }
  dispose() {
    this.unsubscribe?.();
    this.table?.dispose();
    this.table = null;
  }
};
var Hub = class {
  constructor(config = DEFAULT_CONFIG) {
    this.config = config;
  }
  config;
  clientsByToken = /* @__PURE__ */ new Map();
  clientsById = /* @__PURE__ */ new Map();
  rooms = /* @__PURE__ */ new Map();
  latestBgm = null;
  clientById(id) {
    return this.clientsById.get(id);
  }
  stats() {
    return {
      rooms: this.rooms.size,
      clients: [...this.clientsById.values()].filter((c) => c.send).length
    };
  }
  /** 内部受管开桌：由插件控制台通过私有内部端口调用，支持 1 席本机 AI 与可选外机猫咪槽位 */
  createManagedRoom(input) {
    const def = getGame(String(input.gameId || "doudizhu"));
    if (!def) throw new Error(`\u672A\u77E5\u73A9\u6CD5: ${input.gameId}`);
    const seatCount = Math.max(
      def.meta.minPlayers,
      Math.min(def.meta.maxPlayers, Number(input.seats) || def.meta.defaultPlayers)
    );
    const code = this.newCode();
    const r = new Room(this, code, def, normalizeOptions(def, input.options), seatCount, "");
    r.managed = true;
    r.hostProfile = input.hostProfile || null;
    r.ruleBotPresets = Array.isArray(input.ruleBots) ? input.ruleBots.slice(0, 8) : [];
    r.bgm = input.bgm || this.latestBgm || null;
    if (input.bgm) this.latestBgm = input.bgm;
    if (input.localAgent?.enabled) {
      const desiredSeat = Number.isInteger(input.localAgent.seat) ? Number(input.localAgent.seat) : Math.min(1, seatCount - 1);
      const safeSeat = desiredSeat > 0 && desiredSeat < seatCount ? desiredSeat : Math.min(1, seatCount - 1);
      r.seats[safeSeat] = localAgentSeatState(input.localAgent);
    }
    if (Array.isArray(input.remoteAgentSeats)) {
      for (const item of input.remoteAgentSeats) {
        const sIdx = Math.trunc(Number(item?.seat));
        if (!Number.isInteger(sIdx) || sIdx <= 0 || sIdx >= seatCount) continue;
        if (r.seats[sIdx]?.kind !== "empty") continue;
        const tok = randomId(18);
        r.remoteSeatTokens.set(sIdx, {
          token: tok,
          name: cleanName(item?.name || `\u5BA2\u5EA7\u732B\u54AA${sIdx}`),
          avatar: isAvatarId(item?.avatar) ? item.avatar : "cyber-cat"
        });
      }
    }
    this.rooms.set(code, r);
    this.config.log?.("[managed-room] created", code, def.meta.id, "seats=", seatCount);
    const remoteInvites = [...r.remoteSeatTokens.entries()].map(([seat, meta]) => ({
      seat,
      name: meta.name,
      seatToken: meta.token
    }));
    return { ...r.managedSummary(), remoteInvites };
  }
  listManagedRooms() {
    return [...this.rooms.values()].map((r) => r.managedSummary());
  }
  getManagedRoom(code) {
    const r = this.rooms.get(normalizeRoomCode(code));
    return r ? r.managedSummary() : null;
  }
  /** 为点对点邀请签发一次性好友短码（自动预填群昵称与脱敏 QQ 头像，URL 零露 QQ 号） */
  issueGuestInvite(code, displayName, identityKey = "", avatarUrl = "") {
    const r = this.rooms.get(normalizeRoomCode(code));
    if (!r) throw new Error("\u623F\u95F4\u4E0D\u5B58\u5728");
    const cleanNick = cleanName(displayName);
    const cleanAv = cleanAvatarUrl(avatarUrl);
    const guestCode = randomId(9);
    r.guestInvites.set(guestCode, {
      displayName: cleanNick,
      identityKey: String(identityKey || "").slice(0, 64),
      avatarUrl: cleanAv
    });
    return { code: r.code, guestCode, displayName: cleanNick, avatarUrl: cleanAv || "", joinToken: r.joinToken };
  }
  broadcastBgmToAll(bgmState) {
    this.latestBgm = bgmState;
    for (const r of this.rooms.values()) {
      r.broadcastBgm(bgmState);
    }
    return { ok: true, rooms: this.rooms.size };
  }
  updateAppearanceOnRooms(patch) {
    for (const r of this.rooms.values()) {
      if (patch.hostProfile) {
        r.hostProfile = patch.hostProfile;
        if (r.ownerClientId) {
          const hostClient = this.clientById(r.ownerClientId);
          const seat = r.seatOf(r.ownerClientId);
          if (hostClient) {
            if (patch.hostProfile.name) hostClient.name = cleanName(patch.hostProfile.name);
            if (patch.hostProfile.avatarUrl !== void 0) hostClient.avatarUrl = cleanAvatarUrl(patch.hostProfile.avatarUrl);
            if (seat !== null) {
              r.seats[seat].name = hostClient.name;
              r.seats[seat].avatarUrl = hostClient.avatarUrl;
              if (r.table) Object.assign(r.table.seats[seat], { name: hostClient.name });
            }
          }
        }
      }
      if (Array.isArray(patch.ruleBots)) {
        r.ruleBotPresets = patch.ruleBots.slice(0, 8);
        let pIdx = 0;
        for (let i = 0; i < r.seats.length; i++) {
          if (r.seats[i].kind === "bot" && r.seats[i].driver !== "local-agent" && r.ruleBotPresets.length > 0) {
            const preset = r.ruleBotPresets[pIdx % r.ruleBotPresets.length];
            pIdx += 1;
            if (preset?.name) {
              r.seats[i].name = cleanName(preset.name);
              if (isAvatarId(preset.avatar)) r.seats[i].avatar = preset.avatar;
              r.seats[i].avatarUrl = cleanAvatarUrl(preset.avatarUrl);
              if (r.table) Object.assign(r.table.seats[i], { name: r.seats[i].name, avatar: r.seats[i].avatar });
            }
          }
        }
      }
      if (patch.localAgent) {
        const agSeat = r.localAgentSeatIndex();
        if (agSeat !== null) {
          r.seats[agSeat] = {
            ...r.seats[agSeat],
            name: cleanName(patch.localAgent.name || r.seats[agSeat].name || "\u6C88\u6587\u6C50"),
            avatar: isAvatarId(patch.localAgent.avatar) ? patch.localAgent.avatar : r.seats[agSeat].avatar,
            avatarUrl: patch.localAgent.avatarUrl !== void 0 ? cleanAvatarUrl(patch.localAgent.avatarUrl) : r.seats[agSeat].avatarUrl
          };
          if (r.table) {
            r.table.setSeat(agSeat, { name: r.seats[agSeat].name, avatar: r.seats[agSeat].avatar });
          }
        }
      }
      r.broadcastRoom();
    }
    return { ok: true, rooms: this.rooms.size };
  }
  /** 为未来 4 人牌桌等场景向指定空位签发外机猫咪入座凭证 */
  issueRemoteSeatToken(code, seat, name, avatar) {
    const r = this.rooms.get(normalizeRoomCode(code));
    if (!r) throw new Error("\u623F\u95F4\u4E0D\u5B58\u5728");
    const idx = Math.trunc(Number(seat));
    if (!Number.isInteger(idx) || idx < 0 || idx >= r.seats.length) throw new Error("\u5EA7\u4F4D\u53F7\u65E0\u6548");
    if (r.seats[idx].driver === "local-agent") throw new Error("\u8BE5\u5EA7\u4F4D\u5DF2\u5206\u914D\u7ED9\u672C\u673A\u89D2\u8272");
    if (r.seats[idx].kind !== "empty") throw new Error("\u8BE5\u5EA7\u4F4D\u5DF2\u6709\u73A9\u5BB6");
    const token = randomId(18);
    const meta = {
      token,
      name: cleanName(name || `\u5BA2\u5EA7\u732B\u54AA${idx}`),
      avatar: isAvatarId(avatar) ? avatar : "cyber-cat"
    };
    r.remoteSeatTokens.set(idx, meta);
    return { code: r.code, seat: idx, name: meta.name, seatToken: token };
  }
  /** 更新房间内本机 AI 席位（强约束每桌最多 1 席） */
  updateManagedRoomAi(code, cfg) {
    const r = this.rooms.get(normalizeRoomCode(code));
    if (!r) throw new Error("\u623F\u95F4\u4E0D\u5B58\u5728");
    const existing = r.localAgentSeatIndex();
    if (!cfg.enabled) {
      if (existing !== null) {
        if (r.status === "playing") {
          r.seats[existing].driver = "rule-bot";
          r.seats[existing].aiControlled = false;
          r.table?.setAi(existing, false);
        } else {
          r.seats[existing] = { kind: "empty" };
        }
        r.broadcastRoom();
      }
      return r.managedSummary();
    }
    if (existing !== null) {
      r.seats[existing] = {
        ...r.seats[existing],
        ...localAgentSeatState(cfg)
      };
      if (r.table) {
        r.table.setSeat(existing, {
          name: r.seats[existing].name,
          avatar: r.seats[existing].avatar,
          ai: true
        });
      }
      r.broadcastRoom();
      return r.managedSummary();
    }
    const target = Number.isInteger(cfg.seat) && Number(cfg.seat) >= 0 && Number(cfg.seat) < r.seats.length ? Number(cfg.seat) : r.seats.findIndex((s, i) => i > 0 && (s.kind === "empty" || s.driver === "rule-bot"));
    if (target < 0) throw new Error("\u6CA1\u6709\u53EF\u7528\u7684\u5EA7\u4F4D\u7ED9\u672C\u673A\u89D2\u8272");
    if (r.seats[target].kind === "human") throw new Error("\u76EE\u6807\u5EA7\u4F4D\u5DF2\u88AB\u771F\u4EBA\u5360\u7528");
    r.seats[target] = localAgentSeatState(cfg);
    if (r.table) {
      r.table.setSeat(target, {
        name: r.seats[target].name,
        avatar: r.seats[target].avatar,
        isBot: true,
        ai: true
      });
    }
    r.broadcastRoom();
    return r.managedSummary();
  }
  postAgentChat(code, text) {
    const r = this.rooms.get(normalizeRoomCode(code));
    if (!r) return false;
    const seat = r.localAgentSeatIndex();
    if (seat === null) return false;
    const clean = cleanChatText(text);
    if (!clean) return false;
    const s = r.seats[seat];
    r.postChat({ kind: "user", text: clean, name: s.name ?? "\u6C88\u6587\u6C50", avatar: s.avatar, seat });
    r.broadcastSpeech(seat, clean, s.name);
    return true;
  }
  closeManagedRoom(code) {
    const r = this.rooms.get(normalizeRoomCode(code));
    if (!r) return false;
    for (const id of r.memberIds()) {
      const c = this.clientById(id);
      c?.send?.({ t: "error", message: "\u623F\u4E3B\u5DF2\u89E3\u6563\u623F\u95F4", code: "no-room" });
      c?.send?.({ t: "left" });
    }
    this.removeRoom(r);
    return true;
  }
  /** 新连接：返回该连接的消息处理器与断开回调。 */
  connect(send2) {
    let client = null;
    const onMessage = (raw) => {
      let msg;
      try {
        msg = typeof raw === "string" ? JSON.parse(raw) : raw;
      } catch {
        return send2({ t: "error", message: "\u6D88\u606F\u683C\u5F0F\u9519\u8BEF" });
      }
      if (!msg || typeof msg !== "object" || typeof msg.t !== "string") return;
      if (msg.t === "ping") return send2({ t: "pong", serverTime: Date.now() });
      if (msg.t === "hello") {
        const prev = client;
        client = this.hello(msg, send2);
        if (prev && prev !== client) this.detach(prev, send2);
        return;
      }
      if (!client) return send2({ t: "error", message: "\u8BF7\u5148\u8FDE\u63A5", code: "no-hello" });
      client.lastSeen = Date.now();
      try {
        this.handle(client, msg);
      } catch (e) {
        this.config.log?.("[hub] error handling", msg.t, e);
        send2({ t: "error", message: "\u670D\u52A1\u5668\u5185\u90E8\u9519\u8BEF" });
      }
    };
    const onClose = () => {
      if (client) this.detach(client, send2);
    };
    return { onMessage, onClose };
  }
  /** 某个连接断开（或改用别的身份）：把该身份标记为离线 */
  detach(client, send2) {
    if (client.send !== send2) return;
    client.send = null;
    client.lastSeen = Date.now();
    const room = client.roomCode ? this.rooms.get(client.roomCode) : void 0;
    if (!room) return;
    const seat = room.seatOf(client.id);
    if (seat !== null) {
      room.seats[seat].connected = false;
      room.seats[seat].disconnectedAt = Date.now();
      room.table?.setConnected(seat, false);
    }
    if (room.managed && !room.hasOnlineHumans()) {
      const agSeat = room.localAgentSeatIndex();
      if (agSeat !== null) room.table?.setAi(agSeat, false);
      room.table?.stop();
      room.emitBridgeEvent("room_idle", { reason: "all_humans_disconnected" });
    }
    room.broadcastRoom();
  }
  hello(msg, send2) {
    if (msg.v !== PROTOCOL_VERSION) {
      send2({ t: "error", message: "\u5BA2\u6237\u7AEF\u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u5237\u65B0\u9875\u9762", code: "version" });
    }
    const token = typeof msg.token === "string" && msg.token.length >= 16 ? msg.token.slice(0, 64) : randomId(18);
    let client = this.clientsByToken.get(token);
    if (!client) {
      client = {
        id: randomId(),
        token,
        name: cleanName(msg.name),
        avatar: isAvatarId(msg.avatar) ? msg.avatar : void 0,
        avatarUrl: cleanAvatarUrl(msg.avatarUrl),
        send: null,
        roomCode: null,
        lastSeen: Date.now()
      };
      this.clientsByToken.set(token, client);
      this.clientsById.set(client.id, client);
    } else {
      client.name = cleanName(msg.name);
      if (isAvatarId(msg.avatar)) client.avatar = msg.avatar;
      if (msg.avatarUrl !== void 0) client.avatarUrl = cleanAvatarUrl(msg.avatarUrl);
    }
    if (client.send && client.send !== send2)
      client.send({ t: "error", message: "\u5DF2\u5728\u5176\u4ED6\u9875\u9762\u767B\u5F55", code: "replaced" });
    client.send = send2;
    client.lastSeen = Date.now();
    send2({ t: "welcome", playerId: client.id, name: client.name });
    const room = client.roomCode ? this.rooms.get(client.roomCode) : void 0;
    if (room) {
      const seat = room.seatOf(client.id);
      if (seat !== null) {
        room.seats[seat].connected = true;
        room.seats[seat].name = client.name;
        room.seats[seat].avatar = client.avatar;
        delete room.seats[seat].disconnectedAt;
        room.table?.setConnected(seat, true);
        const agSeat = room.localAgentSeatIndex();
        if (agSeat !== null && room.seats[agSeat]?.aiControlled) {
          room.table?.setAi(agSeat, true);
        }
        if (room.status === "playing") {
          room.table?.start();
        }
        room.emitBridgeEvent("room_changed", { reason: "reconnect", playerName: client.name });
      }
      room.broadcastRoom();
      room.sendGame(client.id, true);
      room.sendChatHistory(client.id);
      room.sendBgm(client.id);
    } else {
      client.roomCode = null;
    }
    return client;
  }
  error(c, message, code) {
    c.send?.({ t: "error", message, ...code ? { code } : {} });
  }
  handle(c, msg) {
    const room = c.roomCode ? this.rooms.get(c.roomCode) : void 0;
    switch (msg.t) {
      case "rename": {
        c.name = cleanName(msg.name);
        if (isAvatarId(msg.avatar)) c.avatar = msg.avatar;
        if (msg.avatarUrl !== void 0) c.avatarUrl = cleanAvatarUrl(msg.avatarUrl);
        if (room) {
          const seat2 = room.seatOf(c.id);
          if (seat2 !== null) {
            room.seats[seat2].name = c.name;
            room.seats[seat2].avatar = c.avatar;
            room.seats[seat2].avatarUrl = c.avatarUrl;
            if (room.table)
              Object.assign(room.table.seats[seat2], { name: c.name, avatar: c.avatar });
          }
          room.broadcastRoom();
        }
        return;
      }
      case "create": {
        if (this.config.allowPublicCreate === false) {
          return this.error(c, "\u5F53\u524D\u4E3A\u79C1\u5BC6\u724C\u684C\u6A21\u5F0F\uFF0C\u4EC5\u623F\u4E3B\u53EF\u5728\u63A7\u5236\u53F0\u5F00\u684C", "create-disabled");
        }
        const def = getGame(String(msg.gameId));
        if (!def) return this.error(c, "\u672A\u77E5\u73A9\u6CD5");
        if (room) this.leave(c, room);
        const seatCount = Math.max(
          def.meta.minPlayers,
          Math.min(def.meta.maxPlayers, Number(msg.seats) || def.meta.defaultPlayers)
        );
        const code = this.newCode();
        const r = new Room(this, code, def, normalizeOptions(def, msg.options), seatCount, c.id);
        r.seats[0] = humanSeat(c);
        this.rooms.set(code, r);
        c.roomCode = code;
        this.config.log?.("[room] created", code, def.meta.id, "by", c.name);
        r.broadcastRoom();
        r.sendChatHistory(c.id);
        return;
      }
      case "join": {
        const code = normalizeRoomCode(String(msg.code ?? ""));
        const now = Date.now();
        const fails = (c.joinFails ?? []).filter((t) => now - t < JOIN_FAIL_WINDOW_MS);
        if (fails.length >= JOIN_FAIL_LIMIT) {
          c.joinFails = fails;
          return this.error(c, "\u5C1D\u8BD5\u592A\u9891\u7E41\u4E86\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
        }
        const r = this.rooms.get(code);
        if (!r) {
          c.joinFails = [...fails, now];
          return this.error(c, `\u623F\u95F4 ${code || ""} \u4E0D\u5B58\u5728\u6216\u5DF2\u89E3\u6563`, "no-room");
        }
        const alreadyIn = r.seatOf(c.id) !== null || r.spectators.has(c.id);
        const isHostJoin = safeTokenEq(msg.hostToken, r.hostToken);
        const isJoinTokenOk = isHostJoin || safeTokenEq(msg.joinToken, r.joinToken);
        let matchedRemoteSeat = null;
        if (msg.role === "remote-agent" && msg.seatToken) {
          for (const [sIdx, meta] of r.remoteSeatTokens.entries()) {
            if (safeTokenEq(msg.seatToken, meta.token)) {
              matchedRemoteSeat = sIdx;
              break;
            }
          }
        }
        if (!alreadyIn && (this.config.requireJoinToken || r.managed) && !isJoinTokenOk && matchedRemoteSeat === null) {
          c.joinFails = [...fails, now];
          return this.error(c, "\u9080\u8BF7\u53E3\u4EE4\u7F3A\u5931\u6216\u65E0\u6548\uFF0C\u8BF7\u70B9\u51FB\u623F\u4E3B\u5206\u4EAB\u7684\u5B8C\u6574\u94FE\u63A5\u52A0\u5165", "bad-token");
        }
        if (room && room !== r) this.leave(c, room);
        c.roomCode = code;
        if (isHostJoin) {
          r.ownerClientId = c.id;
          r.hostId = c.id;
          if (r.hostProfile?.name) c.name = cleanName(r.hostProfile.name);
          if (r.hostProfile?.avatarUrl) c.avatarUrl = cleanAvatarUrl(r.hostProfile.avatarUrl);
        } else {
          if (!r.hostId) r.hostId = c.id;
          if (matchedRemoteSeat === null) {
            r.sandboxLatched = true;
          }
        }
        if (typeof msg.guestCode === "string" && msg.guestCode.trim()) {
          const inv = r.guestInvites.get(msg.guestCode.trim());
          if (inv && (!inv.usedBy || inv.usedBy === c.id)) {
            inv.usedBy = c.id;
            if (inv.displayName) c.name = inv.displayName;
            if (inv.avatarUrl) c.avatarUrl = cleanAvatarUrl(inv.avatarUrl);
            if (inv.identityKey) r.clientIdentityKeys.set(c.id, inv.identityKey);
            const existingSeat = r.seatOf(c.id);
            if (existingSeat !== null) {
              r.seats[existingSeat].name = c.name;
              r.seats[existingSeat].avatarUrl = c.avatarUrl;
              if (r.table) Object.assign(r.table.seats[existingSeat], { name: c.name });
            }
          }
        }
        const isNew = r.seatOf(c.id) === null && !r.spectators.has(c.id);
        if (isNew) {
          if (matchedRemoteSeat !== null && r.seats[matchedRemoteSeat]?.kind === "empty") {
            const meta = r.remoteSeatTokens.get(matchedRemoteSeat);
            if (!msg.joinToken && meta.name && c.name === "\u73A9\u5BB6") c.name = meta.name;
            if (meta.avatar && !c.avatar) c.avatar = meta.avatar;
            r.seats[matchedRemoteSeat] = humanSeat(c, "remote-agent");
          } else if (isHostJoin && r.status === "waiting" && r.seats[0]?.kind === "empty") {
            r.seats[0] = humanSeat(c, "human");
          } else {
            const empty = r.status === "waiting" ? r.seats.findIndex((s) => s.kind === "empty") : -1;
            if (empty >= 0) r.seats[empty] = humanSeat(c, "human");
            else r.spectators.add(c.id);
          }
        }
        r.lastActive = Date.now();
        r.broadcastRoom();
        r.sendGame(c.id, true);
        if (isNew) {
          const suffix = matchedRemoteSeat !== null ? "\uFF08\u5BA2\u5EA7 AI\uFF09" : r.seatOf(c.id) === null ? "\uFF08\u89C2\u6218\uFF09" : "";
          r.system(`${c.name} \u52A0\u5165\u4E86\u623F\u95F4${suffix}`);
        }
        r.sendChatHistory(c.id);
        r.sendBgm(c.id);
        r.emitBridgeEvent("room_changed", { reason: "join", playerName: c.name, isOwner: isHostJoin });
        return;
      }
      case "leave": {
        if (room) this.leave(c, room);
        c.send?.({ t: "left" });
        return;
      }
    }
    if (!room) return this.error(c, "\u4F60\u4E0D\u5728\u623F\u95F4\u4E2D");
    const isHost = room.hostId === c.id;
    const seat = room.seatOf(c.id);
    const waiting = room.status !== "playing";
    switch (msg.t) {
      case "sit": {
        if (!waiting) return this.error(c, "\u5BF9\u5C40\u8FDB\u884C\u4E2D\u4E0D\u80FD\u6362\u5EA7");
        const target = room.seats[Number(msg.seat)];
        if (!target || target.kind !== "empty") return this.error(c, "\u8FD9\u4E2A\u5EA7\u4F4D\u4E0D\u53EF\u7528");
        if (seat !== null) room.seats[seat] = { kind: "empty" };
        room.spectators.delete(c.id);
        room.seats[Number(msg.seat)] = humanSeat(c);
        room.broadcastRoom();
        return;
      }
      case "bot": {
        if (!isHost) return this.error(c, "\u53EA\u6709\u623F\u4E3B\u53EF\u4EE5\u64CD\u4F5C");
        if (!waiting) return this.error(c, "\u5BF9\u5C40\u8FDB\u884C\u4E2D");
        const i = Number(msg.seat);
        const s = room.seats[i];
        if (!s) return;
        if (msg.add && s.kind === "empty") {
          room.seats[i] = botSeat(room.seats, room.ruleBotPresets);
        } else if (!msg.add && s.kind === "bot") {
          room.seats[i] = { kind: "empty" };
        } else if (!msg.add && s.kind === "human" && s.playerId !== c.id) {
          room.spectators.add(s.playerId);
          room.seats[i] = { kind: "empty" };
        }
        room.broadcastRoom();
        return;
      }
      case "configure": {
        if (!isHost) return this.error(c, "\u53EA\u6709\u623F\u4E3B\u53EF\u4EE5\u4FEE\u6539\u8BBE\u7F6E");
        if (!waiting) return this.error(c, "\u5BF9\u5C40\u8FDB\u884C\u4E2D");
        if (msg.options)
          room.options = normalizeOptions(room.def, { ...room.options, ...msg.options });
        if (msg.seats !== void 0) {
          const n3 = Math.max(
            room.def.meta.minPlayers,
            Math.min(room.def.meta.maxPlayers, Number(msg.seats))
          );
          while (room.seats.length < n3) room.seats.push({ kind: "empty" });
          while (room.seats.length > n3) {
            const last = room.seats[room.seats.length - 1];
            if (last.kind === "human") {
              const free = room.seats.findIndex((s) => s.kind === "empty");
              if (free < 0 || free >= n3) break;
              room.seats[free] = last;
            }
            room.seats.pop();
          }
        }
        room.broadcastRoom();
        return;
      }
      case "start": {
        if (!isHost) return this.error(c, "\u53EA\u6709\u623F\u4E3B\u53EF\u4EE5\u5F00\u59CB");
        if (room.status === "playing") return this.error(c, "\u5BF9\u5C40\u5DF2\u7ECF\u5F00\u59CB");
        for (const id of [...room.spectators]) {
          const empty = room.seats.findIndex((s) => s.kind === "empty");
          const sc = this.clientById(id);
          if (empty < 0 || !sc?.send) break;
          room.seats[empty] = humanSeat(sc);
          room.spectators.delete(id);
        }
        const err = room.start();
        if (err) this.error(c, err);
        return;
      }
      case "act": {
        if (seat === null || !room.table) return this.error(c, "\u4F60\u6CA1\u6709\u53C2\u4E0E\u8FD9\u5C40");
        const err = room.table.act(seat, msg.action);
        if (err) {
          this.error(c, err);
          room.sendGame(c.id, true);
        }
        return;
      }
      case "auto": {
        if (seat === null) return;
        room.seats[seat].auto = !!msg.on;
        room.table?.setAuto(seat, !!msg.on);
        room.broadcastRoom();
        return;
      }
      case "chat": {
        const text = cleanChatText(msg.text);
        if (!text) return;
        const now = Date.now();
        const times = (c.chatTimes ?? []).filter((t) => now - t < 8e3);
        if (times.length >= 6 || times.length && now - times[times.length - 1] < 500) {
          c.chatTimes = times;
          return this.error(c, "\u53D1\u8A00\u592A\u5FEB\u4E86\uFF0C\u6B47\u4E00\u4F1A\u513F\u5427");
        }
        times.push(now);
        c.chatTimes = times;
        room.lastActive = now;
        room.postChat({ kind: "user", text, name: c.name, avatar: c.avatar, playerId: c.id, seat });
        room.emitBridgeEvent("player_chat", {
          text,
          senderName: c.name,
          seat,
          isOwner: Boolean(room.ownerClientId && c.id === room.ownerClientId),
          identityKey: room.clientIdentityKeys.get(c.id) || "",
          recentChat: room.chat.filter((m) => m.kind === "user").slice(-6).map((m) => ({
            name: m.name ?? "\u73A9\u5BB6",
            text: m.text,
            seat: m.seat ?? null,
            isOwner: Boolean(room.ownerClientId && m.playerId === room.ownerClientId),
            identityKey: m.playerId ? room.clientIdentityKeys.get(m.playerId) : void 0
          }))
        });
        return;
      }
      case "emote": {
        if (seat === null) return;
        const emote = String(msg.emote);
        if (!EMOTE_SET.has(emote)) return;
        for (const id of room.memberIds()) {
          this.clientById(id)?.send?.({ t: "emote", seat, emote, name: c.name });
        }
        return;
      }
      case "bgm": {
        if (seat === null && !isHost) return;
        const action = msg.action;
        const hostOnlyActions = /* @__PURE__ */ new Set(["import", "select", "enable", "rescan"]);
        const publicActions = /* @__PURE__ */ new Set(["next", "prev", "toggle", "sync"]);
        if (!hostOnlyActions.has(action) && !publicActions.has(action)) return;
        if (hostOnlyActions.has(action) && !isHost) {
          return this.error(c, "\u53EA\u6709\u623F\u4E3B\u53EF\u4EE5\u5728\u724C\u684C\u7BA1\u7406\u7F51\u6613\u4E91\u6B4C\u5355");
        }
        if (action === "sync") {
          room.sendBgm(c.id);
          return;
        }
        const now = Date.now();
        const cooldownMs = action === "import" ? 3500 : hostOnlyActions.has(action) ? 500 : 1200;
        if (now - room.lastBgmBroadcastAt < cooldownMs) return;
        room.lastBgmBroadcastAt = now;
        const cb = this.config.onBgmControl;
        if (!cb) return;
        const playlist = typeof msg.playlist === "string" ? msg.playlist.trim().slice(0, 260) : void 0;
        const index = typeof msg.index === "number" && Number.isFinite(msg.index) ? Math.trunc(msg.index) : void 0;
        const enabled = typeof msg.enabled === "boolean" ? msg.enabled : void 0;
        void cb({
          roomCode: room.code,
          action,
          actorName: c.name,
          isHost,
          ...playlist !== void 0 ? { playlist } : {},
          ...index !== void 0 ? { index } : {},
          ...enabled !== void 0 ? { enabled } : {}
        }).then((res) => {
          if (!res) return;
          const wrapped = res;
          const nextBgm = "bgm" in wrapped ? wrapped.bgm : res;
          if (nextBgm) this.broadcastBgmToAll(nextBgm);
          if (wrapped.ok === false && wrapped.error) {
            this.error(c, wrapped.error);
          }
        }).catch(() => {
          if (isHost && action === "import") this.error(c, "\u5BFC\u5165\u6B4C\u5355\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
        });
        return;
      }
    }
  }
  leave(c, room) {
    const seat = room.seatOf(c.id);
    room.spectators.delete(c.id);
    if (seat !== null) {
      if (room.status === "playing") {
        room.seats[seat] = { kind: "bot", name: `${c.name}(\u7535\u8111)`, avatar: c.avatar };
        room.table?.setSeat(seat, { isBot: true, name: `${c.name}(\u7535\u8111)` });
      } else {
        room.seats[seat] = { kind: "empty" };
      }
    }
    c.roomCode = null;
    let newHost;
    if (room.hostId === c.id) {
      const next2 = room.memberIds()[0];
      if (next2) {
        room.hostId = next2;
        newHost = this.clientById(next2);
      }
    }
    if (room.memberIds().length === 0) {
      if (!room.managed) {
        this.removeRoom(room);
      } else {
        if (room.table) {
          room.dispose();
          room.status = "waiting";
          room.seats = room.seats.map((s) => s.driver === "local-agent" ? s : { kind: "empty" });
        }
        room.lastActive = Date.now();
        room.emitBridgeEvent("room_idle", { reason: "all_humans_left" });
        room.broadcastRoom();
      }
    } else {
      room.broadcastRoom();
      room.system(
        `${c.name} \u79BB\u5F00\u4E86\u623F\u95F4${seat !== null && room.status === "playing" ? "\uFF0C\u7531\u7535\u8111\u63A5\u66FF" : ""}`
      );
      if (newHost) room.system(`${newHost.name} \u6210\u4E3A\u65B0\u623F\u4E3B`);
    }
  }
  removeRoom(room) {
    room.dispose();
    this.rooms.delete(room.code);
    for (const id of room.memberIds()) {
      const c = this.clientById(id);
      if (c && c.roomCode === room.code) c.roomCode = null;
    }
    this.config.log?.("[room] removed", room.code);
  }
  newCode() {
    for (; ; ) {
      let code = "";
      const bytes = randomBytes(ROOM_CODE_LENGTH);
      for (let i = 0; i < ROOM_CODE_LENGTH; i++)
        code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
      if (!this.rooms.has(code)) return code;
    }
  }
  /** 定期清理：释放长时间断线的等待座位、删除空闲房间、遗忘久未出现的身份。 */
  sweep(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      if (room.status !== "playing") {
        let changed = false;
        room.seats.forEach((s, i) => {
          if (s.kind === "human" && s.connected === false && s.disconnectedAt && now - s.disconnectedAt > this.config.seatGraceMs) {
            const c = this.clientById(s.playerId);
            if (c && c.roomCode === room.code) c.roomCode = null;
            room.seats[i] = { kind: "empty" };
            changed = true;
          }
        });
        if (changed) {
          if (!room.memberIds().includes(room.hostId) && room.memberIds()[0])
            room.hostId = room.memberIds()[0];
          room.broadcastRoom();
        }
      }
      if (!room.hasOnlineHumans() && now - room.lastActive > this.config.roomIdleMs)
        this.removeRoom(room);
      else if (room.hasOnlineHumans()) room.lastActive = Math.max(room.lastActive, now - 1);
    }
    for (const c of [...this.clientsById.values()]) {
      if (!c.send && !c.roomCode && now - c.lastSeen > 24 * 36e5) {
        this.clientsById.delete(c.id);
        this.clientsByToken.delete(c.token);
      }
    }
  }
  dispose() {
    for (const r of this.rooms.values()) r.dispose();
    this.rooms.clear();
  }
};

// src/server.ts
var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8"
};
function defaultStaticDir() {
  const here = fileURLToPath(new URL(".", import.meta.url));
  return resolve(here, "../../web/dist");
}
var SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": [
    "default-src 'self'",
    // WebAssembly 引擎需要 wasm-unsafe-eval（只允许编译 wasm，不放开 eval）
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src * ws: wss:",
    "manifest-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join("; ")
};
var MANAGED_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "manifest-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join("; ")
};
function serveStatic(root, req, res, headers = SECURITY_HEADERS) {
  let rel2;
  try {
    rel2 = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }
  if (rel2.includes("\0")) {
    res.writeHead(400);
    res.end();
    return;
  }
  if (rel2.endsWith("/")) rel2 += "index.html";
  const file = normalize(join(root, rel2));
  const inside = file.startsWith(root + sep);
  const target = inside && existsSync(file) && statSync(file).isFile() ? file : join(root, "index.html");
  if (!existsSync(target)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Web \u5BA2\u6237\u7AEF\u5C1A\u672A\u6784\u5EFA\u3002\u8BF7\u5148\u8FD0\u884C npm run build\uFF0C\u6216\u4F7F\u7528 npm run dev \u8FDB\u884C\u5F00\u53D1\u3002");
    return;
  }
  const ext = extname(target);
  const immutable = target.startsWith(join(root, "assets") + sep);
  const engine = target.startsWith(join(root, "engines") + sep);
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : engine ? "public, max-age=604800" : "no-cache",
    ...headers
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(target).on("error", () => res.destroy()).pipe(res);
}
function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total2 = 0;
    req.on("data", (c) => {
      total2 += c.length;
      if (total2 > maxBytes) {
        rejectBody(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch {
        rejectBody(new Error("invalid json"));
      }
    });
    req.on("error", rejectBody);
  });
}
function secretEq(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual2(ba, bb);
}
function startServer(opts) {
  const managed2 = Boolean(opts.managed);
  const config = {
    ...DEFAULT_CONFIG,
    ...managed2 ? { allowPublicCreate: false, requireJoinToken: true } : {},
    ...opts.config
  };
  const hub = new Hub(config);
  const staticDir = opts.staticDir === null ? null : resolve(opts.staticDir ?? defaultStaticDir());
  const secHeaders = managed2 ? MANAGED_SECURITY_HEADERS : SECURITY_HEADERS;
  let currentAvatarPath = opts.agentAvatarPath ? resolve(opts.agentAvatarPath) : "";
  const avatarDir2 = opts.avatarDir ? resolve(opts.avatarDir) : "";
  const bgmCacheDir2 = opts.bgmCacheDir ? resolve(opts.bgmCacheDir) : "";
  const SAFE_MEDIA_FILE_RE = /^[a-z0-9_-]{6,64}\.(?:png|jpe?g|webp|gif|mp3|ogg|m4a|wav)$/i;
  const avatarRateMap = /* @__PURE__ */ new Map();
  const checkAvatarRate = (ip) => {
    const now = Date.now();
    const list = (avatarRateMap.get(ip) || []).filter((t) => now - t < 6e4);
    if (list.length >= 8) {
      avatarRateMap.set(ip, list);
      return false;
    }
    list.push(now);
    avatarRateMap.set(ip, list);
    return true;
  };
  const http = createHttpServer((req, res) => {
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0];
    if (pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(managed2 ? { ok: true } : { ok: true, ...hub.stats() }));
      return;
    }
    if (pathname.startsWith("/assets/avatar/") && avatarDir2) {
      const fileName = pathname.slice("/assets/avatar/".length);
      if (SAFE_MEDIA_FILE_RE.test(fileName)) {
        const target = join(avatarDir2, fileName);
        if (target.startsWith(avatarDir2 + sep) && existsSync(target)) {
          try {
            const buf = readFileSync(target);
            const ext = extname(target).toLowerCase();
            res.writeHead(200, {
              "content-type": MIME[ext] || "image/png",
              "cache-control": "public, max-age=86400",
              "x-content-type-options": "nosniff",
              "referrer-policy": "no-referrer"
            });
            res.end(buf);
            return;
          } catch {
          }
        }
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    if (pathname.startsWith("/assets/bgm/") && bgmCacheDir2) {
      const fileName = pathname.slice("/assets/bgm/".length);
      if (SAFE_MEDIA_FILE_RE.test(fileName)) {
        const target = join(bgmCacheDir2, fileName);
        if (target.startsWith(bgmCacheDir2 + sep) && existsSync(target)) {
          try {
            const st = statSync(target);
            const total2 = st.size;
            const ext = extname(target).toLowerCase();
            const ctype = MIME[ext] || "audio/mpeg";
            const range2 = String(req.headers.range || "");
            const commonHeaders = {
              "content-type": ctype,
              "accept-ranges": "bytes",
              "cache-control": "public, max-age=3600",
              "x-content-type-options": "nosniff",
              "referrer-policy": "no-referrer"
            };
            const m = /^bytes=(\d*)-(\d*)$/i.exec(range2);
            if (m) {
              const start = m[1] ? Math.min(total2 - 1, Number(m[1])) : 0;
              const end = m[2] ? Math.min(total2 - 1, Number(m[2])) : total2 - 1;
              if (start <= end && start >= 0) {
                res.writeHead(206, {
                  ...commonHeaders,
                  "content-range": `bytes ${start}-${end}/${total2}`,
                  "content-length": String(end - start + 1)
                });
                createReadStream(target, { start, end }).on("error", () => res.destroy()).pipe(res);
                return;
              }
            }
            res.writeHead(200, { ...commonHeaders, "content-length": String(total2) });
            if (req.method === "HEAD") {
              res.end();
              return;
            }
            createReadStream(target).on("error", () => res.destroy()).pipe(res);
            return;
          } catch {
          }
        }
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    if (req.method === "POST" && pathname === "/api/public/player-avatar" && opts.onPublicAvatarRequest) {
      const ip = clientIp(req);
      if (!checkAvatarRate(ip)) {
        res.writeHead(429, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "\u64CD\u4F5C\u592A\u9891\u7E41\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5" }));
        return;
      }
      readJsonBody(req, 700 * 1024).then((body) => opts.onPublicAvatarRequest(body)).then((result) => {
        res.writeHead(result?.ok ? 200 : 400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify(result || { ok: false, error: "\u5934\u50CF\u5904\u7406\u5931\u8D25" }));
      }).catch((err) => {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: err?.message || "\u8BF7\u6C42\u65E0\u6548" }));
      });
      return;
    }
    if (pathname === "/assets/agent-avatar") {
      if (currentAvatarPath && existsSync(currentAvatarPath)) {
        try {
          const buf = readFileSync(currentAvatarPath);
          const ext = extname(currentAvatarPath).toLowerCase();
          const mime = MIME[ext] || "image/png";
          res.writeHead(200, {
            "content-type": mime,
            "cache-control": "public, max-age=300",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer"
          });
          res.end(buf);
          return;
        } catch {
        }
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    if (isAiProxyPath(rawUrl)) {
      if (managed2) {
        res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "not found" }));
        return;
      }
      handleAiProxy(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (!staticDir) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      serveStatic(staticDir, req, res, secHeaders);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const wss = new import_websocket_server.default({ server: http, path: "/ws", maxPayload: 16 * 1024 });
  const perIp = /* @__PURE__ */ new Map();
  const maxPerIp = Number(process.env.MAX_CONN_PER_IP) || 20;
  wss.on("connection", (socket, req) => {
    const ip = clientIp(req);
    const n3 = (perIp.get(ip) ?? 0) + 1;
    if (n3 > maxPerIp) {
      socket.close(1008, "too many connections");
      return;
    }
    perIp.set(ip, n3);
    socket.on("close", () => {
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left <= 0) perIp.delete(ip);
      else perIp.set(ip, left);
    });
    const send2 = (msg) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    };
    const { onMessage, onClose } = hub.connect(send2);
    let windowStart = Date.now();
    let count = 0;
    socket.on("message", (data) => {
      const now = Date.now();
      if (now - windowStart > 1e3) {
        windowStart = now;
        count = 0;
      }
      if (++count > 30) return;
      onMessage(data.toString());
    });
    socket.on("close", onClose);
    socket.on("error", () => socket.close());
  });
  const alive = /* @__PURE__ */ new WeakSet();
  wss.on("connection", (socket) => {
    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
  });
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.has(socket)) {
        socket.terminate();
        continue;
      }
      alive.delete(socket);
      socket.ping();
    }
  }, 3e4);
  const sweeper = setInterval(() => hub.sweep(), 3e4);
  let internalHttp = null;
  let internalReady = Promise.resolve(null);
  if (opts.internalPort !== void 0 && opts.internalSecret) {
    const expectedSecret = opts.internalSecret;
    internalHttp = createHttpServer(async (req, res) => {
      const sendJson = (status, body) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify(body));
      };
      const remote = String(req.socket.remoteAddress || "");
      const isLoop = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
      if (!isLoop || req.headers["x-forwarded-for"]) {
        return sendJson(404, { ok: false, error: "not found" });
      }
      const provided = String(req.headers["x-ayl-internal-secret"] || "");
      if (!secretEq(provided, expectedSecret)) {
        return sendJson(403, { ok: false, error: "forbidden" });
      }
      const pathname = (req.url ?? "/").split("?")[0];
      try {
        if (req.method === "GET" && pathname === "/internal/status") {
          return sendJson(200, { ok: true, stats: hub.stats(), rooms: hub.listManagedRooms() });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/create") {
          const body = await readJsonBody(req);
          const room = hub.createManagedRoom(body);
          return sendJson(200, { ok: true, room });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/close") {
          const body = await readJsonBody(req);
          const closed = hub.closeManagedRoom(String(body.code || ""));
          return sendJson(200, { ok: closed });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/ai") {
          const body = await readJsonBody(req);
          const room = hub.updateManagedRoomAi(
            String(body.code || ""),
            body.localAgent
          );
          return sendJson(200, { ok: true, room });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/remote-seat") {
          const body = await readJsonBody(req);
          const invite = hub.issueRemoteSeatToken(
            String(body.code || ""),
            Number(body.seat),
            typeof body.name === "string" ? body.name : void 0,
            typeof body.avatar === "string" ? body.avatar : void 0
          );
          return sendJson(200, { ok: true, invite });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/guest-invite") {
          const body = await readJsonBody(req);
          const invite = hub.issueGuestInvite(
            String(body.code || ""),
            String(body.displayName || "\u597D\u53CB"),
            typeof body.identityKey === "string" ? body.identityKey : "",
            typeof body.avatarUrl === "string" ? body.avatarUrl : ""
          );
          return sendJson(200, { ok: true, invite });
        }
        if (req.method === "POST" && pathname === "/internal/rooms/bgm") {
          const body = await readJsonBody(req);
          const resBgm = hub.broadcastBgmToAll(body.bgm);
          return sendJson(200, resBgm);
        }
        if (req.method === "POST" && pathname === "/internal/rooms/appearance") {
          const body = await readJsonBody(req);
          const resApp = hub.updateAppearanceOnRooms({
            localAgent: body.localAgent,
            ruleBots: body.ruleBots,
            hostProfile: body.hostProfile
          });
          return sendJson(200, resApp);
        }
        if (req.method === "POST" && pathname === "/internal/rooms/chat") {
          const body = await readJsonBody(req);
          const sent = hub.postAgentChat(String(body.code || ""), String(body.text || ""));
          return sendJson(200, { ok: sent });
        }
        if (req.method === "POST" && pathname === "/internal/avatar") {
          const body = await readJsonBody(req);
          currentAvatarPath = typeof body.filePath === "string" && body.filePath ? resolve(body.filePath) : "";
          return sendJson(200, { ok: true, hasAvatar: Boolean(currentAvatarPath && existsSync(currentAvatarPath)) });
        }
        return sendJson(404, { ok: false, error: "not found" });
      } catch (err) {
        return sendJson(400, { ok: false, error: err?.message || "bad request" });
      }
    });
    internalReady = new Promise((resolveInt) => {
      internalHttp.listen(opts.internalPort, "127.0.0.1", () => {
        const addr = internalHttp.address();
        resolveInt(typeof addr === "object" && addr ? addr.port : opts.internalPort);
      });
    });
  }
  const ready = new Promise((resolveReady) => {
    const listenHost = managed2 ? "127.0.0.1" : opts.host || void 0;
    http.listen(opts.port, listenHost, () => {
      const addr = http.address();
      resolveReady(typeof addr === "object" && addr ? addr.port : opts.port);
    });
  });
  const close = async () => {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    hub.dispose();
    for (const s of wss.clients) s.terminate();
    await new Promise((r) => wss.close(() => r()));
    await new Promise((r) => http.close(() => r()));
    if (internalHttp) await new Promise((r) => internalHttp.close(() => r()));
  };
  return { hub, ready, internalReady, close, staticDir };
}

// src/main.ts
var port = Number(process.env.PORT) || 8787;
var turnTimeoutMs = Number(process.env.TURN_TIMEOUT_MS) || 3e4;
var managed = process.env.AYL_MANAGED === "1";
var internalPort = process.env.INTERNAL_PORT !== void 0 ? Number(process.env.INTERNAL_PORT) : void 0;
var internalSecret = String(process.env.AYL_INTERNAL_SECRET || "").trim();
var bridgeCallbackBase = String(process.env.AYL_BRIDGE_CALLBACK_URL || "").trim().replace(/\/+$/, "");
var agentAvatarPath = String(process.env.AYL_AGENT_AVATAR_PATH || "").trim();
var avatarDir = String(process.env.AYL_AVATAR_DIR || "").trim();
var bgmCacheDir = String(process.env.AYL_BGM_CACHE_DIR || "").trim();
async function postBridgeCallback(path, payload, signal, timeoutMs = 28e3) {
  if (!bridgeCallbackBase || !internalSecret) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(`${bridgeCallbackBase}${path}`, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "content-type": "application/json",
        "x-ayl-internal-secret": internalSecret
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
var server = startServer({
  port,
  host: managed ? "127.0.0.1" : process.env.HOST,
  staticDir: process.env.STATIC_DIR,
  managed,
  internalPort,
  internalSecret: internalSecret || void 0,
  agentAvatarPath: agentAvatarPath || void 0,
  avatarDir: avatarDir || void 0,
  bgmCacheDir: bgmCacheDir || void 0,
  onPublicAvatarRequest: managed ? async (body) => {
    const res = await postBridgeCallback(
      "/player-avatar",
      body,
      void 0,
      12e3
    );
    return res?.ok ? { ok: true, avatarUrl: res.avatarUrl } : { ok: false, error: res?.error || "\u5934\u50CF\u62C9\u53D6\u5931\u8D25" };
  } : void 0,
  config: {
    turnTimeoutMs,
    allowPublicCreate: !managed,
    requireJoinToken: managed,
    onAiTurn: managed ? async (req, signal) => {
      const data = await postBridgeCallback(
        "/ai-turn",
        req,
        signal,
        Math.max(15e3, Math.min(35e3, turnTimeoutMs - 2e3))
      );
      return data?.ok && data.decision ? data.decision : null;
    } : void 0,
    onRoomEvent: managed ? (ev) => {
      void postBridgeCallback("/room-event", ev, void 0, 8e3);
    } : void 0,
    onBgmControl: managed ? async (req) => {
      const data = await postBridgeCallback(
        "/bgm-control",
        req,
        void 0,
        25e3
      );
      if (!data) return null;
      return { ok: data.ok, bgm: data.bgm, error: data.error };
    } : void 0,
    log: (...args) => console.log((/* @__PURE__ */ new Date()).toISOString(), ...args)
  }
});
Promise.all([server.ready, server.internalReady]).then(([p, ip]) => {
  console.log(`\u{1F3EF} \u95F2\u4EAD\u670D\u52A1\u5668\u5DF2\u542F\u52A8  http://127.0.0.1:${p}   (WebSocket: /ws)`);
  if (ip) console.log(`AYL_DESKPARK_READY ${JSON.stringify({ publicPort: p, internalPort: ip })}`);
  console.log(`   \u9759\u6001\u8D44\u6E90\u76EE\u5F55: ${server.staticDir}`);
});
process.on("uncaughtException", (e) => console.error((/* @__PURE__ */ new Date()).toISOString(), "[uncaught]", e));
process.on("unhandledRejection", (e) => console.error((/* @__PURE__ */ new Date()).toISOString(), "[unhandled]", e));
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close().finally(() => process.exit(0));
  });
}
