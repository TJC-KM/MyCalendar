// 測 gas/Code.js 的規則：node dev/test.js
const assert = require('assert');
const { createGas } = require('./fake-gas');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok  ' + name);
}

function settingValue(gas, name) {
  const row = gas.spreadsheet.getSheetByName('設定').cells.find((r) => r[0] === name);
  return row ? row[1] : undefined;
}

function freshGas() {
  const gas = createGas();
  gas.context.setup();
  gas.key = settingValue(gas, '鑰匙');
  return gas;
}

function call(gas, who, action, data) {
  return gas.post(Object.assign({ action, who, key: gas.key }, data || {}));
}

const A = '老公';
const B = '老婆';
const base = { title: '吃晚餐', startDate: '2030-01-10', startTime: '18:30', endTime: '20:00', location: '老地方', who: '兩人', note: '' };

test('setup 把舊的工作表1 改成活動、表頭換新', () => {
  const gas = createGas();
  gas.spreadsheet.sheets[0].cells = [['id', 'date', 'time', 'title', 'confirmed']];
  gas.context.setup();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  assert.ok(sheet);
  assert.strictEqual(gas.spreadsheet.getSheetByName('工作表1'), null);
  assert.strictEqual(sheet.cells[0][0], 'ID');
  assert.strictEqual(sheet.cells[0].length, 19);
  assert.ok(sheet.cells[0].includes('時段'));
  assert.ok(sheet.cells[0].includes('類別'));
  assert.ok(!sheet.cells[0].includes('confirmed'));
  const setting = gas.spreadsheet.getSheetByName('設定');
  assert.deepStrictEqual(setting.cells.map((r) => r[0]), ['項目', '成員1', '成員2', '成員1的家', '成員2的家', '鑰匙', '秘密連結']);
  assert.deepStrictEqual(gas.spreadsheet.getSheetByName('待辦').cells[0].slice(0, 3), ['ID', '內容', '負責']);
  const holidays = gas.spreadsheet.getSheetByName('節日').cells;
  assert.deepStrictEqual(holidays[0], ['節日', '規則', '起始年', '起始年去', '固定日期', '說明', '2027', '2028']);
  assert.deepStrictEqual(holidays.map((r) => r[0]).slice(1), ['除夕', '初一', '初二', '母親節', '端午', '父親節', '中秋']);
});

test('舊的活動分頁（沒有時段欄）跑 setup 會在最後補上，原有資料不動', () => {
  const gas = createGas();
  gas.context.setup();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  const oldHeader = sheet.cells[0].filter((h) => h !== '時段');
  const row = oldHeader.map(() => '');
  row[oldHeader.indexOf('ID')] = 'old1';
  row[oldHeader.indexOf('開始日期')] = '2030-01-05';
  row[oldHeader.indexOf('開始時間')] = '19:00';
  row[oldHeader.indexOf('標題')] = '舊資料';
  sheet.cells = [oldHeader, row];
  gas.context.setup();
  assert.strictEqual(sheet.cells[0][sheet.cells[0].length - 1], '時段');
  assert.strictEqual(sheet.cells[1][oldHeader.indexOf('標題')], '舊資料');
  gas.key = settingValue(gas, '鑰匙');
  const ev = call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).events[0];
  assert.strictEqual(ev.period, '晚上');
});

test('沒跑 setup 也能用：讀資料時自動補「時段」欄和「待辦」分頁', () => {
  const gas = freshGas();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  const oldHeader = sheet.cells[0].filter((h) => h !== '時段');
  const row = oldHeader.map(() => '');
  row[oldHeader.indexOf('ID')] = 'old1';
  row[oldHeader.indexOf('開始日期')] = '2030-01-05';
  row[oldHeader.indexOf('標題')] = '舊資料';
  sheet.cells = [oldHeader, row];
  gas.spreadsheet.sheets = gas.spreadsheet.sheets.filter((s) => s.name !== '待辦');
  const res = call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' });
  assert.ok(res.ok, res.error);
  assert.strictEqual(res.events[0].title, '舊資料');
  assert.deepStrictEqual(res.tasks, []);
  assert.ok(sheet.cells[0].includes('時段'));
  assert.ok(gas.spreadsheet.getSheetByName('待辦'));
  assert.ok(call(gas, A, 'taskSave', { task: { text: '第一件' } }).ok);
});

