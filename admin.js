/* Venue Desk Admin — Multi-Venue Support */

const API_URL = 'https://script.google.com/macros/s/AKfycby12gKfymyAJPgXuZA6Z--R1SdZxAOlhZzOsAowZdLuQGfRU1RFhwJP83E2ZUqrqmVmxg/exec';

const TOKEN_KEY = 'venueDeskAdminToken';

const DEFAULT_VENUES = [
  'Main Hall',
  'Chapel',
  'Fellowship Room',
  'Prayer Room',
  'Youth Hall'
];

const el = id => document.getElementById(id);

const val = id =>
  el(id)?.hasAttribute('data-venue-picker')
    ? selectedVenues(id).join(', ')
    : (el(id)?.value?.trim() || '');

const lower = x =>
  String(x ?? '').toLowerCase();

const setText = (id, txt, state = '') => {
  const node = el(id);

  if (node) {
    node.textContent = txt;
    node.dataset.state = state;
  }
};

const htmlEscape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    x => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[x])
  );

const localDate = date =>
  new Date(
    date.getTime() -
    date.getTimezoneOffset() * 60000
  ).toISOString().slice(0, 10);

const localDateTime = date =>
  new Date(
    date.getTime() -
    date.getTimezoneOffset() * 60000
  ).toISOString().slice(0, 16);

const bookingDay = new Intl.DateTimeFormat('en-MY', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
});
const bookingTime = new Intl.DateTimeFormat('en-MY', {
  hour: 'numeric', minute: '2-digit'
});

function scheduleCell({ start, end }) {
  if (!start) return 'Not specified';
  let time = bookingTime.format(start);
  if (end) {
    const day = localDate(start) === localDate(end) ? '' : bookingDay.format(end) + ' ';
    time += ' – ' + day + bookingTime.format(end);
  }
  return `<strong>${bookingDay.format(start)}</strong><small>${time}</small>`;
}

const slotTime = date =>
  date.toLocaleTimeString('en-MY', {
    hour: 'numeric',
    minute: '2-digit'
  });

let token = sessionStorage.getItem(TOKEN_KEY) || '';

let allBookings = [];
let venues = [];
let blockedRules = [];

let sortState = {
  col: 'start',
  dir: 'asc'
};

let busyBookings = new Set();
let loading = false;

/* ==========================================
   Multiple venue helpers
========================================== */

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

function checkedValues(id) {
  return Array.from(
    el(id).querySelectorAll(
      'input[type="checkbox"]:checked'
    ),
    input => input.value
  );
}

const selectedVenues = checkedValues;

function populateVenuePicker(
  id,
  list,
  selected = selectedVenues(id)
) {
  const picker = el(id);
  const previous = new Set(selected);

  // Preserve existing venue selections when editing.
  const options = [...new Set([
    ...list,
    ...selected
  ])];

  picker.replaceChildren();

  for (const venue of options) {
    const label = document.createElement('label');

    label.className = 'venue-choice';

    const checkbox = document.createElement('input');

    checkbox.type = 'checkbox';
    checkbox.value = venue;
    checkbox.checked = previous.has(venue);

    const text = document.createElement('span');

    text.textContent =
      venue +
      (list.includes(venue)
        ? ''
        : ' (not in current venue list)');

    label.append(checkbox, text);
    picker.append(label);
  }

  if (!options.length) {
    picker.textContent = 'No venues available.';
  }
}

/* ==========================================
   API and authentication
========================================== */

async function request(data) {
  let res;

  try {
    res = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify(data),
      redirect: 'follow',
      cache: 'no-store'
    });

  } catch (err) {
    throw new Error(
      'Cannot reach Apps Script. Verify deployment URL and network access. ' +
      err.message
    );
  }

  if (!res.ok) {
    throw new Error(
      `API returned HTTP ${res.status}`
    );
  }

  let json;

  try {
    json = await res.json();

  } catch {
    throw new Error(
      'API did not return JSON. Check deployment and permissions.'
    );
  }

  if (json?.success === false) {
    throw new Error(
      json.message ||
      json.error ||
      'The request was rejected.'
    );
  }

  return json;
}

async function publicGet(action, params = {}) {
  const url = new URL(API_URL);

  url.searchParams.set('action', action);

  Object.entries(params).forEach(([k, v]) => {
    url.searchParams.set(k, v);
  });

  const res = await fetch(url.toString(), {
    cache: 'no-store'
  });

  if (!res.ok) {
    throw new Error('HTTP ' + res.status);
  }

  const data = await res.json();

  if (data?.success === false) {
    throw new Error(
      data.error ||
      data.message ||
      'Request failed'
    );
  }

  return data;
}

async function rpc(command, payload = {}) {
  if (!token) {
    throw new Error('Please sign in.');
  }

  try {
    return await request({
      action: 'adminRpc',
      token,
      command,
      payload
    });

  } catch (err) {
    if (
      /session expired|unauthorized|please log in/i
        .test(err.message)
    ) {
      showLogin('Session expired. Sign in again.');
    }

    throw err;
  }
}

function showLogin(message = '') {
  token = '';

  sessionStorage.removeItem(TOKEN_KEY);

  el('loginView').hidden = false;
  el('dashboard').hidden = true;
  el('logoutBtn').hidden = true;
  el('navLinks').hidden = true;

  setText(
    'loginMessage',
    message,
    message ? 'error' : ''
  );
}

function showDashboard() {
  allBookings = [];
  resetBookingFilters();
  el('loginView').hidden = true;
  el('dashboard').hidden = false;
  el('logoutBtn').hidden = false;
  el('navLinks').hidden = false;
  updateCurrentSection();
}

