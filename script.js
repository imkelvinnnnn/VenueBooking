/* Church venue booking */

const API_URL = 'https://script.google.com/macros/s/AKfycby12gKfymyAJPgXuZA6Z--R1SdZxAOlhZzOsAowZdLuQGfRU1RFhwJP83E2ZUqrqmVmxg/exec';

const CHART_START_HOUR = 9;
const CHART_END_HOUR = 22;
const SLOT_MINUTES = 60;

function splitVenues(value) {
  return [...new Set(
    String(value ?? '')
      .split(',')
      .map(v => v.trim())
      .filter(Boolean)
  )];
}

function venueMatches(location, venue) {
  return splitVenues(location).includes(
    String(venue ?? '').trim()
  );
}

function timeToMins(t) {
  if (!t) return null;

  const parts = String(t).split(':').map(Number);

  return isNaN(parts[0])
    ? null
    : parts[0] * 60 + (parts[1] || 0);
}

function isWindowBlocked(start, end, venue) {
  const day = localDateValue(start);
  const weekday = start.getDay();

  const s =
    start.getHours() * 60 + start.getMinutes();

  const e =
    end.getHours() * 60 + end.getMinutes();

  return venueBlocks.some(rule => {

    if (
      rule.venue &&
      !venueMatches(rule.venue, venue)
    ) {
      return false;
    }

    if (
      rule.type === 'specific' &&
      rule.date !== day
    ) {
      return false;
    }

    if (
      rule.type === 'weekly' &&
      (
        Number(rule.weekday) !== weekday ||
        (rule.fromDate && day < rule.fromDate) ||
        (rule.untilDate && day > rule.untilDate)
      )
    ) {
      return false;
    }

    if (!['specific', 'weekly'].includes(rule.type)) {
      return false;
    }

    if (!rule.startTime || !rule.endTime) {
      return true;
    }

    return (
      s < timeToMins(rule.endTime) &&
      e > timeToMins(rule.startTime)
    );
  });
}

function normalizeVenueList(data) {
  if (!Array.isArray(data)) {
    data = data?.venues;
  }

  if (!Array.isArray(data)) return [];

  return [...new Set(
    data
      .map(v =>
        typeof v === 'string'
          ? v
          : (v?.name || v?.venue || v?.location || '')
      )
      .map(v => String(v).trim())
      .filter(Boolean)
  )];
}

function localDateValue(date) {
  const offsetDate = new Date(
    date.getTime() -
    date.getTimezoneOffset() * 60000
  );

  return offsetDate.toISOString().slice(0, 10);
}

function readBookingField(booking, names) {
  if (!booking || typeof booking !== 'object') {
    return undefined;
  }

  const lowerMap = Object.fromEntries(
    Object.keys(booking).map(
      key => [key.toLowerCase(), booking[key]]
    )
  );

  for (const name of names) {
    if (booking[name] !== undefined) {
      return booking[name];
    }

    if (lowerMap[name.toLowerCase()] !== undefined) {
      return lowerMap[name.toLowerCase()];
    }
  }

  return undefined;
}

function parseBookingStart(booking) {
  const start = readBookingField(
    booking,
    ['start', 'startTime', 'dateTime', 'bookingStart']
  );

  const date = readBookingField(
    booking,
    ['date', 'bookingDate']
  );

  const time = readBookingField(
    booking,
    ['time', 'from', 'startHour']
  );

  const raw =
    start || (date && time ? `${date}T${time}` : date);

  const parsed = raw ? new Date(raw) : null;

  return parsed &&
    !Number.isNaN(parsed.getTime())
    ? parsed
    : null;
}

function parseBookingEnd(booking, start) {
  const end = readBookingField(
    booking,
    ['end', 'endTime', 'bookingEnd']
  );

  const parsedEnd = end ? new Date(end) : null;

  if (
    parsedEnd &&
    !Number.isNaN(parsedEnd.getTime())
  ) {
    return parsedEnd;
  }

  const duration = parseFloat(
    readBookingField(
      booking,
      ['duration', 'durationHours', 'hours']
    ) || 1
  );

  return new Date(
    start.getTime() +
    (Number.isFinite(duration) ? duration : 1) *
    3600000
  );
}