test('時段：只選時段不填時間；有開始時間就依時間決定時段', () => {
  const gas = freshGas();
  const morning = call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '', endTime: '', period: '上午' }) }).event;
  assert.strictEqual(morning.period, '上午');
  assert.strictEqual(morning.startTime, '');
  const wrong = call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '14:00', endTime: '', period: '晚上' }) }).event;
  assert.strictEqual(wrong.period, '下午');
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '', endTime: '', period: '半夜' }) }).ok, false);
  const allDay = call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '', endTime: '', period: '' }) }).event;
  assert.strictEqual(allDay.period, '');
});

test('時段改了算改內容：要對方重新確認，紀錄寫時間', () => {
  const gas = freshGas();
  let ev = call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '', endTime: '', period: '上午' }) }).event;
  ev = call(gas, B, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt }).event;
  ev = call(gas, B, 'save', { event: Object.assign({}, ev, { period: '晚上' }), baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '待確認');
  assert.strictEqual(ev.proposedBy, B);
  assert.match(ev.log, /時間 上午→晚上$/);
});

test('待辦：新增、清單、打勾、取消打勾、修改、刪除', () => {
  const gas = freshGas();
  const created = call(gas, A, 'taskSave', { task: { text: '買衛生紙', who: B, dueDate: '2030/1/9' } });
  assert.ok(created.ok, created.error);
  assert.strictEqual(created.task.dueDate, '2030-01-09');
  assert.strictEqual(created.task.createdBy, A);
  let list = call(gas, B, 'list', { from: '2030-01-01', to: '2030-01-31' }).tasks;
  assert.strictEqual(list.length, 1);
  const done = call(gas, B, 'taskDone', { id: created.task.id, done: true }).task;
  assert.strictEqual(done.done, 'Y');
  assert.strictEqual(done.doneBy, B);
  const undone = call(gas, A, 'taskDone', { id: created.task.id, done: false }).task;
  assert.strictEqual(undone.done, '');
  assert.strictEqual(undone.doneBy, '');
  const edited = call(gas, A, 'taskSave', { task: { id: created.task.id, text: '買衛生紙兩串', who: '兩人', dueDate: '' } }).task;
  assert.strictEqual(edited.text, '買衛生紙兩串');
  assert.strictEqual(edited.dueDate, '');
  call(gas, A, 'taskSave', { task: { text: '第二件' } });
  assert.strictEqual(call(gas, A, 'taskDelete', { id: created.task.id }).ok, true);
  list = call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).tasks;
  assert.deepStrictEqual(list.map((t) => t.text), ['第二件']);
  assert.strictEqual(call(gas, A, 'taskDone', { id: created.task.id, done: true }).code, 'STALE');
});

test('待辦：內容空白、負責亂填擋下；完成超過 30 天不回傳', () => {
  const gas = freshGas();
  assert.strictEqual(call(gas, A, 'taskSave', { task: { text: '  ' } }).ok, false);
  assert.strictEqual(call(gas, A, 'taskSave', { task: { text: 'x', who: '隔壁' } }).ok, false);
  const task = call(gas, A, 'taskSave', { task: { text: '舊的' } }).task;
  call(gas, A, 'taskDone', { id: task.id, done: true });
  const sheet = gas.spreadsheet.getSheetByName('待辦');
  sheet.cells[1][sheet.cells[0].indexOf('完成時間')] = '2000-01-01 10:00:00';
  assert.strictEqual(call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).tasks.length, 0);
});

test('setup 產生 32 碼鑰匙與秘密連結', () => {
  const gas = freshGas();
  assert.match(gas.key, /^[0-9a-f]{32}$/);
  assert.strictEqual(settingValue(gas, '秘密連結'), 'https://tjc-km.github.io/MyCalendar/#k=' + gas.key);
});

test('setup 重複執行：不重複加設定列、不換鑰匙、不清資料', () => {
  const gas = freshGas();
  gas.spreadsheet.getSheetByName('設定').cells[1][1] = '阿明';
  call(gas, '阿明', 'save', { event: base });
  gas.context.setup();
  assert.strictEqual(gas.spreadsheet.getSheetByName('設定').getLastRow(), 7);
  assert.strictEqual(settingValue(gas, '成員1'), '阿明');
  assert.strictEqual(settingValue(gas, '鑰匙'), gas.key);
  assert.strictEqual(gas.spreadsheet.getSheetByName('活動').getLastRow(), 2);
});