const sectionLinks = [...el('navLinks').querySelectorAll('a')];
function updateCurrentSection() {
  if (el('dashboard').hidden) return;
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  const current = atEnd ? sectionLinks.at(-1) : sectionLinks.findLast(link =>
    document.querySelector(link.hash).getBoundingClientRect().top <= window.innerHeight * .3
  ) || sectionLinks[0];
  for (const link of sectionLinks) {
    if (link === current) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('scroll', updateCurrentSection, { passive: true });
window.addEventListener('resize', updateCurrentSection);

el('loginForm').addEventListener(
  'submit',
  async e => {

    e.preventDefault();

    const btn = el('loginBtn');

    btn.disabled = true;

    setText('loginMessage', 'Signing in…');

    try {
      const data = await request({
        action: 'adminLogin',
        username: val('loginUsername'),
        password: el('loginPassword').value
      });

      token = data.token;

      sessionStorage.setItem(TOKEN_KEY, token);

      el('loginPassword').value = '';

      showDashboard();

      await loadEverything();

    } catch (err) {
      setText(
        'loginMessage',
        err.message,
        'error'
      );

    } finally {
      btn.disabled = false;
    }
  }
);

el('logoutBtn').addEventListener(
  'click',
  async () => {

    const old = token;

    showLogin();

    try {
      await request({
        action: 'adminRpc',
        token: old,
        command: 'logout',
        payload: {}
      });

    } catch {
      // Local logout has already completed.
    }
  }
);

/* ==========================================
   Normalize booking records
========================================== */

function normalizeBooking(row) {
  const start = row.start
    ? new Date(row.start)
    : null;

  const end = row.end
    ? new Date(row.end)
    : null;

  return {
    id: String(row.id || ''),
    ref: String(row.id || ''),

    name: String(row.name || ''),
    memberCode: String(row.memberCode || ''),

    email: String(row.email || ''),
    phone: String(row.phone || ''),

    title: String(
      row.eventTitle || 'Untitled event'
    ),

    venue: String(row.location || ''),

    notes: String(row.notes || ''),

    start: start && !isNaN(start)
      ? start
      : null,

    end: end && !isNaN(end)
      ? end
      : null,

    duration: Number(row.duration || 1),

    status: lower(
      row.status || 'Pending'
    ),

    bookingType: lower(
      row.bookingType || 'normalbooking'
    )
  };
}

/* ==========================================
   Load venues
========================================== */

async function loadVenues() {
  try {
    const data = await publicGet('getVenues');

    const venueList = Array.isArray(data)
      ? data
      : Array.isArray(data.venues)
        ? data.venues
        : null;

    if (!venueList) {
      throw new Error(
        'Invalid venues response from Google Sheets.'
      );
    }

    venues = [...new Set(
      venueList
        .map(item => {
          if (typeof item === 'string') {
            return item.trim();
          }

          return String(
            item.name ||
            item.venue ||
            item.location ||
            ''
          ).trim();
        })
        .filter(Boolean)
    )];

    if (venues.length === 0) {
      throw new Error(
        'No venues found in Google Sheets.'
      );
    }

    // Blocks still target one venue or all venues.
    const blockVenue = el('blockVenue');
    const previous = blockVenue.value;
    blockVenue.replaceChildren(
      new Option('All venues', ''),
      ...venues.map(name => new Option(name, name))
    );
    if (venues.includes(previous)) blockVenue.value = previous;
    refreshVenueFilter();

    // Multiple venue checkbox selectors.
    for (const id of [
      'normalVenue',
      'recurringVenue',
      'editLocation'
    ]) {
      populateVenuePicker(id, venues);
    }

    renderRows();

    console.log(
      `Successfully loaded ${venues.length} venues:`,
      venues
    );

    renderAvailabilityChart();

  } catch (err) {
    venues = [];

    for (const id of [
      'normalVenue',
      'recurringVenue',
      'editLocation'
    ]) {
      populateVenuePicker(id, []);
    }

    console.error('Failed to load venues:', err);

    setText(
      'adminAvailabilityMessage',
      'Unable to load venues from Google Sheets: ' +
      err.message,
      'error'
    );

    el('adminAvailabilityChart').innerHTML = '';

    throw err;
  }
}

/* ==========================================
   Load bookings and blocks
========================================== */

async function loadBookings() {
  setText('adminMessage', 'Loading bookings…');

  const data = await rpc('getBookings');

  allBookings = (data.bookings || [])
    .map(normalizeBooking);

  refreshVenueFilter();
  renderRows();
  renderAvailabilityChart();

  setText('adminMessage', '');
}

async function loadBlocks() {
  const data = await rpc('getVenueBlocks');

  blockedRules = Array.isArray(data.blocks)
    ? data.blocks
    : [];

  renderBlockedList();
  renderAvailabilityChart();
}

async function loadEverything() {
  if (loading) return;

  loading = true;

  try {
    const [
      venueResult,
      bookingResult,
      blockResult
    ] = await Promise.allSettled([
      loadVenues(),
      loadBookings(),
      loadBlocks()
    ]);

    if (venueResult.status === 'rejected') {
      console.error(
        'Venue loading failed:',
        venueResult.reason
      );

      setText(
        'adminAvailabilityMessage',
        'Unable to load venues: ' +
        venueResult.reason.message,
        'error'
      );
    }

    if (bookingResult.status === 'rejected') {
      console.error(
        'Booking loading failed:',
        bookingResult.reason
      );

      setText(
        'adminMessage',
        'Unable to load bookings: ' +
        bookingResult.reason.message,
        'error'
      );

      el('adminBookingRows').innerHTML = `
        <tr>
          <td colspan="7" class="empty">
            Unable to load bookings.
            Please check the connection to Google Apps Script.
          </td>
        </tr>
      `;
    }

    if (blockResult.status === 'rejected') {
      console.error(
        'Block loading failed:',
        blockResult.reason
      );
    }

  } finally {
    loading = false;
  }
}

el('adminRefresh').addEventListener('click', () => {
  loadEverything().catch(err => {
    setText('adminMessage', err.message, 'error');
  });
});

el('adminAvailabilityRefresh')
  .addEventListener('click', () => {

    loadEverything().catch(err => {
      setText(
        'adminAvailabilityMessage',
        err.message,
        'error'
      );
    });
  });

/* ==========================================
   Booking filters
========================================== */

function refreshVenueFilter() {
  // Bookings and the venue directory load independently. Include older rooms too.
  const options = [...new Set([...venues, ...allBookings.flatMap(b => splitVenues(b.venue))])];
  populateVenuePicker('filterVenue', options);
  searchVenues();
  updateVenueSummary();
}

function searchVenues() {
  const query = lower(val('venueSearch'));
  const options = el('filterVenue').querySelectorAll('.venue-choice');
  let matches = 0;
  for (const option of options) {
    option.hidden = !lower(option.textContent).includes(query);
    if (!option.hidden) matches++;
  }
  el('noVenueMatches').hidden = !options.length || matches > 0;
}

function toggleVenueMenu(open) {
  el('venueMenu').hidden = !open;
  el('venueToggle').setAttribute('aria-expanded', String(open));
  if (open) {
    el('venueSearch').value = '';
    searchVenues();
    el('filterVenue').scrollTop = 0;
    el('venueSearch').focus({ preventScroll: true });
    el('venueMenu').scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
}

function updateVenueSummary() {
  const selected = [...el('filterVenue').querySelectorAll('input:checked')];
  setText('venueSummary', selected.length === 0 ? 'All venues'
    : selected.length === 1 ? selected[0].value : `${selected.length} selected`);
  el('clearVenues').disabled = !selected.length;
  el('venueChips').replaceChildren(...selected.map((checkbox, index) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = checkbox.value + ' ×';
    chip.setAttribute('aria-label', 'Remove ' + checkbox.value);
    chip.addEventListener('click', () => {
      checkbox.checked = false;
      updateVenueSummary();
      renderRows();
      const chips = el('venueChips').children;
      (chips[index] || chips[index - 1] || el('venueToggle')).focus();
    });
    return chip;
  }));
}

function clearVenueFilter() {
  for (const input of el('filterVenue').querySelectorAll('input:checked')) input.checked = false;
  el('venueSearch').value = '';
  searchVenues();
  updateVenueSummary();
}

el('venueToggle').addEventListener('click', () => toggleVenueMenu(el('venueMenu').hidden));
el('venueSearch').addEventListener('input', searchVenues);
el('filterVenue').addEventListener('change', () => {
  updateVenueSummary();
  renderRows();
});
el('clearVenues').addEventListener('click', () => {
  clearVenueFilter();
  renderRows();
  el('venueSearch').focus();
});
function closeVenueMenu() {
  toggleVenueMenu(false);
  el('venueToggle').focus();
}
el('closeVenues').addEventListener('click', closeVenueMenu);
document.querySelector('.venue-filter').addEventListener('keydown', e => {
  if (e.key === 'Escape' && !el('venueMenu').hidden) {
    e.preventDefault();
    closeVenueMenu();
  }
});
for (const event of ['click', 'focusin']) {
  document.addEventListener(event, e => {
    if (!el('venueMenu').hidden && !e.target.closest('.venue-filter')) toggleVenueMenu(false);
  });
}

function getFilters() {
  return {
    time: val('filterFuture'),
    bookingType: val('filterBookingType'),
    status: val('filterStatus'),
    venues: new Set(selectedVenues('filterVenue')),
    from: val('filterFromDate'),
    to: val('filterToDate'),
    search: lower(val('filterSearch'))
  };
}

function applyFilters(bookings) {
  const f = getFilters();
  const now = new Date();

  return bookings.filter(b => {

    if (
      f.time === 'future' &&
      (!b.start || b.start < now)
    ) {
      return false;
    }

    if (
      f.time === 'past' &&
      (!b.start || b.start >= now)
    ) {
      return false;
    }

    if (
      f.bookingType &&
      b.bookingType !== f.bookingType
    ) {
      return false;
    }

    if (f.status && b.status !== f.status) {
      return false;
    }

    if (f.venues.size && !splitVenues(b.venue).some(v => f.venues.has(v))) {
      return false;
    }

    if (
      f.from &&
      (!b.start || localDate(b.start) < f.from)
    ) {
      return false;
    }

    if (
      f.to &&
      (!b.start || localDate(b.start) > f.to)
    ) {
      return false;
    }

    const searchText =
      `${b.name} ${b.title} ${b.ref} ${b.venue} ${b.memberCode} ${b.phone}`
        .toLowerCase();

    if (
      f.search &&
      !searchText.includes(f.search)
    ) {
      return false;
    }

    return true;
  });
}

function sortedBookings(items) {
  return [...items].sort((a, b) => {
    const aa = a[sortState.col];
    const bb = b[sortState.col];

    const c = aa < bb
      ? -1
      : aa > bb
        ? 1
        : 0;

    return sortState.dir === 'asc'
      ? c
      : -c;
  });
}

function updateCounts(bookings) {
  setText('resultCount', `Showing ${bookings.length} of ${allBookings.length} bookings`);
  setText('totalCount', bookings.length);

  setText(
    'pendingCount',
    bookings.filter(
      b => b.status === 'pending'
    ).length
  );

  setText(
    'approvedCount',
    bookings.filter(
      b => b.status === 'approved'
    ).length
  );

  setText(
    'rejectedCount',
    bookings.filter(
      b => b.status === 'rejected'
    ).length
  );
}

/* ==========================================
   Render booking table
========================================== */

function renderRows() {
  const filtered = applyFilters(allBookings);
  const sorted = sortedBookings(filtered);

  updateCounts(filtered);

  for (
    const th of document.querySelectorAll(
      '.data-table th[data-sort]'
    )
  ) {
    if (th.dataset.sort === sortState.col) {
      th.setAttribute('aria-sort', sortState.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      th.removeAttribute('aria-sort');
    }
    th.querySelector('.sort-icon').textContent =
      th.dataset.sort === sortState.col
        ? (sortState.dir === 'asc' ? '↑' : '↓')
        : '↕';
  }

  if (!sorted.length) {
    el('adminBookingRows').innerHTML = `
      <tr>
        <td class="empty" colspan="7">
          No bookings match these filters.
        </td>
      </tr>
    `;

    return;
  }

  el('adminBookingRows').innerHTML =
    sorted.map(b => {

      const pending = b.status === 'pending';
      const rejected = b.status === 'rejected';

      const busy = busyBookings.has(b.id);

      const displayName =
        b.name || 'Not provided';

      const action = b.status === 'approved'
        ? (
          normalizeWhatsAppPhone(b.phone)
            ? `
              <button
                type="button"
                class="btn-link wa"
                data-action="whatsapp"
                data-id="${htmlEscape(b.id)}">
                WhatsApp
              </button>
            `
            : `
              <span class="muted tiny">
                No WhatsApp phone
              </span>
            `
        )
        : '';

      const type =
        b.bookingType === 'recurringbooking'
          ? 'Recurring'
          : 'Normal';

      return `
        <tr>

          <td>
            <strong class="reference">
              ${htmlEscape(b.ref)}
            </strong>
          </td>

          <td>
            <strong>
              ${htmlEscape(b.title)}
            </strong>

            <small class="type-label">
              ${type}
            </small>

            ${b.notes
          ? `<small>${htmlEscape(b.notes)}</small>`
          : ''
        }
          </td>

          <td>
            <strong>
              ${htmlEscape(displayName)}
            </strong>

            <small>
              ${htmlEscape(
          b.memberCode || 'No member code'
        )}
            </small>

            <small>
              ${htmlEscape(
          [b.phone, b.email]
            .filter(Boolean)
            .join(' · ')
        )}
            </small>
          </td>

          <td>
            ${splitVenues(b.venue).map(v => `<div>${htmlEscape(v)}</div>`).join('')}
          </td>

          <td>
            ${scheduleCell(b)}
          </td>

          <td>
            <span class="status-pill ${htmlEscape(b.status)}">
              ${htmlEscape(b.status)}
            </span>
          </td>

          <td>
            <div class="row-actions">

              <button
                class="btn-small approve"
                data-action="approve"
                data-id="${htmlEscape(b.id)}"
                ${!pending ? 'hidden' : busy ? 'disabled' : ''}>
                Approve
              </button>

              ${action}

              <button
                class="btn-small"
                data-action="edit"
                data-id="${htmlEscape(b.id)}"
                ${busy ? 'disabled' : ''}>
                ${type === 'Recurring' ? 'Edit one' : 'Edit'}
              </button>

              <button
                class="btn-small reject"
                data-action="reject"
                data-id="${htmlEscape(b.id)}"
                ${rejected ? 'hidden' : busy ? 'disabled' : ''}>
                Reject
              </button>

              ${type === 'Recurring' && b.status === 'approved' && !b.id.startsWith('CAL-IMPORT-') ? `
                <button type="button" class="btn-small" data-action="series"
                  data-id="${htmlEscape(b.id)}" ${busy ? 'disabled' : ''}>Edit series</button>
              ` : ''}
            </div>
          </td>

        </tr>
      `;

    }).join('');
}

for (const id of [
  'filterFuture',
  'filterBookingType',
  'filterStatus',
  'filterFromDate',
  'filterToDate'
]) {
  el(id).addEventListener('change', renderRows);
}

el('filterSearch')
  .addEventListener('input', renderRows);

function resetBookingFilters() {
  for (const id of [
    'filterSearch',
    'filterStatus',
    'filterBookingType',
    'filterFromDate',
    'filterToDate'
  ]) {
    el(id).value = '';
  }

  el('filterFuture').value = 'future';
  toggleVenueMenu(false);
  clearVenueFilter();
  renderRows();
}

el('resetFilters').addEventListener('click', resetBookingFilters);

for (
  const th of document.querySelectorAll(
    '.data-table th[data-sort]'
  )
) {
  function onSort() {
    const col = th.dataset.sort;

    sortState =
      sortState.col === col
        ? {
          col,
          dir: sortState.dir === 'asc'
            ? 'desc'
            : 'asc'
        }
        : {
          col,
          dir: 'asc'
        };

    renderRows();
  }

  th.addEventListener('click', onSort);

  th.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSort();
    }
  });
}

