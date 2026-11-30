/**
 * 고캠퍼스 체험 페이지 — 신청 내역 기록용 Apps Script
 *
 * 설치 순서는 README.md의 "3. Google 스프레드시트 연결"을 따라 주세요.
 *
 * 스크립트 속성 (프로젝트 설정 > 스크립트 속성)
 *   SHEET_SECRET  (필수) Netlify 환경 변수 SHEET_SECRET 과 같은 값
 *   NOTIFY_EMAIL  (선택) 새 신청이 들어오면 알림을 받을 이메일 (이름·연락처는 메일에 넣지 않음)
 */

var SHEET_NAME = '신청내역';
var HEADERS = [
  '신청일시', '학생명', '보호자 연락처', '학년', '관심사', '관심사 상세',
  '체험 지문 제목', '신청 위치', '유입 경로', '개인정보 동의', '처리 상태', '메모'
];
var STATUS_LIST = ['접수', '연락 완료', 'Test 응시', '체험 중', '등록', '보류'];
var DUPLICATE_HOURS = 24;   // 같은 연락처 재신청을 막는 시간
var RETENTION_DAYS = 365;   // 보유 기간 (1년 후 파기)

/** 체험 페이지(Netlify 함수)에서 보낸 신청을 한 줄로 기록 */
function doPost(e) {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('SHEET_SECRET');

  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, code: 'bad_request' });
  }
  if (!secret || body.secret !== secret) return out_({ ok: false, code: 'unauthorized' });

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return out_({ ok: false, code: 'busy' });
  try {
    var sheet = getSheet_();
    var now = new Date();
    var phone = safe_(body.phone);

    if (isDuplicate_(sheet, phone, now)) return out_({ ok: false, code: 'duplicate' });

    sheet.appendRow([
      now,
      safe_(body.studentName),
      phone,
      safe_(body.grade),
      safe_(body.interest),
      safe_(body.detail),
      safe_(body.passageTitle),
      safe_(body.ctaPosition),
      safe_(body.utmSource),
      Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') + ' · ' + safe_(body.consentVersion),
      '접수',
      ''
    ]);

    notify_(props.getProperty('NOTIFY_EMAIL'), body);
    return out_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

/** 배포 주소를 브라우저로 열었을 때 연결 확인용 */
function doGet() {
  return out_({ ok: true, service: 'gocampus-trial-apply' });
}

/** 처음 한 번 실행: 시트 만들기 + 매일 새벽 3시 오래된 신청 삭제 예약 */
function setup() {
  getSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'purgeOldRows') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('purgeOldRows').timeBased().everyDays(1).atHour(3).create();
}

/** 보유 기간(1년)이 지난 신청 삭제 — setup()이 매일 자동 실행되게 예약함 */
function purgeOldRows() {
  var sheet = getSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return;
  var cutoff = Date.now() - RETENTION_DAYS * 24 * 3600 * 1000;
  var dates = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = dates.length - 1; i >= 0; i--) {
    var d = dates[i][0];
    if (d instanceof Date && d.getTime() < cutoff) sheet.deleteRow(i + 2);
  }
}

// ---------- 내부 함수 ----------

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#EEF2FF');
    sheet.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
    sheet.getRange('C:C').setNumberFormat('@');   // 연락처 앞자리 0 유지
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUS_LIST, true).build();
    sheet.getRange(2, 11, sheet.getMaxRows() - 1, 1).setDataValidation(rule);
    sheet.setColumnWidth(1, 140);
    sheet.setColumnWidth(6, 220);
    sheet.setColumnWidth(7, 200);
  }
  return sheet;
}

function isDuplicate_(sheet, phone, now) {
  var last = sheet.getLastRow();
  if (last < 2 || !phone) return false;
  var n = Math.min(300, last - 1);
  var rows = sheet.getRange(last - n + 1, 1, n, 3).getValues();
  var since = now.getTime() - DUPLICATE_HOURS * 3600 * 1000;
  return rows.some(function (r) {
    return String(r[2]) === phone && r[0] instanceof Date && r[0].getTime() >= since;
  });
}

/** 시트 수식 실행 방지(=, +, -, @ 로 시작하는 값) + 길이 제한 */
function safe_(v) {
  var s = v === null || v === undefined ? '' : String(v).slice(0, 200);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function notify_(email, body) {
  if (!email) return;
  try {
    MailApp.sendEmail(
      email,
      '[고캠퍼스] 체험 페이지 신청이 접수되었어요',
      '새 신청이 1건 접수되었어요.\n\n' +
      '학년: ' + safe_(body.grade) + '\n' +
      '관심사: ' + safe_(body.interest) + '\n\n' +
      '이름과 연락처는 스프레드시트에서 확인해 주세요.\n' +
      SpreadsheetApp.getActiveSpreadsheet().getUrl()
    );
  } catch (err) {
    // 알림 실패는 신청 저장에 영향을 주지 않음
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