test('鑰匙清空再 setup 會換新的，舊連結失效', () => {
  const gas = freshGas();
  const oldKey = gas.key;
  const setting = gas.spreadsheet.getSheetByName('設定');
  setting.cells.find((r) => r[0] === '鑰匙')[1] = '';
  assert.strictEqual(call(gas, A, 'hello').code, 'NO_KEY');
  gas.context.setup();
  gas.key = settingValue(gas, '鑰匙');
  assert.notStrictEqual(gas.key, oldKey);
  assert.ok(settingValue(gas, '秘密連結').endsWith(gas.key));
  assert.strictEqual(gas.post({ action: 'hello', key: oldKey }).code, 'KEY');
});

test('沒帶鑰匙、鑰匙錯都擋下；hello 回名字；名字不對擋下', () => {
  const gas = freshGas();
  assert.strictEqual(gas.post({ action: 'hello' }).code, 'KEY');
  assert.strictEqual(gas.post({ action: 'list', who: A, key: 'wrong', from: '2030-01-01', to: '2030-01-31' }).code, 'KEY');
  const hello = gas.post({ action: 'hello', key: gas.key });
  assert.ok(hello.ok, hello.error);
  assert.deepStrictEqual(hello.members, [A, B]);
  assert.strictEqual(hello.key, undefined);
  assert.strictEqual(call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).ok, true);
  assert.strictEqual(call(gas, '路人', 'list', { from: '2030-01-01', to: '2030-01-31' }).code, 'WHO');
  assert.strictEqual(call(gas, '', 'save', { event: base }).code, 'WHO');
});

test('設定有快取：在試算表改名要等快取過期，執行 setup 立即生效', () => {
  const gas = freshGas();
  assert.deepStrictEqual(call(gas, A, 'hello').members, [A, B]);
  gas.spreadsheet.getSheetByName('設定').cells[1][1] = '阿明';
  assert.deepStrictEqual(call(gas, A, 'hello').members, [A, B]);
  gas.context.setup();
  assert.deepStrictEqual(call(gas, '阿明', 'hello').members, ['阿明', B]);
});

test('活動超過工作表列數時自動加列', () => {
  const gas = freshGas();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  sheet.maxRows = 2;
  assert.ok(call(gas, A, 'save', { event: base }).ok);
  const res = call(gas, A, 'save', { event: base });
  assert.ok(res.ok, res.error);
  assert.strictEqual(sheet.getLastRow(), 3);
  assert.strictEqual(sheet.getMaxRows(), 102);
});

test('設定的兩個名字一樣或叫「兩人」時報錯', () => {
  const gas = freshGas();
  const setting = gas.spreadsheet.getSheetByName('設定');
  setting.cells[2][1] = A;
  assert.strictEqual(call(gas, A, 'hello').ok, false);
  setting.cells[2][1] = '兩人';
  assert.strictEqual(call(gas, A, 'hello').ok, false);
});

test('新增：待確認、提出人是自己、留言紀錄有新增', () => {
  const gas = freshGas();
  const res = call(gas, A, 'save', { event: base });
  assert.ok(res.ok, res.error);
  assert.strictEqual(res.event.status, '待確認');
  assert.strictEqual(res.event.proposedBy, A);
  assert.strictEqual(res.event.endDate, '2030-01-10');
  assert.match(res.event.log, /老公 新增$/);
  const row = gas.spreadsheet.getSheetByName('活動').cells[1];
  assert.strictEqual(row[1], '2030-01-10');
  assert.strictEqual(row[3], '18:30');
});

test('欄位檢查：沒標題、結束早於開始、參加亂填', () => {
  const gas = freshGas();
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { title: ' ' }) }).ok, false);
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { endDate: '2030-01-09' }) }).ok, false);
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { endTime: '17:00' }) }).ok, false);
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { startTime: '', endTime: '19:00' }) }).ok, false);
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { who: '隔壁' }) }).ok, false);
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { who: B }) }).ok, true);
});