/* ==========================================
   Management panels
========================================== */

for (
  const trigger of document.querySelectorAll(
    '.tool-trigger'
  )
) {
  trigger.addEventListener('click', () => {

    const body = el(
      trigger.getAttribute('aria-controls')
    );

    const open = body.hidden;

    body.hidden = !open;

    trigger.setAttribute(
      'aria-expanded',
      String(open)
    );

    trigger.closest('.tool-panel')
      .classList.toggle('expanded', open);
  });
}

el('jumpAddBooking')
  .addEventListener('click', () => {

    el('management').scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    const panel = el('normalBookingPanel');

    const trigger = panel.querySelector(
      '.tool-trigger'
    );

    if (el('normalBookingBody').hidden) {
      trigger.click();
    }

    setTimeout(
      () => el('normalEventTitle').focus(),
      250
    );
  });

/* ==========================================
   WhatsApp
========================================== */

function normalizeWhatsAppPhone(value) {
  const raw = String(value || '').trim();

  if (
    !raw ||
    !/^\+?[\d\s()-]+$/.test(raw)
  ) {
    return '';
  }

  const digits = raw.replace(/\D/g, '');

  let phone = '';

  if (raw[0] === '+') {
    phone = digits;

  } else if (digits.startsWith('00')) {
    phone = digits.slice(2);

  } else if (digits.startsWith('0')) {
    phone = '60' + digits.slice(1);

  } else if (digits.startsWith('60')) {
    phone = digits;
  }

  return /^601\d{8,9}$/.test(phone)
    ? phone
    : '';
}

