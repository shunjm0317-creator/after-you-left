/**
 * 模型工坊纯目录、厂商图标与思考强度元数据服务 (public/views/services/models-catalog-service.js)
 *
 * 零 DOM 布局假设：提供模型家族分组、后缀拆解、思考强度映射与厂商 SVG 图标常量。
 */
(function initView_services_models_catalog(globalScope) {
  const __run = function (AYL) {
    const MS_EFFORT_DEFS = [
      { id: 'low',    paths: ['M13 2 4 14h7l-1 8 9-12h-7l1-8z'], title: '低',    badge: '',     desc: '秒回，适合日常闲聊' },
      { id: 'medium', paths: ['M4.5 17.5a8.5 8.5 0 1 1 15 0', 'M12 16.5V9.5', 'M10.5 16.5a1.5 1.5 0 1 0 3 0'], title: '中', badge: '',     desc: '均衡，推荐默认' },
      { id: 'high',   paths: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.3 1.4 1.5 2.4h4.6c.2-1 .8-1.8 1.5-2.4A6 6 0 0 0 12 3Z'], title: '高',   badge: '慢速', desc: '深度思考，群聊较慢' },
      { id: 'xhigh',  paths: ['m12 2.5 2.1 5.4 5.4 2.1-5.4 2.1-2.1 5.4-2.1-5.4-5.4-2.1 5.4-2.1 2.1-5.4Z', 'M19 16v4', 'M17 18h4'], title: '极高', badge: '慢速', desc: '最深推演，群聊很慢' },
      { id: 'max',    paths: ['M3 18h18', 'M4.5 15 7 7l5 4 5-4 2.5 8H4.5Z'], title: '最大',   badge: '',     desc: '极限思考预算' },
    ];

    function buildEffortSfGlyph(paths) {
      const ns = 'http://www.w3.org/2000/svg';
      const mk = (tag) => (typeof document.createElementNS === 'function' ? document.createElementNS(ns, tag) : document.createElement(tag));
      const svg = mk('svg');
      if (svg.classList && svg.classList.add) svg.classList.add('lg-sf-ico');
      if (svg.setAttribute) {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.75');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
      }
      for (const d of (paths || [])) {
        const p = mk('path');
        if (p.setAttribute) p.setAttribute('d', d);
        if (svg.appendChild) svg.appendChild(p);
      }
      return svg;
    }

    const MS_FAMILY_DESCRIPTIONS = {
      'gemini-4-neon': '旗舰高频群聊主力 · 反应敏锐懂梗',
      'gemini-4-carbon': '全能深度均衡 · 长上下文最稳',
      'gemini-4-argon': '严谨逻辑推理 · 深度事实核查',
      'gemini-4-hydrogen': '高性价比全能主力 · 日常挂机推荐',
      'gemini-3.8-flash': '轻量极速秒回 · 日常挂机最省',
      'claude-opus-5-5': '殿堂级细腻文笔 · 极高活人角色感',
      'claude-sonnet-5-5': '自然灵动口语 · 均衡角色扮演',
      'gemini-pro-orchestrator-neon': '多步任务编排路由 · Neon 内核',
      'gemini-pro-orchestrator': '多步任务编排路由 · Carbon 内核',
      'gemini-pro-orchestrator-argon': '多步任务编排路由 · Argon 内核',
      'gpt-oss-120b': '120B 开源大参数对话模型',
    };

    const GEMINI_LOGO_SVG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="g"><path d="M12 1C12.35 6.8 17.2 11.65 23 12C17.2 12.35 12.35 17.2 12 23C11.65 17.2 6.8 12.35 1 12C6.8 11.65 11.65 6.8 12 1Z"/></clipPath><radialGradient id="gr" cx=".5" cy=".08" r=".65"><stop offset="0" stop-color="#EA4335"/><stop offset="1" stop-color="#EA4335" stop-opacity="0"/></radialGradient><radialGradient id="gy" cx=".08" cy=".5" r=".65"><stop offset="0" stop-color="#FBBC04"/><stop offset="1" stop-color="#FBBC04" stop-opacity="0"/></radialGradient><radialGradient id="gg" cx=".5" cy=".92" r=".65"><stop offset="0" stop-color="#34A853"/><stop offset="1" stop-color="#34A853" stop-opacity="0"/></radialGradient><radialGradient id="gb" cx=".92" cy=".5" r=".65"><stop offset="0" stop-color="#4285F4"/><stop offset="1" stop-color="#4285F4" stop-opacity="0"/></radialGradient></defs><g clip-path="url(#g)"><rect width="24" height="24" fill="#4285F4"/><rect width="24" height="24" fill="url(#gy)"/><rect width="24" height="24" fill="url(#gg)"/><rect width="24" height="24" fill="url(#gr)"/><rect width="24" height="24" fill="url(#gb)"/></g></svg>');
    const CLAUDE_LOGO_SVG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#D97757" stroke-width="1.9" stroke-linecap="round"><path d="M12 2.2V8.2M12 15.8V21.8M2.2 12H8.2M15.8 12H21.8M5.1 5.1L9.3 9.3M14.7 14.7L18.9 18.9M18.9 5.1L14.7 9.3M9.3 14.7L5.1 18.9M8.3 3.1L10.5 8.5M13.5 15.5L15.7 20.9M20.9 8.3L15.5 10.5M8.5 13.5L3.1 15.7M15.7 3.1L13.5 8.5M10.5 15.5L8.3 20.9M20.9 15.7L15.5 13.5M8.5 10.5L3.1 8.3"/></svg>');
    const ORCHESTRATOR_LOGO_SVG = GEMINI_LOGO_SVG;
    const OTHER_MODEL_LOGO_SVG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#6B7280" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.8 20 7.4v9.2L12 21.2 4 16.6V7.4L12 2.8Z"/><path d="M12 12 20 7.4M12 12v9.2M12 12 4 7.4"/></svg>');

    const MS_VENDOR_LOGOS = {
      gemini: GEMINI_LOGO_SVG,
      orchestrator: ORCHESTRATOR_LOGO_SVG,
      claude: CLAUDE_LOGO_SVG,
      other: OTHER_MODEL_LOGO_SVG,
    };

    function getModelLogoSrc(fam) {
      if (!fam) return OTHER_MODEL_LOGO_SVG;
      if (fam.vendorIcon && MS_VENDOR_LOGOS[fam.vendorIcon]) return MS_VENDOR_LOGOS[fam.vendorIcon];
      const lowId = String(fam.baseId || '').toLowerCase();
      if (fam.vendor === 'gemini' || lowId.includes('gemini') || lowId.includes('orchestrator')) return GEMINI_LOGO_SVG;
      if (fam.vendor === 'claude' || lowId.includes('claude')) return CLAUDE_LOGO_SVG;
      return OTHER_MODEL_LOGO_SVG;
    }

    function splitModelAndEffort(rawId, rawName = '') {
      const id = String(rawId || '').trim();
      const m = id.match(/^(.*?)-(low|medium|high|xhigh|max)$/i);
      const baseId = m ? m[1] : id;
      const suffixEffort = m ? m[2].toLowerCase() : '';
      let cleanName = String(rawName || baseId)
        .replace(/\s*[\(\[（【]\s*(?:low|medium|high|xhigh|max|低|中|高|极高|最大)\s*[\)\]）】]\s*$/i, '')
        .replace(/\s+-\s+(?:low|medium|high|xhigh|max)\s*$/i, '')
        .trim();
      if (!cleanName) cleanName = baseId;
      const lowBase = baseId.toLowerCase();
      let vendor = 'other';
      let vendorIcon = 'other';
      let vendorText = '其他';
      if (lowBase.includes('gemini') || lowBase.includes('orchestrator')) {
        vendor = 'gemini';
        vendorIcon = 'gemini';
        vendorText = lowBase.includes('orchestrator') ? 'Orchestrator' : 'Google';
      } else if (lowBase.includes('claude')) {
        vendor = 'claude';
        vendorIcon = 'claude';
        vendorText = 'Anthropic';
      } else if (lowBase.includes('gpt')) {
        vendor = 'other';
        vendorIcon = 'other';
        vendorText = 'GPT';
      }
      return { id, baseId, suffixEffort, cleanName, vendor, vendorIcon, vendorText, vendorLabel: vendorText };
    }

    function buildModelFamilies(models, currentFullModel, externalActive = false) {
      const map = new Map();
      const list = Array.isArray(models) ? models.filter((x) => x && x.id) : [];
      for (const item of list) {
        const rawLow = String(item.id || '').trim().toLowerCase();
        if (!externalActive && (rawLow === 'gemini-pro-orchestrator-argon' || /^gpt(?:-|_|$)/.test(rawLow) || rawLow.includes('gpt-oss'))) continue;
        const sp = splitModelAndEffort(item.id, item.name);
        let fam = map.get(sp.baseId);
        if (!fam) {
          fam = {
            baseId: sp.baseId,
            cleanName: sp.cleanName,
            vendor: sp.vendor,
            vendorIcon: sp.vendorIcon,
            vendorText: sp.vendorText,
            vendorLabel: sp.vendorLabel,
            desc: MS_FAMILY_DESCRIPTIONS[sp.baseId.toLowerCase()] || String(item.group || '通用对话与推理模型'),
            variants: {},
            standaloneId: '',
          };
          map.set(sp.baseId, fam);
        }
        if (sp.suffixEffort) {
          fam.variants[sp.suffixEffort] = sp.id;
        } else {
          fam.standaloneId = sp.id;
        }
      }
      const curSp = splitModelAndEffort(currentFullModel, currentFullModel);
      const allowFallbackCard = externalActive
        ? Boolean(curSp.baseId && !map.has(curSp.baseId))
        : Boolean(list.length === 0 && curSp.baseId && !/^gpt(?:-|_|$)|gpt-oss/i.test(curSp.baseId) && !map.has(curSp.baseId));
      if (allowFallbackCard) {
        const extraFam = {
          baseId: curSp.baseId,
          cleanName: curSp.cleanName,
          vendor: curSp.vendor,
          vendorIcon: curSp.vendorIcon,
          vendorText: curSp.vendorText,
          vendorLabel: curSp.vendorLabel,
          desc: '当前配置模型',
          variants: curSp.suffixEffort ? { [curSp.suffixEffort]: curSp.id } : {},
          standaloneId: curSp.suffixEffort ? '' : curSp.id,
        };
        map.set(curSp.baseId, extraFam);
      }
      return [...map.values()];
    }

    function getStandaloneSupportedEfforts(fam) {
      const id = String(fam?.baseId || '').toLowerCase();
      if (id.includes('neon') || id.includes('hydrogen')) {
        return ['low', 'medium', 'high', 'xhigh'];
      }
      return ['low', 'medium', 'high'];
    }

    function getFamilySupportedEfforts(fam) {
      if (!fam) return ['low', 'medium', 'high', 'xhigh'];
      const varKeys = Object.keys(fam.variants || {});
      if (varKeys.length > 0) return varKeys;
      return getStandaloneSupportedEfforts(fam);
    }

    const __pub = {
      MS_EFFORT_DEFS,
      buildEffortSfGlyph,
      MS_FAMILY_DESCRIPTIONS,
      GEMINI_LOGO_SVG,
      CLAUDE_LOGO_SVG,
      ORCHESTRATOR_LOGO_SVG,
      OTHER_MODEL_LOGO_SVG,
      MS_VENDOR_LOGOS,
      getModelLogoSrc,
      splitModelAndEffort,
      buildModelFamilies,
      getStandaloneSupportedEfforts,
      getFamilySupportedEfforts,
    };
    if (AYL) {
      AYL.exportGlobal(__pub, 'services/models-catalog');
    } else if (globalScope) {
      Object.assign(globalScope, __pub);
    }
    return __pub;
  };
  if (globalScope && globalScope.AYL && typeof globalScope.AYL.define === 'function') {
    globalScope.AYL.define('services/models-catalog', __run);
  } else {
    __run(null);
  }
})(typeof window !== 'undefined' ? window : globalThis);
