/*
 * 고캠퍼스 체험 페이지 — 신청 팝업
 * ApplyModal.open(context) 로 열고, 신청이 끝나면 context.onApplied() 를 호출합니다.
 *
 * context = {
 *   api,            // { apply(payload) } — trial.js 에서 전달
 *   grade,          // '초5' 등
 *   interest,       // '연예인' | '직접 입력' | ''
 *   detail,         // 구체적 설명 (없으면 '')
 *   passageTitle,   // 생성된 지문 제목 (없으면 '')
 *   ctaPosition,    // 'cta_main' | 'cta_limit'
 *   utmSource,      // 유입 경로
 *   onApplied       // 신청 완료 후 호출
 * }
 */
(function () {
  'use strict';

  var GRADES = ['초5', '초6', '중1', '중2', '중3', '기타'];
  var CONSENT_VERSION = 'v1';
  var NAME_RE = /^[가-힣a-zA-Z·\s]{2,20}$/;
  var PHONE_RE = /^01[016789]-\d{3,4}-\d{4}$/;

  var $ = function (id) { return document.getElementById(id); };
  var modal = $('applyModal');
  var sheet = modal.querySelector('.modal-sheet');
  var formView = $('applyFormView');
  var doneView = $('applyDoneView');
  var form = $('applyForm');
  var gradeSel = $('apGrade');
  var interestEl = $('apInterest');
  var nameInput = $('apName');
  var phoneInput = $('apPhone');
  var hpInput = $('apWebsite');
  var consentInput = $('apConsent');
  var consentToggle = $('consentToggle');
  var consentDetail = $('consentDetail');
  var errorEl = $('apError');
  var submitBtn = $('apSubmit');

  var ctx = null;
  var lastFocus = null;
  var submitting = false;
  var completed = false;
  var touched = { name: false, phone: false };

  GRADES.forEach(function (g) {
    var o = document.createElement('option');
    o.value = g; o.textContent = g;
    gradeSel.appendChild(o);
  });

  function formatPhone(value) {
    var d = String(value).replace(/\D/g, '').slice(0, 11);
    if (d.length < 4) return d;
    if (d.length < 8) return d.slice(0, 3) + '-' + d.slice(3);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  }

  function nameValid() { return NAME_RE.test(nameInput.value.trim()); }
  function phoneValid() { return PHONE_RE.test(phoneInput.value); }

  function refresh() {
    var nOk = nameValid();
    var pOk = phoneValid();
    setFieldError(nameInput, $('apNameError'), touched.name && !nOk);
    setFieldError(phoneInput, $('apPhoneError'), touched.phone && !pOk);
    submitBtn.disabled = submitting || !(nOk && pOk && consentInput.checked && gradeSel.value);
  }

  function setFieldError(input, el, show) {
    el.hidden = !show;
    if (show) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  }

  function interestText(c) {
    if (!c.interest && !c.detail) return '-';
    var label = c.interest || '';
    if (c.detail) {
      var d = c.detail.length > 40 ? c.detail.slice(0, 40) + '…' : c.detail;
      return label + '<small>“' + escapeHtml(d) + '”</small>';
    }
    return escapeHtml(label);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function open(context) {
    ctx = context || {};
    lastFocus = document.activeElement;

    if (!completed) {
      formView.hidden = false;
      doneView.hidden = true;
      showError('');
    }
    gradeSel.value = GRADES.indexOf(ctx.grade) >= 0 ? ctx.grade : '';
    interestEl.innerHTML = interestText(ctx);

    modal.hidden = false;
    document.documentElement.classList.add('modal-open');
    refresh();
    setTimeout(function () {
      (completed ? doneView.querySelector('[data-close]') : (nameInput.value ? submitBtn : nameInput)).focus();
    }, 50);
  }

  function close() {
    if (submitting) return;
    modal.hidden = true;
    document.documentElement.classList.remove('modal-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function finish(title, msg) {
    completed = true;
    $('doneTitle').textContent = title;
    $('doneMsg').textContent = msg;
    formView.hidden = true;
    doneView.hidden = false;
    doneView.querySelector('[data-close]').focus();
    if (ctx && typeof ctx.onApplied === 'function') ctx.onApplied();
  }

  // ---------- 입력 이벤트 ----------
  nameInput.addEventListener('input', refresh);
  nameInput.addEventListener('blur', function () { touched.name = !!nameInput.value; refresh(); });
  phoneInput.addEventListener('input', function () {
    phoneInput.value = formatPhone(phoneInput.value);
    refresh();
  });
  phoneInput.addEventListener('blur', function () { touched.phone = !!phoneInput.value; refresh(); });
  consentInput.addEventListener('change', refresh);
  gradeSel.addEventListener('change', refresh);

  consentToggle.addEventListener('click', function () {
    var openNow = consentDetail.hidden;
    consentDetail.hidden = !openNow;
    consentToggle.setAttribute('aria-expanded', String(openNow));
    consentToggle.textContent = openNow ? '접기' : '내용 보기';
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    touched.name = touched.phone = true;
    refresh();
    if (submitBtn.disabled || submitting) return;

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '신청 중…';
    showError('');

    var payload = {
      studentName: nameInput.value.trim(),
      phone: phoneInput.value,
      grade: gradeSel.value,
      interest: ctx.interest || '',
      detail: ctx.detail || '',
      passageTitle: ctx.passageTitle || '',
      ctaPosition: ctx.ctaPosition || 'cta_main',
      utmSource: ctx.utmSource || 'direct',
      consent: consentInput.checked,
      consentVersion: CONSENT_VERSION,
      website: hpInput.value
    };

    Promise.resolve()
      .then(function () { return ctx.api.apply(payload); })
      .then(function () {
        submitting = false;
        finish('신청이 완료되었어요', '입력하신 연락처로 무료체험 안내를 보내 드릴게요.');
      })
      .catch(function (err) {
        submitting = false;
        submitBtn.textContent = '신청하기';
        var code = err && err.code;
        if (code === 'duplicate') {
          finish('이미 신청이 접수되어 있어요', '같은 연락처로 접수된 신청이 있어요. 곧 무료체험 안내를 보내 드릴게요.');
          return;
        }
        if (code === 'invalid_input') showError('입력한 내용을 다시 확인해 주세요.');
        else showError('신청을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
        refresh();
      });
  });

  // ---------- 닫기·키보드 ----------
  modal.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) close();
  });
  document.addEventListener('keydown', function (e) {
    if (modal.hidden) return;
    if (e.key === 'Escape') { close(); return; }
    if (e.key !== 'Tab') return;
    var items = Array.prototype.filter.call(
      sheet.querySelectorAll('button, input, select, textarea, [href]'),
      function (el) { return !el.disabled && el.offsetParent !== null && el.tabIndex !== -1; }
    );
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  window.ApplyModal = { open: open, close: close };
})();