/* ==========================================
   WhatsApp language and message formatting
========================================== */

let whatsappContext = null;


/* Decode HTML entities for plain-text messages */

function decodeWhatsAppText(value) {
  const entities = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' '
  };

  return String(value ?? '').replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    (match, entity) => {

      const key = entity.toLowerCase();

      if (key.startsWith('#')) {

        const code = key.startsWith('#x')
          ? parseInt(key.slice(2), 16)
          : parseInt(key.slice(1), 10);

        if (
          Number.isInteger(code) &&
          code > 0 &&
          code <= 0x10FFFF &&
          !(code >= 0xD800 && code <= 0xDFFF)
        ) {
          return String.fromCodePoint(code);
        }

        return match;
      }

      return entities[key] ?? match;
    }
  );
}


/* Format date according to selected language */

function formatWhatsAppDate(date, language = 'zh') {

  const d = date instanceof Date
    ? date
    : date
      ? new Date(date)
      : null;

  if (!d || isNaN(d.getTime())) {
    return language === 'zh'
      ? '未指定'
      : 'Not specified';
  }

  const timeZone = 'Asia/Kuala_Lumpur';

  if (language === 'zh') {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(d);

    const { day, month, year, weekday, hour, minute } =
      Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    const minutes = minute === '00' ? '' : ':' + minute;
    const period = Number(hour) < 12 ? 'am' : 'pm';

    return `${day}/${month}/${year} (${weekday})${Number(hour) % 12 || 12}${minutes}${period}`;
  }

  return d.toLocaleString(
    'en-MY',
    {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }
  );
}


/* Generate WhatsApp message */

function whatsappMessage(
  b,
  updated = false,
  language = 'zh'
) {

  const pending = b.status === 'pending';

  const name = decodeWhatsAppText(b.name).trim();

  const title = decodeWhatsAppText(b.title);

  const venue = decodeWhatsAppText(b.venue);

  const notes = decodeWhatsAppText(b.notes).trim();

  const start = formatWhatsAppDate(
    b.start,
    language
  );

  const end = formatWhatsAppDate(
    b.end,
    language
  );


  /* ==========================================
     English message
  ========================================== */

  if (language === 'en') {

    const introduction = updated
      ? (
        pending
          ? 'The notes for your venue booking request have been updated. Your booking is still pending approval.'
          : 'The notes for your confirmed venue booking have been updated. Please refer to the latest booking information below.'
      )
      : 'Your venue booking has been confirmed.';

    return [

      `Hi ${name}, Peace be with you. This is the notification for your confirmed venue booking. `,
      'If there are any changes, please notify the Administration Department at 019-262 8331 or the Event and Venue Coordinator, Sis. Kai Yee at 012-522 2528.',
      '',
      '_Note: Before leaving, please switch off all electrical equipment and keep the venue clean and tidy. Let’s work together to care for God’s church. Thank you._',

      '',
      '*Booking Details*',

      `Event: ${title}`,

      `Venue: ${venue}`,

      `Start Time: ${start}`,

      `End Time: ${end}`,

      '',

      '*Notes*',

      notes || 'None',

      '',

      'Thank you.'

    ].join('\n');
  }


  /* ==========================================
     Mandarin message
  ========================================== */

  const introduction = updated
    ? (
      pending
        ? '您的场地申请备注已更新，目前申请仍在等待审核，请查阅以下最新资料。'
        : '您的场地预订备注已更新，请查阅以下最新的预订资料。'
    )
    : '这个是您已预定的场地通知。';

  return [

    name
      ? `${name}，平安。`
      : '您好，平安。',

    '',

    introduction,

    '若有任何更改，请再通知行政部电话号码019-262 8331，或活动与场地负责人-朱凯仪姐妹012-522 2528，谢谢。',

    '',

    '_注：离开前，请关闭所有电源开关，保持场地清洁整齐。让我们一起爱护神的教会，谢谢。_',

    '',

    pending
      ? '*申请信息*'
      : '*预定信息*',

    `活动: ${title}`,

    `地点: ${venue}`,

    `开始时间: ${start}`,

    `结束时间: ${end}`,

    '',

    '*备注*',

    notes || '无',

    '',

    '谢谢'

  ].join('\n');
}


/* Build WhatsApp URL */

function buildWhatsAppUrl(
  b,
  updated = false,
  language = 'zh'
) {

  const phone = normalizeWhatsAppPhone(b.phone);

  const allowed =
    b.status === 'approved' ||
    (updated && b.status === 'pending');

  if (!allowed || !phone) {
    return '';
  }

  const message = whatsappMessage(
    b,
    updated,
    language
  );

  return `https://wa.me/${phone}?text=${encodeURIComponent(message)
    }`;
}


/* Get selected message language */

function getWhatsAppLanguage() {

  return document.querySelector(
    'input[name="whatsappLanguage"]:checked'
  )?.value || 'zh';

}


/* Refresh preview and WhatsApp URL */

function refreshWhatsAppModal() {

  if (!whatsappContext) return;

  const {
    booking: b,
    updated
  } = whatsappContext;

  const language = getWhatsAppLanguage();

  const message = whatsappMessage(
    b,
    updated,
    language
  );

  const url = buildWhatsAppUrl(
    b,
    updated,
    language
  );

  setText(
    'whatsappModalMessage',
    message
  );

  const openButton = el('whatsappOpenBtn');

  openButton.hidden = !url;

  if (url) {

    openButton.href = url;

  } else {

    openButton.removeAttribute('href');

  }

  setText(
    'whatsappModalNotice',

    url
      ? 'The message is prepared. Press Send in WhatsApp manually.'
      : 'No valid phone number. Edit this booking to add one.',

    url ? 'ready' : 'error'
  );
}


/* Open WhatsApp preview popup */

function openWhatsAppModal(
  b,
  updated = false
) {

  const allowed =
    b.status === 'approved' ||
    (updated && b.status === 'pending');

  if (!allowed) return;

  const phone = normalizeWhatsAppPhone(
    b.phone
  );

  whatsappContext = {
    booking: b,
    updated
  };

  // Default language is Mandarin.
  el('whatsappLangZh').checked = true;

  setText(
    'whatsappModalTitle',

    updated
      ? 'Booking notes updated'
      : 'Booking approved'
  );

  const name = decodeWhatsAppText(b.name);

  setText(
    'whatsappModalRecipient',

    `Recipient: ${name || 'Organizer'} (${phone
      ? '+' + phone
      : 'No valid phone number'
    })`
  );

  refreshWhatsAppModal();

  openModal('whatsappModal');
}