test('清單：對方提的出現在我的待回覆；我提的在等待中', () => {
  const gas = freshGas();
  call(gas, A, 'save', { event: base });
  const forB = call(gas, B, 'list', { from: '2030-01-01', to: '2030-01-31' });
  assert.strictEqual(forB.events.length, 1);
  assert.strictEqual(forB.todo.length, 1);
  assert.strictEqual(forB.waiting.length, 0);
  const forA = call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' });
  assert.strictEqual(forA.todo.length, 0);
  assert.strictEqual(forA.waiting.length, 1);
  const outside = call(gas, A, 'list', { from: '2030-02-01', to: '2030-02-28' });
  assert.strictEqual(outside.events.length, 0);
  assert.strictEqual(outside.waiting.length, 1);
});

test('多天活動跨進查詢區間也查得到', () => {
  const gas = freshGas();
  call(gas, A, 'save', { event: Object.assign({}, base, { startDate: '2030-01-30', endDate: '2030-02-02', startTime: '', endTime: '' }) });
  const feb = call(gas, A, 'list', { from: '2030-02-01', to: '2030-02-28' });
  assert.strictEqual(feb.events.length, 1);
});

test('自己不能確認自己提的；對方確認後狀態與回覆人正確', () => {
  const gas = freshGas();
  const ev = call(gas, A, 'save', { event: base }).event;
  const self = call(gas, A, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt });
  assert.strictEqual(self.ok, false);
  const res = call(gas, B, 'respond', { id: ev.id, status: '已確認', message: '好', baseUpdatedAt: ev.updatedAt });
  assert.ok(res.ok, res.error);
  assert.strictEqual(res.event.status, '已確認');
  assert.strictEqual(res.event.repliedBy, B);
  assert.match(res.event.log, /老婆 確認 ✓：好$/);
  assert.strictEqual(call(gas, B, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 0);
});