function normalizeBookings(data) {
  if (!data) return [];

  const rows = Array.isArray(data)
    ? data
    : (data.bookings || data.data || []);

  if (!Array.isArray(rows)) return [];

  return rows.map(booking => {
    const start = parseBookingStart(booking);

    if (!start) return null;

    const rawStatus = String(
      readBookingField(
        booking,
        ['status', 'approvalStatus']
      ) || 'approved'
    ).toLowerCase();

    if (
      ['rejected', 'cancelled', 'canceled']
        .includes(rawStatus)
    ) {
      return null;
    }

    return {
      start,
      end: parseBookingEnd(booking, start),

      venue: String(
        readBookingField(
          booking,
          ['location', 'venue', 'room']
        ) || ''
      ).trim(),

      title: String(
        readBookingField(
          booking,
          ['eventTitle', 'title', 'event']
        ) || 'Reserved'
      ).trim(),

      status: rawStatus.includes('pending')
        ? 'pending'
        : 'booked'
    };

  }).filter(Boolean);
}

async function fetchBookingsForDate(dateValue) {
  const url =
    `${API_URL}?action=getBookings&date=` +
    encodeURIComponent(dateValue);

  const res = await fetch(url);
  if (!res.ok) throw new Error('Booking request failed');
  const data = await res.json();

  if (data?.success === false) {
    throw new Error(
      data.error ||
      data.message ||
      'Unable to load bookings'
    );
  }

  if (!Array.isArray(data) && !Array.isArray(data?.bookings ?? data?.data)) {
    throw new Error('Invalid booking response');
  }
  return normalizeBookings(data).filter(
    booking =>
      localDateValue(booking.start) === dateValue
  );
}