/* Update message whenever language changes */

document.querySelectorAll(
  'input[name="whatsappLanguage"]'
).forEach(input => {

  input.addEventListener(
    'change',
    refreshWhatsAppModal
  );

});

/* ==========================================
   Modal helpers
========================================== */

function openModal(id) {
  el(id).hidden = false;

  document.body.classList.add('modal-open');
}

function closeModal(id) {
  el(id).hidden = true;

  if (
    el('editModal').hidden &&
    el('whatsappModal').hidden
  ) {
    document.body.classList.remove('modal-open');
  }
}

for (const [button, modal] of [
  ['editCancelBtn', 'editModal'],
  ['editCloseIcon', 'editModal'],
  ['whatsappCloseBtn', 'whatsappModal'],
  ['whatsappCloseIcon', 'whatsappModal']
]) {
  el(button).addEventListener(
    'click',
    () => closeModal(modal)
  );
}

for (const id of [
  'editModal',
  'whatsappModal'
]) {
  el(id).addEventListener('click', e => {
    if (e.target === e.currentTarget) {
      closeModal(id);
    }
  });
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {

    if (!el('whatsappModal').hidden) {
      closeModal('whatsappModal');

    } else if (!el('editModal').hidden) {
      closeModal('editModal');
    }
  }
});

/* ==========================================
   Approve / Reject / Edit
========================================== */

el('adminBookingRows')
  .addEventListener('click', async e => {

    const button = e.target.closest(
      'button[data-action]'
    );

    if (!button) return;

    const b = allBookings.find(
      b => b.id === button.dataset.id
    );

    if (!b) return;

    if (button.dataset.action === 'edit') {
      openEditModal(b);
      return;
    }

    if (button.dataset.action === 'series') {
      button.disabled = true;
      setText('adminMessage', 'Loading recurring schedule…');
      try {
        const series = await rpc('getBookingSeries', { bookingId: b.id });
        setText('adminMessage', '');
        openEditModal(b, series);
      } catch (err) {
        setText('adminMessage', err.message, 'error');
      } finally {
        button.disabled = false;
      }
      return;
    }

    if (button.dataset.action === 'whatsapp') {
      openWhatsAppModal(b);
      return;
    }

    if (busyBookings.has(b.id)) return;

    const approving =
      button.dataset.action === 'approve';

    if (
      !approving &&
      !confirm(
        `Reject booking for ${b.title}? The calendar event will be removed.`
      )
    ) {
      return;
    }

    busyBookings.add(b.id);

    renderRows();

    setText('adminMessage', 'Updating booking…');

    try {
      await rpc(
        approving
          ? 'approveBooking'
          : 'rejectBooking',
        {
          bookingId: b.id
        }
      );

      const wasPending = b.status === 'pending';

      await loadBookings();

      if (approving && wasPending) {
        const saved = allBookings.find(
          x => x.id === b.id
        );

        if (saved?.status === 'approved') {
          openWhatsAppModal(saved);
        }
      }

      setText(
        'adminMessage',
        approving
          ? 'Booking approved.'
          : 'Booking rejected.',
        'success'
      );

    } catch (err) {
      setText(
        'adminMessage',
        err.message,
        'error'
      );

    } finally {
      busyBookings.delete(b.id);
      renderRows();
    }
  });

/* ==========================================
   Edit booking
========================================== */

function bookingDuration(start, end, halfHours = true) {
  const minutes = timeMins(end) - timeMins(start);
  if (!start || !end || !Number.isFinite(minutes) || minutes <= 0) {
    throw new Error('End time must be after start time on the same day.');
  }
  if (start < '09:00' || end > '23:00') {
    throw new Error('Book between 9 am and 11 pm.');
  }
  if (halfHours && minutes % 30) {
    throw new Error('Book in 30-minute intervals from the start time.');
  }
  return minutes / 60;
}

let editingSeries = null;
el('editWeekday').innerHTML = el('recurringWeekday').innerHTML;

function openEditModal(b, series = null) {
  editingSeries = series;
  const rule = series?.rule;
  const recurring = b.bookingType === 'recurringbooking';
  el('seriesFields').hidden = !series;
  for (const field of el('seriesFields').querySelectorAll('input,select')) {
    field.disabled = !series;
  }
  setText('editModalTitle', series ? 'Edit recurring series' : recurring ? 'Edit this occurrence' : 'Edit booking');
  setText('editSaveBtn', series ? 'Save series' : 'Save changes');
  el('editStart').type = series ? 'time' : 'datetime-local';
  el('editStart').labels[0].textContent = series ? 'Start time' : 'Start date and time';
  const end = b.end || (b.start && new Date(+b.start + b.duration * 3600000));
  const values = {
    editRef: b.id,

    editBookingType: recurring ? 'Recurring booking' : 'Normal booking',

    editMemberCode: rule?.memberCode ?? b.memberCode,
    editName: rule?.name ?? b.name,
    editEmail: rule?.email ?? b.email,
    editPhone: rule?.phone ?? b.phone,
    editEventTitle: rule?.eventTitle ?? b.title,
    editStart: rule?.startTime ?? (b.start ? localDateTime(b.start) : ''),
    editEndTime: rule?.endTime ?? (end ? localDateTime(end).slice(11) : ''),
    editNotes: rule?.notes ?? b.notes
  };

  el('legacyDates').replaceChildren();
  el('legacySeries').hidden = !series?.candidates;
  if (series) {
    Object.assign(values, {
      editFromDate: rule.fromDate, editUntilDate: rule.untilDate,
      editIntervalWeeks: rule.intervalWeeks, editWeekday: rule.weekday
    });
    for (const { id, date } of series.candidates || []) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = id;
      box.dataset.date = date;
      box.checked = true;
      box.disabled = id === b.id;
      label.append(box, bookingDay.format(new Date(date + 'T00:00:00')));
      el('legacyDates').append(label);
    }
  }

  for (const [id, value] of Object.entries(values)) {
    el(id).value = value;
  }

  // Preselect all existing venues.
  populateVenuePicker(
    'editLocation',
    venues,
    splitVenues(rule?.location ?? b.venue)
  );

  for (const id of ['editMemberCode', 'editName', 'editPhone']) el(id).required = !recurring;
  if (series) renderRecurringPreview('edit');

  setText('editMessage', '');

  openModal('editModal');
  el('editForm').closest('.modal').scrollTop = 0;
}

