/*
 * KidPilot「复习」模块扁平化重设计 — 交互原型 app.js
 * 设计系统：docs/prd/prototype/stage-review/design-system.md
 * 品牌基准：DESIGN.md 与 apps/dsh-plugin/src/client/index.cjs
 * 零构建、零外部依赖：IIFE 普通脚本，支持 file:// 双击直接运行。
 */
(function () {
  'use strict';

  /* ==================== 基础工具 ==================== */
  var TODAY_ISO = '2026-10-28';
  var TODAY_DATE = new Date(2026, 9, 28);
  var WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']; // 仅用于周一开头的视觉顺序
  var WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']; // 与接口一致：0=周日 ... 6=周六
  var WEEK_PILL_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 界面按 周一…周日 展示，值用接口编号
  var WEEK_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
  var GRADE_TERMS = ['一年级上', '一年级下', '二年级上', '二年级下', '三年级上', '三年级下', '四年级上', '四年级下', '五年级上', '五年级下', '六年级上', '六年级下'];
  var KIND_LABEL = { midterm: '期中复习', final: '期末复习', daily: '日常巩固' };
  var KIND_SUB = { midterm: '到期中考试', final: '期末前的这段时间', daily: '每天滚一滚错题' };
  var SUBJECTS = ['数学', '语文', '英语'];
  function textbookOptions(subject, gradeTerm) {
    var sub = subject || '数学';
    var gt = gradeTerm || '三年级上';
    return [{ value: '', label: '暂不指定教材' }].concat(['人教版', '北师大版', '苏教版', '沪教版'].map(function (pub) {
      var label = pub + ' ' + sub + ' ' + gt;
      return { value: label, label: label };
    }));
  }
  var UNIT_PRESETS = {
    '数学': ['分数的简单应用', '分数乘法', '小数乘除法', '周长与面积', '时分秒与时间', '两位数乘两位数'],
    '语文': ['第一单元·学校生活', '第二单元·金秋时节', '第三单元·童话世界', '第四单元·留心观察', '第五单元·展开想象', '第六单元·祖国河山'],
    '英语': ['Unit 1 Hello', 'Unit 2 Colours', 'Unit 3 Look at me', 'Unit 4 We love animals', 'Unit 5 Let\'s eat', 'Unit 6 Happy birthday']
  };

  function icon(name, size) {
    var s = size || 16;
    return '<svg class="kp-icon" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  var KP_LOGO_SVG = '<svg width="38" height="38" viewBox="0 0 512 512" role="img" aria-label="KidPilot">'
    + '<rect width="512" height="512" rx="114" fill="#020203"/>'
    + '<g transform="translate(-94.59 -66.54) scale(0.83)">'
    + '<path d="M 248.395 214.410 C 246.648 215.181, 245.014 216.813, 244.659 218.141 C 244.312 219.438, 244.021 296.827, 244.014 390.115 L 244 559.730 246.073 562.365 L 248.145 565 272.323 564.985 C 297.448 564.969, 297.964 564.900, 299.850 561.316 L 301 559.131 301 498.766 L 301 438.400 302.200 437.200 C 302.860 436.540, 303.964 436, 304.653 436 C 305.342 436, 334.329 464.542, 369.068 499.427 C 403.808 534.311, 433.417 563.343, 434.866 563.942 L 437.500 565.030 473 564.765 L 508.500 564.500 508.500 561.864 L 508.500 559.228 432.509 482.578 C 390.713 440.420, 356.190 405.044, 355.791 403.964 C 355.391 402.884, 355.387 401.142, 355.782 400.092 C 356.177 399.043, 375.738 378.762, 399.250 355.022 L 442 311.860 442 309.169 L 442 306.479 424.740 289.239 L 407.479 272 404.486 272 L 401.492 272 354.496 319.062 C 328.648 344.945, 306.744 366.545, 305.819 367.060 L 304.139 367.996 302.569 366.427 L 301 364.857 301 291.539 L 301 218.222 299.123 215.904 L 297.247 213.586 274.373 213.312 L 251.500 213.038 248.395 214.410" fill="#FFFFFF" fill-rule="evenodd"/>'
    + '<path d="M 494 216.655 C 468.255 219.123, 466.118 219.689, 453.068 227.504 C 441.153 234.639, 430.478 244.053, 429.429 248.351 L 428.733 251.202 430.116 254.069 C 433.966 262.045, 458.481 285, 463.150 285 C 465.717 285, 472.463 281.498, 477.923 277.331 C 480.356 275.474, 484.815 273.237, 487.833 272.360 L 493.320 270.765 504.910 271.231 L 516.500 271.697 521.573 273.685 C 527.255 275.912, 536.306 282.671, 539.619 287.162 C 540.820 288.789, 543.728 294.706, 546.081 300.310 L 550.360 310.500 550.402 317.665 L 550.444 324.830 545.150 335.481 L 539.855 346.133 524.604 361.816 C 516.217 370.442, 494.471 392.415, 476.280 410.644 L 443.205 443.788 442.546 446.790 L 441.887 449.793 443.435 453.500 L 444.984 457.206 494.242 506.662 C 521.334 533.863, 544.715 556.766, 546.200 557.559 C 549.463 559.300, 553.721 559.362, 556.691 557.711 C 560.112 555.809, 578.978 537.943, 582.150 533.600 L 585 529.700 585 525.500 L 585 521.300 582.129 517.400 C 580.550 515.255, 567.048 501.246, 552.125 486.268 C 523.203 457.240, 521.010 454.595, 521.004 448.741 L 521 444.983 526.698 438.741 C 529.832 435.309, 543.276 421.609, 556.574 408.298 L 580.752 384.096 586.245 375.798 C 593.657 364.603, 594.517 362.775, 599.755 347.090 L 604.294 333.500 604.326 315 L 604.359 296.500 601.298 289.500 C 599.614 285.650, 597.673 280.700, 596.983 278.500 C 594.046 269.131, 583.581 252.746, 575.856 245.423 C 567.223 237.240, 557.766 229.815, 554 228.263 C 552.075 227.469, 548.406 225.492, 545.847 223.868 C 539.856 220.067, 537.031 219.295, 522.530 217.490 C 511.395 216.104, 502.477 215.843, 494 216.655" fill="#23ABE2" fill-rule="evenodd"/>'
    + '</g></svg>';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function parseISO(iso) {
    var parts = String(iso || '').split('-');
    if (parts.length !== 3) return new Date(2026, 9, 28);
    var y = Number(parts[0]), m = Number(parts[1]), d = Number(parts[2]);
    if (!y || !m || !d) return new Date(2026, 9, 28);
    return new Date(y, m - 1, d);
  }

  function toISO(dt) {
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function addDays(iso, n) {
    var d = parseISO(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }

  function diffDaysInclusive(start, end) {
    var a = parseISO(start), b = parseISO(end);
    return Math.round((b - a) / 86400000) + 1;
  }

  function fmtMD(iso) {
    var d = parseISO(iso);
    if (d.getFullYear() !== 2026) return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function fmtMDShort(iso) {
    var d = parseISO(iso);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function fmtRange(start, end) {
    return fmtMD(start) + ' – ' + fmtMD(end);
  }

  function weekdayIdx(iso) {
    return parseISO(iso).getDay(); // 接口约定：0=周日 ... 6=周六
  }

  function restText(skipWeekdays) {
    if (!skipWeekdays || skipWeekdays.length === 0) return '天天复习';
    if (skipWeekdays.length >= 7) return '全部休息';
    var sorted = skipWeekdays.slice().sort(function (a, b) {
      return (a === 0 ? 7 : a) - (b === 0 ? 7 : b);
    });
    return sorted.map(function (i) { return WEEK_LABELS[i]; }).join('、') + '休息';
  }

  function sepHtml() { return '<span class="kp-sep" aria-hidden="true">·</span>'; }

  function helpBtn(label, tipText) {
    return '<span class="kp-help-wrap"><button type="button" class="kp-help-btn" aria-label="查看「' + esc(label) + '」说明" data-tip="' + esc(tipText) + '">?</button></span>';
  }

  function stepperHtml(opts) {
    var field = opts.field;
    var val = opts.value;
    var min = opts.min, max = opts.max, step = opts.step;
    var unit = opts.unit || '题';
    var scope = opts.scope || '';
    var label = opts.label || '每天题量';
    return '<div class="stepper" data-scope="' + esc(scope) + '" data-field="' + esc(field) + '" data-min="' + min + '" data-max="' + max + '" data-step="' + step + '" data-unit="' + esc(unit) + '">'
      + '<button type="button" data-action="step" data-dir="-1" aria-label="减少' + esc(label) + '"' + (val <= min ? ' disabled' : '') + '>−</button>'
      + '<span class="stepper-val" aria-live="off">' + val + ' ' + unit + '</span>'
      + '<button type="button" data-action="step" data-dir="1" aria-label="增加' + esc(label) + '"' + (val >= max ? ' disabled' : '') + '>＋</button>'
      + '</div>';
  }

  function dayPillsHtml(selected, scope, ariaPrefix) {
    var html = '<div class="pill-group" role="group" aria-label="' + esc(ariaPrefix || '周几不做') + '">';
    WEEK_PILL_ORDER.forEach(function (day) {
      var on = selected.indexOf(day) !== -1;
      html += '<button type="button" class="day-pill" data-action="toggle-skip-day" data-scope="' + esc(scope) + '" data-day="' + day + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + WEEK_LABELS[day] + '</button>';
    });
    return html + '</div>';
  }

  function gradeTermSelectHtml(id, value, scope, fieldName) {
    var current = value || '三年级上';
    var opts = GRADE_TERMS.slice();
    if (opts.indexOf(current) === -1) opts.unshift(current);
    return '<select class="kp-select" id="' + id + '" data-scope="' + esc(scope) + '" data-field="' + esc(fieldName) + '">'
      + opts.map(function (t) { return '<option value="' + esc(t) + '"' + (t === current ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('')
      + '</select>';
  }

  function textbookSelectHtml(id, value, scope, fieldName, subject, gradeTerm) {
    var opts = textbookOptions(subject, gradeTerm);
    if (value && !opts.some(function (t) { return t.value === value; })) opts.push({ value: value, label: value });
    var html = '<select class="kp-select" id="' + id + '" data-scope="' + esc(scope) + '" data-field="' + esc(fieldName) + '">';
    opts.forEach(function (t) {
      html += '<option value="' + esc(t.value) + '"' + (t.value === (value || '') ? ' selected' : '') + '>' + esc(t.label) + '</option>';
    });
    return html + '</select>';
  }

  function toggleHtml(id, checked, label, scope, field) {
    return '<label class="kp-toggle" for="' + id + '">'
      + '<input type="checkbox" id="' + id + '" ' + (checked ? 'checked ' : '') + 'data-scope="' + esc(scope) + '" data-field="' + esc(field) + '" aria-label="' + esc(label) + '" />'
      + '<span class="kp-toggle-track" aria-hidden="true"></span></label>';
  }

  /* ==================== 演示数据模板 ==================== */
  function defaultUnitsObj() {
    var obj = {};
    SUBJECTS.forEach(function (s) { obj[s] = UNIT_PRESETS[s].slice(); });
    return obj;
  }

  function baseCycle() {
    return {
      kind: 'midterm',
      title: '期中复习',
      subjects: ['数学'],
      gradeTerm: '三年级上',
      startDate: '2026-10-20',
      endDate: '2026-11-06',
      examDate: '2026-11-04',
      dailyTasks: 3,
      dailyMinutes: 10,
      skipWeekdays: [0],
      units: defaultUnitsObj(),
      textbook: '人教版 数学 三年级上'
    };
  }

  function makeTasks(mode) {
    var base = [
      {
        id: 't1', tier: 'focus', tierLabel: '今日主攻', kind: '错题回炉', subject: '数学',
        title: '一根绳子长 12 米，剪下它的 1/3 做跳绳，剪下了多少米？',
        point: '分数的简单应用', reason: '上次 3 天前做错 · 同单元还有 2 题',
        minutes: 4, state: 'pending', result: ''
      },
      {
        id: 't2', tier: 'core', tierLabel: '必做', kind: '练习', subject: '数学',
        title: '计算 3/5 × 15 和 2/7 × 21，并写出约分过程。',
        point: '分数乘法', reason: '本周复习单元「分数乘法」重点巩固',
        minutes: 3, state: 'pending', result: ''
      },
      {
        id: 't3', tier: 'core', tierLabel: '必做', kind: '复测', subject: '数学',
        title: '一块长方形菜地长 8 米、宽 5 米，一面靠墙围篱笆，篱笆至少长多少米？',
        point: '周长与面积', reason: '5 天前学过，今天复测一次记得更牢',
        minutes: 3, state: 'pending', result: ''
      },
      {
        id: 't4', tier: 'bonus', tierLabel: '加餐', kind: '摸底', subject: '数学',
        title: '拓展小题：用两种方法计算 24 × 15，说说哪种更简便。',
        point: '两位数乘两位数', reason: '不计入必做，有余力再做',
        minutes: 3, state: 'pending', result: ''
      }
    ];
    if (mode === 'partial') {
      base[0].state = 'done'; base[0].result = '已做对';
      base[1].state = 'done'; base[1].result = '已做对';
    } else if (mode === 'done') {
      base[0].state = 'done'; base[0].result = '已做对';
      base[1].state = 'done'; base[1].result = '已做对';
      base[2].state = 'done'; base[2].result = '已订正';
    } else if (mode === 'fallback') {
      base[0].kind = '练习';
      base[0].title = '分数口算 6 道：1/3 + 1/3、3/4 − 1/4 等同分母加减。';
      base[0].point = '分数的简单计算';
      base[0].reason = '按基础规则优先排同单元基础练习';
    }
    return base;
  }

  function defaultPlans() {
    return [{
      id: 'p-main',
      isMain: true,
      title: '三年级数学 · 期中复习',
      subject: '数学',
      kindLabel: '期中复习',
      isSpecial: false,
      status: 'active',
      startDate: '2026-10-20',
      endDate: '2026-11-06',
      dailyTasks: 3,
      dailyMinutes: 10,
      skipWeekdays: [0],
      replanRemaining: 2,
      doneItems: 18,
      totalItems: 42,
      mastered: 6,
      totalPoints: 12
    }];
  }

  function defaultArchived() {
    return [
      { id: 'a1', title: '三年级数学 · 开学摸底', range: '9月1日 – 9月20日', note: '已完成 · 每天 4 题' },
      { id: 'a2', title: '二年级数学 · 暑假口算专项', range: '7月5日 – 8月20日', note: '已结束 · 每天 3 题' }
    ];
  }

  function defaultMaterials() {
    return [
      {
        id: 'm1', title: '分数专项练习卷（校本周测）', category: '试卷', subject: '数学',
        points: ['分数的简单应用', '分数的简单计算', '分数乘法'],
        questionCount: 12, status: 'ready',
        summary: '满分 100 分，共三大题。填空 5 题考查几分之几的含义，计算 4 题考查同分母加减，应用 3 题围绕绳子、月饼、彩带等生活情境求一个数的几分之几。',
        questions: [
          '一根彩带长 9 米，用去它的 2/3，用去了多少米？',
          '一块蛋糕平均切成 8 块，小明吃了 3 块，小明吃了这块蛋糕的几分之几？',
          '计算：2/7 + 3/7 = 多少？5/6 − 1/6 = 多少？'
        ],
        answers: ['6 米（9 ÷ 3 × 2 = 6）。', '3/8。', '5/7；4/6（也可约分为 2/3）。']
      },
      {
        id: 'm2', title: '三年级数学上册同步教辅 · 第五单元', category: '教辅材料', subject: '数学',
        points: ['周长与面积', '长方形和正方形', '两位数乘两位数'],
        questionCount: 24, status: 'ready',
        summary: '同步练习册第五单元精选页，包含长方形周长公式推导、正方形边长与周长互求、靠墙围篱笆实际问题共 24 题，配课本例题旁注。',
        questions: [
          '一个正方形花坛边长 6 米，它的周长是多少米？',
          '长方形操场长 40 米、宽 25 米，沿着操场跑两圈是多少米？',
          '用 16 根同样长的小棒摆长方形（无剩余），一共有几种摆法？'
        ],
        answers: ['24 米（6 × 4 = 24）。', '260 米（(40+25)×2×2 = 260）。', '4 种（长与宽分别是 7 和 1、6 和 2、5 和 3、4 和 4）。']
      },
      {
        id: 'm3', title: '期中复习课堂讲义（数学）', category: '讲义', subject: '数学',
        points: ['时分秒与时间', '分数乘法', '期中综合应用'],
        questionCount: 16, status: 'ready',
        summary: '老师整理的期中重点讲义，按「概念回顾 → 易错点提醒 → 课堂小练」编排，重点标注单位换算与约分步骤。',
        questions: [
          '一场电影从 14:20 开始，放映 85 分钟，几点结束？',
          '1 米长的木条用去 4 分米，还剩几分之几米没用？',
          '学校食堂买了 12 袋大米，每袋 25 千克，一共多少千克？'
        ],
        answers: ['15:45（85 分钟 = 1 小时 25 分）。', '6/10 米（即 3/5 米）。', '300 千克（12 × 25 = 300）。']
      },
      {
        id: 'm4', title: '家庭作业错题订正笔记', category: '笔记', subject: '数学',
        points: ['分数的简单应用', '周长与面积'],
        questionCount: 6, status: 'ready',
        summary: '本周家庭作业中做错的 6 道题拍照整理笔记，孩子手写标注了“审题漏看单位”和“靠墙只算三条边”两个提醒自己。',
        questions: [
          '一根绳子对折两次后每段长 2 米，原来这根绳子长多少米？',
          '边长 4 厘米的正方形，面积和周长数值一样，它们相等吗？'
        ],
        answers: ['8 米（对折两次变成 4 段，2 × 4 = 8）。', '数值都是 16，但单位不同（平方厘米 vs 厘米），不能说相等。']
      }
    ];
  }

  var QUESTION_BANK = [
    {
      q: '一根绳子长 12 米，剪下它的 1/3 做跳绳，剪下了多少米？',
      point: '分数的简单应用',
      answer: '4',
      answerText: '4 米（把 12 平均分成 3 份，12 ÷ 3 = 4，剪下其中 1 份就是 4 米）。',
      hint: '可以把 12 米想成 12 颗糖平均分给 3 个小朋友，每人分到几颗？'
    },
    {
      q: '小红做了 24 道口算题，做对的占其中的 3/4，她做对了多少道？',
      point: '求一个数的几分之几',
      answer: '18',
      answerText: '18 道（24 ÷ 4 × 3 = 18：先算 1 份是 6 道，再算 3 份是 18 道）。',
      hint: '分母是 4，先把 24 分成 4 份，看看 1 份是多少道？'
    },
    {
      q: '计算 2/7 + 3/7，结果是多少？（请写成分数形式，如 5/7）',
      point: '分数的简单计算',
      answer: '5/7',
      answerText: '5/7（同分母分数相加，分母 7 不变，分子 2 + 3 = 5）。',
      hint: '同分母相加，分的份数不变，只把份数加起来。'
    }
  ];

  function defaultSession() {
    return { active: false, taskId: null, idx: 0, answer: '', status: 'idle', checking: false, warmup: false, correctCount: 0 };
  }

  /* ==================== 全局状态 ==================== */
  var state = {
    demoKey: 'today',
    isParent: true,
    tab: 'today',
    todayMode: 'today',
    detailOpen: false,
    selectedPlanId: 'p-main',
    materialDetailId: null,
    materialFilter: '全部',
    highlightPlanId: null,
    cycle: baseCycle(),
    prefs: {
      reviewPlanSize: 3,
      reviewPlanMinutes: 10,
      reviewAutonomy: 'auto',
      reviewPausedSubjects: []
    },
    start: null,
    tasks: makeTasks('today'),
    plans: defaultPlans(),
    archivedPlans: defaultArchived(),
    materials: defaultMaterials(),
    session: defaultSession(),
    fallbackRetried: false,
    retryLoading: false,
    moreMenuOpen: false,
    inlineConfirm: null, // 'replan' | 'archive' | 'delete'
    reportOpen: false,
    archiveOpen: false,
    calYear: 2026,
    calMonth: 10, // 1-12
    detailDate: TODAY_ISO,
    demoPanelOpen: false,
    demoCompareOpen: false
  };

  function freshStart(variant) {
    if (variant === 'legacy') {
      var c = state.cycle;
      return {
        kind: c.kind, subjects: c.subjects.slice(),
        gradeTerm: c.gradeTerm,
        startDate: c.startDate, endDate: c.endDate, examDate: c.examDate || '',
        dailyTasks: state.prefs.reviewPlanSize, dailyMinutes: state.prefs.reviewPlanMinutes,
        skipWeekdays: c.skipWeekdays.slice(),
        units: JSON.parse(JSON.stringify(c.units)),
        textbook: c.textbook,
        materialIds: [],
        advancedOpen: false, dateEditOpen: false, loading: false, error: ''
      };
    }
    return {
      kind: 'daily',
      subjects: ['数学'],
      gradeTerm: '三年级上',
      startDate: TODAY_ISO,
      endDate: addDays(TODAY_ISO, 13),
      examDate: '',
      dailyTasks: state.prefs.reviewPlanSize,
      dailyMinutes: state.prefs.reviewPlanMinutes,
      skipWeekdays: [0],
      units: defaultUnitsObj(),
      textbook: '',
      materialIds: [],
      advancedOpen: false, dateEditOpen: false, loading: false, error: ''
    };
  }

  state.start = freshStart('first');

  /* ==================== Toast ==================== */
  var toastTimer = null;
  function showToast(text) {
    var el = document.getElementById('toast');
    if (!el) return;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    el.textContent = text;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-visible');
    toastTimer = setTimeout(function () {
      el.classList.remove('is-visible');
      setTimeout(function () { if (!el.classList.contains('is-visible')) el.hidden = true; }, 200);
      toastTimer = null;
    }, 2600);
  }

  /* ==================== Tooltip（fixed 定位防抽屉裁切） ==================== */
  var activeTipBtn = null;
  function showTooltip(btn) {
    var tip = document.getElementById('kp-tooltip');
    if (!tip || !btn) return;
    activeTipBtn = btn;
    tip.textContent = btn.getAttribute('data-tip') || '';
    tip.hidden = false;
    var rect = btn.getBoundingClientRect();
    var tw = Math.min(270, window.innerWidth * 0.78);
    var th = tip.offsetHeight || 52;
    var left = Math.max(12, Math.min(rect.left - 10, window.innerWidth - tw - 12));
    var top = rect.bottom + 8;
    if (top + th > window.innerHeight - 8) top = Math.max(8, rect.top - th - 8);
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }
  function hideTooltip() {
    var tip = document.getElementById('kp-tooltip');
    if (tip) tip.hidden = true;
    activeTipBtn = null;
  }
  function isTooltipOpen() {
    var tip = document.getElementById('kp-tooltip');
    return !!(tip && !tip.hidden);
  }

  /* ==================== 徽标计数 ==================== */
  function pendingMandatoryCount() {
    if (state.todayMode === 'first' || state.todayMode === 'legacy-progress' || state.todayMode === 'rest') return 0;
    var n = 0;
    state.tasks.forEach(function (t) {
      if ((t.tier === 'focus' || t.tier === 'core') && t.state === 'pending') n++;
    });
    return n;
  }

  /* ==================== 单浮层管理器 ==================== */
  var overlayRoot = document.getElementById('overlay-root');
  var appRoot = document.getElementById('app-root');
  var ov = {
    cur: null, // { view, kind, title, draft, dirty, confirmDiscard, error, saving, panel, rootDraft, rootDirty, cycleDirty, cycleDraft, rootScrollTop, globalPrefs, globalDirty, gsSec, agentExtra, tutor, targetPlanId, fromLegacy }
    timer: null,
    isClosing: false,
    lastFieldEl: null
  };

  function focusPrevent(el) {
    if (el && typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    }
  }

  function dialogEl() {
    return overlayRoot.querySelector('[role="dialog"]');
  }

  var savedHtmlOverflow = '', savedBodyOverflow = '', savedBodyPaddingRight = '';
  function lockBackground(on) {
    if (on) {
      appRoot.setAttribute('inert', '');
      try { appRoot.inert = true; } catch (e) { /* ignore */ }
      if (document.documentElement.style.overflow !== 'hidden') savedHtmlOverflow = document.documentElement.style.overflow;
      if (document.body.style.overflow !== 'hidden') {
        savedBodyOverflow = document.body.style.overflow;
        savedBodyPaddingRight = document.body.style.paddingRight;
      }
      // 补偿移除根滚动条后的宽度变化，避免居中内容横向跳动；抽屉/遮罩固定定位于视口右缘不受影响
      var scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
      if (scrollbarWidth > 0) document.body.style.paddingRight = scrollbarWidth + 'px';
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
    } else {
      appRoot.removeAttribute('inert');
      try { appRoot.inert = false; } catch (e) { /* ignore */ }
      document.documentElement.style.overflow = savedHtmlOverflow || '';
      document.body.style.overflow = savedBodyOverflow || '';
      document.body.style.paddingRight = savedBodyPaddingRight || '';
    }
  }

  function triggerSelectorFor(el) {
    if (!el || !el.getAttribute) return '';
    var action = el.getAttribute('data-action');
    if (!action) return '';
    if (action === 'edit-cycle-bar') return '.kp-cycle-bar [data-action="edit-cycle-bar"]';
    if (action === 'open-module-settings') return '[data-action="open-module-settings"]';
    if (action === 'edit-plan-arrange') return '[data-action="edit-plan-arrange"]';
    if (action === 'open-cycle-from-legacy') return '[data-action="open-cycle-from-legacy"]';
    return '[data-action="' + action + '"]';
  }

  function clearOverlayDom() {
    if (ov.timer) { clearTimeout(ov.timer); ov.timer = null; }
    hideTooltip();
    overlayRoot.innerHTML = '';
    ov.cur = null;
    ov.isClosing = false;
    lockBackground(false);
  }

  function shortGrade(gradeTerm) {
    return String(gradeTerm || '三年级上').replace(/[上下]$/, '');
  }

  function syncCycleToMainPlan() {
    var c = state.cycle;
    state.plans.forEach(function (p) {
      if (!p.isMain) return;
      p.title = shortGrade(c.gradeTerm) + (p.subject || c.subjects[0] || '数学') + ' · ' + c.title;
      p.kindLabel = c.title;
      p.gradeTerm = c.gradeTerm;
      p.startDate = c.startDate;
      p.endDate = c.endDate;
      p.dailyTasks = c.dailyTasks;
      p.dailyMinutes = c.dailyMinutes;
      p.skipWeekdays = c.skipWeekdays.slice();
    });
  }

  function applyCycleDraftToState(d) {
    var c = state.cycle;
    c.kind = d.kind || c.kind;
    c.title = d.title || KIND_LABEL[c.kind] || '期中复习';
    c.subjects = d.subjects ? d.subjects.slice() : c.subjects;
    c.gradeTerm = d.gradeTerm || c.gradeTerm;
    c.startDate = d.startDate;
    c.endDate = d.endDate;
    c.examDate = d.examDate || '';
    c.dailyTasks = d.dailyTasks;
    c.dailyMinutes = d.dailyMinutes;
    c.skipWeekdays = d.skipWeekdays.slice();
    c.units = JSON.parse(JSON.stringify(d.units));
    c.textbook = d.textbook || '';
  }

  function applyPlanDraftToPlan(planId, d) {
    var p = state.plans.find(function (x) { return x.id === planId; });
    if (!p) return;
    p.startDate = d.startDate;
    p.endDate = d.endDate;
    p.dailyTasks = d.dailyTasks;
    p.dailyMinutes = d.dailyMinutes;
    p.skipWeekdays = d.skipWeekdays.slice();
    p.gradeTerm = d.gradeTerm || p.gradeTerm;
    if (d.kindTitle) p.title = p.title;
  }

  function cycleDraftFromState(targetPlanId) {
    var base = JSON.parse(JSON.stringify(state.cycle));
    var targetId = targetPlanId || 'p-main';
    var p = state.plans.find(function (x) { return x.id === targetId; });
    if (p && targetId !== 'p-main') {
      base.startDate = p.startDate;
      base.endDate = p.endDate;
      base.dailyTasks = p.dailyTasks;
      base.dailyMinutes = p.dailyMinutes;
      base.skipWeekdays = p.skipWeekdays.slice();
      base.gradeTerm = p.gradeTerm || base.gradeTerm;
    }
    base.syncDefault = false;
    base.examManual = false;
    return base;
  }

  function openOverlay(opts) {
    // 若已有浮层，先无动画卸载再替换，保证 DOM 永远只有 1 个遮罩与 1 个 dialog
    if (ov.cur || overlayRoot.firstChild) {
      clearOverlayDom();
    }
    if (ov.timer) { clearTimeout(ov.timer); ov.timer = null; }

    var previousActive = document.activeElement;
    var cur = {
      view: opts.view, // cycle | settings-module | settings-global | agent | plan-new | material-upload
      kind: opts.kind || 'drawer',
      panel: opts.panel || 'root',
      title: opts.title || '',
      triggerEl: opts.triggerEl || previousActive || null,
      triggerSelector: triggerSelectorFor(opts.triggerEl || previousActive),
      fromLegacy: !!opts.fromLegacy,
      targetPlanId: opts.targetPlanId || 'p-main',
      draft: null,
      dirty: false,
      confirmDiscard: false,
      error: '',
      saving: false,
      cycleDirty: false,
      rootDirty: false,
      cycleDraft: null,
      rootDraft: null,
      rootScrollTop: 0,
      globalPrefs: { model: '深度思考模型', intakeConfirm: true, autoFigure: true, mergeThreshold: '中等（推荐）', autoBackup: true },
      globalDirty: false,
      gsSec: 'learning',
      tutor: opts.tutor || null,
      agentMsgs: []
    };

    if (cur.view === 'cycle') {
      cur.cycleDraft = cycleDraftFromState(cur.targetPlanId);
      cur.cycleDirty = false;
      var tp = state.plans.find(function (x) { return x.id === cur.targetPlanId; });
      cur.title = opts.title || (tp && tp.isSpecial ? '修改安排' : '修改周期');
    } else if (cur.view === 'settings-module') {
      cur.title = cur.panel === 'cycle' ? '修改周期' : '复习设置';
      cur.rootDraft = {
        reviewPlanSize: state.prefs.reviewPlanSize,
        reviewPlanMinutes: state.prefs.reviewPlanMinutes,
        reviewAutonomy: state.prefs.reviewAutonomy,
        reviewPausedSubjects: state.prefs.reviewPausedSubjects.slice()
      };
      if (cur.panel === 'cycle') {
        cur.cycleDraft = cycleDraftFromState('p-main');
      }
    } else if (cur.view === 'settings-global') {
      cur.title = '设置';
    } else if (cur.view === 'agent') {
      cur.title = 'Agent';
    } else if (cur.view === 'plan-add') {
      var addable = SUBJECTS.filter(function (s) { return state.cycle.subjects.indexOf(s) === -1; });
      cur.title = '新增学科安排';
      cur.draft = {
        kind: 'midterm',
        subject: addable[0] || SUBJECTS[0],
        gradeTerm: state.cycle.gradeTerm || '三年级上',
        examDate: state.cycle.examDate || '2026-11-04'
      };
    } else if (cur.view === 'plan-new') {
      var sEnd = addDays(TODAY_ISO, 13);
      cur.title = '新建专项安排';
      cur.draft = {
        name: '分数专项练习',
        subject: state.cycle.subjects[0] || '数学',
        startDate: TODAY_ISO,
        endDate: sEnd,
        dailyTasks: state.prefs.reviewPlanSize,
        dailyMinutes: state.prefs.reviewPlanMinutes,
        skipWeekdays: [0],
        units: (UNIT_PRESETS[state.cycle.subjects[0] || '数学'] || []).slice(),
        unitsOpen: false
      };
    } else if (cur.view === 'material-upload') {
      cur.title = '上传教辅材料';
      cur.draft = { name: '期中复习卷', category: '试卷', text: '', fileName: '' };
    }

    ov.cur = cur;
    ov.isClosing = false;
    ov.lastFieldEl = null;
    lockBackground(true);

    var html = cur.kind === 'modal' ? renderModalShell() : renderDrawerShell();
    overlayRoot.innerHTML = html;

    var backdrop = overlayRoot.querySelector('.kp-backdrop');
    var box = overlayRoot.querySelector(cur.kind === 'modal' ? '.kp-modal' : '.kp-drawer');

    function markOpen() {
      if (!backdrop || !box || !ov.cur) return;
      backdrop.classList.add('is-open');
      box.classList.add('is-open');
    }

    if (opts.immediate) {
      // hash 直达：直接终态渲染，不播放滑入动画
      if (backdrop) backdrop.style.transition = 'none';
      if (box) box.style.transition = 'none';
      markOpen();
      void (box && box.offsetWidth);
      requestAnimationFrame(function () {
        if (backdrop) backdrop.style.transition = '';
        if (box) box.style.transition = '';
      });
      focusInitialDialogElement(cur);
    } else {
      void (box && box.offsetWidth);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          markOpen();
          focusInitialDialogElement(cur);
        });
      });
    }
  }

  function focusInitialDialogElement(cur) {
    var dlg = dialogEl();
    if (!dlg) return;
    focusPrevent(dlg);
  }

  function requestCloseOverlay() {
    if (!ov.cur || ov.isClosing) return;
    var c = ov.cur;
    if (c.confirmDiscard) {
      doCloseOverlay();
      return;
    }
    var isDirty = c.view === 'settings-module'
      ? (c.rootDirty || c.cycleDirty)
      : (c.view === 'cycle' ? c.cycleDirty : (c.dirty || false));
    if (isDirty) {
      showDiscardBar('close');
      return;
    }
    doCloseOverlay();
  }

  function showDiscardBar(target) {
    if (!ov.cur) return;
    ov.cur.confirmDiscard = true;
    ov.cur.discardTarget = target || 'close';
    var bar = document.getElementById('ov-discard-bar');
    if (bar) {
      var txt = bar.querySelector('.js-discard-text');
      if (txt) txt.textContent = target === 'back-root' ? '有未保存的修改，确定放弃并返回复习设置吗？' : '有未保存的修改，确定离开吗？';
      bar.hidden = false;
      var focusBtn = bar.querySelector('[data-action="continue-edit"]');
      focusPrevent(focusBtn);
    }
  }

  function hideDiscardBar() {
    if (!ov.cur) return;
    ov.cur.confirmDiscard = false;
    var bar = document.getElementById('ov-discard-bar');
    if (bar) bar.hidden = true;
    var target = (ov.lastFieldEl && ov.lastFieldEl.isConnected) ? ov.lastFieldEl : null;
    if (!target) target = dialogEl() && dialogEl().querySelector('.js-dialog-close');
    focusPrevent(target);
  }

  function doCloseOverlay(afterClose) {
    if (!ov.cur || ov.isClosing) return;
    hideTooltip();
    var backdrop = overlayRoot.querySelector('.kp-backdrop');
    var box = overlayRoot.querySelector('.kp-drawer, .kp-modal');
    var prevTrigger = ov.cur.triggerEl;
    var triggerSel = ov.cur.triggerSelector || '';
    ov.isClosing = true;
    ov.cur.confirmDiscard = false;
    if (backdrop) backdrop.classList.remove('is-open');
    if (box) box.classList.remove('is-open');

    if (ov.timer) clearTimeout(ov.timer);
    ov.timer = setTimeout(function () {
      ov.timer = null;
      clearOverlayDom();
      if (typeof afterClose === 'function') afterClose();
      var restoreEl = (prevTrigger && prevTrigger.isConnected) ? prevTrigger : (triggerSel ? document.querySelector(triggerSel) : null);
      if (!restoreEl) {
        restoreEl = document.querySelector('.kp-segmented button[aria-selected="true"]') || document.getElementById('main');
      }
      focusPrevent(restoreEl);
    }, 400); // 硬性规定 400ms（略大于 .36s 过渡），cleanup 中 clearTimeout
  }

  /* 抽屉内面板切换（复习设置 root <-> cycle）：外壳与遮罩不动 */
  function switchSettingsPanel(toPanel, dir) {
    var c = ov.cur;
    if (!c || c.view !== 'settings-module') return;
    var bodyEl = document.getElementById('d-body-scroll');
    if (c.panel === 'root' && bodyEl) c.rootScrollTop = bodyEl.scrollTop;

    if (toPanel === 'cycle') {
      c.cycleDraft = cycleDraftFromState('p-main');
      c.cycleDirty = false;
      c.confirmDiscard = false;
      c.error = '';
      c.panel = 'cycle';
      c.title = '修改周期';
    } else {
      c.panel = 'root';
      c.title = '复习设置';
      c.cycleDirty = false;
      c.confirmDiscard = false;
      c.error = '';
    }

    renderOverlayPanelsOnly(c, toPanel === 'root', dir === 'back' || toPanel === 'root');

    if (bodyEl) {
      bodyEl.scrollTop = toPanel === 'root' ? c.rootScrollTop : 0;
    }
    if (toPanel === 'cycle') {
      var backBtn = document.getElementById('d-sub-back');
      focusPrevent(backBtn || (dialogEl() && dialogEl().querySelector('.d-head h2')));
    } else {
      var editBtn = document.getElementById('btn-edit-cycle-in-settings');
      focusPrevent(editBtn || (dialogEl() && dialogEl().querySelector('.js-dialog-close')));
    }
  }

  function renderOverlayPanelsOnly(c, isBack) {
    var headWrap = document.getElementById('d-head-slot');
    var bodyWrap = document.getElementById('d-body-inner');
    var footWrap = document.getElementById('d-foot-slot');
    var discardBar = document.getElementById('ov-discard-bar');
    if (discardBar) discardBar.hidden = true;
    if (headWrap) headWrap.innerHTML = drawerHeadInnerHtml(c);
    if (bodyWrap) {
      bodyWrap.className = isBack ? 'panel-anim-back' : 'panel-anim';
      bodyWrap.innerHTML = drawerBodyInnerHtml(c);
    }
    if (footWrap) footWrap.innerHTML = drawerFootInnerHtml(c);
  }

  /* ==================== 浮层壳与内容模板 ==================== */
  function renderDrawerShell() {
    var c = ov.cur;
    return '<div class="kp-backdrop is-drawer" data-backdrop="1">'
      + '<div class="kp-drawer" role="dialog" aria-modal="true" aria-labelledby="ov-title" tabindex="-1">'
      + '<div class="d-head" id="d-head-slot">' + drawerHeadInnerHtml(c) + '</div>'
      + '<div class="d-body" id="d-body-scroll">'
      + '<div id="ov-discard-bar" class="discard-bar" role="alert"' + (c.confirmDiscard ? '' : ' hidden') + '>'
      + '<span class="js-discard-text">有未保存的修改，确定离开吗？</span>'
      + '<div class="discard-bar-btns">'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="discard-confirm">放弃修改</button>'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="continue-edit">继续编辑</button>'
      + '</div></div>'
      + '<div id="d-body-inner">' + drawerBodyInnerHtml(c) + '</div>'
      + '</div>'
      + '<div class="d-foot" id="d-foot-slot">' + drawerFootInnerHtml(c) + '</div>'
      + '</div></div>';
  }

  function renderModalShell() {
    var c = ov.cur;
    return '<div class="kp-backdrop is-modal" data-backdrop="1">'
      + '<div class="kp-modal" role="dialog" aria-modal="true" aria-labelledby="ov-title" tabindex="-1">'
      + '<div class="d-head">'
      + '<div class="d-head-left"><h2 id="ov-title">' + esc(c.title) + '</h2></div>'
      + '<button type="button" class="kp-icon-btn js-dialog-close" data-action="request-close" aria-label="关闭">' + icon('close', 18) + '</button>'
      + '</div>'
      + '<div class="d-body">' + modalBodyHtml(c) + '</div>'
      + '<div class="d-foot">' + modalFootHtml(c) + '</div>'
      + '</div></div>';
  }

  function drawerHeadInnerHtml(c) {
    var backBtn = '';
    if (c.view === 'settings-module' && c.panel === 'cycle') {
      backBtn = '<button type="button" class="d-back-btn" id="d-sub-back" data-action="back-settings-root" aria-label="返回复习设置">'
        + icon('arrow-left', 15) + '<span>返回复习设置</span></button>';
    }
    return '<div class="d-head-left">' + backBtn + '<h2 id="ov-title" tabindex="-1">' + esc(c.title) + '</h2></div>'
      + '<button type="button" class="kp-icon-btn js-dialog-close" data-action="request-close" aria-label="关闭' + esc(c.title) + '">' + icon('close', 18) + '</button>';
  }

  function drawerBodyInnerHtml(c) {
    if (c.view === 'cycle') return cycleFormHtml(c.cycleDraft, c.fromLegacy);
    if (c.view === 'settings-module') {
      return c.panel === 'cycle' ? cycleFormHtml(c.cycleDraft, false) : settingsRootHtml(c);
    }
    if (c.view === 'settings-global') return settingsGlobalHtml(c);
    if (c.view === 'agent') return agentDrawerHtml(c);
    return '';
  }

  function drawerFootInnerHtml(c) {
    if (c.view === 'cycle') {
      var note = c.fromLegacy ? '保存后按新周期生成今天的任务' : '保存后新安排明天生效，今天不变';
      return '<span class="d-foot-note">' + icon('info', 14) + '<span>' + note + '</span></span>'
        + '<div class="d-foot-btns">'
        + '<button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" style="min-width:96px" data-action="save-cycle">保存</button>'
        + '</div>';
    }
    if (c.view === 'settings-module') {
      if (c.panel === 'cycle') {
        return '<span class="d-foot-note">' + icon('info', 14) + '<span>保存后新安排明天生效，今天不变</span></span>'
          + '<div class="d-foot-btns">'
          + '<button type="button" class="kp-btn" data-action="back-settings-root">取消</button>'
          + '<button type="button" class="kp-btn kp-btn-primary" data-action="save-cycle">保存</button>'
          + '</div>';
      }
      var rootNote = c.rootDirty ? '有未保存的修改' : '默认节奏只影响以后新建的计划';
      return '<span class="d-foot-note" data-bind="root-dirty-note">' + rootNote + '</span>'
        + '<div class="d-foot-btns">'
        + '<button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="save-module-settings">保存复习设置</button>'
        + '</div>';
    }
    if (c.view === 'settings-global') {
      return '<span class="d-foot-note" data-bind="gs-dirty-note">' + (c.globalDirty ? '有修改未保存' : '已保存') + '</span>'
        + '<div class="d-foot-btns">'
        + '<button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="save-global-settings">保存设置</button>'
        + '</div>';
    }
    if (c.view === 'agent') {
      return '<span class="d-foot-note">Agent 可跨录入、错题集与复习协同工作</span>'
        + '<div class="d-foot-btns"><button type="button" class="kp-btn" data-action="request-close">关闭</button></div>';
    }
    return '';
  }

  /* ---- 修改周期表单（独立抽屉 & 复习设置子面板共用） ---- */
  function cycleFormHtml(d, fromLegacy) {
    var days = diffDaysInclusive(d.startDate, d.endDate);
    var dateInvalid = days < 1;
    var isMidterm = d.kind === 'midterm';
    var examInvalid = isMidterm && (!d.examDate || !(d.startDate < d.examDate && d.examDate < d.endDate));
    var initMsg = dateInvalid ? '结束日期不能早于开始日期' : (examInvalid ? '期中日期要晚于开始日期并早于结束日期' : '');
    var allUnitsCount = 0, selCount = 0;
    d.subjects.forEach(function (s) {
      allUnitsCount += (UNIT_PRESETS[s] || []).length;
      selCount += (d.units[s] || []).length;
    });
    var unitSummary = selCount >= allUnitsCount ? '已选：全部单元' : '已选 ' + selCount + ' 个单元';

    var html = '<div class="d-section" style="border-top:0;margin-top:0;padding-top:0">'
      + '<h3>年级与时间</h3>'
      + '<div class="d-form-stack">'
      + '<div><label class="kp-label" for="cy-grade">年级学期</label>' + gradeTermSelectHtml('cy-grade', d.gradeTerm, 'cycle', 'gradeTerm') + '</div>'
      + '<div class="d-grid-2">'
      + '<div><label class="kp-label" for="cy-start">开始日期</label><input class="kp-input" type="date" id="cy-start" value="' + esc(d.startDate) + '" data-scope="cycle" data-field="startDate" /></div>'
      + '<div><label class="kp-label" for="cy-end">结束日期</label><input class="kp-input" type="date" id="cy-end" value="' + esc(d.endDate) + '" data-scope="cycle" data-field="endDate" /></div>'
      + '</div>'
      + '<div><label class="kp-label" for="cy-exam">' + (isMidterm ? '期中日期（必填）' : '考试日（可选）') + helpBtn('考试日期', isMidterm ? '期中复习的期中日期必须晚于开始日期、早于结束日期。' : '填了考试日，复习内容会围绕考试日往前安排；不填就按结束日期排。') + '</label>'
      + '<input class="kp-input" type="date" id="cy-exam" value="' + esc(d.examDate || '') + '" data-scope="cycle" data-field="examDate" /></div>'
      + '<p class="d-days-note" data-bind="cycle-days">' + (dateInvalid ? '结束日期不能早于开始日期' : '共 ' + days + ' 天') + '</p>'
      + '<div class="kp-note kp-note-red js-cycle-error" role="alert"' + (initMsg ? '' : ' hidden') + '><span>' + initMsg + '</span></div>'
      + '</div></div>'

      + '<section class="d-section"><h3>每天多少' + helpBtn('每天多少', '题量指每天必做的题量，加餐不算在内；时长是预计用时。') + '</h3>'
      + '<div class="d-form-stack">'
      + '<div class="stepper-row"><span class="stepper-label">每天题量</span>' + stepperHtml({ field: 'dailyTasks', value: d.dailyTasks, min: 1, max: 6, step: 1, unit: '题', scope: 'cycle', label: '每天题量' }) + '</div>'
      + '<div class="stepper-row"><span class="stepper-label">每天时长</span>' + stepperHtml({ field: 'dailyMinutes', value: d.dailyMinutes, min: 5, max: 30, step: 5, unit: '分钟', scope: 'cycle', label: '每天时长' }) + '</div>'
      + '<div><span class="kp-label">周几不做</span>' + dayPillsHtml(d.skipWeekdays, 'cycle', '周几不做') + '</div>'
      + '<label class="d-check-line"><input type="checkbox" data-scope="cycle" data-field="syncDefault"' + (d.syncDefault ? ' checked' : '') + ' />同时设为以后默认' + helpBtn('同时设为以后默认', '不勾选：只改当前这个安排。勾选后：同时更新「复习设置」里的新安排默认题量和时长。') + '</label>'
      + '</div></section>'

      + '<section class="d-section"><h3>复习哪些</h3>'
      + '<div class="d-form-stack">'
      + '<p class="d-days-note" data-bind="unit-summary">' + unitSummary + '</p>'
      + d.subjects.map(function (s) {
        var all = UNIT_PRESETS[s] || [];
        var chosen = d.units[s] || [];
        var boxes = all.map(function (u, idx) {
          var checked = chosen.indexOf(u) !== -1;
          return '<label class="unit-check"><input type="checkbox" data-scope="cycle" data-field="unit" data-subject="' + esc(s) + '" value="' + esc(u) + '"' + (checked ? ' checked' : '') + ' aria-label="' + esc(s + ' ' + u) + '" /><span>' + esc(u) + '</span></label>';
        }).join('');
        return '<div class="unit-box js-unit-group" data-subject="' + esc(s) + '">'
          + '<div class="unit-box-head"><span>' + esc(s) + '（<span data-bind="unit-cnt">' + chosen.length + '</span>/' + all.length + '）</span>'
          + '<button type="button" class="kp-linkbtn" style="font-size:12px" data-action="select-all-units" data-subject="' + esc(s) + '">全选</button></div>'
          + '<div class="unit-check-grid">' + boxes + '</div></div>';
      }).join('')
      + '<div><label class="kp-label" for="cy-textbook">教材</label>' + textbookSelectHtml('cy-textbook', d.textbook, 'cycle', 'textbook', d.subjects[0], d.gradeTerm) + '</div>'
      + '</div></section>';

    return html;
  }

  function validateCycleDraft(d, formRoot) {
    var days = diffDaysInclusive(d.startDate, d.endDate);
    var msg = '';
    if (days < 1) msg = '结束日期不能早于开始日期';
    else if (d.kind === 'midterm' && (!d.examDate || !(d.startDate < d.examDate && d.examDate < d.endDate))) msg = '期中日期要晚于开始日期并早于结束日期';
    else if (!d.skipWeekdays || d.skipWeekdays.length >= 7) msg = '一周至少留一天做复习';
    var errBox = document.querySelector('.js-cycle-error');
    if (errBox) {
      if (msg) { errBox.hidden = false; errBox.querySelector('span').textContent = msg; }
      else { errBox.hidden = true; }
    }
    var daysNote = document.querySelector('[data-bind="cycle-days"]');
    if (daysNote) daysNote.textContent = days < 1 ? '结束日期不能早于开始日期' : '共 ' + days + ' 天';
    var saveBtn = document.querySelector('[data-action="save-cycle"]');
    if (saveBtn) saveBtn.disabled = Boolean(msg);
    return !msg;
  }

  function updateUnitSummaryDom(d) {
    var sumEl = document.querySelector('[data-bind="unit-summary"]');
    var allUnitsCount = 0, selCount = 0;
    d.subjects.forEach(function (s) {
      allUnitsCount += (UNIT_PRESETS[s] || []).length;
      selCount += (d.units[s] || []).length;
      var box = document.querySelector('.js-unit-group[data-subject="' + s + '"] [data-bind="unit-cnt"]');
      if (box) box.textContent = String((d.units[s] || []).length);
    });
    if (sumEl) sumEl.textContent = selCount >= allUnitsCount ? '已选：全部单元' : '已选 ' + selCount + ' 个单元';
  }

  /* ---- 模块内复习设置 root ---- */
  function settingsRootHtml(c) {
    var r = c.rootDraft;
    var cycle = state.cycle;
    var selCount = 0;
    cycle.subjects.forEach(function (s) { selCount += (cycle.units[s] || []).length; });

    var autonomyDesc = {
      'auto': '系统直接排好每天的题，孩子打开就能做。',
      'together': '先给复习建议，家长或孩子确认后再排进日历。',
      'solo': '让孩子自己挑今天做什么，系统只给推荐。'
    }[r.reviewAutonomy] || '';

    return '<section class="d-section" style="border-top:0;margin-top:0;padding-top:0">'
      + '<h3>当前复习周期</h3>'
      + '<div style="display:flex;flex-direction:column;gap:10px">'
      + '<p style="margin:0;font-size:13.5px;color:var(--kp-ink);font-weight:600">' + esc(fmtRange(cycle.startDate, cycle.endDate)) + ' · ' + esc(cycle.title) + '</p>'
      + '<p style="margin:0;font-size:13px;color:#475569">每天 ' + cycle.dailyTasks + ' 题 / ' + cycle.dailyMinutes + ' 分钟 · ' + esc(restText(cycle.skipWeekdays)) + '</p>'
      + '<p style="margin:0;font-size:12.5px;color:#475569">复习范围：' + esc(cycle.subjects.join('、')) + ' · ' + (selCount >= cycle.subjects.length * 6 ? '全部单元' : selCount + ' 个单元') + '</p>'
      + '<div><button type="button" id="btn-edit-cycle-in-settings" class="kp-btn kp-btn-soft" data-action="settings-to-cycle">' + icon('calendar', 15) + '修改周期</button></div>'
      + '</div></section>'

      + '<section class="d-section"><h3>以后新安排的默认节奏' + helpBtn('新安排默认节奏', '只影响以后新建的安排，不会改动当前正在进行的复习周期。') + '</h3>'
      + '<div class="d-form-stack">'
      + '<div class="stepper-row"><span class="stepper-label">每天默认题量</span>' + stepperHtml({ field: 'reviewPlanSize', value: r.reviewPlanSize, min: 1, max: 6, step: 1, unit: '题', scope: 'settings-pref', label: '每天默认题量' }) + '</div>'
      + '<div class="stepper-row"><span class="stepper-label">每天默认时长</span>' + stepperHtml({ field: 'reviewPlanMinutes', value: r.reviewPlanMinutes, min: 5, max: 30, step: 5, unit: '分钟', scope: 'settings-pref', label: '每天默认时长' }) + '</div>'
      + '</div></section>'

      + '<section class="d-section"><h3>参与方式</h3>'
      + '<div class="autonomy-grid" role="group" aria-label="参与方式">'
      + '<button type="button" class="autonomy-btn' + (r.reviewAutonomy === 'auto' ? ' is-active' : '') + '" data-action="set-autonomy" data-val="auto" aria-pressed="' + (r.reviewAutonomy === 'auto') + '">自动安排</button>'
      + '<button type="button" class="autonomy-btn' + (r.reviewAutonomy === 'together' ? ' is-active' : '') + '" data-action="set-autonomy" data-val="together" aria-pressed="' + (r.reviewAutonomy === 'together') + '">一起商量</button>'
      + '<button type="button" class="autonomy-btn' + (r.reviewAutonomy === 'solo' ? ' is-active' : '') + '" data-action="set-autonomy" data-val="solo" aria-pressed="' + (r.reviewAutonomy === 'solo') + '">孩子自己安排</button>'
      + '</div>'
      + '<p class="d-days-note" style="margin-top:8px" data-bind="autonomy-desc">' + esc(autonomyDesc) + '</p>'
      + '</section>'

      + '<section class="d-section"><h3>暂停复习的学科' + helpBtn('暂停复习的学科', '暂停后不再自动排进新任务，已有错题和记录保留。') + '</h3>'
      + '<div class="d-form-stack">'
      + SUBJECTS.map(function (s) {
        var paused = r.reviewPausedSubjects.indexOf(s) !== -1;
        return '<div class="stepper-row" data-pause-row="' + s + '">'
          + '<span class="stepper-label">' + s + (paused ? ' <span class="kp-badge kp-badge-grey js-pause-badge">已暂停</span>' : '<span class="kp-badge kp-badge-grey js-pause-badge" style="visibility:hidden">已暂停</span>') + '</span>'
          + '<label class="kp-toggle"><input type="checkbox" data-scope="settings-pref" data-field="pauseSubject" data-subject="' + s + '"' + (paused ? ' checked' : '') + ' aria-label="暂停' + s + '复习" /><span class="kp-toggle-track" aria-hidden="true"></span></label>'
          + '</div>';
      }).join('')
      + '</div></section>';
  }

  /* ---- 全局设置抽屉（只有 4 区，无复习分区） ---- */
  function settingsGlobalHtml(c) {
    var p = c.globalPrefs;
    var navItems = [
      { key: 'learning', label: '学习偏好' },
      { key: 'notebooks', label: '错题集' },
      { key: 'rules', label: '判重规则' },
      { key: 'data', label: '数据备份' }
    ];
    var nav = '<div class="settings-nav" role="navigation" aria-label="设置分组导航">'
      + navItems.map(function (n) {
        return '<button type="button" data-action="gs-nav" data-sec="' + n.key + '" aria-current="' + (c.gsSec === n.key ? 'true' : 'false') + '">' + n.label + '</button>';
      }).join('') + '</div>';

    return nav
      + '<section class="d-section" id="gs-sec-learning" style="border-top:0;margin-top:0;padding-top:0">'
      + '<h3>学习偏好</h3>'
      + '<div class="d-form-stack">'
      + '<div><label class="kp-label" for="gs-model">AI 模型</label><select class="kp-select" id="gs-model" data-scope="global" data-field="model">'
      + '<option' + (p.model === '深度思考模型' ? ' selected' : '') + '>深度思考模型</option>'
      + '<option' + (p.model === '快速响应模型' ? ' selected' : '') + '>快速响应模型</option></select></div>'
      + '<div class="stepper-row"><span class="stepper-label">录入错题前先让我确认答案</span>' + toggleHtml('gs-intake', p.intakeConfirm, '录入错题前先让我确认答案', 'global', 'intakeConfirm') + '</div>'
      + '<div class="stepper-row"><span class="stepper-label">几何题自动生成图形演示</span>' + toggleHtml('gs-figure', p.autoFigure, '几何题自动生成图形演示', 'global', 'autoFigure') + '</div>'
      + '</div>'
      + (state.isParent
        ? '<div class="gs-link-row"><button type="button" class="kp-linkbtn" data-action="gs-goto-module">复习模块的每日题量与自主模式 → 去复习设置</button></div>'
        : '')
      + '</section>'

      + '<section class="d-section" id="gs-sec-notebooks">'
      + '<h3>错题集</h3>'
      + '<div class="kp-list-rows">'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">数学错题本</div><div class="kp-list-row-sub">共 28 道错题 · 待复习 9 道</div></div><button type="button" class="kp-btn kp-btn-sm" data-action="gs-fake-btn" data-msg="原型演示：此处会跳转到错题集（数学错题本）">查看</button></div>'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">语文错题本</div><div class="kp-list-row-sub">共 14 道错题 · 待复习 3 道</div></div><button type="button" class="kp-btn kp-btn-sm" data-action="gs-fake-btn" data-msg="原型演示：此处会跳转到错题集（语文错题本）">查看</button></div>'
      + '</div></section>'

      + '<section class="d-section" id="gs-sec-rules">'
      + '<h3>判重规则</h3>'
      + '<div class="d-form-stack">'
      + '<div><label class="kp-label" for="gs-merge">相似题合并阈值</label><select class="kp-select" id="gs-merge" data-scope="global" data-field="mergeThreshold">'
      + '<option' + (p.mergeThreshold === '中等（推荐）' ? ' selected' : '') + '>中等（推荐）</option>'
      + '<option' + (p.mergeThreshold === '严格' ? ' selected' : '') + '>严格</option>'
      + '<option' + (p.mergeThreshold === '宽松' ? ' selected' : '') + '>宽松</option></select></div>'
      + '<div><span class="kp-label">掌握判定参考</span><p style="margin:0;font-size:13.5px;color:var(--kp-ink)">最近 3 次练习做对至少 2 次，记为「已掌握」</p></div>'
      + '</div></section>'

      + '<section class="d-section" id="gs-sec-data">'
      + '<h3>数据备份</h3>'
      + '<div class="d-form-stack">'
      + '<div class="stepper-row"><span class="stepper-label">每天自动备份到本地</span>' + toggleHtml('gs-backup', p.autoBackup, '每天自动备份到本地', 'global', 'autoBackup') + '</div>'
      + '<div><button type="button" class="kp-btn" data-action="gs-fake-btn" data-msg="已模拟导出备份文件">' + icon('download', 15) + '导出备份文件</button></div>'
      + '<p class="d-days-note">备份包含错题、材料索引与复习记录，不包含外部服务账号密码。</p>'
      + '</div></section>';
  }

  /* ---- Agent 抽屉（跨功能全局入口） ---- */
  function agentDrawerHtml(c) {
    var items = '';
    if (c.tutor) {
      var q = c.tutor;
      items += '<div class="agent-item" style="border-color:#D8E0FF;background:#FCFDFF">'
        + '<div class="agent-item-head"><span>' + icon('sparkles', 15) + ' 当前题目辅导</span><span class="kp-badge kp-badge-primary">讲解中</span></div>'
        + '<div class="agent-msg"><strong>你：</strong>这道题不太会——' + esc(q.q) + '</div>'
        + '<div class="agent-msg"><strong>Agent：</strong>别急，我们先找单位「1」。题目里要把什么量平均分？<br>提示：' + esc(q.hint) + '</div>'
        + '<details style="margin-top:8px;font-size:13px"><summary style="cursor:pointer;color:var(--kp-primary);font-weight:600">想好了？点开看完整思路</summary>'
        + '<div class="agent-msg" style="color:var(--kp-ink);background:var(--kp-surface-subtle);padding:9px 11px;border-radius:8px">' + esc(q.answerText) + '</div></details>'
        + '</div>';
    }
    items += '<div class="agent-item">'
      + '<div class="agent-item-head"><span>复习计划排期 · 期中数学复习</span><span class="kp-badge kp-badge-green">已完成</span></div>'
      + '<div class="agent-msg"><strong>你：</strong>帮孩子排一下到期中考试前的数学复习。</div>'
      + '<div class="agent-msg"><strong>Agent：</strong>已结合错题集和分数专项材料，按每天 3 题、10 分钟排好 ' + esc(fmtRange(state.cycle.startDate, state.cycle.endDate)) + ' 的安排，' + esc(restText(state.cycle.skipWeekdays)) + '。</div>'
      + '</div>'
      + '<div class="agent-item">'
      + '<div class="agent-item-head"><span>教辅材料解析 · 分数专项练习卷</span><span class="kp-badge kp-badge-green">已完成</span></div>'
      + '<div class="agent-msg"><strong>你：</strong>解析刚上传的《分数专项练习卷》。</div>'
      + '<div class="agent-msg"><strong>Agent：</strong>提取了 12 道题和参考答案，识别出分数的简单应用、分数乘法等 3 个知识点，已收入材料库。</div>'
      + '</div>'
      + '<div class="agent-item">'
      + '<div class="agent-item-head"><span>错题整理 · 本周录入错题</span><span class="kp-badge kp-badge-grey">后台完成</span></div>'
      + '<div class="agent-msg"><strong>Agent：</strong>本周新录入 6 道数学错题，自动合并了 1 道重复题目，3 道已排进本周复习。</div>'
      + '</div>';

    if (c.agentMsgs.length) {
      c.agentMsgs.forEach(function (m) {
        items += '<div class="agent-item"><div class="agent-item-head"><span>你 / Agent 对话</span></div>'
          + '<div class="agent-msg"><strong>你：</strong>' + esc(m.q) + '</div>'
          + '<div class="agent-msg"><strong>Agent：</strong>' + esc(m.a) + '</div></div>';
      });
    }

    return '<p class="kp-sub" style="margin:0 0 14px">跨功能全局入口 · 排期、材料解析与讲题都在这里</p>'
      + '<div class="agent-list">' + items + '</div>'
      + '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--kp-border)">'
      + '<label class="kp-label" for="agent-ask-input">继续问 Agent</label>'
      + '<div style="display:flex;gap:8px"><input id="agent-ask-input" class="kp-input" type="text" placeholder="例如：帮我把明天的题减到 2 道" style="flex:1" autocomplete="off" />'
      + '<button type="button" class="kp-btn kp-btn-soft" data-action="send-agent-msg">发送</button></div>'
      + '</div>';
  }

  /* ---- 居中弹窗：新建专项 & 上传材料 ---- */
  function modalBodyHtml(c) {
    if (c.view === 'plan-add') {
      var da = c.draft;
      var addable = SUBJECTS.filter(function (s) { return state.cycle.subjects.indexOf(s) === -1; });
      var subjectChoices = addable.length ? addable : SUBJECTS;
      var typeOpts = ['midterm', 'final', 'daily'].map(function (k) {
        return '<option value="' + k + '"' + (da.kind === k ? ' selected' : '') + '>' + KIND_LABEL[k] + '</option>';
      }).join('');
      var subjectOpts = subjectChoices.map(function (s) {
        return '<option value="' + s + '"' + (da.subject === s ? ' selected' : '') + '>' + s + '</option>';
      }).join('');
      return '<div class="d-form-stack">'
        + '<p class="kp-sub" style="margin:0">沿用当前复习周期：' + esc(fmtRange(state.cycle.startDate, state.cycle.endDate)) + ' · 每天 ' + state.cycle.dailyTasks + ' 题 / ' + state.cycle.dailyMinutes + ' 分钟 · ' + esc(restText(state.cycle.skipWeekdays)) + '</p>'
        + '<div><label class="kp-label" for="pa-kind">复习类型</label><select id="pa-kind" class="kp-select" data-scope="plan-add" data-field="kind">' + typeOpts + '</select></div>'
        + '<div><label class="kp-label" for="pa-subject">学科</label><select id="pa-subject" class="kp-select" data-scope="plan-add" data-field="subject">' + subjectOpts + '</select></div>'
        + '<div><label class="kp-label" for="pa-grade">年级学期</label>' + gradeTermSelectHtml('pa-grade', da.gradeTerm, 'plan-add', 'gradeTerm') + '</div>'
        + (da.kind === 'midterm'
          ? '<div><label class="kp-label" for="pa-exam">期中日期（必须晚于开始并早于结束）</label><input id="pa-exam" class="kp-input" type="date" value="' + esc(da.examDate || '') + '" data-scope="plan-add" data-field="examDate" /></div>'
          : '')
        + '<div class="kp-note kp-note-red js-plan-add-error" role="alert" hidden><span></span></div>'
        + '</div>';
    }
    if (c.view === 'plan-new') {
      var d = c.draft;
      var planSubjects = state.cycle.subjects.length ? state.cycle.subjects : ['数学'];
      var subjectsHtml = planSubjects.map(function (s) {
        return '<option value="' + s + '"' + (d.subject === s ? ' selected' : '') + '>' + s + '</option>';
      }).join('');
      return '<div class="d-form-stack">'
        + '<div><label class="kp-label" for="pn-name">计划名称</label><input id="pn-name" class="kp-input" type="text" value="' + esc(d.name) + '" data-scope="plan-new" data-field="name" autocomplete="off" /></div>'
        + '<div><label class="kp-label" for="pn-subject">学科</label><select id="pn-subject" class="kp-select" data-scope="plan-new" data-field="subject">' + subjectsHtml + '</select></div>'
        + '<div class="d-grid-2">'
        + '<div><label class="kp-label" for="pn-start">开始日期</label><input id="pn-start" class="kp-input" type="date" value="' + esc(d.startDate) + '" data-scope="plan-new" data-field="startDate" /></div>'
        + '<div><label class="kp-label" for="pn-end">结束日期</label><input id="pn-end" class="kp-input" type="date" value="' + esc(d.endDate) + '" data-scope="plan-new" data-field="endDate" /></div>'
        + '</div>'
        + '<div class="stepper-row"><span class="stepper-label">每天题量</span>' + stepperHtml({ field: 'dailyTasks', value: d.dailyTasks, min: 1, max: 6, step: 1, unit: '题', scope: 'plan-new', label: '专项每天题量' }) + '</div>'
        + '<div class="stepper-row"><span class="stepper-label">每天时长</span>' + stepperHtml({ field: 'dailyMinutes', value: d.dailyMinutes, min: 5, max: 30, step: 5, unit: '分钟', scope: 'plan-new', label: '专项每天时长' }) + '</div>'
        + '<div><span class="kp-label">周几不做</span>' + dayPillsHtml(d.skipWeekdays, 'plan-new', '专项周几不做') + '</div>'
        + '<details class="kp-details-plain" style="padding:10px 12px"><summary><span>单元范围（默认全部单元，至少选 1 个）</span>' + icon('chevron-right', 15) + '</summary>'
        + '<div class="unit-check-grid" style="margin-top:8px">'
        + (UNIT_PRESETS[d.subject] || []).map(function (u) {
          var on = d.units.indexOf(u) !== -1;
          return '<label class="unit-check"><input type="checkbox" data-scope="plan-new-unit" value="' + esc(u) + '"' + (on ? ' checked' : '') + ' /><span>' + esc(u) + '</span></label>';
        }).join('')
        + '</div></details>'
        + '<p class="kp-sub" style="margin:0">专项只列出已有复习周期的学科；要加学科，请先用「新增学科安排」。</p>'
        + '<div class="kp-note kp-note-red js-plan-new-error" role="alert" hidden><span></span></div>'
        + '</div>';
    }
    if (c.view === 'material-upload') {
      var m = c.draft;
      var cats = ['教辅材料', '讲义', '试卷', '笔记'];
      return '<div class="d-form-stack">'
        + '<div><label class="kp-label" for="up-name">材料名称</label><input id="up-name" class="kp-input" type="text" value="' + esc(m.name) + '" data-scope="upload" data-field="name" autocomplete="off" /></div>'
        + '<div><label class="kp-label" for="up-cat">类别</label><select id="up-cat" class="kp-select" data-scope="upload" data-field="category">'
        + cats.map(function (cat) { return '<option value="' + cat + '"' + (m.category === cat ? ' selected' : '') + '>' + cat + '</option>'; }).join('')
        + '</select></div>'
        + '<div><label class="kp-label" for="up-text">粘贴题目文本（可选）</label><textarea id="up-text" class="kp-input" rows="3" data-scope="upload" data-field="text" placeholder="把题目文字粘贴到这里，或直接选择文件…">' + esc(m.text) + '</textarea></div>'
        + '<div>'
        + '<button type="button" class="file-drop" data-action="pick-demo-file">' + icon('upload', 20) + '<span>选择文件（演示）</span></button>'
        + '<p class="kp-sub" style="margin:8px 0 0" data-bind="picked-file">' + (m.fileName ? '已选择文件：' + esc(m.fileName) : '支持 PDF、图片或文字粘贴；点上方虚线框可模拟选择「期中复习卷.pdf」') + '</p>'
        + '</div></div>';
    }
    return '';
  }

  function modalFootHtml(c) {
    if (c.view === 'plan-add') {
      var addLabel = c.saving ? '<span class="spinner" aria-hidden="true"></span>正在新增学科安排…' : '新增学科安排';
      return '<span class="d-foot-note">会为该学科新建进度与计划，并纳入当前复习周期</span>'
        + '<div class="d-foot-btns"><button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="submit-plan-add"' + (c.saving ? ' disabled aria-busy="true"' : '') + '>' + addLabel + '</button></div>';
    }
    if (c.view === 'plan-new') {
      var btnLabel = c.saving ? '<span class="spinner" aria-hidden="true"></span>正在排专项安排…' : '生成专项安排';
      return '<span class="d-foot-note">错题和题库会自动补题，材料以后也能加</span>'
        + '<div class="d-foot-btns"><button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="submit-plan-new"' + (c.saving ? ' disabled aria-busy="true"' : '') + '>' + btnLabel + '</button></div>';
    }
    if (c.view === 'material-upload') {
      return '<div class="d-foot-btns" style="margin-left:auto">'
        + '<button type="button" class="kp-btn" data-action="request-close">取消</button>'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="submit-material-upload">上传并解析</button></div>';
    }
    return '';
  }

  /* ==================== 顶栏与模块框架渲染 ==================== */
  var NAV_ITEMS = [
    { key: 'intake', label: '录入', icon: 'plus-square' },
    { key: 'notebook', label: '错题集', icon: 'notebook' },
    { key: 'review', label: '复习', icon: 'review' },
    { key: 'tags', label: '知识点', icon: 'topics' },
    { key: 'stats', label: '统计', icon: 'stats' },
    { key: 'exams', label: '试卷', icon: 'exam' }
  ];

  function renderTopbar() {
    var badge = pendingMandatoryCount();
    var navHtml = NAV_ITEMS.map(function (item) {
      var active = item.key === 'review';
      return '<button type="button" class="kp-navbtn' + (active ? ' kp-navbtn-active' : '') + '" data-action="top-nav" data-nav="' + item.key + '"'
        + (active ? ' aria-current="page"' : '') + '>'
        + icon(item.icon, 17) + '<span>' + item.label + '</span>'
        + (active && badge > 0 ? '<span class="kp-nav-badge">' + (badge > 99 ? '99+' : badge) + '</span>' : '')
        + '</button>';
    }).join('');

    document.getElementById('topbar').innerHTML =
      '<div class="kp-brand"><div class="kp-logo">' + KP_LOGO_SVG + '</div>'
      + '<div><div class="kp-brand-title">KidPilot</div><div class="kp-brand-sub">家庭学习工作台</div></div></div>'
      + '<nav class="kp-topnav" aria-label="主导航">' + navHtml + '</nav>'
      + '<div class="kp-top-actions">'
      + '<div class="kp-role-pill" role="group" aria-label="角色切换（家长 / 学生）">'
      + '<button type="button" class="kp-role-opt' + (state.isParent ? ' is-active' : '') + '" data-action="set-role" data-role="parent" aria-pressed="' + state.isParent + '" title="切换到家长视角"><span class="kp-role-dot">家</span><span>家长</span></button>'
      + '<button type="button" class="kp-role-opt' + (!state.isParent ? ' is-active' : '') + '" data-action="set-role" data-role="student" aria-pressed="' + (!state.isParent) + '" title="切换到学生视角"><span class="kp-role-dot">学</span><span>学生</span></button>'
      + '</div>'
      + '<button type="button" class="kp-icon-btn" data-action="open-agent" aria-label="Agent" title="Agent">' + icon('agent', 20) + '</button>'
      + '<button type="button" class="kp-icon-btn" data-action="open-global-settings" aria-label="打开设置" title="设置">' + icon('settings', 19) + '</button>'
      + '</div>';
  }

  function renderModuleHead(isSession) {
    var tabs = [
      { key: 'today', label: '今天', icon: 'review' },
      { key: 'plans', label: '计划与周期', icon: 'calendar' },
      { key: 'materials', label: '材料库', icon: 'book' }
    ];
    var currentTab = isSession ? 'today' : state.tab;

    var settingsBtn = (!isSession && state.isParent)
      ? '<button type="button" class="kp-btn kp-btn-ghost head-settings-btn" data-action="open-module-settings">' + icon('sliders', 15) + '<span>复习设置</span></button>'
      : '';

    var tabHtml = isSession ? '' : '<div class="kp-segmented" role="tablist" aria-label="复习模块导航">'
      + tabs.map(function (t) {
        var sel = currentTab === t.key;
        return '<button type="button" role="tab" id="tab-' + t.key + '" aria-selected="' + sel + '" aria-controls="panel-' + t.key + '" tabindex="' + (sel ? '0' : '-1') + '" data-action="switch-tab" data-tab="' + t.key + '">'
          + icon(t.icon, 15) + '<span>' + t.label + '</span></button>';
      }).join('') + '</div>';

    return '<div class="page-head"><div class="page-head-row"><h1' + (isSession ? ' class="sr-only"' : '') + '>复习</h1>' + settingsBtn + '</div>' + tabHtml + '</div>';
  }

  function shouldShowCycleBar() {
    if (state.session.active) return false;
    if (state.tab === 'materials') return false;
    if (state.tab === 'plans') return true;
    return state.todayMode !== 'first';
  }

  function renderCycleBar() {
    if (!shouldShowCycleBar()) return '';
    var c = state.cycle;
    var legacyTag = state.tab === 'today' && state.todayMode === 'legacy-progress'
      ? '<span class="kp-badge kp-badge-amber">待生成</span>' : '';
    var editBtn = state.isParent
      ? '<button type="button" class="kp-btn kp-btn-sm" data-action="edit-cycle-bar">修改</button>' : '';

    return '<section class="kp-cycle-bar" aria-label="当前复习周期">'
      + '<span class="cb-icon">' + icon('calendar', 15) + '</span>'
      + '<p class="cb-text">'
      + '<span class="cb-part1"><strong>' + esc(fmtRange(c.startDate, c.endDate)) + '</strong>' + sepHtml() + '<span class="cb-strong">' + esc(c.title) + '</span></span>'
      + '<span class="kp-sep cb-sep2" aria-hidden="true">·</span>'
      + '<span class="cb-part2">每天 <span class="cb-strong" style="white-space:nowrap">' + c.dailyTasks + ' 题 / ' + c.dailyMinutes + ' 分钟</span>' + sepHtml() + '<span style="white-space:nowrap">' + esc(restText(c.skipWeekdays)) + '</span></span>'
      + '</p>'
      + (legacyTag || editBtn ? '<div class="cb-actions">' + legacyTag + editBtn + '</div>' : '')
      + '</section>';
  }

  /* ==================== 开始复习卡 ==================== */
  function renderUnitBoxesStart(s) {
    var subs = s.subjects.length ? s.subjects : ['数学'];
    return subs.map(function (sub) {
      var all = UNIT_PRESETS[sub] || [];
      var chosen = s.units[sub] || [];
      var boxes = all.map(function (u) {
        var on = chosen.indexOf(u) !== -1;
        return '<label class="unit-check"><input type="checkbox" data-scope="start-unit" data-subject="' + esc(sub) + '" value="' + esc(u) + '"' + (on ? ' checked' : '') + ' /><span>' + esc(u) + '</span></label>';
      }).join('');
      return '<div class="unit-box" data-subject="' + esc(sub) + '">'
        + '<div class="unit-box-head"><span>' + esc(sub) + '单元（<span data-start-unit-cnt="' + esc(sub) + '">' + chosen.length + '</span>/' + all.length + '）</span>'
        + '<button type="button" class="kp-linkbtn" style="font-size:12px" data-action="start-select-all-units" data-subject="' + esc(sub) + '">全选</button></div>'
        + '<div class="unit-check-grid">' + boxes + '</div></div>';
    }).join('');
  }

  function startMorePreview(s) {
    var firstSub = s.subjects[0] || '数学';
    var all = UNIT_PRESETS[firstSub] || [];
    var chosen = s.units[firstSub] || [];
    var unitTxt = chosen.length === all.length ? '全部单元' : ('已选 ' + chosen.length + ' 个单元');
    return unitTxt + ' · ' + restText(s.skipWeekdays) + ' · ' + (s.textbook || '暂不指定教材');
  }

  function renderStartCard(variant) {
    var s = state.start;
    var isLegacy = variant === 'legacy-progress';
    var days = diffDaysInclusive(s.startDate, s.endDate);
    var title = isLegacy ? '按这个周期开始复习' : '开始复习';
    var subLine = isLegacy ? '已按你的学期日期预填，直接排好今天。' : '选好复习类型和学科，直接排好今天。';

    var kindHtml = ['midterm', 'final', 'daily'].map(function (k) {
      var on = s.kind === k;
      return '<label class="kind-label' + (on ? ' is-selected' : '') + '">'
        + '<input type="radio" name="start-kind" value="' + k + '" data-scope="start" data-field="kind"' + (on ? ' checked' : '') + ' />'
        + '<span><span class="kind-title">' + KIND_LABEL[k] + '</span><span class="kind-sub">' + KIND_SUB[k] + '</span></span></label>';
    }).join('');

    var subjHtml = SUBJECTS.map(function (sub) {
      var on = s.subjects.indexOf(sub) !== -1;
      return '<label class="subject-pill"><input type="checkbox" value="' + sub + '" data-scope="start" data-field="subjects"' + (on ? ' checked' : '') + ' /><span>' + sub + '</span></label>';
    }).join('');

    var materialsReady = state.materials.filter(function (m) { return m.status === 'ready'; }).slice(0, 3);
    var matHtml = materialsReady.map(function (m) {
      var on = s.materialIds.indexOf(m.id) !== -1;
      return '<label class="unit-check"><input type="checkbox" value="' + m.id + '" data-scope="start-mat"' + (on ? ' checked' : '') + ' /><span>' + esc(m.title) + '</span></label>';
    }).join('');

    var actionsHtml;
    if (isLegacy && !state.isParent) {
      actionsHtml = '<span class="kp-sub">周期已经定好，可以先做几道题热热身</span>'
        + '<div class="start-actions-btns"><button type="button" class="kp-btn kp-btn-primary kp-btn-lg" data-action="start-warmup">先做 3 道错题热身</button></div>';
    } else {
      var mainLabel = isLegacy ? '按这个周期生成今日任务' : '生成今日任务';
      var btnInner = s.loading ? '<span class="spinner" aria-hidden="true"></span>正在排今天的复习…' : mainLabel;
      var subBtn = isLegacy && state.isParent
        ? '<button type="button" class="kp-btn kp-btn-lg" data-action="open-cycle-from-legacy">修改周期</button>' : '';
      actionsHtml = '<span class="kp-sub">错题和题库自动兜底，材料可选</span>'
        + '<div class="start-actions-btns">' + subBtn
        + '<button type="button" class="kp-btn kp-btn-primary kp-btn-lg" data-action="start-generate"' + (s.loading ? ' disabled aria-busy="true"' : '') + '>' + btnInner + '</button></div>';
    }

    var advancedInner = '';
    if (s.advancedOpen) {
      var examLabel = s.kind === 'midterm' ? '期中日期（必填）' : '考试日（可选）';
      var examHelp = s.kind === 'midterm'
        ? '期中复习的期中日期必须晚于开始日期、早于结束日期。'
        : '填了考试日，复习内容会围绕考试日往前安排；不填就按结束日期排。';
      advancedInner = '<div class="advanced-grid">'
        + '<div class="advanced-item"><label class="kp-label" for="st-grade">年级学期</label>' + gradeTermSelectHtml('st-grade', s.gradeTerm, 'start', 'gradeTerm') + '</div>'
        + '<div class="advanced-item"><label class="kp-label" for="st-exam">' + examLabel + helpBtn('考试日期', examHelp) + '</label>'
        + '<input class="kp-input" type="date" id="st-exam" value="' + esc(s.examDate || '') + '" data-scope="start" data-field="examDate" /></div>'
        + '<div class="advanced-item"><span class="kp-label">周几不做</span>' + dayPillsHtml(s.skipWeekdays, 'start', '开始卡周几不做') + '</div>'
        + '<div class="advanced-item advanced-item-full"><span class="kp-label">复习单元（默认全部单元）' + helpBtn('复习单元', '默认全部单元，错题和题库会自动补题；生产环境按 年级学期 + 学科 从课程 MCP study-outline 拉取。') + '</span><div class="d-form-stack" style="gap:10px">'
        + renderUnitBoxesStart(s) + '</div></div>'
        + '<div class="advanced-item"><label class="kp-label" for="st-textbook">教材</label>' + textbookSelectHtml('st-textbook', s.textbook, 'start', 'textbook', s.subjects[0], s.gradeTerm) + '</div>'
        + '<div class="advanced-item"><span class="kp-label">使用材料（可选）</span><div class="d-form-stack" style="gap:6px">' + matHtml
        + '<div><button type="button" class="kp-btn kp-btn-sm" data-action="open-upload">' + icon('upload', 14) + ' 上传教辅材料</button></div></div></div>'
        + '</div>';
    }

    return '<section class="kp-card start-card" aria-labelledby="start-card-title">'
      + '<div class="start-head"><span class="start-icon">' + icon('review', 20) + '</span>'
      + '<div><h2 id="start-card-title">' + title + '</h2><p>' + subLine + '</p></div></div>'

      + '<fieldset class="kp-fieldset"><legend>复习类型</legend><div class="kind-grid">' + kindHtml + '</div></fieldset>'

      + '<fieldset class="kp-fieldset" id="start-subject-fieldset"><legend>复习科目（至少选 1 科）' + helpBtn('复习科目', '错题和题库会自动补题，材料不是必须的。') + '</legend>'
      + '<div class="subject-pills">' + subjHtml + '</div></fieldset>'

      + '<div class="start-summary-rows">'
      + '<div class="summary-line"><div class="summary-line-main"><span class="summary-line-label">时间范围</span><span><span class="summary-value" data-bind="start-range">' + esc(fmtRange(s.startDate, s.endDate)) + '</span><span class="kp-sub"> · 共 <span data-bind="start-days">' + days + '</span> 天</span></span></div>'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="toggle-start-dates" aria-expanded="' + s.dateEditOpen + '" aria-controls="start-date-editor">' + (s.dateEditOpen ? '收起日期' : '改日期') + '</button></div>'
      + '<div id="start-date-editor" class="inline-date-editor"' + (s.dateEditOpen ? '' : ' hidden') + '>'
      + '<div class="field-col"><label class="kp-label" for="st-start">开始日期</label><input class="kp-input" type="date" id="st-start" value="' + esc(s.startDate) + '" data-scope="start" data-field="startDate" /></div>'
      + '<div class="field-col"><label class="kp-label" for="st-end">结束日期</label><input class="kp-input" type="date" id="st-end" value="' + esc(s.endDate) + '" data-scope="start" data-field="endDate" /></div>'
      + '</div>'

      + '<div class="summary-line"><div class="summary-line-main"><span class="summary-line-label">每天节奏</span>'
      + '<span style="display:inline-flex;align-items:center;gap:12px;flex-wrap:wrap">'
      + stepperHtml({ field: 'dailyTasks', value: s.dailyTasks, min: 1, max: 6, step: 1, unit: '题', scope: 'start', label: '每天题量' })
      + stepperHtml({ field: 'dailyMinutes', value: s.dailyMinutes, min: 5, max: 30, step: 5, unit: '分钟', scope: 'start', label: '每天时长' })
      + '</span></div></div>'
      + '</div>'

      + '<button type="button" class="more-toggle" data-action="toggle-start-advanced" aria-expanded="' + s.advancedOpen + '" aria-controls="start-advanced">'
      + '<span class="more-toggle-left"><span class="chev">' + icon('chevron-right', 16) + '</span><span>更多选项</span></span>'
      + '<span class="more-preview" data-bind="start-more-preview">' + esc(startMorePreview(s)) + '</span></button>'
      + '<div id="start-advanced"' + (s.advancedOpen ? '' : ' hidden') + '>' + advancedInner + '</div>'

      + '<div class="kp-note kp-note-red" id="start-error" role="alert"' + (s.error ? '' : ' hidden') + '><span>' + esc(s.error || '') + '</span></div>'
      + '<div class="start-actions">' + actionsHtml + '</div>'
      + (s.loading ? '<div class="skeleton-wrap" aria-hidden="true"><div class="skeleton-bar"></div><div class="skeleton-bar"></div><div class="skeleton-bar"></div></div>' : '')
      + '</section>';
  }

  /* ==================== 今天页内容 ==================== */
  function tomorrowPreviewText() {
    var tmr = addDays(TODAY_ISO, 1);
    var w = weekdayIdx(tmr);
    if (state.cycle.skipWeekdays.indexOf(w) !== -1) return '明天' + WEEK_LABELS[w] + '休息，不用做题';
    return '明天预计 ' + state.cycle.dailyTasks + ' 个任务 · 约 ' + state.cycle.dailyMinutes + ' 分钟';
  }

  function renderDoneCard() {
    var tomorrow = tomorrowPreviewText();
    return '<section class="kp-card result-card" aria-label="今日完成小结">'
      + '<div class="result-hero"><span class="result-icon">' + icon('check', 22) + '</span>'
      + '<div><h2>今天收工！</h2><p>今天 3 个任务都完成了，明天见。</p></div></div>'
      + '<dl class="result-stats">'
      + '<div><dt>完成任务</dt><dd>3 个</dd></div>'
      + '<div><dt>做题情况</dt><dd>做对 2 题 · 1 题已订正</dd></div>'
      + '<div><dt>下次复测</dt><dd>5 天后</dd></div>'
      + '</dl>'
      + '<div class="kp-label" style="color:var(--kp-ink)">今天的小进步</div>'
      + '<ul class="progress-plain-list">'
      + '<li>「分数的简单应用」已经能独立做对</li>'
      + '<li>「周长与面积」弄清了靠墙只围三条边</li>'
      + '</ul>'
      + '<div class="tomorrow-box"><div class="tomorrow-box-title">明天预告</div><div class="tomorrow-box-body">' + esc(tomorrow) + '</div></div>'
      + '<div class="result-actions">'
      + '<button type="button" class="kp-btn kp-btn-soft" data-action="go-plans">看整份安排</button>'
      + '<button type="button" class="kp-btn" data-action="bonus-session">做一组加餐</button>'
      + '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="fake-notebook">去错题集看看</button>'
      + '</div>'
      + (state.demoKey === 'done' ? '<div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--kp-border)"><button type="button" class="kp-linkbtn" style="font-size:12px" data-action="preview-rest">预览「今天休息」变体</button></div>' : '')
      + '</section>';
  }

  function renderRestCard() {
    return '<section class="kp-card result-card" aria-label="今天休息">'
      + '<div class="result-hero"><span class="result-icon is-rest">' + icon('calendar', 21) + '</span>'
      + '<div><h2>今天休息</h2><p>今天不用做题，好好放松，明天再继续。</p></div></div>'
      + '<div class="tomorrow-box"><div class="tomorrow-box-title">明日预告</div><div class="tomorrow-box-body">明天预计：每天 ' + state.cycle.dailyTasks + ' 题 · 约 ' + state.cycle.dailyMinutes + ' 分钟</div></div>'
      + '<div class="result-actions">'
      + '<button type="button" class="kp-btn kp-btn-primary" data-action="go-plans">看整份安排</button>'
      + '<button type="button" class="kp-btn" data-action="bonus-session">今天想练一组</button>'
      + (state.restPreview ? '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="back-from-rest-preview">回到今天收工</button>' : '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="fake-notebook">去错题集看看</button>')
      + '</div></section>';
  }

  function taskCardHtml(t) {
    var tierClass = t.tier === 'focus' ? ' is-focus' : (t.tier === 'bonus' ? ' is-bonus' : '');
    var badgeHtml = t.tier === 'focus'
      ? '<span class="kp-badge kp-badge-amber">今日主攻</span>'
      : (t.tier === 'bonus' ? '<span class="kp-badge kp-badge-grey">加餐</span>' : '<span class="kp-badge kp-badge-primary">必做</span>');
    var skipBtn = t.tier !== 'bonus'
      ? '<button type="button" class="task-skip-btn" data-action="skip-task" data-id="' + t.id + '">今天先跳过</button>' : '';

    return '<article class="task-card' + tierClass + '">'
      + '<span class="task-num">' + (t.tier === 'focus' ? '主' : (t.tier === 'bonus' ? '加' : '必')) + '</span>'
      + '<div class="task-body"><div class="task-meta">' + badgeHtml + '<span class="task-type-text">' + esc(t.subject) + ' · ' + esc(t.kind) + '</span></div>'
      + '<p class="task-title">' + esc(t.title) + '</p>'
      + '<p class="task-point">知识点：' + esc(t.point) + '</p>'
      + (state.isParent ? '<p class="task-reason">' + esc(t.reason) + '</p>' : '')
      + '</div>'
      + '<div class="task-side"><span class="task-time">约 ' + t.minutes + ' 分钟</span>'
      + '<div class="task-actions-inline">'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="open-task" data-id="' + t.id + '" aria-label="开始做：' + esc(t.title) + '">去做</button>'
      + '</div>' + skipBtn + '</div>'
      + '</article>';
  }

  function skippedRowHtml(t) {
    return '<div class="task-card-done"><div class="task-card-done-left">'
      + '<span class="task-type-text">今天先跳过</span><span class="task-done-title" style="color:#475569">' + esc(t.title) + '</span></div>'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="resume-task" data-id="' + t.id + '">回来做</button></div>';
  }

  function completedRowHtml(t) {
    return '<div class="task-card-done"><div class="task-card-done-left">'
      + '<span class="done-check">' + icon('check', 14) + '</span>'
      + '<span class="task-done-title">' + esc(t.title) + '</span>'
      + '<span class="kp-badge kp-badge-green">' + esc(t.result || '已做对') + '</span></div>'
      + '<span class="kp-sub">3 天后再见</span></div>';
  }

  function renderTodayContent() {
    var mode = state.todayMode;
    if (mode === 'first' || mode === 'legacy-progress') {
      return renderStartCard(mode);
    }
    if (mode === 'rest') {
      return renderRestCard();
    }
    if (mode === 'done') {
      return renderDoneCard();
    }

    // today / partial / fallback：根据任务状态自动判定是否已收工
    var mandatory = state.tasks.filter(function (t) { return t.tier !== 'bonus'; });
    var doneM = mandatory.filter(function (t) { return t.state === 'done'; });
    var pendingM = mandatory.filter(function (t) { return t.state === 'pending'; });
    var skippedM = mandatory.filter(function (t) { return t.state === 'skipped'; });
    var bonusTasks = state.tasks.filter(function (t) { return t.tier === 'bonus'; });
    var pendingBonus = bonusTasks.filter(function (t) { return t.state === 'pending'; });

    if (mandatory.length > 0 && doneM.length === mandatory.length) {
      return renderDoneCard();
    }

    var out = '';
    if (mode === 'fallback') {
      if (state.fallbackRetried) {
        out += '<div class="kp-note kp-note-green"><div class="kp-note-left">' + icon('check', 16) + '<span>AI 已结合材料排好今天的复习。</span></div></div>';
      } else {
        var retryBtn = state.isParent
          ? '<div class="kp-note-actions"><button type="button" class="kp-btn kp-btn-sm" data-action="retry-ai"' + (state.retryLoading ? ' disabled' : '') + '>'
            + (state.retryLoading ? '<span class="spinner" aria-hidden="true"></span>正在重试…' : icon('refresh', 13) + '重试 AI') + '</button></div>' : '';
        out += '<div class="kp-note kp-note-amber" role="status"><div class="kp-note-left">' + icon('info', 16) + '<span>AI 暂时没连上，先按基础规则排好了今天的任务，可以直接开始。</span></div>' + retryBtn + '</div>';
      }
    }

    var pendingMin = pendingM.reduce(function (acc, t) { return acc + t.minutes; }, 0);
    var totalMin = mandatory.reduce(function (acc, t) { return acc + t.minutes; }, 0);
    var overviewTitle;
    if (doneM.length > 0) {
      overviewTitle = '已完成 ' + doneM.length + ' 项，还剩 ' + pendingM.length + ' 项必做';
    } else {
      overviewTitle = '今天 ' + mandatory.length + ' 个任务 · 约 ' + totalMin + ' 分钟';
    }
    out += '<div class="today-overview"><h2>' + overviewTitle + '</h2>'
      + '<span class="kp-sub">' + (doneM.length > 0 ? '继续加油 · 必做还剩约 ' + pendingMin + ' 分钟' : '必做 ' + mandatory.length + ' 项，已完成 ' + doneM.length + ' 项') + '</span></div>';

    var listHtml = '';
    pendingM.forEach(function (t) { listHtml += taskCardHtml(t); });
    pendingBonus.forEach(function (t) { listHtml += taskCardHtml(t); });
    skippedM.forEach(function (t) { listHtml += skippedRowHtml(t); });
    doneM.forEach(function (t) { listHtml += completedRowHtml(t); });
    bonusTasks.filter(function (t) { return t.state !== 'pending'; }).forEach(function (t) { listHtml += completedRowHtml(t); });
    out += '<div class="task-list">' + listHtml + '</div>';

    var startBtnText = '开始今天的复习';
    if (pendingM.length > 0 && doneM.length > 0) {
      // 找到第一个 pending 必做在全部必做中的序号
      var idxInAll = 0;
      for (var i = 0; i < mandatory.length; i++) {
        if (mandatory[i].state === 'pending') { idxInAll = i + 1; break; }
      }
      startBtnText = '继续第 ' + idxInAll + ' 个任务';
    } else if (pendingM.length === 0) {
      startBtnText = '';
    }

    var bottomLeft = doneM.length > 0 ? '做完剩下的必做就收工，加餐随你' : '做完这 ' + mandatory.length + ' 个任务就收工';

    if (state.isParent) {
      out += '<details class="kp-details-plain"><summary><span>为什么这样排</span><span class="chev">' + icon('chevron-right', 16) + '</span></summary>'
        + '<div class="details-body"><ul>'
        + '<li>「分数的简单应用」前 3 天做错 1 次，放在最前面主攻，趁印象深先过关。</li>'
        + '<li>「周长与面积」已经 5 天没练，今天安排 1 次复测防止遗忘。</li>'
        + '<li>加餐不占用今天的必做题量，做完必做就可以收工。</li>'
        + '</ul></div></details>';
    }

    if (startBtnText) {
      out += '<div class="today-bottom-bar"><span class="today-bottom-note">' + icon('target', 15) + esc(bottomLeft) + '</span>'
        + '<button type="button" class="kp-btn kp-btn-primary kp-btn-lg" data-action="start-today-session">' + startBtnText + '</button></div>';
    }
    return out;
  }

  /* ==================== 计划与周期 ==================== */
  function renderTimelineCard() {
    var c = state.cycle;
    var startIso = c.startDate;
    var endIso = c.endDate;
    var hasMid = c.kind === 'midterm' && c.examDate && startIso < c.examDate && c.examDate < endIso;
    var totalMs = parseISO(endIso) - parseISO(startIso) || 1;
    function rawPct(iso) { return ((parseISO(iso) - parseISO(startIso)) / totalMs) * 100; }
    var todayPct = Math.min(98, Math.max(2, rawPct(TODAY_ISO)));
    var midPct = hasMid ? Math.min(86, Math.max(14, rawPct(c.examDate))) : null;
    var beforeMid = !hasMid || parseISO(TODAY_ISO) < parseISO(c.examDate);
    var stageBadge = hasMid ? (beforeMid ? '期中前' : '期中后') : '进行中';

    return '<section class="kp-card" aria-labelledby="cycle-card-title">'
      + '<div class="kp-card-head"><div class="kp-card-head-left"><h2 class="kp-card-title" id="cycle-card-title">复习周期</h2>'
      + '<span class="kp-badge kp-badge-blue">' + stageBadge + '</span></div>'
      + '</div>'
      + '<div class="timeline-wrap">'
      + '<div class="timeline-cursor-row"><span class="timeline-today-flag" style="left:' + todayPct.toFixed(1) + '%">今天 ' + esc(fmtMDShort(TODAY_ISO)) + '</span></div>'
      + '<div class="timeline-track-area"><div class="timeline-track"></div><div class="timeline-fill" style="width:' + todayPct.toFixed(1) + '%"></div>'
      + '<span class="timeline-dot is-past" style="left:0%"></span>'
      + (hasMid ? '<span class="timeline-dot' + (beforeMid ? '' : ' is-past') + '" style="left:' + midPct.toFixed(1) + '%"></span>' : '')
      + '<span class="timeline-dot" style="left:100%"></span></div>'
      + '<div class="timeline-labels">'
      + '<div class="timeline-node-label is-start"><span class="timeline-node-name">开始</span><span class="timeline-node-date">' + esc(fmtMDShort(startIso)) + '</span></div>'
      + (hasMid ? '<div class="timeline-node-label" style="left:' + midPct.toFixed(1) + '%"><span class="timeline-node-name">期中</span><span class="timeline-node-date">' + esc(fmtMDShort(c.examDate)) + '</span></div>' : '')
      + '<div class="timeline-node-label is-end"><span class="timeline-node-name">结束</span><span class="timeline-node-date">' + esc(fmtMDShort(endIso)) + '</span></div>'
      + '</div>'
      + (hasMid
        ? '<div class="timeline-stages"><span>' + (beforeMid ? '<strong>期中前（现在）</strong>' : '期中前') + '</span><span>' + (!beforeMid ? '<strong>期中后（现在）</strong>' : '期中后') + '</span></div>'
        : '<div class="timeline-stages"><span>整个复习周期</span><span></span></div>')
      + '</div>'
      + '<p class="kp-sub" style="margin:0">复习周期：' + esc(fmtRange(c.startDate, c.endDate)) + ' · <span style="white-space:nowrap">每天 ' + c.dailyTasks + ' 题 / ' + c.dailyMinutes + ' 分钟</span> · <span style="white-space:nowrap">' + esc(restText(c.skipWeekdays)) + '</span></p>'
      + '</section>';
  }

  function planCardHtml(p) {
    var pct = p.totalItems > 0 ? Math.round((p.doneItems / p.totalItems) * 100) : 0;
    var statusBadge = p.status === 'paused'
      ? '<span class="kp-badge kp-badge-amber">已暂停</span>'
      : '<span class="kp-badge kp-badge-primary">进行中</span>';
    var specialBadge = p.isSpecial ? '<span class="kp-badge kp-badge-grey">专项</span>' : '';

    var mandatoryTotal = state.tasks.filter(function (t) { return t.tier !== 'bonus'; }).length || 3;
    var doneToday = state.tasks.filter(function (t) { return t.tier !== 'bonus' && t.state === 'done'; }).length;

    var progressText = state.isParent
      ? '已完成 ' + p.doneItems + ' / ' + p.totalItems + ' 项 · ' + pct + '% · 已掌握 ' + p.mastered + '/' + p.totalPoints + ' 个知识点'
      : '已完成 ' + p.doneItems + ' 项 · 会复习 ' + p.totalPoints + ' 个知识点';

    return '<article class="kp-card plan-card' + (state.highlightPlanId === p.id ? ' is-highlight' : '') + '" id="plan-card-' + esc(p.id) + '">'
      + '<div class="plan-card-top"><div class="plan-card-title-wrap"><h3 class="plan-card-title">' + esc(p.title) + '</h3>' + statusBadge + specialBadge + '</div>'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="open-plan" data-id="' + esc(p.id) + '">查看详情' + icon('arrow-right', 14) + '</button></div>'
      + '<div class="plan-card-meta"><span class="num">' + esc(fmtRange(p.startDate, p.endDate)) + '</span>' + sepHtml() + '<span style="white-space:nowrap">每天 ' + p.dailyTasks + ' 题 / ' + p.dailyMinutes + ' 分钟</span>' + sepHtml() + '<span>今天 ' + (p.isSpecial ? '0' : doneToday) + '/' + (p.isSpecial ? p.dailyTasks : mandatoryTotal) + '</span></div>'
      + '<div class="progress-row"><div class="progress-bar" aria-hidden="true"><div class="progress-bar-fill" style="width:' + pct + '%"></div></div>'
      + '<span class="progress-text">' + esc(progressText) + '</span></div>'
      + '<dl class="plan-dl">'
      + '<div><dt>每天做什么</dt><dd><span style="white-space:nowrap">每天 ' + p.dailyTasks + ' 题 · ' + p.dailyMinutes + ' 分钟</span> · <span style="white-space:nowrap">' + esc(restText(p.skipWeekdays)) + '</span></dd></div>'
      + '<div><dt>会复习哪些知识点</dt><dd>分数的简单应用、分数乘法、周长与面积等 ' + p.totalPoints + ' 个</dd></div>'
      + '</dl></article>';
  }

  function renderPlansHome() {
    var activePlans = state.plans.filter(function (p) { return p.status === 'active' || p.status === 'paused'; });
    var planListHtml = activePlans.map(planCardHtml).join('');

    var archiveHtml = '';
    if (state.archiveOpen) {
      archiveHtml = '<div class="archive-list">'
        + state.archivedPlans.map(function (a) {
          return '<button type="button" class="archive-card" data-action="click-archived">'
            + '<span><span class="archive-card-title">' + esc(a.title) + '</span><span class="kp-sub" style="display:block;margin-top:2px">' + esc(a.range) + '</span></span>'
            + '<span style="display:inline-flex;align-items:center;gap:8px"><span class="kp-badge kp-badge-grey">已归档</span><span class="kp-sub">' + esc(a.note) + '</span></span></button>';
        }).join('') + '</div>';
    }

    return renderTimelineCard()
      + '<div class="section-title-row"><h2>当前安排</h2><span class="kp-sub">共 ' + activePlans.length + ' 份进行中的安排</span></div>'
      + '<div class="plan-list">' + planListHtml + '</div>'
      + '<div class="plans-secondary">'
      + '<button type="button" class="kp-btn" data-action="open-plan-add"' + (SUBJECTS.filter(function (s) { return state.cycle.subjects.indexOf(s) === -1; }).length ? '' : ' disabled') + '>' + icon('plus', 15) + '新增学科安排</button>'
      + '<button type="button" class="kp-btn" data-action="open-plan-new">' + icon('plus', 15) + '新建专项安排</button>'
      + '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="toggle-archive" aria-expanded="' + state.archiveOpen + '" aria-controls="archive-list-wrap">'
      + '<span>已结束 / 已归档（' + state.archivedPlans.length + '）</span>' + icon(state.archiveOpen ? 'chevron-down' : 'chevron-right', 14) + '</button>'
      + '</div>'
      + '<div id="archive-list-wrap">' + archiveHtml + '</div>';
  }

  function buildCalendarHtml(plan) {
    var y = state.calYear, m = state.calMonth;
    var first = new Date(y, m - 1, 1);
    var startOffset = (first.getDay() + 6) % 7; // 周一为 0
    var gridStart = new Date(y, m - 1, 1 - startOffset);
    var html = '<div class="cal-grid">'
      + WEEK_SHORT.map(function (w) { return '<div class="cal-week">' + w + '</div>'; }).join('');

    for (var i = 0; i < 42; i++) {
      var d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      var iso = toISO(d);
      var isOtherMonth = d.getMonth() !== (m - 1);
      var isToday = iso === TODAY_ISO;
      var isSel = iso === state.detailDate;
      var wd = d.getDay(); // 接口约定：0=周日 ... 6=周六
      var isRest = plan.skipWeekdays.indexOf(wd) !== -1;
      var inRange = iso >= plan.startDate && iso <= plan.endDate;
      var isPast = iso < TODAY_ISO;
      var cls = 'cal-day' + (isOtherMonth ? ' is-other' : '') + (isToday ? ' is-today' : '') + (isSel ? ' is-selected' : '');
      var sub = '';
      if (isToday) sub = '<span class="cal-day-sub">今天</span>';
      else if (isRest && inRange) sub = '<span class="cal-day-sub">休</span>';
      else if (isPast && inRange) sub = '<span class="cal-day-dot" aria-label="已完成"></span>';
      else if (inRange) sub = '<span class="cal-day-sub">' + plan.dailyTasks + '题</span>';
      else sub = '<span style="height:5px"></span>';

      html += '<button type="button" class="' + cls + '" data-action="select-cal-day" data-date="' + iso + '" aria-label="' + (d.getMonth() + 1) + '月' + d.getDate() + '日' + (isToday ? '（今天）' : '') + '" aria-pressed="' + isSel + '">'
        + '<span>' + d.getDate() + '</span>' + sub + '</button>';
    }
    html += '</div>';
    return html;
  }

  function dayTasksForDate(plan, iso) {
    var wd = weekdayIdx(iso);
    var m = parseISO(iso).getMonth() + 1, d = parseISO(iso).getDate();
    var out = { title: m + '月' + d + '日 的任务', items: [], rest: false };
    if (plan.skipWeekdays.indexOf(wd) !== -1 || iso < plan.startDate || iso > plan.endDate) {
      out.rest = true;
      return out;
    }
    var isPast = iso < TODAY_ISO, isToday = iso === TODAY_ISO;
    var templates = [
      { kind: '错题回炉', title: '分数的简单应用错题 1 道', point: '分数的简单应用' },
      { kind: '练习', title: '分数乘法同步练习 1 页', point: '分数乘法' },
      { kind: '复测', title: '周长与面积小题复测', point: '周长与面积' },
      { kind: '练习', title: '小数乘除法基础练习', point: '小数乘除法' },
      { kind: '练习', title: '时分秒与时间换算题', point: '时分秒与时间' },
      { kind: '复测', title: '两位数乘两位数口算', point: '两位数乘两位数' }
    ];
    for (var i = 0; i < Math.min(plan.dailyTasks, 6); i++) {
      var done = isPast || (isToday && (i < (state.todayMode === 'partial' ? 2 : 0)));
      var tpl = templates[i % templates.length];
      out.items.push({
        kind: tpl.kind, title: tpl.title, point: tpl.point,
        done: done, label: done ? '已完成' : (isToday ? '待做' : '计划')
      });
    }
    return out;
  }

  function renderPlanDetail() {
    var plan = state.plans.find(function (p) { return p.id === state.selectedPlanId; }) || state.plans[0];
    if (!plan) return renderPlansHome();
    var cycBar = renderCycleBar();

    var statusBadge = plan.status === 'paused'
      ? '<span class="kp-badge kp-badge-amber">已暂停</span>'
      : '<span class="kp-badge kp-badge-primary">进行中</span>';
    var specialBadge = plan.isSpecial ? '<span class="kp-badge kp-badge-grey">专项</span>' : '';

    var out = '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="back-to-plans">' + icon('arrow-left', 15) + '返回计划与周期</button>'
      + '<div class="detail-head"><div class="detail-title-row"><h2>' + esc(plan.title) + '</h2>' + statusBadge + specialBadge + '</div>'
      + '<p class="detail-sub">' + esc(plan.subject) + ' · ' + esc(fmtRange(plan.startDate, plan.endDate)) + ' · 每天 ' + plan.dailyTasks + ' 题 / ' + plan.dailyMinutes + ' 分钟</p></div>'
      + cycBar;

    if (plan.status === 'paused') {
      out += '<div class="kp-note kp-note-amber"><div class="kp-note-left">' + icon('pause', 15) + '<span>已暂停 · 暂停期间不会自动排进新任务，已有记录保留。</span></div>'
        + (state.isParent ? '<div class="kp-note-actions"><button type="button" class="kp-btn kp-btn-sm" data-action="toggle-pause-plan">恢复安排</button></div>' : '') + '</div>';
    }

    if (state.isParent) {
      var moreMenu = '';
      if (state.moreMenuOpen) {
        moreMenu = '<div class="kp-menu" role="menu" aria-label="更多安排操作">'
          + '<button type="button" role="menuitem" data-action="toggle-pause-plan">' + icon('pause', 14) + (plan.status === 'paused' ? '恢复安排' : '暂停安排') + '</button>'
          + '<button type="button" role="menuitem" data-action="toggle-report">计划报告</button>'
          + '<button type="button" role="menuitem" data-action="ask-inline" data-kind="archive">归档</button>'
          + '<button type="button" role="menuitem" class="is-danger" data-action="ask-inline" data-kind="delete">' + icon('trash', 14) + '删除</button>'
          + '</div>';
      }
      out += '<div class="detail-actions">'
        + '<button type="button" class="kp-btn kp-btn-primary" data-action="edit-plan-arrange">修改安排</button>'
        + '<div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap"><button type="button" class="kp-btn" data-action="ask-inline" data-kind="replan"' + (plan.replanRemaining <= 0 ? ' disabled' : '') + '>从明天起重排</button>'
        + '<span class="replan-left-text">' + (plan.replanRemaining > 0 ? '还可重排 ' + plan.replanRemaining + ' 次' : '今天已用完重排次数') + '</span></div>'
        + '<div class="kp-dropdown"><button type="button" class="kp-btn" data-action="toggle-more-menu" aria-haspopup="menu" aria-expanded="' + state.moreMenuOpen + '">更多' + icon('chevron-down', 14) + '</button>' + moreMenu + '</div>'
        + '</div>';
    }

    // 页内内联确认条（不弹二层 modal）
    if (state.inlineConfirm === 'replan') {
      out += '<div class="inline-confirm-bar"><span>只重排明天起的任务，今天不变。确认重排？</span>'
        + '<div class="discard-bar-btns"><button type="button" class="kp-btn kp-btn-sm kp-btn-primary" data-action="confirm-inline" data-kind="replan">确认重排</button>'
        + '<button type="button" class="kp-btn kp-btn-sm" data-action="cancel-inline">取消</button></div></div>';
    } else if (state.inlineConfirm === 'archive') {
      out += '<div class="inline-confirm-bar is-warn"><span>归档后不再自动排新题，历史记录保留。确认归档？</span>'
        + '<div class="discard-bar-btns"><button type="button" class="kp-btn kp-btn-sm kp-btn-primary" data-action="confirm-inline" data-kind="archive">确认归档</button>'
        + '<button type="button" class="kp-btn kp-btn-sm" data-action="cancel-inline">取消</button></div></div>';
    } else if (state.inlineConfirm === 'delete') {
      out += '<div class="inline-confirm-bar is-warn"><span>删除后这张安排不再显示，已完成记录保留。确认删除？</span>'
        + '<div class="discard-bar-btns"><button type="button" class="kp-btn kp-btn-sm" style="color:var(--kp-red-ink);border-color:#FDA4AF" data-action="confirm-inline" data-kind="delete">确认删除</button>'
        + '<button type="button" class="kp-btn kp-btn-sm" data-action="cancel-inline">取消</button></div></div>';
    }

    if (plan.replanRemaining <= 0) {
      out += '<div class="kp-note kp-note-amber"><div class="kp-note-left">' + icon('info', 15) + '<span>今天已经重排 3 次了，明天会自动按新节奏来。</span></div></div>';
    }

    if (state.reportOpen) {
      out += '<section class="kp-card" aria-label="计划报告"><div class="kp-card-head"><h2 class="kp-card-title">计划报告</h2>'
        + '<button type="button" class="kp-btn kp-btn-sm" data-action="toggle-report">收起报告</button></div>'
        + '<dl class="result-stats" style="margin-top:0"><div><dt>累计完成</dt><dd>' + plan.doneItems + ' / ' + plan.totalItems + ' 项</dd></div>'
        + '<div><dt>知识点进度</dt><dd>已掌握 ' + plan.mastered + ' / ' + plan.totalPoints + '</dd></div>'
        + '<div><dt>坚持情况</dt><dd>近 7 天完成 5 天</dd></div></dl>'
        + '<p class="kp-sub" style="margin:0">建议接下来重点巩固：分数的简单应用、周长与面积。</p></section>';
    }

    var dayData = dayTasksForDate(plan, state.detailDate);
    var dayListHtml = dayData.rest
      ? '<p class="kp-sub" style="margin:0">这天是休息日或不在周期内，不排任务。</p>'
      : '<div class="day-task-list">' + dayData.items.map(function (it) {
        return '<div class="day-task-row"><div><div class="day-task-name">' + esc(it.title) + '</div><div class="day-task-sub">' + esc(it.kind) + ' · ' + esc(it.point) + '</div></div>'
          + '<span class="kp-badge ' + (it.done ? 'kp-badge-green' : 'kp-badge-grey') + '">' + it.label + '</span></div>';
      }).join('') + '</div>';

    out += '<div class="detail-grid">'
      + '<section class="kp-card"><div class="cal-head"><h2 class="kp-card-title">每天做什么</h2>'
      + '<div class="cal-month"><button type="button" class="kp-icon-btn" style="width:30px;height:30px" data-action="cal-prev" aria-label="上个月">' + icon('arrow-left', 14) + '</button>'
      + '<span>' + state.calYear + '年' + state.calMonth + '月</span>'
      + '<button type="button" class="kp-icon-btn" style="width:30px;height:30px" data-action="cal-next" aria-label="下个月">' + icon('arrow-right', 14) + '</button></div></div>'
      + buildCalendarHtml(plan)
      + '<div class="cal-legend"><span class="legend-item"><span class="legend-dot" style="background:var(--kp-green)"></span>已完成</span>'
      + '<span class="legend-item"><span class="legend-dot" style="background:var(--kp-primary)"></span>今天</span>'
      + '<span class="legend-item"><span class="legend-dot" style="background:var(--kp-border-strong)"></span>休息日</span></div>'
      + '<div class="day-task-block"><h3>' + esc(dayData.title) + '</h3>' + dayListHtml + '</div>'
      + '</section>'

      + '<div style="display:flex;flex-direction:column;gap:16px"><section class="kp-card">'
      + '<div class="right-section" style="margin-top:0;padding-top:0"><h3>会复习哪些知识点</h3><div class="kp-list-rows">'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">分数的简单应用</div>' + (state.isParent ? '<div class="kp-list-row-sub">最近 3 次做对 2 次 · 下次复测 11月2日</div>' : '') + '</div><span class="kp-badge kp-badge-blue">巩固中</span></div>'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">分数的简单计算</div>' + (state.isParent ? '<div class="kp-list-row-sub">连续 3 次做对 · 5 天后复习</div>' : '') + '</div><span class="kp-badge kp-badge-green">已掌握</span></div>'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">分数乘法</div>' + (state.isParent ? '<div class="kp-list-row-sub">本周新学 · 已练 4 题</div>' : '') + '</div><span class="kp-badge kp-badge-blue">巩固中</span></div>'
      + '<div class="kp-list-row"><div><div class="kp-list-row-title">周长与面积</div>' + (state.isParent ? '<div class="kp-list-row-sub">已排进下周三复测</div>' : '') + '</div><span class="kp-badge kp-badge-grey">未开始</span></div>'
      + '</div></div>'

      + '<div class="right-section"><h3>用了哪些材料</h3>'
      + '<div class="kp-list-rows">'
      + state.materials.slice(0, 2).map(function (m) {
        return '<div class="kp-list-row"><div><div class="kp-list-row-title">' + esc(m.title) + '</div><div class="kp-list-row-sub">' + esc(m.category) + '</div></div><span class="kp-sub">' + (m.status === 'ready' ? m.questionCount + ' 题' : '解析中…') + '</span></div>';
      }).join('')
      + '</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">'
      + (state.isParent ? '<button type="button" class="kp-btn kp-btn-sm" data-action="sync-materials">' + icon('refresh', 13) + '同步材料</button>' : '')
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="open-upload">' + icon('upload', 13) + '上传教辅材料</button>'
      + '</div></div>'

      + (state.isParent ? '<div class="right-section"><details class="kp-details-plain" style="border:0;padding:0;background:transparent"><summary><span>为什么这样排</span><span class="chev">' + icon('chevron-right', 15) + '</span></summary>'
        + '<div class="details-body"><ul><li>先攻错题集里反复错的「分数的简单应用」，再练新单元「分数乘法」。</li><li>每周根据做对情况调整复测间隔，做对得稳的题隔久一点再见面。</li></ul></div></details></div>' : '')
      + '</section></div></div>';

    return out;
  }

  /* ==================== 材料库 ==================== */
  function matchMaterialFilter(m, filter) {
    if (filter === '全部') return true;
    if (filter === '讲义试卷') return m.category === '讲义' || m.category === '试卷' || m.category === '讲义试卷';
    return m.category === filter;
  }

  function renderMaterials() {
    if (state.materialDetailId) {
      var m = state.materials.find(function (x) { return x.id === state.materialDetailId; });
      if (m) {
        var statusBadge = m.status === 'ready'
          ? '<span class="kp-badge kp-badge-green">已解析</span>'
          : '<span class="kp-badge kp-badge-amber">解析中</span>';
        return '<button type="button" class="kp-linkbtn kp-linkbtn-dark" data-action="back-to-materials">' + icon('arrow-left', 15) + '返回材料库</button>'
          + '<section class="kp-card"><div class="detail-head" style="margin-bottom:16px"><div class="detail-title-row"><h2>' + esc(m.title) + '</h2>' + statusBadge + '</div>'
          + '<p class="detail-sub">' + esc(m.category) + ' · ' + esc(m.subject) + (m.status === 'ready' ? ' · ' + m.questionCount + ' 道题' : ' · 正在识别中') + '</p></div>'

          + '<div class="right-section" style="margin-top:0;padding-top:14px"><h3>识别文本摘要</h3>'
          + (m.status === 'ready' ? '<p style="margin:0;font-size:13.5px;color:var(--kp-ink);line-height:1.75">' + esc(m.summary) + '</p>' : '<p class="kp-sub" style="margin:0">正在提取题目文字与知识点…</p>') + '</div>'

          + '<div class="right-section"><h3>提取题目</h3>'
          + (m.status === 'ready'
            ? '<ol style="margin:0;padding-left:20px;font-size:13.5px;line-height:2;color:var(--kp-ink)">' + m.questions.slice(0, 3).map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ol>'
            : '<p class="kp-sub" style="margin:0">解析完成后这里会列出提取到的题目。</p>') + '</div>'

          + '<div class="right-section"><h3>知识点</h3><div class="chip-wrap">'
          + m.points.map(function (p) { return '<span class="chip-static">' + esc(p) + '</span>'; }).join('') + '</div></div>'

          + (state.isParent
            ? '<div class="right-section"><h3>参考答案与解析</h3>'
              + (m.status === 'ready' ? '<div class="answer-block">' + m.answers.map(function (a, i) { return '<div>第 ' + (i + 1) + ' 题：' + esc(a) + '</div>'; }).join('') + '</div>' : '<p class="kp-sub">解析完成后显示答案。</p>')
              + '<div style="margin-top:12px"><button type="button" class="kp-btn kp-btn-sm" data-action="reparse-material" data-id="' + m.id + '"' + (m.status !== 'ready' ? ' disabled' : '') + '>' + icon('refresh', 13) + '重新解析</button></div></div>'
            : '') + '</section>';
      }
      state.materialDetailId = null;
    }

    var filters = ['全部', '教辅材料', '讲义试卷', '笔记'];
    var pills = filters.map(function (f) {
      var on = state.materialFilter === f;
      return '<button type="button" class="filter-pill" data-action="material-filter" data-filter="' + f + '" aria-pressed="' + on + '">' + f + '</button>';
    }).join('');

    var filtered = state.materials.filter(function (m) { return matchMaterialFilter(m, state.materialFilter); });
    var cards = filtered.map(function (m) {
      var badge = m.status === 'ready'
        ? '<span class="kp-badge kp-badge-green">已解析</span>'
        : '<span class="kp-badge kp-badge-amber"><span class="spinner" aria-hidden="true" style="width:10px;height:10px;border-width:1.5px"></span>解析中</span>';
      return '<article class="material-card">'
        + '<div class="material-card-top"><h3>' + esc(m.title) + '</h3>' + badge + '</div>'
        + '<div class="task-type-text">' + esc(m.category) + ' · ' + esc(m.subject) + '</div>'
        + '<p class="material-points">知识点：' + m.points.slice(0, 3).map(esc).join('、') + '</p>'
        + '<div class="material-foot"><span>' + (m.status === 'ready' ? m.questionCount + ' 道题' : '正在解析题目…') + '</span>'
        + '<button type="button" class="kp-btn kp-btn-sm" data-action="open-material" data-id="' + m.id + '">查看识别内容</button></div>'
        + '</article>';
    }).join('');

    return '<div class="materials-toolbar"><div class="filter-pills" role="group" aria-label="材料类别筛选">' + pills + '</div>'
      + '<button type="button" class="kp-btn kp-btn-primary" data-action="open-upload">' + icon('upload', 15) + '上传教辅材料</button></div>'
      + (filtered.length
        ? '<div class="materials-grid">' + cards + '</div>'
        : '<div class="kp-card" style="text-align:center;color:#475569">这一类还没有材料，点右上角「上传教辅材料」试试。</div>');
  }

  /* ==================== 做题会话 ==================== */
  function renderSession() {
    var s = state.session;
    var q = QUESTION_BANK[s.idx % QUESTION_BANK.length];
    var isLast = s.idx >= 2;

    var segs = [0, 1, 2].map(function (i) {
      var cls = i < s.idx ? 'is-done' : (i === s.idx ? 'is-current' : '');
      return '<span class="session-seg ' + cls + '"></span>';
    }).join('');

    var out = '<div class="session-top">'
      + '<button type="button" class="kp-btn kp-btn-ghost" data-action="exit-session">' + icon('arrow-left', 15) + '回到今天</button>'
      + '<div class="session-progress-wrap"><div class="session-segments" aria-hidden="true">' + segs + '</div><span class="session-count">第 ' + (s.idx + 1) + ' / 3 题</span></div>'
      + '<span class="kp-badge session-kind-badge ' + (s.warmup ? 'kp-badge-primary' : 'kp-badge-grey') + '">' + (s.warmup ? '错题热身' : '错题回炉') + '</span>'
      + '</div>';

    if (s.warmup) {
      out += '<div class="kp-note kp-note-blue"><div class="kp-note-left">' + icon('info', 15) + '<span>先做 3 道错题热身，做完回今天页请家长生成正式安排。</span></div></div>';
    }

    out += '<section class="kp-card session-card" aria-label="题目卡">'
      + '<div class="session-eyebrow"><span>数学 · ' + esc(q.point) + '</span><span style="font-weight:400">来自错题集</span></div>'
      + '<h2 class="session-q-title">' + esc(q.q) + '</h2>'
      + '<label class="kp-label" for="answer-input">写下你的答案</label>'
      + '<textarea id="answer-input" class="kp-input" rows="3" autocomplete="off" placeholder="写下你的答案，或让爸爸妈妈帮你看看"' + (s.status !== 'idle' || s.checking ? ' readonly' : '') + '>' + esc(s.answer) + '</textarea>';

    if (s.status === 'idle') {
      out += '<div class="session-actions">'
        + '<button type="button" class="kp-btn" data-action="session-skip"' + (s.checking ? ' disabled' : '') + '>跳过，等下回来</button>'
        + '<button type="button" class="kp-btn kp-btn-primary kp-btn-lg" data-action="submit-answer"' + (s.checking ? ' disabled aria-busy="true"' : '') + '>'
        + (s.checking ? '<span class="spinner" aria-hidden="true"></span>正在检查…' : '提交答案') + '</button></div>'
        + (s.checking ? '<p class="kp-sub" style="margin:10px 0 0;text-align:right">正在核对答案…</p>' : '')
        + '<div class="session-quick"><span>演示快捷判定：</span>'
        + '<button type="button" class="quick-btn" data-action="quick-judge" data-res="correct"' + (s.checking ? ' disabled' : '') + '>答对</button>'
        + '<button type="button" class="quick-btn" data-action="quick-judge" data-res="wrong"' + (s.checking ? ' disabled' : '') + '>答错</button>'
        + '<button type="button" class="quick-btn" data-action="quick-judge" data-res="partial"' + (s.checking ? ' disabled' : '') + '>差一点</button>'
        + '</div>';
    } else {
      var fbClass, badge, title, desc, extra = '';
      if (s.status === 'correct') {
        fbClass = 'feedback-correct';
        badge = '<span class="kp-badge kp-badge-green">答对了</span>';
        title = '答对啦！';
        desc = '思路很清楚，下次见面：5 天后。';
      } else if (s.status === 'partial') {
        fbClass = 'feedback-partial';
        badge = '<span class="kp-badge kp-badge-amber">差一点</span>';
        title = '差一点就对了';
        desc = '前面的思路对，最后一步再细心一点。明天再见一次巩固一下。';
        extra = '<details><summary>看参考答案和思路</summary><p>' + esc(q.answerText) + '</p></details>';
      } else {
        fbClass = 'feedback-wrong';
        badge = '<span class="kp-badge kp-badge-red">待巩固</span>';
        title = '差一点点';
        desc = '没关系，这道题已收进错题集，明天再见面练一次。';
        extra = '<details><summary>看参考答案和思路</summary><p>' + esc(q.answerText) + '</p></details>';
      }

      out += '<div class="feedback-box ' + fbClass + '" role="status" aria-live="polite" id="session-feedback">'
        + '<div class="feedback-head"><p class="feedback-title">' + title + '</p>' + badge + '</div>'
        + '<p class="feedback-text">' + desc + '</p>' + extra
        + '<div class="feedback-actions">'
        + '<button type="button" class="kp-btn kp-btn-primary js-next-q" data-action="next-question">' + (isLast ? '看看今天的成果' : '下一题') + '</button>'
        + (s.status !== 'correct' ? '<button type="button" class="kp-btn feedback-ai-btn" data-action="ai-explain">' + icon('sparkles', 14) + '让 AI 讲讲</button>' : '')
        + '</div></div>';
    }

    return out + '</section>';
  }

  /* ==================== 主渲染入口 ==================== */
  function renderMain() {
    renderTopbar();
    var main = document.getElementById('main');
    main.classList.toggle('is-session', state.session.active);

    if (state.session.active) {
      main.innerHTML = renderModuleHead(true) + renderSession();
    } else {
      var cycleBar = renderCycleBar();
      var bodyHtml = '';
      if (state.tab === 'today') bodyHtml = renderTodayContent();
      else if (state.tab === 'plans') bodyHtml = state.detailOpen ? renderPlanDetail() : renderPlansHome();
      else bodyHtml = renderMaterials();

      // 详情页自身已渲染周期条，避免重复
      if (state.tab === 'plans' && state.detailOpen) {
        main.innerHTML = renderModuleHead(false) + '<div role="tabpanel" id="panel-' + state.tab + '" aria-labelledby="tab-' + state.tab + '" style="display:flex;flex-direction:column;gap:14px">' + bodyHtml + '</div>';
      } else {
        main.innerHTML = renderModuleHead(false) + cycleBar + '<div role="tabpanel" id="panel-' + state.tab + '" aria-labelledby="tab-' + state.tab + '" style="display:flex;flex-direction:column;gap:14px">' + bodyHtml + '</div>';
      }
    }

    renderDemoPanel();
  }

  /* ==================== 演示控制面板 ==================== */
  var DEMO_META = [
    { key: 'first', label: '首次空白·1屏生成', group: '今天与入门' },
    { key: 'legacy-progress', label: '老数据·有周期无计划', group: '今天与入门' },
    { key: 'today', label: '今日有任务（默认）', group: '今天与入门' },
    { key: 'partial', label: '部分完成', group: '今天与入门' },
    { key: 'done', label: '今日收工小结', group: '今天与入门' },
    { key: 'rest', label: '今天休息', group: '今天与入门' },
    { key: 'fallback', label: 'AI失败规则兜底', group: '今天与入门' },
    { key: 'today-student', label: '学生视角今日', group: '今天与入门' },
    { key: 'plans', label: '计划与周期', group: '计划与材料' },
    { key: 'plan-detail', label: '计划详情 L2', group: '计划与材料' },
    { key: 'plan-new', label: '新建专项弹窗', group: '计划与材料' },
    { key: 'materials', label: '材料库', group: '计划与材料' },
    { key: 'cycle-edit', label: '修改周期抽屉', group: '设置与浮层' },
    { key: 'settings-module', label: '复习设置抽屉', group: '设置与浮层' },
    { key: 'settings-cycle', label: '复习设置→改周期', group: '设置与浮层' },
    { key: 'settings-global', label: '全局设置对照', group: '设置与浮层' },
    { key: 'session', label: '做题会话', group: '做题会话' }
  ];

  function renderDemoPanel() {
    var el = document.getElementById('demo-panel');
    var meta = DEMO_META.find(function (d) { return d.key === state.demoKey; }) || DEMO_META[2];

    if (!state.demoPanelOpen) {
      el.innerHTML = '<button type="button" class="demo-fab" data-action="toggle-demo-panel" aria-expanded="false">'
        + '<span class="demo-fab-dot" aria-hidden="true"></span><span>原型演示 · ' + esc(meta.label) + '</span><span aria-hidden="true">▴</span></button>';
      return;
    }

    var groups = ['今天与入门', '计划与材料', '设置与浮层', '做题会话'];
    var grids = groups.map(function (g) {
      var btns = DEMO_META.filter(function (d) { return d.group === g; }).map(function (d) {
        var on = d.key === state.demoKey;
        return '<button type="button" class="demo-btn' + (on ? ' is-active' : '') + '" data-action="demo-key" data-key="' + d.key + '" aria-pressed="' + on + '">'
          + esc(d.label) + '<small>' + d.key + '</small></button>';
      }).join('');
      return '<div class="demo-group-label">' + g + '</div><div class="demo-grid">' + btns + '</div>';
    }).join('');

    el.innerHTML = '<div class="demo-box">'
      + '<div class="demo-box-head"><strong>原型演示 · 17 个场景（无 hash 默认 today）</strong>'
      + '<button type="button" class="kp-btn kp-btn-sm" data-action="toggle-demo-panel" aria-expanded="true">收起</button></div>'
      + grids
      + '<div class="demo-view-row"><span>视角快捷切换（当前：' + (state.isParent ? '家长' : '学生') + '）</span>'
      + '<div style="display:flex;gap:6px"><button type="button" class="quick-btn" style="' + (state.isParent ? 'background:var(--kp-primary-soft);color:var(--kp-primary);border-color:var(--kp-primary)' : '') + '" data-action="set-role" data-role="parent">家长</button>'
      + '<button type="button" class="quick-btn" style="' + (!state.isParent ? 'background:var(--kp-primary-soft);color:var(--kp-primary);border-color:var(--kp-primary)' : '') + '" data-action="set-role" data-role="student">学生</button></div></div>'
      + '<details class="demo-compare"' + (state.demoCompareOpen ? ' open' : '') + ' id="demo-compare-details"><summary>新旧流程对比</summary>'
      + '<table class="demo-table"><thead><tr><th>环节</th><th>旧流程</th><th>新流程</th></tr></thead><tbody>'
      + '<tr><td>首次生成</td><td>3 步学期进度 → 无计划死胡同 → 6 步计划向导</td><td>1 屏内嵌卡，1 次点击生成</td></tr>'
      + '<tr><td>修改周期</td><td>藏得深，0 常驻入口</td><td>常驻周期条「修改」原地改</td></tr>'
      + '<tr><td>设置入口</td><td>全局齿轮混入复习分区</td><td>模块内「复习设置」；全局齿轮只管 4 个全局区</td></tr>'
      + '</tbody></table></details>'
      + '<p style="margin:10px 0 0;font-size:11px;color:#475569">支持地址栏直达：index.html#demo=today</p>'
      + '</div>';
  }

  /* ==================== Demo 预设与路由 ==================== */
  function isValidDemoKey(key) {
    return DEMO_META.some(function (d) { return d.key === key; });
  }

  function applyDemo(key, opts) {
    opts = opts || {};
    if (!isValidDemoKey(key)) key = 'today';
    if (ov.timer) { clearTimeout(ov.timer); ov.timer = null; }
    clearOverlayDom();
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    var toastEl = document.getElementById('toast');
    if (toastEl) { toastEl.classList.remove('is-visible'); toastEl.hidden = true; }

    state.demoKey = key;
    state.isParent = true;
    state.tab = 'today';
    state.todayMode = 'today';
    state.detailOpen = false;
    state.selectedPlanId = 'p-main';
    state.materialDetailId = null;
    state.materialFilter = '全部';
    state.highlightPlanId = null;
    state.moreMenuOpen = false;
    state.inlineConfirm = null;
    state.reportOpen = false;
    state.archiveOpen = false;
    state.restPreview = false;
    state.fallbackRetried = false;
    state.retryLoading = false;
    state.calYear = 2026;
    state.calMonth = 10;
    state.detailDate = TODAY_ISO;
    state.cycle = baseCycle();
    state.prefs = { reviewPlanSize: 3, reviewPlanMinutes: 10, reviewAutonomy: 'auto', reviewPausedSubjects: [] };
    state.plans = defaultPlans();
    state.archivedPlans = defaultArchived();
    state.materials = defaultMaterials();
    state.tasks = makeTasks('today');
    state.session = defaultSession();

    var overlayCfg = null;

    switch (key) {
      case 'first':
        state.todayMode = 'first';
        state.start = freshStart('first');
        break;
      case 'legacy-progress':
        state.todayMode = 'legacy-progress';
        state.cycle.startDate = '2026-10-20';
        state.cycle.endDate = '2026-11-14';
        state.cycle.examDate = '2026-11-12';
        state.cycle.title = '期中复习';
        state.start = freshStart('legacy');
        break;
      case 'partial':
        state.todayMode = 'partial';
        state.tasks = makeTasks('partial');
        break;
      case 'done':
        state.todayMode = 'done';
        state.isParent = false;
        state.tasks = makeTasks('done');
        break;
      case 'rest':
        state.todayMode = 'rest';
        state.isParent = false;
        break;
      case 'fallback':
        state.todayMode = 'fallback';
        state.tasks = makeTasks('fallback');
        break;
      case 'today-student':
        state.isParent = false;
        break;
      case 'plans':
        state.tab = 'plans';
        break;
      case 'plan-detail':
        state.tab = 'plans';
        state.detailOpen = true;
        break;
      case 'plan-new':
        state.tab = 'plans';
        overlayCfg = { view: 'plan-new', kind: 'modal' };
        break;
      case 'materials':
        state.tab = 'materials';
        state.isParent = false;
        break;
      case 'cycle-edit':
        overlayCfg = { view: 'cycle', kind: 'drawer' };
        break;
      case 'settings-module':
        overlayCfg = { view: 'settings-module', kind: 'drawer', panel: 'root' };
        break;
      case 'settings-cycle':
        overlayCfg = { view: 'settings-module', kind: 'drawer', panel: 'cycle' };
        break;
      case 'settings-global':
        overlayCfg = { view: 'settings-global', kind: 'drawer' };
        break;
      case 'session':
        state.isParent = false;
        state.session = { active: true, taskId: 't1', idx: 0, answer: '', status: 'idle', checking: false, warmup: false, correctCount: 0 };
        break;
      default:
        break;
    }

    renderMain();
    if (overlayCfg) {
      openOverlay({
        view: overlayCfg.view,
        kind: overlayCfg.kind,
        panel: overlayCfg.panel || 'root',
        immediate: true,
        triggerEl: document.querySelector('.kp-cycle-bar [data-action="edit-cycle-bar"]') || document.querySelector('[data-action="open-module-settings"]') || null
      });
    }

    if (opts.updateHash !== false) {
      try { history.replaceState(null, '', '#demo=' + key); } catch (e) { /* file:// 兼容 */ }
    }
  }

  function hashDemoKey() {
    var m = (location.hash || '').match(/demo=([a-zA-Z0-9_-]+)/);
    return m ? m[1] : '';
  }

  function syncHash(key) {
    if (hashDemoKey() !== key) {
      try { history.replaceState(null, '', '#demo=' + key); } catch (e) { /* ignore */ }
    }
  }

  function currentViewDemoKey() {
    if (state.session.active) return 'session';
    if (state.tab === 'plans') return state.detailOpen ? 'plan-detail' : 'plans';
    if (state.tab === 'materials') return 'materials';
    return isValidDemoKey(state.todayMode) ? state.todayMode : 'today';
  }

  function syncViewKeyAndHash() {
    var key = currentViewDemoKey();
    state.demoKey = key;
    syncHash(key);
  }

  /* ==================== 业务动作 ==================== */
  function setRole(isParent) {
    if (state.isParent === isParent) return;
    state.isParent = isParent;
    renderMain();
  }

  function switchTab(tab) {
    if (['today', 'plans', 'materials'].indexOf(tab) === -1) return;
    state.tab = tab;
    state.detailOpen = false;
    state.materialDetailId = null;
    state.moreMenuOpen = false;
    state.inlineConfirm = null;
    if (state.session.active) state.session.active = false;
    syncViewKeyAndHash();
    renderMain();
  }

  function computeRootDirty(r, prefs) {
    return r.reviewPlanSize !== prefs.reviewPlanSize
      || r.reviewPlanMinutes !== prefs.reviewPlanMinutes
      || r.reviewAutonomy !== prefs.reviewAutonomy
      || r.reviewPausedSubjects.slice().sort().join(',') !== prefs.reviewPausedSubjects.slice().sort().join(',');
  }

  function markRootDirtyUI() {
    var c = ov.cur;
    if (!c) return;
    c.rootDirty = computeRootDirty(c.rootDraft, state.prefs);
    var note = document.querySelector('[data-bind="root-dirty-note"]');
    if (note) note.textContent = c.rootDirty ? '有未保存的修改' : '默认节奏只影响以后新建的计划';
  }

  function makeTasksByCount(n) {
    var full = makeTasks('today');
    var mandatoryPool = full.filter(function (t) { return t.tier !== 'bonus'; });
    var bonus = full.filter(function (t) { return t.tier === 'bonus'; })[0];
    var out = [];
    for (var i = 0; i < n; i++) {
      var tpl = mandatoryPool[i % mandatoryPool.length];
      var copy = JSON.parse(JSON.stringify(tpl));
      copy.id = 't-gen-' + i;
      copy.tier = i === 0 ? 'focus' : 'core';
      copy.tierLabel = i === 0 ? '今日主攻' : '必做';
      if (i >= mandatoryPool.length) {
        copy.title = ['口算小练：同分母分数加减 4 道。', '生活中的分数：苹果平均分题 2 道。', '时间换算练习：时分秒互化 3 道。'][(i - 3) % 3];
        copy.point = ['分数的简单计算', '分数的简单应用', '时分秒与时间'][(i - 3) % 3];
      }
      out.push(copy);
    }
    if (bonus) { bonus.id = 't-bonus'; out.push(bonus); }
    return out;
  }

  function startSessionWith(taskId, warmup) {
    var targetId = taskId;
    if (!targetId) {
      var firstP = state.tasks.find(function (t) { return t.tier !== 'bonus' && t.state === 'pending'; });
      targetId = firstP ? firstP.id : 't1';
    }
    state.session = { active: true, taskId: targetId, idx: 0, answer: '', status: 'idle', checking: false, warmup: !!warmup, correctCount: 0 };
    state.moreMenuOpen = false;
    state.tab = 'today';
    state.demoKey = 'session';
    syncHash('session');
    renderMain();
    var ta = document.getElementById('answer-input');
    if (ta) focusPrevent(ta);
  }

  function autoJudge(q, ans) {
    var clean = String(ans || '').replace(/\s+/g, '').replace(/米|道|块|条|。/g, '');
    if (!clean) return 'wrong';
    if (q.answer.indexOf('/') !== -1) {
      return clean === q.answer || clean === '5/7' && q.answer === '5/7' ? 'correct' : 'wrong';
    }
    return clean === q.answer ? 'correct' : 'wrong';
  }

  function judgeSession(resultType) {
    var s = state.session;
    if (s.checking) return;
    var ta = document.getElementById('answer-input');
    if (ta) s.answer = ta.value;
    var q = QUESTION_BANK[s.idx % QUESTION_BANK.length];
    s.checking = true;
    renderMain();
    setTimeout(function () {
      s.checking = false;
      s.status = resultType || autoJudge(q, s.answer);
      if (s.status === 'correct') s.correctCount++;
      renderMain();
      var nextBtn = document.querySelector('.js-next-q');
      if (nextBtn) focusPrevent(nextBtn);
    }, resultType ? 550 : 800);
  }

  function nextQuestion() {
    var s = state.session;
    if (s.idx < 2) {
      s.idx++;
      s.answer = '';
      s.status = 'idle';
      renderMain();
      var ta = document.getElementById('answer-input');
      if (ta) focusPrevent(ta);
      return;
    }
    if (s.warmup) {
      s.active = false;
      state.demoKey = 'legacy-progress';
      syncHash('legacy-progress');
      renderMain();
      showToast('热身完成！可以先休息一下，再请家长排正式任务');
      return;
    }
    state.tasks.forEach(function (t) {
      if (t.tier === 'focus' || t.tier === 'core') {
        if (t.state !== 'done') { t.state = 'done'; t.result = '已做对'; }
      }
    });
    s.active = false;
    state.todayMode = 'done';
    state.tab = 'today';
    state.demoKey = 'done';
    syncHash('done');
    renderMain();
    showToast('今天 3 个任务都完成了，收工！');
  }

  function submitStartGenerate() {
    var s = state.start;
    if (s.loading) return;
    if (!s.subjects.length) {
      s.error = '至少选一科再生成';
      renderMain();
      var cb = document.querySelector('#start-subject-fieldset input[type="checkbox"]');
      if (cb) focusPrevent(cb);
      return;
    }
    if (diffDaysInclusive(s.startDate, s.endDate) < 1) {
      s.error = '结束日期不能早于开始日期，请点「改日期」调整';
      renderMain();
      return;
    }
    if (s.kind === 'midterm' && (!s.examDate || !(s.startDate < s.examDate && s.examDate < s.endDate))) {
      s.error = '期中复习需要填写期中日期，且期中日期要晚于开始日期、早于结束日期';
      s.advancedOpen = true;
      renderMain();
      var examEl = document.getElementById('st-exam');
      if (examEl) focusPrevent(examEl);
      return;
    }
    s.error = '';
    s.loading = true;
    renderMain();
    setTimeout(function () {
      var c = state.cycle;
      c.kind = s.kind;
      c.title = KIND_LABEL[s.kind];
      c.subjects = s.subjects.slice();
      c.gradeTerm = s.gradeTerm || '三年级上';
      c.startDate = s.startDate;
      c.endDate = s.endDate;
      c.examDate = s.kind === 'midterm' ? s.examDate : '';
      c.dailyTasks = s.dailyTasks;
      c.dailyMinutes = s.dailyMinutes;
      c.skipWeekdays = s.skipWeekdays.slice();
      c.units = JSON.parse(JSON.stringify(s.units));
      c.textbook = s.textbook;

      var stamp = Date.now();
      state.plans = s.subjects.map(function (sub, idx) {
        return {
          id: idx === 0 ? 'p-main' : 'p-sub-' + stamp + '-' + idx,
          isMain: true,
          title: shortGrade(c.gradeTerm) + sub + ' · ' + KIND_LABEL[s.kind],
          subject: sub,
          kindLabel: KIND_LABEL[s.kind],
          isSpecial: false,
          status: 'active',
          startDate: s.startDate,
          endDate: s.endDate,
          dailyTasks: s.dailyTasks,
          dailyMinutes: s.dailyMinutes,
          skipWeekdays: s.skipWeekdays.slice(),
          replanRemaining: 2,
          doneItems: 0,
          totalItems: 42,
          mastered: 0,
          totalPoints: (s.units[sub] || []).length * 2 || 12
        };
      });
      state.selectedPlanId = 'p-main';

      state.tasks = makeTasksByCount(Math.min(6, Math.max(1, s.dailyTasks)));
      state.todayMode = 'today';
      state.tab = 'today';
      s.loading = false;
      state.demoKey = 'today';
      renderMain();
      syncHash('today');
      showToast(s.subjects.length > 1 ? '已为 ' + s.subjects.length + ' 个学科排好今天的复习' : '今天的复习排好了');
    }, 1200);
  }

  function saveCycleFromOverlay() {
    var c = ov.cur;
    if (!c || c.saving) return;
    var d = c.cycleDraft;
    if (!validateCycleDraft(d)) return;

    if (c.view === 'settings-module' && c.panel === 'cycle') {
      applyCycleDraftToState(d);
      syncCycleToMainPlan();
      if (d.syncDefault) {
        state.prefs.reviewPlanSize = d.dailyTasks;
        state.prefs.reviewPlanMinutes = d.dailyMinutes;
        c.rootDraft.reviewPlanSize = d.dailyTasks;
        c.rootDraft.reviewPlanMinutes = d.dailyMinutes;
      }
      renderMain();
      switchSettingsPanel('root', 'back');
      markRootDirtyUI();
      showToast('周期已更新');
      return;
    }

    // 独立修改周期抽屉
    var targetId = c.targetPlanId;
    if (targetId !== 'p-main') {
      applyPlanDraftToPlan(targetId, d);
    } else {
      applyCycleDraftToState(d);
      syncCycleToMainPlan();
    }
    if (c.fromLegacy) {
      state.start.startDate = state.cycle.startDate;
      state.start.endDate = state.cycle.endDate;
      state.start.examDate = state.cycle.examDate || '';
      state.start.gradeTerm = state.cycle.gradeTerm;
      state.start.dailyTasks = d.dailyTasks;
      state.start.dailyMinutes = d.dailyMinutes;
      state.start.skipWeekdays = d.skipWeekdays.slice();
      state.start.textbook = d.textbook;
    }
    if (d.syncDefault) {
      state.prefs.reviewPlanSize = d.dailyTasks;
      state.prefs.reviewPlanMinutes = d.dailyMinutes;
    }
    c.saving = true;
    renderMain();
    var toastMsg = c.fromLegacy
      ? '周期已更新，可生成今天的任务'
      : (d.syncDefault ? '已保存新安排与默认节奏，明天起生效' : '已保存，新安排明天起生效，今天不变');
    doCloseOverlay(function () { showToast(toastMsg); });
  }

  function submitPlanNew() {
    var c = ov.cur;
    if (!c || c.view !== 'plan-new' || c.saving) return;
    var d = c.draft;
    var errBox = document.querySelector('.js-plan-new-error');
    function showPlanNewError(msg) {
      if (errBox) { errBox.hidden = false; errBox.querySelector('span').textContent = msg; }
    }
    if (state.cycle.subjects.indexOf(d.subject) === -1) {
      showPlanNewError('该学科还没有复习周期，请先用「新增学科安排」');
      return;
    }
    if (!d.units || d.units.length === 0) {
      showPlanNewError('至少选 1 个复习单元；专项计划需要范围或已解析材料');
      return;
    }
    if (diffDaysInclusive(d.startDate, d.endDate) < 1) {
      showPlanNewError('结束日期不能早于开始日期');
      return;
    }
    if (d.skipWeekdays.length >= 7) {
      showPlanNewError('一周至少留一天做复习');
      return;
    }
    c.saving = true;
    var modalFoot = document.querySelector('.kp-modal .d-foot');
    if (modalFoot) modalFoot.innerHTML = modalFootHtml(c);
    var title = (d.name || '').trim() || (d.subject + '专项练习');
    setTimeout(function () {
      state.plans.push({
        id: 'p-sp-' + Date.now(),
        title: title,
        subject: d.subject,
        kindLabel: '专项',
        isSpecial: true,
        status: 'active',
        startDate: d.startDate,
        endDate: d.endDate,
        dailyTasks: d.dailyTasks,
        dailyMinutes: d.dailyMinutes,
        skipWeekdays: d.skipWeekdays.slice(),
        replanRemaining: 2,
        doneItems: 0,
        totalItems: 24,
        mastered: 0,
        totalPoints: 6
      });
      state.tab = 'plans';
      state.detailOpen = false;
      state.demoKey = 'plans';
      renderMain();
      syncHash('plans');
      doCloseOverlay(function () { showToast('专项安排已排好，已加入计划列表'); });
    }, 1000);
  }

  function submitPlanAdd() {
    var c = ov.cur;
    if (!c || c.view !== 'plan-add' || c.saving) return;
    var d = c.draft;
    var errBox = document.querySelector('.js-plan-add-error');
    function showPlanAddError(msg) {
      if (errBox) { errBox.hidden = false; errBox.querySelector('span').textContent = msg; }
    }
    if (state.cycle.subjects.indexOf(d.subject) !== -1) {
      showPlanAddError('这个学科已经在当前复习周期里了');
      return;
    }
    if (d.kind === 'midterm' && (!d.examDate || !(state.cycle.startDate < d.examDate && d.examDate < state.cycle.endDate))) {
      showPlanAddError('期中日期要晚于开始日期、早于结束日期');
      return;
    }
    c.saving = true;
    var modalFoot = document.querySelector('.kp-modal .d-foot');
    if (modalFoot) modalFoot.innerHTML = modalFootHtml(c);
    setTimeout(function () {
      var stamp = Date.now();
      state.cycle.subjects.push(d.subject);
      if (d.kind === 'midterm' && !state.cycle.examDate) state.cycle.examDate = d.examDate;
      state.plans.push({
        id: 'p-sub-' + stamp,
        isMain: true,
        title: shortGrade(d.gradeTerm) + d.subject + ' · ' + KIND_LABEL[d.kind],
        subject: d.subject,
        kindLabel: KIND_LABEL[d.kind],
        isSpecial: false,
        status: 'active',
        startDate: state.cycle.startDate,
        endDate: state.cycle.endDate,
        dailyTasks: state.cycle.dailyTasks,
        dailyMinutes: state.cycle.dailyMinutes,
        skipWeekdays: state.cycle.skipWeekdays.slice(),
        replanRemaining: 2,
        doneItems: 0,
        totalItems: 42,
        mastered: 0,
        totalPoints: (state.cycle.units[d.subject] || UNIT_PRESETS[d.subject] || []).length * 2 || 12
      });
      state.tab = 'plans';
      state.detailOpen = false;
      state.demoKey = 'plans';
      renderMain();
      syncHash('plans');
      doCloseOverlay(function () { showToast('已新增 ' + d.subject + ' 的' + KIND_LABEL[d.kind]); });
    }, 700);
  }

  function submitMaterialUpload() {
    var c = ov.cur;
    if (!c || c.view !== 'material-upload') return;
    var d = c.draft;
    var title = (d.name || '').trim() || (d.fileName || '期中复习卷');
    var newItem = {
      id: 'm-up-' + Date.now(),
      title: title,
      category: d.category,
      subject: '数学',
      points: ['分数的简单应用', '分数乘法', '周长与面积'],
      questionCount: 0,
      status: 'parsing',
      summary: '材料已上传，正在识别版面与题目文字…',
      questions: ['一根绳子长 15 米，用去它的 2/5，用去了多少米？', '计算 1/4 + 2/4 = 多少？', '长方形长 9 米、宽 4 米，周长是多少米？'],
      answers: ['6 米（15 ÷ 5 × 2 = 6）。', '3/4。', '26 米（(9+4)×2 = 26）。']
    };
    state.materials.unshift(newItem);
    state.materialFilter = '全部';
    state.materialDetailId = null;
    state.tab = 'materials';
    state.demoKey = 'materials';
    renderMain();
    syncHash('materials');
    var id = newItem.id;
    doCloseOverlay();
    setTimeout(function () {
      var found = state.materials.find(function (x) { return x.id === id; });
      if (!found) return;
      found.status = 'ready';
      found.questionCount = 12;
      found.summary = '已识别整页题目与答案区，共提取 12 道分数与几何应用题，按题型自动归类完成，可直接加入复习计划。';
      renderMain();
      showToast('材料解析完成');
    }, 1500);
  }

  function closeOverlayAndOpenAgent(fromTutor) {
    var tutor = fromTutor ? Object.assign({}, QUESTION_BANK[state.session.idx % QUESTION_BANK.length]) : null;
    if (ov.cur) {
      doCloseOverlay(function () {
        openOverlay({ view: 'agent', kind: 'drawer', tutor: tutor });
      });
    } else {
      openOverlay({ view: 'agent', kind: 'drawer', tutor: tutor });
    }
  }

  function gsJumpToModuleSettings() {
    if (state.tab !== 'today') {
      state.tab = 'today';
      state.detailOpen = false;
    }
    renderMain();
    // 先关闭全局抽屉（400ms 后卸载完成），再打开模块内复习设置抽屉，绝不双抽屉同屏
    doCloseOverlay(function () {
      openOverlay({ view: 'settings-module', kind: 'drawer', panel: 'root', immediate: false });
    });
  }

  /* ==================== 事件处理：Click ==================== */
  document.addEventListener('click', function (e) {
    // 点击遮罩本体关闭
    if (e.target && e.target.hasAttribute('data-backdrop')) {
      requestCloseOverlay();
      return;
    }

    // tooltip 触发按钮
    var tipBtn = e.target.closest('.kp-help-btn');
    if (tipBtn) {
      if (activeTipBtn === tipBtn && isTooltipOpen()) hideTooltip();
      else showTooltip(tipBtn);
      e.stopPropagation();
      return;
    } else if (!e.target.closest('#kp-tooltip')) {
      if (isTooltipOpen() && activeTipBtn && !activeTipBtn.contains(e.target)) hideTooltip();
    }

    // 更多下拉菜单外部点击收起
    if (state.moreMenuOpen && !e.target.closest('.kp-dropdown') && !ov.cur) {
      state.moreMenuOpen = false;
      renderMain();
      return;
    }

    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');

    switch (action) {
      case 'top-nav': {
        var nav = el.getAttribute('data-nav');
        if (nav !== 'review') showToast('原型演示仅包含复习模块');
        else if (state.tab !== 'today' || state.detailOpen || state.session.active) {
          state.session.active = false;
          switchTab('today');
        }
        break;
      }
      case 'set-role': {
        var isP = el.getAttribute('data-role') === 'parent';
        if (ov.cur && !ov.isClosing) break; // 浮层打开时背景 inert，双保险
        setRole(isP);
        break;
      }
      case 'open-agent':
        if (ov.cur) return;
        openOverlay({ view: 'agent', kind: 'drawer' });
        break;
      case 'open-global-settings':
        if (ov.cur) return;
        openOverlay({ view: 'settings-global', kind: 'drawer' });
        break;
      case 'open-module-settings':
        if (ov.cur || !state.isParent) return;
        openOverlay({ view: 'settings-module', kind: 'drawer', panel: 'root' });
        break;
      case 'switch-tab':
        switchTab(el.getAttribute('data-tab'));
        break;
      case 'edit-cycle-bar':
        if (ov.cur || !state.isParent) return;
        openOverlay({ view: 'cycle', kind: 'drawer', targetPlanId: 'p-main' });
        break;
      case 'open-cycle-from-legacy':
        if (ov.cur || !state.isParent) return;
        openOverlay({ view: 'cycle', kind: 'drawer', fromLegacy: true });
        break;
      case 'request-close':
        requestCloseOverlay();
        break;
      case 'discard-confirm': {
        var target = ov.cur ? ov.cur.discardTarget : 'close';
        if (target === 'back-root') switchSettingsPanel('root', 'back');
        else doCloseOverlay();
        break;
      }
      case 'continue-edit':
        hideDiscardBar();
        break;
      case 'back-settings-root': {
        if (!ov.cur || ov.cur.view !== 'settings-module') break;
        if (ov.cur.cycleDirty) { showDiscardBar('back-root'); }
        else switchSettingsPanel('root', 'back');
        break;
      }
      case 'settings-to-cycle':
        switchSettingsPanel('cycle', 'forward');
        break;
      case 'save-cycle':
        saveCycleFromOverlay();
        break;
      case 'save-module-settings': {
        if (!ov.cur || ov.cur.view !== 'settings-module') break;
        var rd = ov.cur.rootDraft;
        state.prefs.reviewPlanSize = rd.reviewPlanSize;
        state.prefs.reviewPlanMinutes = rd.reviewPlanMinutes;
        state.prefs.reviewAutonomy = rd.reviewAutonomy;
        state.prefs.reviewPausedSubjects = rd.reviewPausedSubjects.slice();
        ov.cur.rootDirty = false;
        doCloseOverlay(function () { showToast('复习设置已保存'); });
        break;
      }
      case 'save-global-settings':
        doCloseOverlay(function () { showToast('全局设置已保存'); });
        break;
      case 'gs-nav': {
        if (!ov.cur) break;
        var secKey = el.getAttribute('data-sec');
        ov.cur.gsSec = secKey;
        var navBtns = document.querySelectorAll('.settings-nav button');
        Array.prototype.forEach.call(navBtns, function (b) {
          b.setAttribute('aria-current', b.getAttribute('data-sec') === secKey ? 'true' : 'false');
        });
        var sec = document.getElementById('gs-sec-' + secKey);
        var bodyEl = document.getElementById('d-body-scroll');
        if (sec && bodyEl) {
          var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          var top = sec.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top + bodyEl.scrollTop - 8;
          bodyEl.scrollTo({ top: top, behavior: reduced ? 'auto' : 'smooth' });
        }
        break;
      }
      case 'gs-goto-module':
        gsJumpToModuleSettings();
        break;
      case 'gs-fake-btn':
        showToast(el.getAttribute('data-msg') || '原型演示：该设置项已支持切换预览');
        break;
      case 'set-autonomy': {
        if (!ov.cur || !ov.cur.rootDraft) break;
        var val = el.getAttribute('data-val');
        ov.cur.rootDraft.reviewAutonomy = val;
        var allBtns = document.querySelectorAll('[data-action="set-autonomy"]');
        Array.prototype.forEach.call(allBtns, function (b) {
          var on = b.getAttribute('data-val') === val;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        var descMap = {
          'auto': '系统直接排好每天的题，孩子打开就能做。',
          'together': '先给复习建议，家长或孩子确认后再排进日历。',
          'solo': '让孩子自己挑今天做什么，系统只给推荐。'
        };
        var dEl = document.querySelector('[data-bind="autonomy-desc"]');
        if (dEl) dEl.textContent = descMap[val] || '';
        markRootDirtyUI();
        break;
      }
      case 'step': {
        var stepWrap = el.closest('.stepper');
        if (!stepWrap) break;
        var dir = Number(el.getAttribute('data-dir')) || 0;
        var min = Number(stepWrap.getAttribute('data-min'));
        var max = Number(stepWrap.getAttribute('data-max'));
        var step = Number(stepWrap.getAttribute('data-step')) || 1;
        var unit = stepWrap.getAttribute('data-unit') || '题';
        var field = stepWrap.getAttribute('data-field');
        var scope = stepWrap.getAttribute('data-scope');
        var holder = null;
        if (scope === 'cycle') holder = ov.cur ? ov.cur.cycleDraft : null;
        else if (scope === 'settings-pref') holder = ov.cur ? ov.cur.rootDraft : null;
        else if (scope === 'plan-new') holder = ov.cur ? ov.cur.draft : null;
        else if (scope === 'start') holder = state.start;
        if (!holder) break;
        var nextVal = Math.min(max, Math.max(min, (Number(holder[field]) || min) + dir * step));
        holder[field] = nextVal;
        var valEl = stepWrap.querySelector('.stepper-val');
        if (valEl) valEl.textContent = nextVal + ' ' + unit;
        var minusBtn = stepWrap.querySelector('[data-dir="-1"]');
        var plusBtn = stepWrap.querySelector('[data-dir="1"]');
        if (minusBtn) minusBtn.disabled = nextVal <= min;
        if (plusBtn) plusBtn.disabled = nextVal >= max;
        if (scope === 'cycle') {
          if (ov.cur.cycleDraft) ov.cur.cycleDirty = true;
          ov.cur.dirty = true;
        } else if (scope === 'settings-pref') {
          markRootDirtyUI();
        }
        break;
      }
      case 'toggle-skip-day': {
        var day = Number(el.getAttribute('data-day'));
        var sScope = el.getAttribute('data-scope');
        var arr = null;
        if (sScope === 'cycle') arr = ov.cur ? ov.cur.cycleDraft.skipWeekdays : null;
        else if (sScope === 'plan-new') arr = ov.cur ? ov.cur.draft.skipWeekdays : null;
        else if (sScope === 'start') arr = state.start.skipWeekdays;
        if (!arr) break;
        var idx = arr.indexOf(day);
        if (idx !== -1) arr.splice(idx, 1);
        else arr.push(day);
        var pressed = arr.indexOf(day) !== -1;
        el.setAttribute('aria-pressed', String(pressed));
        if (sScope === 'cycle') { ov.cur.cycleDirty = true; validateCycleDraft(ov.cur.cycleDraft); }
        if (sScope === 'start') {
          var prev = document.querySelector('[data-bind="start-more-preview"]');
          if (prev) prev.textContent = startMorePreview(state.start);
        }
        break;
      }
      case 'select-all-units': {
        var sub = el.getAttribute('data-subject');
        if (ov.cur && ov.cur.cycleDraft) {
          ov.cur.cycleDraft.units[sub] = (UNIT_PRESETS[sub] || []).slice();
          ov.cur.cycleDirty = true;
          var groupBox = el.closest('.js-unit-group');
          if (groupBox) {
            var cbs = groupBox.querySelectorAll('input[type="checkbox"]');
            Array.prototype.forEach.call(cbs, function (cb) { cb.checked = true; });
          }
          updateUnitSummaryDom(ov.cur.cycleDraft);
        }
        break;
      }
      case 'toggle-start-advanced':
        state.start.advancedOpen = !state.start.advancedOpen;
        renderMain();
        focusPrevent(document.querySelector('[data-action="toggle-start-advanced"]'));
        break;
      case 'toggle-start-dates':
        state.start.dateEditOpen = !state.start.dateEditOpen;
        renderMain();
        focusPrevent(document.querySelector('[data-action="toggle-start-dates"]'));
        break;
      case 'start-select-all-units': {
        var sub2 = el.getAttribute('data-subject');
        state.start.units[sub2] = (UNIT_PRESETS[sub2] || []).slice();
        renderMain();
        break;
      }
      case 'start-generate':
        submitStartGenerate();
        break;
      case 'start-warmup':
        startSessionWith(null, true);
        break;
      case 'open-task': {
        var tid = el.getAttribute('data-id');
        var tObj = state.tasks.find(function (t) { return t.id === tid; });
        startSessionWith(tObj ? tObj.id : tid, false);
        break;
      }
      case 'skip-task': {
        e.stopPropagation();
        var sid = el.getAttribute('data-id');
        var st = state.tasks.find(function (t) { return t.id === sid; });
        if (st) { st.state = 'skipped'; renderMain(); showToast('已先跳过这道，顶栏徽标已同步减少'); }
        break;
      }
      case 'resume-task': {
        e.stopPropagation();
        var rid = el.getAttribute('data-id');
        var rt = state.tasks.find(function (t) { return t.id === rid; });
        if (rt) { rt.state = 'pending'; renderMain(); showToast('已放回来，随时可以做'); }
        break;
      }
      case 'start-today-session':
        startSessionWith(null, false);
        break;
      case 'bonus-session': {
        var bt = state.tasks.find(function (t) { return t.tier === 'bonus'; });
        startSessionWith(bt ? bt.id : 't4', false);
        break;
      }
      case 'go-plans':
        state.tab = 'plans';
        state.detailOpen = false;
        syncViewKeyAndHash();
        renderMain();
        break;
      case 'fake-notebook':
        showToast('原型演示仅包含复习模块（错题集入口示意）');
        break;
      case 'preview-rest':
        state.restPreview = true;
        state.todayMode = 'rest';
        renderMain();
        break;
      case 'back-from-rest-preview':
        state.restPreview = false;
        state.todayMode = 'done';
        renderMain();
        break;
      case 'retry-ai':
        if (state.retryLoading) break;
        state.retryLoading = true;
        renderMain();
        setTimeout(function () {
          state.retryLoading = false;
          state.fallbackRetried = true;
          renderMain();
          showToast('已重连 AI，结合材料重新排好了');
        }, 1000);
        break;

      /* ---- 计划与详情 ---- */
      case 'open-plan-add': {
        var hasAddable = SUBJECTS.some(function (s) { return state.cycle.subjects.indexOf(s) === -1; });
        if (!hasAddable) { showToast('三个学科都已加入当前复习周期'); break; }
        if (ov.cur) break;
        openOverlay({ view: 'plan-add', kind: 'modal' });
        break;
      }
      case 'submit-plan-add':
        submitPlanAdd();
        break;
      case 'open-plan-new':
        openOverlay({ view: 'plan-new', kind: 'modal' });
        break;
      case 'submit-plan-new':
        submitPlanNew();
        break;
      case 'open-plan':
        state.selectedPlanId = el.getAttribute('data-id') || 'p-main';
        state.detailOpen = true;
        state.inlineConfirm = null;
        state.moreMenuOpen = false;
        state.reportOpen = false;
        syncViewKeyAndHash();
        renderMain();
        window.scrollTo({ top: 0, behavior: 'auto' });
        break;
      case 'back-to-plans':
        var prevId = state.selectedPlanId;
        state.detailOpen = false;
        state.inlineConfirm = null;
        state.moreMenuOpen = false;
        state.highlightPlanId = prevId;
        syncViewKeyAndHash();
        renderMain();
        setTimeout(function () {
          state.highlightPlanId = null;
          var card = document.getElementById('plan-card-' + prevId);
          if (card) card.classList.remove('is-highlight');
        }, 1400);
        break;
      case 'toggle-archive':
        state.archiveOpen = !state.archiveOpen;
        renderMain();
        break;
      case 'click-archived':
        showToast('已归档安排为只读，历史报告已保留');
        break;
      case 'edit-plan-arrange': {
        var pid = state.selectedPlanId || 'p-main';
        openOverlay({ view: 'cycle', kind: 'drawer', title: '修改安排', targetPlanId: pid });
        break;
      }
      case 'toggle-more-menu':
        state.moreMenuOpen = !state.moreMenuOpen;
        renderMain();
        if (state.moreMenuOpen) {
          var firstMenuItem = document.querySelector('.kp-menu button');
          if (firstMenuItem) focusPrevent(firstMenuItem);
        }
        break;
      case 'ask-inline':
        state.inlineConfirm = el.getAttribute('data-kind');
        state.moreMenuOpen = false;
        renderMain();
        break;
      case 'cancel-inline':
        state.inlineConfirm = null;
        renderMain();
        break;
      case 'confirm-inline': {
        var kindC = el.getAttribute('data-kind');
        var planC = state.plans.find(function (p) { return p.id === state.selectedPlanId; });
        state.inlineConfirm = null;
        if (kindC === 'replan' && planC) {
          planC.replanRemaining = Math.max(0, planC.replanRemaining - 1);
          renderMain();
          showToast('已重排明天起的任务');
        } else if (kindC === 'archive' && planC) {
          var idxA = state.plans.findIndex(function (p) { return p.id === planC.id; });
          if (idxA !== -1) state.plans.splice(idxA, 1);
          state.archivedPlans.unshift({ id: 'a' + Date.now(), title: planC.title, range: fmtRange(planC.startDate, planC.endDate), note: '已归档 · 只读' });
          state.detailOpen = false;
          state.archiveOpen = true;
          renderMain();
          showToast('已归档该安排，已移入下方归档列表');
        } else if (kindC === 'delete' && planC) {
          var idxD = state.plans.findIndex(function (p) { return p.id === planC.id; });
          if (idxD !== -1) state.plans.splice(idxD, 1);
          state.detailOpen = false;
          renderMain();
          showToast('已删除该安排');
        }
        break;
      }
      case 'toggle-pause-plan': {
        var planP = state.plans.find(function (p) { return p.id === state.selectedPlanId; });
        if (planP) {
          planP.status = planP.status === 'paused' ? 'active' : 'paused';
          state.moreMenuOpen = false;
          renderMain();
          showToast(planP.status === 'paused' ? '已暂停这份安排' : '已恢复这份安排');
        }
        break;
      }
      case 'toggle-report':
        state.reportOpen = !state.reportOpen;
        state.moreMenuOpen = false;
        renderMain();
        break;
      case 'select-cal-day':
        state.detailDate = el.getAttribute('data-date');
        var dtObj = parseISO(state.detailDate);
        state.calYear = dtObj.getFullYear();
        state.calMonth = dtObj.getMonth() + 1;
        renderMain();
        break;
      case 'cal-prev': {
        state.calMonth--;
        if (state.calMonth < 1) { state.calMonth = 12; state.calYear--; }
        renderMain();
        break;
      }
      case 'cal-next': {
        state.calMonth++;
        if (state.calMonth > 12) { state.calMonth = 1; state.calYear++; }
        renderMain();
        break;
      }
      case 'sync-materials':
        showToast('已同步材料库最新版本');
        break;

      /* ---- 材料库 ---- */
      case 'material-filter':
        state.materialFilter = el.getAttribute('data-filter');
        renderMain();
        break;
      case 'open-material':
        state.materialDetailId = el.getAttribute('data-id');
        renderMain();
        break;
      case 'back-to-materials':
        state.materialDetailId = null;
        renderMain();
        break;
      case 'open-upload':
        if (ov.cur) break;
        openOverlay({ view: 'material-upload', kind: 'modal' });
        break;
      case 'pick-demo-file': {
        if (!ov.cur || ov.cur.view !== 'material-upload') break;
        ov.cur.draft.fileName = '期中复习卷.pdf';
        ov.cur.draft.name = '期中复习卷';
        var nameInput = document.getElementById('up-name');
        if (nameInput) nameInput.value = '期中复习卷';
        var fNote = document.querySelector('[data-bind="picked-file"]');
        if (fNote) fNote.textContent = '已选择文件：期中复习卷.pdf（可重新点击更换）';
        break;
      }
      case 'submit-material-upload':
        submitMaterialUpload();
        break;
      case 'reparse-material': {
        var mid = el.getAttribute('data-id');
        var mm = state.materials.find(function (x) { return x.id === mid; });
        if (!mm || mm.status !== 'ready') break;
        mm.status = 'parsing';
        renderMain();
        showToast('已开始重新解析');
        setTimeout(function () {
          var found = state.materials.find(function (x) { return x.id === mid; });
          if (!found) return;
          found.status = 'ready';
          renderMain();
          showToast('材料重新解析完成');
        }, 1500);
        break;
      }

      /* ---- 做题会话 ---- */
      case 'exit-session':
        state.session.active = false;
        state.session.checking = false;
        syncViewKeyAndHash();
        renderMain();
        break;
      case 'session-skip': {
        var curT = state.tasks.find(function (t) { return t.id === state.session.taskId; });
        if (curT && curT.tier !== 'bonus') curT.state = 'skipped';
        state.session.active = false;
        syncViewKeyAndHash();
        renderMain();
        showToast('已先跳过这道题，可在今天页点「回来做」');
        break;
      }
      case 'submit-answer':
        judgeSession(null);
        break;
      case 'quick-judge':
        judgeSession(el.getAttribute('data-res'));
        break;
      case 'next-question':
        nextQuestion();
        break;
      case 'ai-explain':
        closeOverlayAndOpenAgent(true);
        break;
      case 'send-agent-msg': {
        if (!ov.cur || ov.cur.view !== 'agent') break;
        var agInput = document.getElementById('agent-ask-input');
        var qTxt = agInput ? agInput.value.trim() : '';
        if (!qTxt) { if (agInput) focusPrevent(agInput); break; }
        ov.cur.agentMsgs.push({ q: qTxt, a: '收到！在真实环境中我会结合你的错题和当前复习安排来回答。在原型里，你可以点「复习设置」调整每日题量与参与方式。' });
        var bodyInner = document.getElementById('d-body-inner');
        var bodyScroll = document.getElementById('d-body-scroll');
        if (bodyInner) {
          bodyInner.innerHTML = agentDrawerHtml(ov.cur);
          if (bodyScroll) bodyScroll.scrollTop = bodyScroll.scrollHeight;
        }
        var newInput = document.getElementById('agent-ask-input');
        if (newInput) focusPrevent(newInput);
        break;
      }

      /* ---- 演示面板 ---- */
      case 'toggle-demo-panel':
        state.demoPanelOpen = !state.demoPanelOpen;
        renderDemoPanel();
        break;
      case 'demo-key':
        applyDemo(el.getAttribute('data-key'));
        break;
      default:
        break;
    }
  });

  /* ==================== 事件处理：Change / Input ==================== */
  function handleFieldChange(el) {
    var scope = el.getAttribute('data-scope');
    var field = el.getAttribute('data-field');
    var fieldlessScopes = { 'start-unit': true, 'start-mat': true, 'plan-new-unit': true };
    if (!scope || (!field && !fieldlessScopes[scope])) return;

    if (scope === 'start') {
      var s = state.start;
      if (field === 'kind') {
        s.kind = el.value;
        // 联动合理默认周期长度与考试日
        if (el.value === 'daily') {
          s.endDate = addDays(s.startDate, 13);
          s.examDate = '';
        } else if (el.value === 'midterm') {
          s.examDate = '2026-11-04';
          s.endDate = '2026-11-06';
        } else if (el.value === 'final') {
          s.examDate = '';
          s.endDate = '2027-01-16';
        }
        renderMain();
        var rIn = document.querySelector('input[name="start-kind"][value="' + s.kind + '"]');
        if (rIn) focusPrevent(rIn);
        return;
      }
      if (field === 'subjects') {
        var sub = el.value;
        var pos = s.subjects.indexOf(sub);
        if (el.checked && pos === -1) s.subjects.push(sub);
        else if (!el.checked && pos !== -1) s.subjects.splice(pos, 1);
        s.error = '';
        renderMain();
        var cIn = document.querySelector('input[data-field="subjects"][value="' + sub + '"]');
        if (cIn) focusPrevent(cIn);
        return;
      }
      if (field === 'dailyTasks' || field === 'dailyMinutes') { s[field] = Number(el.value); return; }
      if (field === 'startDate' || field === 'endDate' || field === 'examDate') {
        s[field] = el.value;
        if (field === 'startDate') {
          var days = diffDaysInclusive(s.startDate, s.endDate);
          if (days < 1) s.endDate = addDays(s.startDate, 13);
        }
        s.error = '';
        var rangeEl = document.querySelector('[data-bind="start-range"]');
        var daysEl = document.querySelector('[data-bind="start-days"]');
        if (rangeEl) rangeEl.textContent = fmtRange(s.startDate, s.endDate);
        if (daysEl) daysEl.textContent = String(Math.max(1, diffDaysInclusive(s.startDate, s.endDate)));
        return;
      }
      if (field === 'gradeTerm') {
        s.gradeTerm = el.value;
        s.textbook = '';
        renderMain();
        var gIn = document.getElementById('st-grade');
        if (gIn) focusPrevent(gIn);
        return;
      }
      if (field === 'textbook') { s.textbook = el.value; return; }
      return;
    }

    if (scope === 'start-unit') {
      var su = el.value, sSub = el.getAttribute('data-subject');
      var list = state.start.units[sSub] || (state.start.units[sSub] = []);
      var i = list.indexOf(su);
      if (el.checked && i === -1) list.push(su);
      else if (!el.checked && i !== -1) list.splice(i, 1);
      var cntEl = document.querySelector('[data-start-unit-cnt="' + sSub + '"]');
      if (cntEl) cntEl.textContent = String(list.length);
      var mp = document.querySelector('[data-bind="start-more-preview"]');
      if (mp) mp.textContent = startMorePreview(state.start);
      return;
    }

    if (scope === 'start-mat') {
      var mid = el.value, arrM = state.start.materialIds;
      var mi = arrM.indexOf(mid);
      if (el.checked && mi === -1) arrM.push(mid);
      else if (!el.checked && mi !== -1) arrM.splice(mi, 1);
      return;
    }

    if (!ov.cur) return;
    var c = ov.cur;

    if (scope === 'cycle' && c.cycleDraft) {
      var d = c.cycleDraft;
      if (field === 'unit') {
        var usub = el.getAttribute('data-subject');
        var uval = el.value;
        var uarr = d.units[usub] || (d.units[usub] = []);
        var ui = uarr.indexOf(uval);
        if (el.checked && ui === -1) uarr.push(uval);
        else if (!el.checked && ui !== -1) uarr.splice(ui, 1);
        updateUnitSummaryDom(d);
      } else if (field === 'syncDefault') {
        d.syncDefault = el.checked;
      } else {
        d[field] = el.value;
      }
      c.cycleDirty = true;
      validateCycleDraft(d);
      return;
    }

    if (scope === 'settings-pref' && c.rootDraft) {
      if (field === 'pauseSubject') {
        var psub = el.getAttribute('data-subject');
        var parr = c.rootDraft.reviewPausedSubjects;
        var pi = parr.indexOf(psub);
        if (el.checked && pi === -1) parr.push(psub);
        else if (!el.checked && pi !== -1) parr.splice(pi, 1);
        var row = document.querySelector('[data-pause-row="' + psub + '"] .js-pause-badge');
        if (row) {
          row.style.visibility = el.checked ? 'visible' : 'hidden';
          row.textContent = '已暂停';
        }
        markRootDirtyUI();
      }
      return;
    }

    if (scope === 'global' && c.globalPrefs) {
      var val = el.type === 'checkbox' ? el.checked : el.value;
      c.globalPrefs[field] = val;
      c.globalDirty = true;
      var gNote = document.querySelector('[data-bind="gs-dirty-note"]');
      if (gNote) gNote.textContent = '有修改未保存';
      return;
    }

    if (scope === 'plan-add' && c.draft) {
      c.draft[field] = el.value;
      c.dirty = true;
      if (field === 'kind') {
        var paBody = document.querySelector('.kp-modal .d-body');
        if (paBody) {
          paBody.innerHTML = modalBodyHtml(c);
          focusPrevent(document.getElementById('pa-kind'));
        }
      }
      return;
    }

    if (scope === 'plan-new' && c.draft) {
      if (field === 'subject') {
        c.draft.subject = el.value;
        c.draft.units = (UNIT_PRESETS[el.value] || []).slice();
        if (el.value !== '数学' && c.draft.name === '分数专项练习') {
          c.draft.name = el.value + '专项练习';
        }
        var bodyEl = document.querySelector('.kp-modal .d-body');
        if (bodyEl) {
          bodyEl.innerHTML = modalBodyHtml(c);
          focusPrevent(document.getElementById('pn-subject'));
        }
      } else {
        c.draft[field] = el.value;
      }
      return;
    }

    if (scope === 'plan-new-unit' && c.draft) {
      var uv = el.value, uList = c.draft.units;
      var uIdx = uList.indexOf(uv);
      if (el.checked && uIdx === -1) uList.push(uv);
      else if (!el.checked && uIdx !== -1) uList.splice(uIdx, 1);
      return;
    }

    if (scope === 'upload' && c.draft) {
      c.draft[field] = el.value;
      return;
    }
  }

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    if (el.hasAttribute('data-scope')) handleFieldChange(el);
  });

  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el) return;
    if (el.id === 'answer-input') {
      state.session.answer = el.value;
      return;
    }
    var scope = el.getAttribute('data-scope');
    if (scope === 'upload' && el.getAttribute('data-field') === 'text' && ov.cur) {
      ov.cur.draft.text = el.value;
    }
  });

  /* details 展开状态同步（用于演示对比表收起态保持） */
  document.addEventListener('toggle', function (e) {
    if (e.target && e.target.id === 'demo-compare-details') {
      state.demoCompareOpen = e.target.open;
    }
  }, true);

  /* ==================== Tooltip 鼠标与焦点联动 ==================== */
  document.addEventListener('mouseover', function (e) {
    var b = e.target.closest ? e.target.closest('.kp-help-btn') : null;
    if (b) showTooltip(b);
  });
  document.addEventListener('mouseout', function (e) {
    var b = e.target.closest ? e.target.closest('.kp-help-btn') : null;
    if (b && (!e.relatedTarget || !b.contains(e.relatedTarget))) hideTooltip();
  });
  document.addEventListener('focusin', function (e) {
    if (ov.cur && dialogEl() && dialogEl().contains(e.target) && e.target.matches('input, select, textarea')) {
      ov.lastFieldEl = e.target;
    }
    var b = e.target.closest ? e.target.closest('.kp-help-btn') : null;
    if (b) showTooltip(b);
  });
  document.addEventListener('focusout', function (e) {
    var b = e.target.closest ? e.target.closest('.kp-help-btn') : null;
    if (b && (!e.relatedTarget || !b.contains(e.relatedTarget))) hideTooltip();
  });
  document.addEventListener('scroll', function () {
    if (isTooltipOpen()) hideTooltip();
  }, true);

  /* ==================== 键盘处理（Esc 分层 / Tab 陷阱 / 分段方向键） ==================== */
  var FOCUS_SELECTOR = 'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex]:not([tabindex="-1"])';

  document.addEventListener('keydown', function (e) {
    // 1. Esc：优先关闭 tooltip（不连带关抽屉）
    if (e.key === 'Escape' && isTooltipOpen()) {
      e.preventDefault();
      e.stopPropagation();
      hideTooltip();
      return;
    }

    // 2. 浮层打开时的键盘管理
    if (ov.cur) {
      var dlg = dialogEl();
      if (!dlg) return;

      if (e.key === 'Escape') {
        if (ov.isClosing) return;
        e.preventDefault();
        if (ov.cur.confirmDiscard && ov.cur.discardTarget === 'close') {
          doCloseOverlay();
          return;
        }
        if (ov.cur.view === 'settings-module' && ov.cur.panel === 'cycle' && !ov.cur.confirmDiscard) {
          if (ov.cur.cycleDirty) showDiscardBar('back-root');
          else switchSettingsPanel('root', 'back');
          return;
        }
        requestCloseOverlay();
        return;
      }

      if (e.key === 'Tab') {
        var all = Array.prototype.filter.call(dlg.querySelectorAll(FOCUS_SELECTOR), function (n) {
          return n.offsetParent !== null && !n.closest('[hidden]');
        });
        if (!all.length) { e.preventDefault(); focusPrevent(dlg); return; }
        var first = all[0], last = all[all.length - 1];
        var active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === dlg || !dlg.contains(active)) { e.preventDefault(); focusPrevent(last); }
        } else {
          if (active === last || !dlg.contains(active)) { e.preventDefault(); focusPrevent(first); }
        }
        return;
      }

      // 更多菜单方向键不在浮层内，菜单单独处理
      return;
    }

    // 3. 非浮层状态：分段导航方向键
    var tabList = e.target && e.target.closest ? e.target.closest('[role="tablist"]') : null;
    if (tabList && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End')) {
      e.preventDefault();
      var order = ['today', 'plans', 'materials'];
      var curKey = e.target.getAttribute('data-tab') || state.tab;
      var idx = order.indexOf(curKey);
      if (idx === -1) idx = 0;
      var nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % order.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + order.length) % order.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = order.length - 1;
      var nextKey = order[nextIdx];
      switchTab(nextKey);
      var nextBtn = document.getElementById('tab-' + nextKey);
      if (nextBtn) focusPrevent(nextBtn);
      return;
    }

    // 4. 详情更多菜单键盘上下与 Esc
    if (state.moreMenuOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        state.moreMenuOpen = false;
        renderMain();
        var moreBtn = document.querySelector('[data-action="toggle-more-menu"]');
        if (moreBtn) focusPrevent(moreBtn);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        var menuBtns = document.querySelectorAll('.kp-menu button');
        if (menuBtns.length) {
          e.preventDefault();
          var mi = Array.prototype.indexOf.call(menuBtns, document.activeElement);
          mi = e.key === 'ArrowDown' ? (mi + 1) % menuBtns.length : (mi - 1 + menuBtns.length) % menuBtns.length;
          focusPrevent(menuBtns[mi]);
        }
      }
    }
  });

  /* ==================== Hash 监听与初始化 ==================== */
  window.addEventListener('hashchange', function () {
    var k = hashDemoKey() || 'today';
    if (!isValidDemoKey(k)) k = 'today';
    if (k !== state.demoKey) applyDemo(k, { updateHash: false });
  });

  var initialKey = hashDemoKey() || 'today';
  if (!isValidDemoKey(initialKey)) initialKey = 'today';
  applyDemo(initialKey, { updateHash: !location.hash });

  // 暴露只读测试辅助（供无依赖 CDP 自检读取内部状态，不影响界面）
  window.__kpProto = {
    getDemoKey: function () { return state.demoKey; },
    getBadgeCount: pendingMandatoryCount,
    getStateSnapshot: function () {
      return { demoKey: state.demoKey, isParent: state.isParent, tab: state.tab, todayMode: state.todayMode, prefs: JSON.parse(JSON.stringify(state.prefs)), cycle: JSON.parse(JSON.stringify(state.cycle)) };
    }
  };
})();