function formatSlotTime(date) {
  return date.toLocaleTimeString('en-MY', {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const byId = id => document.getElementById(id);
const dateInput = byId('availabilityDate');
const form = byId('bookingForm');
const picker = byId('location');
const chart = byId('scheduleDialog');
const review = byId('confirmModal');
const selected = new Set();
let venues = [];
let venueBlocks = [];
let bookings = [];
let group = 'all';
let expanded = false;
let requestId = 0;
let availability = 'loading';
let pendingBooking;
let submitting = false;
let timeExpiry;

function renderDetails(container, booking) {
  const start = new Date(booking.start);
  const end = new Date(+start + booking.duration * 3600000);
  const rows = [
    ['Event 活动', booking.eventTitle],
    ['Venues 场地', booking.location],
    ['Date 日期', start.toLocaleDateString('en-MY', {dateStyle: 'full'})],
    ['Start time 开始时间', formatSlotTime(start)],
    ['End time 结束时间', formatSlotTime(end)],
    ['Member code 会友编号', booking.memberCode],
    ['Name 姓名', booking.name],
    ['Email 电邮', booking.email],
    ['Phone 电话', booking.phone]
  ];
  if (booking.notes) rows.push(['Notes 备注', booking.notes]);
  container.innerHTML = rows.map(([key, value]) =>
    `<div><dt>${key}</dt><dd>${escapeHtml(value)}</dd></div>`
  ).join('');
}

function showReceipt() {
  let data;
  try {
    data = JSON.parse(sessionStorage.getItem('confirmedBooking'));
  } catch {
    // A direct visit may have no stored request.
  }
  if (!data || !data.start) {
    location.replace('index.html');
    return;
  }
  renderDetails(byId('bookingSummary'), data);
  if (data.ref) {
    byId('refNumber').textContent = data.ref;
    byId('reference').hidden = false;
  }
  if (String(data.status).toLowerCase() === 'approved') {
    byId('status').textContent = 'Approved 已批准';
    byId('notice').hidden = true;
  }
  document.querySelector('.receipt').hidden = false;
}

// Keep local calendar dates intact when switching days or crossing a month.
function offsetDay(value, delta) {
  const day = new Date(value + 'T12:00');
  day.setDate(day.getDate() + delta);
  return localDateValue(day);
}

function drawDays() {
  const value = dateInput.value;
  const first = offsetDay(value, -2);
  const start = first < dateInput.min ? dateInput.min : first;
  byId('prev').disabled = value <= dateInput.min;
  const buttons = Array.from({length: 5}, (_, i) => {
    const iso = offsetDay(start, i);
    const date = new Date(iso + 'T12:00');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.date = iso;
    button.setAttribute('aria-pressed', iso === value);
    button.setAttribute('aria-label', date.toLocaleDateString('en-MY', {dateStyle:'full'}) +
      ' ' + date.toLocaleDateString('zh-CN', {dateStyle:'full'}));
    button.innerHTML = `${date.toLocaleString('en', {month:'short'})}
      <b>${date.getDate()}</b>${date.toLocaleString('en', {weekday:'short'})}`;
    return button;
  });
  byId('days').replaceChildren(...buttons);
}

function chooseDay(value) {
  if (!value || value < dateInput.min) value = dateInput.min;
  dateInput.value = byId('chartDate').value = value;
  drawDays();
  validateTime();
  loadAvailability();
}

function getWindow() {
  const value = dateInput.value + 'T' + byId('time').value;
  const start = new Date(value);
  const end = new Date(dateInput.value + 'T' + byId('endTime').value);
  // The booking endpoint still accepts the length in hours.
  const duration = (end - start) / 3600000;
  return {value, start, duration, end};
}

function suggestEndTime() {
  const minutes = timeToMins(byId('time').value);
  if (minutes === null || minutes > 22 * 60 + 30) return;
  // Default to two hours, shortened in half-hour steps near closing.
  const slots = Math.min(4, Math.floor((23 * 60 - minutes) / 30));
  const end = minutes + slots * 30;
  byId('endTime').value = [Math.floor(end / 60), end % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function timeErrors() {
  const {start, duration, end} = getWindow();
  if (!Number.isFinite(+start)) return ['Choose a date and time. 请选择日期和时间。', ''];
  if (+start < Date.now() + 3600000) return ['Book at least one hour ahead. 请至少提前一小时预订。', ''];
  if (start.getHours() < 9 || start.getHours() * 60 + start.getMinutes() > 1350)
    return ['Start between 9 am and 10:30 pm. 请在上午9点至晚上10点半之间开始。', ''];
  if (!Number.isFinite(+end)) return ['', 'Choose an end time. 请选择结束时间。'];
  if (end <= start) return ['', 'End time must be after start time. 结束时间须晚于开始时间。'];
  if (end.getHours() * 60 + end.getMinutes() > 1380)
    return ['', 'End by 11 pm. 最迟须在晚上11点结束。'];
  if (duration % .5 !== 0)
    return ['', 'Book in 30-minute intervals from the start time. 预订时长须为30分钟的倍数。'];
  return ['', ''];
}

function error(id, message) {
  const el = byId(id);
  el.classList.toggle('invalid', Boolean(message));
  el.setAttribute('aria-invalid', Boolean(message));
  byId(id === 'time' ? 'startError' : id + 'Error').textContent = message;
}

function validateTime() {
  const [time, end] = timeErrors();
  error('time', time);
  error('endTime', end);
  return !time && !end;
}

function busy(venue, start, end) {
  return isWindowBlocked(start, end, venue) ||
    bookings.some(item => venueMatches(item.venue, venue) && overlaps(start, end, item.start, item.end));
}

function building(name) {
  // Match the export directory. Keep unknown rooms searchable under All.
  if (/new building|新楼|paul hall|john hall|peter hall|new canteen|vip room|rooftop|保罗堂|约翰堂|彼得堂|贵宾室|顶楼/i.test(name)) return 'new';
  if (/old building|旧楼|car park|library|old canteen|graceland|main hall|function hall|conference room|children|counse[l]+ing|for office only|停车场|图书馆|宣恩园地|大堂|副堂|会议室|儿童|康乐室|辅导室|会客室/i.test(name)) return 'old';
  if (/^[ACDE]\d{2}$/i.test(name)) return 'new';
  if (/^F(01|03|06|07|13|15|16)$/i.test(name)) return 'old';
  return '';
}

function populatePicker() {
  const choices = venues.map(venue => {
    const label = document.createElement('label');
    label.className = 'choice';
    label.dataset.group = building(venue);
    const subtitle = {old:'Old Building 旧楼', new:'New Building 新楼'}[label.dataset.group] || '';
    label.innerHTML = `<input type="checkbox">
      <span class="room-icon"><svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M3 21V9h5V4h8v5h5v12H3Zm5-12v12m8-12v12M11 8h2m-2 4h2m-2 4h2"/></svg></span>
      <span class="room"><strong>${escapeHtml(venue)}</strong><small>${subtitle}</small></span>
      <span class="badge"></span>`;
    const input = label.querySelector('input');
    input.value = venue;
    input.checked = selected.has(venue);
    return label;
  });
  picker.replaceChildren(...choices);
}

function filterPicker() {
  const query = byId('search').value.toLowerCase().replace(/\s/g, '');
  let matches = 0;
  for (const row of picker.children) {
    const name = row.querySelector('input').value.toLowerCase().replace(/\s/g, '');
    const match = (group === 'all' || row.dataset.group === group) && name.includes(query);
    if (match) matches++;
    row.hidden = !match || (!expanded && matches > 3);
  }
  byId('empty').hidden = !venues.length || matches > 0;
  const more = byId('more');
  more.hidden = matches <= 3;
  more.setAttribute('aria-expanded', expanded);
  more.textContent = expanded ? 'Show less 收起 ⌃' : `Show more 查看更多 (${matches - 3}) ⌄`;
  picker.classList.toggle('expanded', expanded);
}

function render() {
  const {start, end} = getWindow();
  const valid = !timeErrors().some(Boolean);
  // A selected start can fall inside the one-hour cutoff while the form sits open.
  clearTimeout(timeExpiry);
  if (valid) {
    const untilExpiry = start - Date.now() - 3600000 + 1;
    // Cap long delays to stay within the browser's timer limit.
    timeExpiry = setTimeout(() => {
      validateTime();
      render();
    }, Math.min(untilExpiry, 24 * 3600000));
  }
  const conflicts = [];
  for (const row of picker.children) {
    const input = row.querySelector('input');
    const badge = row.querySelector('.badge');
    const taken = availability === 'ready' && valid && busy(input.value, start, end);
    input.disabled = !input.checked && (availability !== 'ready' || !valid || taken);
    badge.className = 'badge';
    if (availability !== 'ready') {
      badge.textContent = availability === 'loading' ? 'Checking 查询中' : 'Unknown 未知';
    } else if (!valid) {
      badge.textContent = 'Set time 选时间';
    } else if (taken) {
      badge.classList.add('busy');
      badge.textContent = input.checked ? 'Conflict 冲突 ✓' : 'Unavailable 不可用';
      if (input.checked) conflicts.push(input.value);
    } else if (input.checked) {
      badge.textContent = 'Selected 已选 ✓';
    } else {
      badge.textContent = 'Available 可用';
      badge.classList.add('free');
    }
  }
  byId('summary').textContent = selected.size
    ? `Selected 已选 (${selected.size}) · ${[...selected].join(' · ')}` : '';
  byId('venueCount').hidden = !selected.size;
  byId('venueCount').textContent = selected.size;
  byId('venueNames').textContent = selected.size
    ? [...selected].join(' · ') : 'Choose venues 选择场地';
  byId('barTime').textContent = valid
    ? `${start.toLocaleDateString('en-MY', {day: 'numeric', month: 'short'})} · ${formatSlotTime(start)} – ${formatSlotTime(end)}`
    : 'Check date and time 请检查日期和时间';
  const range = byId('range');
  range.replaceChildren();
  if (valid) {
    const hours = document.createElement('strong');
    hours.textContent = `${formatSlotTime(start)} – ${formatSlotTime(end)}`;
    range.append(start.toLocaleDateString('en-MY', {dateStyle: 'full'}), hours);
  }
  error('location', conflicts.length ? `Unavailable 不可用：${conflicts.join(', ')}. Change time or deselect. 请更改时间或取消选择。` : '');
  byId('removeConflicts').hidden = !conflicts.length;
  updateSubmitState();
  renderChart();
}

function renderChart() {
  if (!chart.open) return;
  const table = byId('availabilityChart');
  byId('chartStatus').textContent = byId('availabilityMessage').textContent;
  table.replaceChildren();
  if (availability !== 'ready') return;
  const names = byId('showSelectedVenues').checked && selected.size ? [...selected] : venues;
  const slots = [];
  for (let hour = CHART_START_HOUR; hour <= CHART_END_HOUR; hour++) {
    const start = new Date(dateInput.value + 'T00:00');
    start.setHours(hour);
    slots.push({start, end: new Date(+start + SLOT_MINUTES * 60000)});
  }
  const period = getWindow();
  const valid = !timeErrors().some(Boolean);
  const headers = slots.map(s => `<th scope="col">${formatSlotTime(s.start)}</th>`);
  const rows = names.map(name => {
    const cells = slots.map(({start, end}) => {
      const taken = busy(name, start, end);
      const marked = valid && selected.has(name) && overlaps(start, end, period.start, period.end);
      return `<td class="${taken ? 'busy' : 'free'}${marked ? ' requested' : ''}">${taken ? 'Busy 忙碌' : 'Free 可用'}</td>`;
    });
    return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.join('')}</tr>`;
  });
  table.innerHTML = `<thead><tr><th scope="col">Venue 场地</th>${headers.join('')}</tr></thead><tbody>${rows.join('')}</tbody>`;
}

async function list(action) {
  const response = await fetch(API_URL + '?action=' + action);
  if (!response.ok) throw new Error(action);
  return response.json();
}

// Ignore late responses after a quick date change. Never mark rooms free on a failed read.
async function loadAvailability(refresh = false) {
  const version = ++requestId;
  availability = 'loading';
  const message = byId('availabilityMessage');
  message.dataset.state = availability;
  message.textContent = 'Checking availability… 正在查询场地…';
  byId('retry').hidden = true;
  render();
  try {
    const [rooms, rules, daily] = await Promise.all([
      venues.length ? venues : list('getVenues').then(normalizeVenueList),
      !refresh && venues.length ? venueBlocks : list('getVenueBlocks'),
      fetchBookingsForDate(dateInput.value)
    ]);
    if (version !== requestId) return;
    const blocks = Array.isArray(rules) ? rules : rules?.blocks;
    if (!rooms.length || !Array.isArray(blocks)) throw new Error('Missing venue data');
    venueBlocks = blocks.filter(rule => ['specific', 'weekly'].includes(rule.type));
    bookings = daily;
    if (!venues.length) {
      venues = rooms;
      populatePicker();
      filterPicker();
    }
    availability = 'ready';
    message.textContent = '';
  } catch (err) {
    if (version !== requestId) return;
    availability = 'error';
    message.textContent = 'Cannot check availability. Please retry. 无法查询场地，请重试。';
    byId('retry').hidden = false;
    console.warn('Availability check failed', err);
  }
  message.dataset.state = availability;
  render();
  return availability === 'ready';
}


const validators = {
  memberCode: v => /^M\d{5}$/i.test(v) ? '' : 'Enter M and five digits, e.g. M12345. 请输入 M 和五位数字。',
  name: v => v.length >= 2 ? '' : 'Enter at least two characters. 姓名至少两个字。',
  phone: v => /^\d{9,15}$/.test(v.replace(/\D/g, '')) ? '' : 'Enter 9–15 digits. 请输入9至15位数字。',
  email: v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? '' : 'Enter a valid email. 请输入有效的电邮地址。',
  eventTitle: v => v.length >= 3 ? '' : 'Enter at least three characters. 活动名称至少三个字。'
};

function validateBooking() {
  validateTime();
  if (!selected.size) error('location', 'Select at least one venue. 请至少选择一个场地。');
  for (const [id, check] of Object.entries(validators)) error(id, check(byId(id).value.trim()));
  const invalid = form.querySelector('.invalid');
  if (invalid) {
    invalid.focus();
    invalid.scrollIntoView({block: 'center'});
    return false;
  }
  return true;
}

function openReview(event) {
  event.preventDefault();
  if (submitting || review.open || byId('submitBtn').disabled) return;
  render();
  if (!validateBooking()) return;
  if (availability !== 'ready') {
    byId('availabilityMessage').scrollIntoView({block: 'center'});
    return;
  }
  const {value, duration} = getWindow();
  pendingBooking = {
    memberCode: byId('memberCode').value.trim().toUpperCase(),
    name: byId('name').value.trim(),
    email: byId('email').value.trim().toLowerCase(),
    phone: byId('phone').value.trim(),
    eventTitle: byId('eventTitle').value.trim(),
    start: value,
    duration,
    location: [...selected].join(', '),
    notes: byId('notes').value.trim()
  };
  renderDetails(byId('confirmDetails'), pendingBooking);
  byId('confirmError').textContent = '';
  review.showModal();
}

async function sendRequest() {
  if (submitting || !pendingBooking) return;
  submitting = true;
  const button = byId('confirmBtn');
  const original = button.innerHTML;
  byId('cancelBtn').disabled = button.disabled = true;
  byId('confirmError').textContent = '';
  button.textContent = 'Checking… 正在查询…';
  try {
    if (!await loadAvailability(true)) {
      byId('confirmError').textContent = byId('availabilityMessage').textContent;
      return;
    }
    if (timeErrors().some(Boolean) || picker.classList.contains('invalid')) {
      review.close();
      validateBooking();
      return;
    }
    button.textContent = 'Submitting… 提交中…';
    const response = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({action: 'createBooking', ...pendingBooking})
    });
    const result = await response.json();
    if (!result.success) {
      byId('confirmError').textContent = result.message || 'Request failed. Check the time and venues. 申请失败，请检查时间和场地。';
      return;
    }
    const data = {...pendingBooking, ref: result.ref, status: result.status, bookedAt: new Date().toISOString()};
    try {
      sessionStorage.setItem('confirmedBooking', JSON.stringify(data));
      location.assign('success.html');
    } catch {
      // The server already accepted the request. Do not prompt a second submission.
      review.close();
      form.hidden = true;
      document.querySelector('h1').textContent = 'Request submitted 申请已提交';
      const notice = document.createElement('p');
      notice.textContent = result.ref ? 'Reference 编号 ' + result.ref : 'Please wait for approval. 请等待审核。';
      form.after(notice);
    }
  } catch {
    byId('confirmError').textContent = 'Could not verify submission. Check with the office before retrying. 无法确认申请结果，请先联系办公室。';
  } finally {
    submitting = false;
    updateSubmitState();
    button.innerHTML = original;
    byId('cancelBtn').disabled = button.disabled = false;
  }
}

function bookingHint() {
  if (submitting) return 'Submitting… 提交中…';
  if (timeErrors().some(Boolean)) return 'Check date and time 请检查日期和时间';
  if (availability === 'loading') return 'Checking venues… 查询场地中…';
  if (availability !== 'ready') return 'Retry venue check 请重新查询场地';
  if (!selected.size) return 'Choose venues 请选择场地';
  if (picker.classList.contains('invalid')) return 'Resolve conflicts 请处理场地冲突';
  if (Object.entries(validators).some(([id, check]) => check(byId(id).value.trim()))) {
    return 'Complete details 请填妥资料';
  }
  return '';
}

function updateSubmitState() {
  const hint = bookingHint();
  byId('submitBtn').disabled = Boolean(hint) || !byId('bookingBar').classList.contains('at-bottom');
  byId('submitHint').textContent = hint || 'Review before sending 提交前核对';
}

function initBookingBar() {
  const bar = byId('bookingBar');
  const page = document.documentElement;

  function updateAction() {
    const remaining = page.scrollHeight - page.clientHeight - window.scrollY;
    const atBottom = remaining <= 12;
    if (bar.classList.contains('at-bottom') === atBottom) return;
    bar.classList.toggle('at-bottom', atBottom);
    updateSubmitState();
  }

  // Account for wrapped labels, device safe areas and changes to the venue list.
  const observer = new ResizeObserver(() => {
    page.style.setProperty('--bar-height', bar.offsetHeight + 'px');
    updateAction();
  });
  observer.observe(bar);
  observer.observe(form);
  window.addEventListener('scroll', updateAction, {passive: true});
  window.addEventListener('resize', updateAction);
  form.addEventListener('input', updateSubmitState);
  window.addEventListener('pageshow', updateSubmitState);
  // A fixed button doesn't scroll the final field into view when reached by Tab.
  byId('notes').addEventListener('keydown', event => {
    if (event.key === 'Tab' && !event.shiftKey) {
      window.scrollTo(0, page.scrollHeight);
      updateAction();
    }
  });
  updateAction();
}

function initBooking() {
  initBookingBar();
  const now = new Date();
  const earliest = new Date(Math.ceil((+now + 3600000) / 1800000) * 1800000);
  if (earliest.getHours() >= 23) {
    earliest.setDate(earliest.getDate() + 1);
    earliest.setHours(9, 0);
  }
  if (earliest.getHours() < 9) earliest.setHours(9, 0);
  byId('time').value = earliest.toTimeString().slice(0, 5);
  suggestEndTime();
  dateInput.min = byId('chartDate').min = localDateValue(now);
  for (const input of [dateInput, byId('chartDate')]) {
    input.addEventListener('change', () => chooseDay(input.value));
  }
  byId('days').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    chooseDay(button.dataset.date);
    byId('days').querySelector('[aria-pressed=true]').focus({preventScroll:true});
  });
  byId('prev').onclick = () => chooseDay(offsetDay(dateInput.value, -5));
  byId('next').onclick = () => chooseDay(offsetDay(dateInput.value, 5));
  let endEdited = false;
  for (const id of ['time', 'endTime']) {
    byId(id).addEventListener('input', () => {
      if (id === 'endTime') endEdited = true;
      else if (!endEdited) suggestEndTime();
      validateTime();
      render();
    });
  }
  byId('filters').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    group = button.dataset.group;
    for (const tab of byId('filters').children) tab.setAttribute('aria-pressed', tab === button);
    expanded = false;
    filterPicker();
  };
  byId('search').oninput = () => {
    expanded = false;
    filterPicker();
  };
  byId('search').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      picker.querySelector('.choice:not([hidden]) input:enabled')?.focus();
    }
  };
  byId('more').onclick = () => {
    expanded = !expanded;
    filterPicker();
    picker.scrollTop = 0;
    if (expanded) picker.focus({preventScroll:true});
  };
  picker.onchange = ({target}) => {
    if (target.checked) selected.add(target.value);
    else selected.delete(target.value);
    render();
  };
  byId('removeConflicts').onclick = () => {
    const {start, end} = getWindow();
    for (const input of picker.querySelectorAll('input:checked')) {
      if (busy(input.value, start, end)) {
        selected.delete(input.value);
        input.checked = false;
      }
    }
    render();
    byId('search').focus();
  };
  byId('timetable').onclick = () => {
    chart.showModal();
    renderChart();
  };
  byId('closeTable').onclick = () => chart.close();
  byId('refreshAvailability').onclick = byId('retry').onclick = () => loadAvailability(true);
  byId('showSelectedVenues').onchange = renderChart;
  for (const [id, check] of Object.entries(validators)) {
    const input = byId(id);
    input.onblur = () => error(id, check(input.value.trim()));
    input.oninput = () => {
      if (input.classList.contains('invalid')) error(id, check(input.value.trim()));
    };
  }
  form.onsubmit = openReview;
  review.oncancel = event => { if (submitting) event.preventDefault(); };
  byId('cancelBtn').onclick = () => review.close();
  byId('confirmBtn').onclick = sendRequest;
  chooseDay(localDateValue(earliest));
}

if (form) initBooking();
else showReceipt();