el('editForm').addEventListener(
  'submit',
  async e => {

    e.preventDefault();

    if (
      !val('editLocation') ||
      selectedVenues('editLocation')
        .some(v => !venues.includes(v))
    ) {
      setText(
        'editMessage',
        'Select at least one valid venue from the current venue list.',
        'error'
      );

      return;
    }

    const button = el('editSaveBtn');

    const payload = {
      bookingId: val('editRef'),

      name: val('editName'),
      memberCode: val('editMemberCode'),
      email: val('editEmail'),
      phone: val('editPhone'),

      eventTitle: val('editEventTitle'),

      // Comma-separated selected venues.
      location: val('editLocation'),

      notes: val('editNotes')
    };

    const series = editingSeries;
    try {
      const start = val('editStart');
      const end = val('editEndTime');
      const booking = allBookings.find(b => b.id === payload.bookingId);
      const duration = bookingDuration(start.slice(-5), end, booking?.bookingType !== 'recurringbooking');
      if (series) {
        const dates = recurringDates('edit');
        if (!dates.length || dates.length > 104) throw new Error('Choose a range with 1–104 occurrences.');
        Object.assign(payload, recurringRule('edit'), {
          startTime: start, endTime: end, revision: series.revision,
          legacyIds: checkedValues('legacyDates')
        });
        const { removed } = seriesPreview(dates);
        const warning = removed.length
          ? `\n\n${removed.length} upcoming booking(s) will be removed from Google Calendar and marked rejected.`
          : '';
        if (!confirm('Apply changes to upcoming bookings in this series?' + warning)) return;
      } else {
        Object.assign(payload, { start, duration });
      }
    } catch (err) {
      setText('editMessage', err.message, 'error');
      return;
    }
    button.disabled = true;
    setText('editMessage', 'Saving...');

    try {
      const result = await rpc(
        series ? 'saveBookingSeries' : 'editBooking',
        payload
      );

      closeModal('editModal');

      if (result.notesChanged && result.booking) {
        const savedBooking = normalizeBooking(
          result.booking
        );

        if (
          savedBooking.status === 'approved' ||
          savedBooking.status === 'pending'
        ) {
          openWhatsAppModal(savedBooking, true);
        }
      }

      try {
        await loadBookings();

        setText(
          'adminMessage',
          series ? `Series saved. ${result.createdCount} added, ${result.updatedCount} updated, ${result.removedCount} removed.`
          : result.notesChanged
            ? 'Booking notes updated successfully.'
            : 'Booking details updated.',
          'success'
        );

      } catch {
        setText(
          'adminMessage',
          'Booking saved, but dashboard refresh failed. Please refresh manually.',
          'error'
        );
      }

    } catch (err) {
      setText(
        'editMessage',
        err.message,
        'error'
      );

    } finally {
      button.disabled = false;
    }
  }
);

/* ==========================================
   Admin normal booking
========================================== */

el('normalBookingForm')
  .addEventListener('submit', async e => {

    e.preventDefault();

    const button = el('createNormalButton');

    if (
      !val('normalVenue') ||
      selectedVenues('normalVenue')
        .some(v => !venues.includes(v))
    ) {
      setText(
        'normalBookingMessage',
        'Select at least one valid venue.',
        'error'
      );

      return;
    }

    const phone = val('normalPhone');

    if (!normalizeWhatsAppPhone(phone)) {
      setText(
        'normalBookingMessage',
        'Enter a valid Malaysian mobile phone number.',
        'error'
      );

      return;
    }

    let duration;
    try {
      duration = bookingDuration(val('normalStart'), val('normalEndTime'));
    } catch (err) {
      setText('normalBookingMessage', err.message, 'error');
      return;
    }
    const payload = {
      name: val('normalOrganizer'),

      memberCode:
        val('normalMemberCode').toUpperCase(),

      phone,

      email: val('normalEmail'),

      eventTitle: val('normalEventTitle'),

      // Multiple venues separated by comma.
      location: val('normalVenue'),

      start: val('normalDate') + 'T' + val('normalStart'),
      duration,

      notes: val('normalNotes')
    };

    button.disabled = true;

    setText(
      'normalBookingMessage',
      'Creating booking…'
    );

    try {
      const result = await rpc(
        'createAdminBooking',
        payload
      );

      setText(
        'normalBookingMessage',
        `Booking created and approved. Reference: ${result.bookingId}`,
        'success'
      );

      e.target.reset();

      resetNormalTimes();

      await loadBookings();

      renderAvailabilityChart();

    } catch (err) {
      setText(
        'normalBookingMessage',
        err.message,
        'error'
      );

    } finally {
      button.disabled = false;
    }
  });

/* ==========================================
   Recurring bookings
========================================== */

function recurringRule(prefix) {
  return {
    fromDate: val(prefix + 'FromDate'),
    untilDate: val(prefix + 'UntilDate'),
    weekday: Number(val(prefix + 'Weekday')),
    intervalWeeks: Number(val(prefix + 'IntervalWeeks'))
  };
}

function recurringDates(prefix = 'recurring') {
  const { fromDate: from, untilDate: until, weekday, intervalWeeks } = recurringRule(prefix);
  if (!from || !until || from > until || !Number.isSafeInteger(intervalWeeks) || intervalWeeks < 1) {
    return [];
  }

  const first = new Date(from + 'T00:00:00');

  const last = new Date(until + 'T00:00:00');

  if (isNaN(first) || isNaN(last)) {
    return [];
  }

  first.setDate(
    first.getDate() +
    (weekday - first.getDay() + 7) % 7
  );

  const dates = [];

  for (
    const d = new Date(first);
    d <= last && dates.length <= 104;
    d.setDate(d.getDate() + 7 * intervalWeeks)
  ) {
    dates.push(new Date(d));
  }

  return dates;
}

function seriesPreview(dates) {
  const { slots, candidates, rule } = editingSeries;
  const selected = new Set(checkedValues('legacyDates'));
  const members = candidates ? slots.filter(slot => selected.has(slot.id)) : slots;
  const existing = new Set(members.map(slot => slot.day));
  const wanted = new Set(dates.map(localDate));
  const next = recurringRule('edit');
  const sameCycle = next.intervalWeeks === rule.intervalWeeks && next.weekday === rule.weekday;
  const previousEnd = candidates ? members[members.length - 1].day : rule.untilDate;
  const upcoming = [], removed = [];
  const now = Date.now();
  for (const slot of members) {
    const start = new Date(slot.start);
    if (!slot.approved || +start <= now) continue;
    (wanted.has(slot.day) ? upcoming : removed).push(start);
  }
  for (const date of dates) {
    const day = localDate(date);
    if (existing.has(day) || (sameCycle && day <= previousEnd)) continue;
    const start = new Date(day + 'T' + val('editStart'));
    if (+start > now) upcoming.push(start);
  }
  return { upcoming: upcoming.sort((a, b) => a - b), removed: removed.sort((a, b) => a - b) };
}

function renderRecurringPreview(prefix = 'recurring') {
  const dates = recurringDates(prefix);
  const interval = recurringRule(prefix).intervalWeeks;
  const frequency = interval === 1 ? 'Weekly' : `Every ${interval} weeks`;
  const editing = prefix === 'edit';
  const invalid = dates.length > 104 ? 'More than 104 dates' : !dates.length ? 'No matching dates' : '';
  let preview = dates;
  if (editing) {
    const { upcoming, removed } = seriesPreview(dates);
    preview = upcoming;
    setText('editRemovals', !invalid && removed.length
      ? `Removing ${removed.length} — ${removed.map(d => bookingDay.format(d)).join(' · ')}` : '', 'error');
  }
  const label = editing ? 'upcoming' : 'scheduled';
  setText(prefix + 'Count', invalid ||
    `${frequency} · ${preview.length} ${label} date${preview.length === 1 ? '' : 's'}`);
  el(prefix + 'Preview').innerHTML = invalid ? '' :
    preview.slice(0, 8).map(d => `<span>${htmlEscape(bookingDay.format(d))}</span>`).join('') +
    (preview.length > 8 ? `<span>+${preview.length - 8} more</span>` : '');
}

el('editStart').addEventListener('input', () => {
  if (editingSeries) renderRecurringPreview('edit');
});

