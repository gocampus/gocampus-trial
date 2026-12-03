/*
 * 고캠퍼스 체험 페이지 — 화면 전환, 지문 생성 요청, 결과 표시, 복사
 * 화면: ① interest → ② detail → ③ grade → ④ loading → ⑤ result
 */
(function () {
  'use strict';

  // ---------- 설정 ----------
  var MAX_TRIALS = 3;                                  // 1인 체험 횟수 (브라우저 기준)
  var CLIENT_TIMEOUT_MS = 45000;                       // 지문 생성 대기 한도
  var GRADES = ['초5', '초6', '중1', '중2', '중3', '기타'];
  var CUSTOM = '직접 입력';
  var INTERESTS = [
    { key: '게임', emoji: '🎮', color: '#DF6B35' },
    { key: '연예인', emoji: '🎤', color: '#2595D0' },
    { key: 'SNS', emoji: '📱', color: '#C462BD' },
    { key: '스포츠', emoji: '⚽', color: '#22A055' },
    { key: 'Youtube', emoji: '▶️', color: '#3A72CF' },
    { key: '웹툰', emoji: '📚', color: '#1597C7' }
  ];
  var LOADING_MSGS = [
    '관심사에 맞는 글감을 찾고 있어요',
    '학년에 맞게 문장을 다듬고 있어요',
    '읽기 좋은 제목을 붙이고 있어요',
    '거의 다 됐어요!'
  ];
  var STEP_OF = { interest: 1, detail: 2, grade: 3 };
  var PREV_OF = { detail: 'interest', grade: 'detail' };

  // ---------- 서버 요청 (미리보기에서는 window.GC_API 로 대체) ----------
  function postJson(url, payload, signal) {
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: signal
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        // 지문 생성은 스트리밍 응답이라 실패해도 200으로 오고, 본문에 { code } 가 담겨 옴
        if (!res.ok || (data && data.code && !data.title && !data.ok)) {
          var err = new Error(data.code || ('http_' + res.status));
          err.code = data.code || ('http_' + res.status);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }
  var api = window.GC_API || {
    generate: function (payload, signal) { return postJson('/api/generate', payload, signal); },
    apply: function (payload) { return postJson('/api/apply', payload); }
  };

  // ---------- 저장 (브라우저) ----------
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 */ } }
  };

  // ---------- 상태 ----------
  var params = new URLSearchParams(location.search);
  var utm = (params.get('utm_source') || 'direct').replace(/[^\w-]/g, '').slice(0, 40) || 'direct';
  var last = store.get('gc_trial_last', {}) || {};
  var state = {
    screen: 'interest',
    interest: null,
    detail: '',
    grade: last.grade || '',
    result: null,
    used: Number(store.get('gc_trial_used', 0)) || 0,
    applied: !!store.get('gc_trial_applied', false),
    ctaPosition: 'cta_main',
    controller: null,
    timedOut: false,
    msgTimer: null
  };

  // ---------- 요소 ----------
  var $ = function (id) { return document.getElementById(id); };
  var screens = {};
  Array.prototype.forEach.call(document.querySelectorAll('[data-screen]'), function (el) {
    screens[el.getAttribute('data-screen')] = el;
  });
  var el = {
    back: $('backBtn'), steps: $('steps'), stepsText: $('stepsText'),
    tiles: $('tiles'), customBtn: $('customBtn'),
    picked: $('pickedChip'), detail: $('detail'), detailHint: $('detailHint'), detailCount: $('detailCount'), detailNext: $('detailNext'),
    grade: $('grade'), generateBtn: $('generateBtn'), gradeRemain: $('gradeRemain'),
    loadingBox: $('loadingBox'), loadingMsg: $('loadingMsg'), errorBox: $('errorBox'),
    errorTitle: $('errorTitle'), errorMsg: $('errorMsg'), retryBtn: $('retryBtn'), restartBtn: $('restartBtn'),
    resultHeading: $('resultHeading'), passageBand: $('passageBand'), passageMeta: $('passageMeta'),
    passageTitle: $('passageTitle'), passageBody: $('passageBody'), copyBtn: $('copyBtn'),
    ctaLead: $('ctaLead'), limitNote: $('limitNote'), applyBtn: $('applyBtn'), ctaSub: $('ctaSub'),
    remakeBox: $('remakeBox'), remakeBtn: $('remakeBtn'), remainText: $('remainText'),
    toast: $('toast')
  };

  // ---------- 화면 전환 ----------
  var historyOk = true;
  function show(name) {
    Object.keys(screens).forEach(function (k) { screens[k].hidden = k !== name; });
    state.screen = name;

    var step = STEP_OF[name];
    el.steps.hidden = !step;
    if (step) {
      el.stepsText.textContent = step + ' / 3';
      Array.prototype.forEach.call(el.steps.querySelectorAll('i'), function (bar, i) {
        bar.classList.toggle('on', i < step);
      });
    }
    el.back.hidden = !PREV_OF[name];

    window.scrollTo(0, 0);
    var h = Array.prototype.filter.call(screens[name].querySelectorAll('h1'), function (x) {
      return x.offsetParent !== null;
    })[0];
    if (h) { try { h.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
  }

  function go(name, mode) {
    show(name);
    try {
      if (mode === 'replace') history.replaceState({ s: name }, '');
      else if (mode !== 'none') history.pushState({ s: name }, '');
    } catch (e) { historyOk = false; }
  }

  window.addEventListener('popstate', function (e) {
    var target = (e.state && e.state.s) || 'interest';
    if (state.screen === 'loading') abortGeneration();
    if (target === 'loading') target = 'grade';
    if (target === 'result' && !state.result && remaining() > 0) target = 'interest';
    prepare(target);
    show(target);
  });

  el.back.addEventListener('click', function () {
    var prev = PREV_OF[state.screen];
    if (!prev) return;
    if (historyOk && history.state && history.state.s === state.screen) history.back();
    else { prepare(prev); go(prev, 'replace'); }
  });

  // 화면에 들어가기 전에 입력값을 반영
  function prepare(name) {
    if (name === 'interest') renderTiles();
    if (name === 'detail') renderDetail();
    if (name === 'grade') renderGrade();
  }

  // ---------- ① 관심사 ----------
  function renderTiles() {
    el.tiles.innerHTML = '';
    INTERESTS.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tile';
      b.style.setProperty('--c', it.color);
      b.setAttribute('aria-pressed', String(state.interest === it.key));
      b.innerHTML = '<span class="emoji" aria-hidden="true">' + it.emoji + '</span><span>' + it.key + '</span>';
      b.addEventListener('click', function () { pickInterest(it.key); });
      el.tiles.appendChild(b);
    });
    el.customBtn.setAttribute('aria-pressed', String(state.interest === CUSTOM));
  }

  function pickInterest(key) {
    if (state.interest !== key) state.detail = '';
    state.interest = key;
    renderDetail();
    go('detail');
  }
  el.customBtn.addEventListener('click', function () { pickInterest(CUSTOM); });

  // ---------- ② 구체적 입력 ----------
  function isCustom() { return state.interest === CUSTOM; }

  function renderDetail() {
    el.picked.innerHTML = '선택한 관심사<b>' + (isCustom() ? '직접 입력' : escapeHtml(state.interest || '')) + '</b>';
    el.detail.value = state.detail;
    el.detail.placeholder = isCustom()
      ? '자녀가 좋아하는 것을 적어 주세요'
      : '자녀가 좋아하는 것을 자유롭게 적어 주세요';
    el.detailHint.innerHTML = isCustom() ? '<span class="req">필수 입력이에요</span>' : '비워 두셔도 괜찮아요';
    updateDetail();
  }

  function updateDetail() {
    state.detail = el.detail.value;
    el.detailCount.textContent = el.detail.value.length + '/100';
    el.detailNext.disabled = isCustom() && el.detail.value.trim().length < 2;
  }
  el.detail.addEventListener('input', updateDetail);
  el.detailNext.addEventListener('click', function () {
    state.detail = el.detail.value.trim();
    renderGrade();
    go('grade');
  });

  // ---------- ③ 학년 ----------
  GRADES.forEach(function (g) {
    var o = document.createElement('option');
    o.value = g; o.textContent = g;
    el.grade.appendChild(o);
  });

  function remaining() { return Math.max(0, MAX_TRIALS - state.used); }

  function renderGrade() {
    el.grade.value = state.grade || '';
    el.grade.classList.toggle('empty', !el.grade.value);
    el.generateBtn.disabled = !el.grade.value;
    el.gradeRemain.textContent = '무료 체험 ' + MAX_TRIALS + '회 중 ' + remaining() + '회 남았어요';
  }
  el.grade.addEventListener('change', function () {
    state.grade = el.grade.value;
    el.grade.classList.toggle('empty', !el.grade.value);
    el.generateBtn.disabled = !el.grade.value;
  });
  el.generateBtn.addEventListener('click', generate);

  // ---------- ④ 생성 ----------
  function startMessages() {
    var i = 0;
    el.loadingMsg.textContent = LOADING_MSGS[0];
    clearInterval(state.msgTimer);
    state.msgTimer = setInterval(function () {
      if (i >= LOADING_MSGS.length - 1) { clearInterval(state.msgTimer); return; }
      i += 1;
      el.loadingMsg.style.opacity = '0';
      setTimeout(function () {
        el.loadingMsg.textContent = LOADING_MSGS[i];
        el.loadingMsg.style.opacity = '1';
      }, 200);
    }, 3200);
  }

  function abortGeneration() {
    clearInterval(state.msgTimer);
    if (state.controller) {
      var c = state.controller;
      state.controller = null;
      c.abort();
    }
  }

  function setLoadingView(isError) {
    el.loadingBox.hidden = isError;
    el.errorBox.hidden = !isError;
  }

  function generate() {
    if (remaining() <= 0) { showLimitOnly(); return; }

    abortGeneration();
    setLoadingView(false);
    go('loading');
    startMessages();

    var controller = new AbortController();
    state.controller = controller;
    state.timedOut = false;
    var timer = setTimeout(function () { state.timedOut = true; controller.abort(); }, CLIENT_TIMEOUT_MS);

    var payload = {
      interest: state.interest,
      detail: (state.detail || '').trim(),
      grade: state.grade
    };

    api.generate(payload, controller.signal)
      .then(function (data) {
        clearTimeout(timer);
        if (state.controller !== controller) return;      // 사용자가 취소함
        state.controller = null;
        clearInterval(state.msgTimer);
        if (!data || !data.title || !data.paragraphs || !data.paragraphs.length) throw Object.assign(new Error('empty'), { code: 'empty' });

        state.used += 1;
        store.set('gc_trial_used', state.used);
        store.set('gc_trial_last', { grade: state.grade, interest: state.interest, detail: payload.detail });
        state.result = data;
        renderResult();
        go('result', 'replace');
      })
      .catch(function (err) {
        clearTimeout(timer);
        if (state.controller !== controller && !state.timedOut) return;   // 사용자가 '다시 입력하기'로 취소
        state.controller = null;
        clearInterval(state.msgTimer);
        handleError(err);
      });
  }

  function handleError(err) {
    var code = (err && err.code) || '';
    if (code === 'limit_reached') {
      state.used = MAX_TRIALS;
      store.set('gc_trial_used', state.used);
      showLimitOnly();
      return;
    }
    var title = '지문을 만들지 못했어요';
    var msg = '잠시 후 다시 시도해 주세요.';
    var canRetry = true;
    if (state.timedOut || code === 'timeout') {
      msg = '생성 시간이 길어지고 있어요. 다시 시도해 주세요.';
    } else if (code === 'unsafe_topic') {
      title = '이 주제로는 지문을 만들기 어려워요';
      msg = '다른 관심사를 골라 주시면 바로 만들어 드릴게요.';
      canRetry = false;
    } else if (code === 'unclear_topic' || code === 'invalid_input') {
      title = '관심사를 조금 더 알려 주세요';
      msg = '관심사를 구체적으로 적어 주시면 더 잘 맞는 지문을 만들 수 있어요.';
      canRetry = false;
    }
    el.errorTitle.textContent = title;
    el.errorMsg.textContent = msg;
    el.retryBtn.parentElement.hidden = !canRetry;
    setLoadingView(true);
    try { el.errorTitle.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }

  el.retryBtn.addEventListener('click', generate);
  el.restartBtn.addEventListener('click', function () {
    abortGeneration();
    prepare('interest');
    go('interest');
  });

  // ---------- ⑤ 결과 ----------
  function interestLabel() {
    return state.interest && state.interest !== CUSTOM ? state.interest : '';
  }

  function renderResult() {
    var r = state.result;
    el.resultHeading.innerHTML = '<em>완성된 지문</em>을 확인해 보세요!';
    el.passageBand.hidden = false;

    el.passageMeta.innerHTML = '';
    [state.grade, interestLabel() || '직접 입력'].forEach(function (t) {
      if (!t) return;
      var s = document.createElement('span');
      s.className = 'chip';
      s.textContent = t;
      el.passageMeta.appendChild(s);
    });
    el.passageTitle.textContent = r.title;
    el.passageBody.innerHTML = '';
    r.paragraphs.forEach(function (p) {
      var para = document.createElement('p');
      para.textContent = p;
      el.passageBody.appendChild(para);
    });
    renderCta(true);
  }

  // 지문 없이 체험 횟수 소진 안내만 보여 줄 때
  function showLimitOnly(mode) {
    var navMode = mode || (state.screen === 'loading' ? 'replace' : 'push');
    abortGeneration();
    state.result = null;
    if (!state.interest && last.interest) { state.interest = last.interest; state.detail = last.detail || ''; }
    if (!state.grade && last.grade) state.grade = last.grade;
    el.resultHeading.innerHTML = '<em>무료 체험 지문</em>을<br>모두 확인하셨어요!';
    el.passageBand.hidden = true;
    renderCta(false);
    go('result', navMode);
  }

  function renderCta(hasPassage) {
    var left = remaining();
    var label = interestLabel();
    if (hasPassage && label) {
      el.ctaLead.innerHTML = '오늘 만든 ‘' + escapeHtml(label) + '’ 지문처럼,<br><em>매일 아이 관심사에 맞춘 지문</em>을<br>받아 보세요';
    } else if (hasPassage) {
      el.ctaLead.innerHTML = '오늘 만든 지문처럼,<br><em>매일 아이 관심사에 맞춘 지문</em>을<br>받아 보세요';
    } else {
      el.ctaLead.innerHTML = '<em>매일 아이 관심사에 맞춘 지문</em>을<br>받아 보세요';
    }

    var limit = left <= 0;
    el.limitNote.hidden = !limit;
    el.remakeBox.hidden = limit;
    el.remainText.textContent = '남은 체험 횟수 ' + left + '회';
    state.ctaPosition = limit ? 'cta_limit' : 'cta_main';
    renderApplyButton();
  }

  function renderApplyButton() {
    el.applyBtn.disabled = state.applied;
    el.applyBtn.classList.toggle('done', state.applied);
    el.applyBtn.textContent = state.applied ? '✓ 신청 완료' : '1주일 무료체험 신청하기';
    el.ctaSub.textContent = '곧 무료체험 안내를 보내 드릴게요';
    el.ctaSub.hidden = !state.applied;          // 신청 완료 후에만 안내 문구 표시
  }

  el.applyBtn.addEventListener('click', function () {
    if (state.applied) return;
    window.ApplyModal.open({
      api: api,
      grade: state.grade,
      interest: state.interest || '',
      detail: (state.detail || '').trim(),
      passageTitle: state.result ? state.result.title : '',
      ctaPosition: state.ctaPosition,
      utmSource: utm,
      onApplied: function () {
        state.applied = true;
        store.set('gc_trial_applied', true);
        renderApplyButton();
      }
    });
  });

  el.remakeBtn.addEventListener('click', function () {
    state.interest = null;
    state.detail = '';
    state.result = null;
    prepare('interest');
    go('interest');
  });

  // ---------- 복사 ----------
  function passageText() {
    var r = state.result;
    return r ? r.title + '\n\n' + r.paragraphs.join('\n\n') : '';
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('copy_failed'));
    });
  }

  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2400);
  }

  el.copyBtn.addEventListener('click', function () {
    copyText(passageText())
      .then(function () { toast('지문이 복사되었어요'); })
      .catch(function () { toast('복사하지 못했어요. 지문을 길게 눌러 복사해 주세요'); });
  });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  // ---------- 시작 ----------
  renderTiles();
  if (remaining() <= 0) {
    showLimitOnly('replace');
  } else {
    go('interest', 'replace');
  }
})();