test('再議後輪到提出人處理；維持原案再回到對方', () => {
  const gas = freshGas();
  let ev = call(gas, A, 'save', { event: base }).event;
  ev = call(gas, B, 'respond', { id: ev.id, status: '再議', message: '那天加班', baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '再議');
  assert.strictEqual(call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 1);
  assert.strictEqual(call(gas, B, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 0);
  ev = call(gas, A, 'repropose', { id: ev.id, baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '待確認');
  assert.strictEqual(ev.proposedBy, A);
  assert.strictEqual(call(gas, B, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 1);
});

test('已確認後改時間：變回待確認、換對方確認；只改備註不影響', () => {
  const gas = freshGas();
  let ev = call(gas, A, 'save', { event: base }).event;
  ev = call(gas, B, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt }).event;
  ev = call(gas, B, 'save', { event: Object.assign({}, ev, { note: '記得帶禮物' }), baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '已確認');
  assert.strictEqual(ev.proposedBy, A);
  assert.match(ev.log, /老婆 修改 備註$/);
  ev = call(gas, B, 'save', { event: Object.assign({}, ev, { startTime: '19:00' }), baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '待確認');
  assert.strictEqual(ev.proposedBy, B);
  assert.strictEqual(ev.repliedBy, '');
  assert.match(ev.log, /時間 18:30-20:00→19:00-20:00$/);
  assert.strictEqual(call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 1);
});

test('沒改東西就不寫入', () => {
  const gas = freshGas();
  const ev = call(gas, A, 'save', { event: base }).event;
  const res = call(gas, A, 'save', { event: Object.assign({}, ev), baseUpdatedAt: ev.updatedAt });
  assert.strictEqual(res.event.log.split('\n').length, 1);
});

test('畫面資料過期（對方剛改過）時不讓存', () => {
  const gas = freshGas();
  const ev = call(gas, A, 'save', { event: base }).event;
  const sheet = gas.spreadsheet.getSheetByName('活動');
  const col = sheet.cells[0].indexOf('修改時間');
  sheet.cells[1][col] = '2000-01-01 00:00:00';
  const res = call(gas, B, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt });
  assert.strictEqual(res.code, 'STALE');
});

test('留言不改狀態也不改修改時間', () => {
  const gas = freshGas();
  const ev = call(gas, A, 'save', { event: base }).event;
  const res = call(gas, B, 'comment', { id: ev.id, message: '幾點出門？' }).event;
  assert.strictEqual(res.status, '待確認');
  assert.strictEqual(res.updatedAt, ev.updatedAt);
  assert.match(res.log, /老婆 留言：幾點出門？$/);
  assert.strictEqual(call(gas, B, 'comment', { id: ev.id, message: '  ' }).ok, false);
});

test('取消後不能確認；恢復後回到待確認', () => {
  const gas = freshGas();
  let ev = call(gas, A, 'save', { event: base }).event;
  ev = call(gas, B, 'cancel', { id: ev.id, message: '下雨', baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '取消');
  assert.strictEqual(call(gas, A, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt }).ok, false);
  assert.strictEqual(call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' }).todo.length, 0);
  ev = call(gas, A, 'repropose', { id: ev.id, baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '待確認');
  assert.match(ev.log, /老公 恢復活動$/);
});

test('試算表手動打的日期時間格式也讀得懂', () => {
  const gas = freshGas();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  const header = sheet.cells[0];
  const row = header.map(() => '');
  row[header.indexOf('ID')] = 'manual1';
  row[header.indexOf('開始日期')] = '2030/1/5';
  row[header.indexOf('開始時間')] = '下午 6:30:00';
  row[header.indexOf('標題')] = '手打的';
  sheet.cells[1] = row;
  const res = call(gas, A, 'list', { from: '2030-01-01', to: '2030-01-31' });
  assert.strictEqual(res.events[0].startDate, '2030-01-05');
  assert.strictEqual(res.events[0].endDate, '2030-01-05');
  assert.strictEqual(res.events[0].startTime, '18:30');
  assert.strictEqual(res.events[0].status, '待確認');
});

test('使用者自己加的欄位，存檔時不會被清掉', () => {
  const gas = freshGas();
  const sheet = gas.spreadsheet.getSheetByName('活動');
  sheet.cells[0].push('我的欄位');
  const ev = call(gas, A, 'save', { event: base }).event;
  sheet.cells[1][sheet.cells[0].indexOf('我的欄位')] = '保留我';
  call(gas, B, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt });
  assert.strictEqual(sheet.cells[1][sheet.cells[0].indexOf('我的欄位')], '保留我');
});

test('類別：存得進去、亂填擋下；改類別要對方重新確認，紀錄寫家的名字', () => {
  const gas = freshGas();
  assert.strictEqual(call(gas, A, 'save', { event: Object.assign({}, base, { category: '隔壁家' }) }).ok, false);
  let ev = call(gas, A, 'save', { event: Object.assign({}, base, { category: '成員1家' }) }).event;
  assert.strictEqual(ev.category, '成員1家');
  ev = call(gas, B, 'respond', { id: ev.id, status: '已確認', baseUpdatedAt: ev.updatedAt }).event;
  ev = call(gas, B, 'save', { event: Object.assign({}, ev, { category: '成員2家' }), baseUpdatedAt: ev.updatedAt }).event;
  assert.strictEqual(ev.status, '待確認');
  assert.strictEqual(ev.proposedBy, B);
  assert.match(ev.log, /類別改成老婆家$/);
});

test('設定的家名：預設跟著成員名字；舊的設定分頁沒有這兩列會自動補', () => {
  const gas = freshGas();
  const setting = gas.spreadsheet.getSheetByName('設定');
  setting.cells = setting.cells.filter((r) => r[0] !== '成員1的家' && r[0] !== '成員2的家');
  setting.cells.find((r) => r[0] === '成員1')[1] = '阿明';
  delete gas.cacheStore.settings;
  const hello = gas.post({ action: 'hello', key: gas.key });
  assert.ok(hello.ok, hello.error);
  assert.deepStrictEqual(hello.families, ['阿明家', '老婆家']);
  assert.strictEqual(settingValue(gas, '成員1的家'), '阿明家');
  setting.cells.find((r) => r[0] === '成員2的家')[1] = '李家';
  gas.context.setup();
  assert.deepStrictEqual(call(gas, '阿明', 'hello').families, ['阿明家', '李家']);
});

test('回老家資料：節日含日期與固定日期；只回有類別、沒取消的活動', () => {
  const gas = freshGas();
  call(gas, A, 'save', { event: Object.assign({}, base, { title: '一般的' }) });
  call(gas, A, 'save', { event: Object.assign({}, base, { title: '回老家', category: '成員1家' }) });
  let gone = call(gas, A, 'save', { event: Object.assign({}, base, { title: '取消的', category: '成員2家' }) }).event;
  call(gas, A, 'cancel', { id: gone.id, baseUpdatedAt: gone.updatedAt });
  call(gas, A, 'save', { event: Object.assign({}, base, { title: '我們的', category: '保留' }) });
  const res = call(gas, A, 'family');
  assert.ok(res.ok, res.error);
  assert.deepStrictEqual(res.events.map((e) => e.title).sort(), ['回老家', '我們的']);
  const eve = res.holidays.find((h) => h.name === '除夕');
  assert.deepStrictEqual(eve.dates, { 2027: '2027-02-05', 2028: '2028-01-25' });
  assert.strictEqual(eve.rule, '自由');
  assert.strictEqual(eve.startFamily, '');
  assert.ok(res.holidays.every((h) => h.rule === '自由' && h.note === ''));
  const father = res.holidays.find((h) => h.name === '父親節');
  assert.strictEqual(father.fixedDate, '08-08');
  assert.deepStrictEqual(father.dates, {});
});

test('節日分頁不見了，讀回老家資料時自動重建', () => {
  const gas = freshGas();
  gas.spreadsheet.sheets = gas.spreadsheet.sheets.filter((s) => s.name !== '節日');
  const res = call(gas, A, 'family');
  assert.ok(res.ok, res.error);
  assert.strictEqual(res.holidays.length, 7);
});

test('改節日規則：只改規則三欄，日期保留；不合理的擋下', () => {
  const gas = freshGas();
  let res = call(gas, A, 'holidaySave', { holiday: { name: '中秋', rule: '輪流', startYear: '2028', startFamily: '成員2家' } });
  assert.ok(res.ok, res.error);
  const sheet = gas.spreadsheet.getSheetByName('節日');
  const row = sheet.cells.find((r) => r[0] === '中秋');
  assert.deepStrictEqual(row, ['中秋', '輪流', '2028', '成員2家', '', '', '2027-09-15', '2028-10-03']);
  res = call(gas, A, 'holidaySave', { holiday: { name: '中秋', rule: '自由', startYear: '2028', startFamily: '成員2家' } });
  assert.strictEqual(res.holiday.startYear, '');
  assert.strictEqual(res.holiday.startFamily, '');
  assert.strictEqual(call(gas, A, 'holidaySave', { holiday: { name: '中秋', rule: '亂排' } }).ok, false);
  assert.strictEqual(call(gas, A, 'holidaySave', { holiday: { name: '中秋', rule: '輪流', startYear: '27', startFamily: '成員1家' } }).ok, false);
  assert.strictEqual(call(gas, A, 'holidaySave', { holiday: { name: '中秋', rule: '固定', startFamily: '' } }).ok, false);
  assert.strictEqual(call(gas, A, 'holidaySave', { holiday: { name: '沒有這個節', rule: '自由' } }).code, 'STALE');
});

test('批次新增：建立待確認的安排，同一筆不重複建，取消過的可以再建', () => {
  const gas = freshGas();
  const plan = [
    { title: '除夕・老公家', startDate: '2027-02-05', who: '兩人', category: '成員1家' },
    { title: '初二・老婆家', startDate: '2027-02-07', who: '兩人', category: '成員2家' },
  ];
  let res = call(gas, A, 'saveMany', { events: plan });
  assert.ok(res.ok, res.error);
  assert.strictEqual(res.events.length, 2);
  assert.strictEqual(res.events[0].status, '待確認');
  assert.match(res.events[0].log, /依節日規則新增$/);
  assert.strictEqual(call(gas, B, 'list', { from: '2027-02-01', to: '2027-02-28' }).todo.length, 2);
  res = call(gas, A, 'saveMany', { events: plan });
  assert.strictEqual(res.events.length, 0);
  assert.strictEqual(res.skipped.length, 2);
  const eve = call(gas, A, 'list', { from: '2027-02-05', to: '2027-02-05' }).events[0];
  call(gas, A, 'cancel', { id: eve.id, baseUpdatedAt: eve.updatedAt });
  res = call(gas, A, 'saveMany', { events: plan });
  assert.strictEqual(res.events.length, 1);
  assert.strictEqual(call(gas, A, 'saveMany', { events: [] }).ok, false);
  assert.strictEqual(call(gas, A, 'saveMany', { events: [{ title: '', startDate: '2027-01-01' }] }).ok, false);
});

console.log('\n全部通過：' + passed + ' 項');