el('recurringBookingForm').addEventListener('input', () => renderRecurringPreview());
el('seriesFields').addEventListener('input', e => {
  if (e.target.type === 'checkbox') {
    const checked = el('legacyDates').querySelectorAll('input:checked');
    el('editFromDate').value = checked[0].dataset.date;
    el('editUntilDate').value = checked[checked.length - 1].dataset.date;
  }
  renderRecurringPreview('edit');
});

el('recurringBookingForm')
  .addEventListener('submit', async e => {

    e.preventDefault();

    const dates = recurringDates();

    const button = el('createRecurringButton');

    if (
      !val('recurringVenue') ||
      selectedVenues('recurringVenue')
        .some(v => !venues.includes(v))
    ) {
      setText(
        'recurringMessage',
        'Select at least one valid venue.',
        'error'
      );

      return;
    }

    if (!dates.length || dates.length > 104) {
      setText(
        'recurringMessage',
        'Choose a date range containing 1–104 matching weekdays.',
        'error'
      );

      return;
    }

    const start = val('recurringStartTime');
    const end = val('recurringEndTime');

    try {
      bookingDuration(start, end, false);
    } catch (err) {
      setText('recurringMessage', err.message, 'error');
      return;
    }

    if (
      val('recurringPhone') &&
      !normalizeWhatsAppPhone(
        val('recurringPhone')
      )
    ) {
      setText(
        'recurringMessage',
        'Enter a valid phone number or leave it empty.',
        'error'
      );

      return;
    }

    const payload = {
      eventTitle: val('recurringEventTitle'),

      location: val('recurringVenue'),

      ...recurringRule('recurring'),
      startTime: start,
      endTime: end,

      organizer: val('recurringOrganizer'),

      memberCode:
        val('recurringMemberCode').toUpperCase(),

      phone: val('recurringPhone'),
      email: val('recurringEmail'),

      notes: val('recurringNotes')
    };

    button.disabled = true;

    setText(
      'recurringMessage',
      `Creating ${dates.length} recurring bookings…`
    );

    try {
      const result = await rpc(
        'saveBookingSeries',
        payload
      );

      setText(
        'recurringMessage',
        `Created ${result.createdCount} bookings. Skipped ${result.skippedCount} dates.` +
          (result.skipped || []).map(s => ` ${s.date} (${s.reason})`).join(''),
        result.skippedCount ? 'error' : 'success'
      );

      if (result.skipped?.length) {
        console.info(
          'Skipped recurring dates:',
          result.skipped
        );
      }

      await loadBookings();

    } catch (err) {
      setText(
        'recurringMessage',
        err.message,
        'error'
      );

    } finally {
      button.disabled = false;
    }
  });

/* ==========================================
   Block date validation
========================================== */

function validBlockDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }

  if (date < '2000-01-01') {
    return false;
  }

  const parsed = new Date(
    date + 'T00:00:00Z'
  );

  return (
    !isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
  );
}

/* ==========================================
   Block date fields
========================================== */

function updateBlockFields() {
  const weekly = val('blockType') === 'weekly';

  el('blockDateField').hidden = weekly;

  el('blockDate').required = !weekly;
  el('blockDate').disabled = weekly;
  el('blockDate').min = '2000-01-01';

  el('blockWeekdayField').hidden = !weekly;
  el('blockFromDateField').hidden = !weekly;
  el('blockUntilDateField').hidden = !weekly;
  el('blockPreviewField').hidden = !weekly;

  el('blockWeekday').disabled = !weekly;
  el('blockFromDate').disabled = !weekly;
  el('blockUntilDate').disabled = !weekly;

  el('blockWeekday').required = weekly;
  el('blockFromDate').required = weekly;
  el('blockUntilDate').required = weekly;

  renderBlockPreview();
}

function getBlockOccurrences() {
  const from = val('blockFromDate');

  const until = val('blockUntilDate');

  const weekday = Number(val('blockWeekday'));

  if (
    !validBlockDate(from) ||
    !validBlockDate(until) ||
    from > until
  ) {
    return {
      count: 0,
      dates: []
    };
  }

  const first = new Date(from + 'T00:00:00Z');

  const last = new Date(until + 'T00:00:00Z');

  first.setUTCDate(
    first.getUTCDate() +
    (weekday - first.getUTCDay() + 7) % 7
  );

  if (first > last) {
    return {
      count: 0,
      dates: []
    };
  }

  const weekMs = 7 * 24 * 60 * 60 * 1000;

  const count = Math.floor(
    (last.getTime() - first.getTime()) / weekMs
  ) + 1;

  const dates = [];

  for (
    let i = 0;
    i < Math.min(count, 8);
    i++
  ) {
    dates.push(
      new Date(first.getTime() + i * weekMs)
    );
  }

  return {
    count,
    dates
  };
}

function renderBlockPreview() {
  if (val('blockType') !== 'weekly') {
    return;
  }

  const from = val('blockFromDate');

  el('blockUntilDate').min =
    from || '2000-01-01';

  const {
    count,
    dates
  } = getBlockOccurrences();

  setText(
    'blockCount',
    `${count} occurrence${count === 1 ? '' : 's'}`
  );

  el('blockPreview').innerHTML =
    dates.map(date => `
      <span>
        ${htmlEscape(
      date.toLocaleDateString('en-MY', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC'
      })
    )}
      </span>
    `).join('') +

    (
      count > 8
        ? `<span>+${count - 8} more</span>`
        : ''
    );
}

el('blockType').addEventListener(
  'change',
  updateBlockFields
);

for (const id of [
  'blockFromDate',
  'blockUntilDate',
  'blockWeekday'
]) {
  el(id).addEventListener(
    'change',
    renderBlockPreview
  );

  el(id).addEventListener(
    'input',
    renderBlockPreview
  );
}

/* ==========================================
   Render blocked list
========================================== */

function renderBlockedList() {
  const days = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday'
  ];

  if (!blockedRules.length) {
    el('blockedList').innerHTML =
      '<p class="muted">No venue blocks added.</p>';

    return;
  }

  el('blockedList').innerHTML =
    blockedRules.map(b => {

      const weekly = b.type === 'weekly';

      const when = weekly
        ? 'Every ' + days[b.weekday]
        : b.date;

      const dateRange = weekly
        ? (
          (b.fromDate || 'No start date') +
          ' → ' +
          (b.untilDate || 'No end date')
        )
        : '';

      const timeRange =
        b.startTime && b.endTime
          ? b.startTime + '–' + b.endTime
          : 'All day';

      return `
        <div class="block-tag">

          <span>

            <strong>
              ${htmlEscape(when)}
            </strong>

            · ${htmlEscape(
        b.venue || 'All venues'
      )}

            · ${htmlEscape(timeRange)}

            ${dateRange
          ? `<br>${htmlEscape(dateRange)}`
          : ''
        }

            ${b.reason
          ? `<br>${htmlEscape(b.reason)}`
          : ''
        }

          </span>

          <button
            type="button"
            class="icon-button"
            data-delete-block="${htmlEscape(b.id)}"
            aria-label="Remove block">
            ✕
          </button>

        </div>
      `;

    }).join('');
}

/* ==========================================
   Delete venue block
========================================== */

el('blockedList')
  .addEventListener('click', async e => {

    const button = e.target.closest(
      'button[data-delete-block]'
    );

    if (!button) return;

    if (!confirm('Remove this venue block?')) {
      return;
    }

    button.disabled = true;

    try {
      await rpc('deleteBlock', {
        id: button.dataset.deleteBlock
      });

      await loadBlocks();

      setText(
        'blockMessage',
        'Block removed.',
        'success'
      );

    } catch (err) {
      button.disabled = false;

      setText(
        'blockMessage',
        err.message,
        'error'
      );
    }
  });

/* ==========================================
   Create venue block
========================================== */

el('blockForm').addEventListener(
  'submit',
  async e => {

    e.preventDefault();

    const button = el('createBlockButton');

    const type = val('blockType');

    const weekly = type === 'weekly';

    const payload = {
      type,

      date: weekly
        ? ''
        : val('blockDate'),

      weekday: weekly
        ? Number(val('blockWeekday'))
        : undefined,

      fromDate: weekly
        ? val('blockFromDate')
        : '',

      untilDate: weekly
        ? val('blockUntilDate')
        : '',

      venue: val('blockVenue'),

      startTime: val('blockStartTime'),
      endTime: val('blockEndTime'),

      reason: val('blockReason')
    };

    if (
      !weekly &&
      !validBlockDate(payload.date)
    ) {
      setText(
        'blockMessage',
        'Select a valid date.',
        'error'
      );

      return;
    }

    if (weekly) {

      if (
        !validBlockDate(payload.fromDate) ||
        !validBlockDate(payload.untilDate)
      ) {
        setText(
          'blockMessage',
          'Select both a valid from date and until date.',
          'error'
        );

        return;
      }

      if (payload.untilDate < payload.fromDate) {
        setText(
          'blockMessage',
          'Until date must not be before from date.',
          'error'
        );

        return;
      }

      if (getBlockOccurrences().count === 0) {
        setText(
          'blockMessage',
          'No matching weekday in the selected date range.',
          'error'
        );

        return;
      }
    }

    if (
      Boolean(payload.startTime) !==
      Boolean(payload.endTime)
    ) {
      setText(
        'blockMessage',
        'Set both start and end time, or leave both empty.',
        'error'
      );

      return;
    }

    if (
      payload.startTime &&
      payload.endTime <= payload.startTime
    ) {
      setText(
        'blockMessage',
        'End time must follow start time.',
        'error'
      );

      return;
    }

    button.disabled = true;

    setText(
      'blockMessage',
      'Adding block…'
    );

    try {
      await rpc('addBlock', payload);

      await loadBlocks();

      setText(
        'blockMessage',
        'Block saved.',
        'success'
      );

      e.target.reset();

      updateBlockFields();

    } catch (err) {
      setText(
        'blockMessage',
        err.message,
        'error'
      );

    } finally {
      button.disabled = false;
    }
  }
);

/* ==========================================
   Availability helpers
========================================== */

const dateMatch = (b, date) =>
  b.start &&
  localDate(b.start) === date;

function intersect(
  aStart,
  aEnd,
  bStart,
  bEnd
) {
  return aStart < bEnd && aEnd > bStart;
}

function timeMins(time) {
  if (!time) return null;

  const [h, m] = time.split(':').map(Number);

  return h * 60 + m;
}

function findBlock(
  venue,
  date,
  weekday,
  startMins,
  endMins
) {
  return blockedRules.find(b => {

    if (
      b.venue &&
      !venueMatches(b.venue, venue)
    ) {
      return false;
    }

    if (b.type === 'specific') {
      if (b.date !== date) {
        return false;
      }

    } else if (b.type === 'weekly') {

      if (Number(b.weekday) !== weekday) {
        return false;
      }

      if (b.fromDate && date < b.fromDate) {
        return false;
      }

      if (b.untilDate && date > b.untilDate) {
        return false;
      }

    } else {
      return false;
    }

    if (!b.startTime || !b.endTime) {
      return true;
    }

    return (
      startMins < timeMins(b.endTime) &&
      endMins > timeMins(b.startTime)
    );
  });
}

/* ==========================================
   Multiple-venue availability chart
========================================== */

function renderAvailabilityChart() {
  const day =
    val('adminAvailabilityDate') ||
    localDate(new Date());

  const date = new Date(day + 'T00:00:00');

  if (isNaN(date.getTime())) {
    return;
  }

  // Include all booking types regardless of filters.
  const bookings = allBookings.filter(b =>
    b.status !== 'rejected' &&
    dateMatch(b, day)
  );

  let out =
    '<thead><tr><th>Time</th>' +

    venues.map(v => `
      <th>${htmlEscape(v)}</th>
    `).join('') +

    '</tr></thead><tbody>';

  for (let hour = 9; hour < 23; hour++) {

    const begin = new Date(date);

    begin.setHours(hour, 0, 0, 0);

    const end = new Date(
      begin.getTime() + 3600000
    );

    out += `
      <tr>
        <th>${htmlEscape(slotTime(begin))}</th>
    `;

    for (const v of venues) {

      // IMPORTANT:
      // Match each venue inside the booking string.
      const matches = bookings.filter(b =>
        venueMatches(b.venue, v) &&
        b.end &&
        intersect(
          begin,
          end,
          b.start,
          b.end
        )
      );

      // Approved takes priority over pending.
      const b =
        matches.find(
          b => b.status === 'approved'
        ) || matches[0];

      const blocked = findBlock(
        v,
        day,
        date.getDay(),
        hour * 60,
        (hour + 1) * 60
      );

      const state = b
        ? (
          b.status === 'pending'
            ? 'pending'
            : 'booked'
        )
        : blocked
          ? 'booked'
          : 'open';

      const label = b
        ? (
          b.status === 'pending'
            ? 'Pending'
            : 'Booked'
        )
        : blocked
          ? 'Blocked'
          : 'Available';

      const title = b
        ? b.title +
        (
          b.bookingType === 'recurringbooking'
            ? ' (Recurring)'
            : ''
        )
        : blocked
          ? (blocked.reason || 'Blocked')
          : 'Available';

      out += `
        <td
          class="slot ${state}"
          title="${htmlEscape(title)}">
          ${label}
        </td>
      `;
    }

    out += '</tr>';
  }

  out += '</tbody>';

  el('adminAvailabilityChart').innerHTML = out;

  setText(
    'adminAvailabilityMessage',
    `${bookings.length} active booking${bookings.length === 1 ? '' : 's'
    } for ${day}.`
  );
}

el('adminAvailabilityDate')
  .addEventListener(
    'change',
    renderAvailabilityChart
  );

/* ==========================================
   Initialize
========================================== */

function resetNormalTimes() {
  const start = new Date(Math.ceil((Date.now() + 3600000) / 1800000) * 1800000);
  if (start.getHours() >= 23) start.setDate(start.getDate() + 1);
  if (start.getHours() >= 23 || start.getHours() < 9) start.setHours(9, 0);
  el('normalDate').value = localDate(start);
  el('normalStart').value = localDateTime(start).slice(11);
  el('normalEndTime').value = start.getHours() >= 21 ? '23:00' : localDateTime(new Date(+start + 7200000)).slice(11);
}

(function init() {
  const today = new Date();

  const threeMonths = new Date(today);

  threeMonths.setMonth(
    threeMonths.getMonth() + 3
  );

  el('adminAvailabilityDate').value =
    localDate(today);

  resetNormalTimes();

  el('recurringFromDate').value =
    localDate(today);

  el('recurringUntilDate').value =
    localDate(threeMonths);

  el('recurringStartTime').value = '13:30';

  el('recurringEndTime').value = '15:30';

  updateBlockFields();

  renderRecurringPreview();

  if (token) {
    showDashboard();

    loadEverything().catch(err => {
      setText(
        'adminMessage',
        err.message,
        'error'
      );
    });

  } else {
    showLogin();
  }
})();
