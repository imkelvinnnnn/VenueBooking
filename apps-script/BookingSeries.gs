/**
 * Add this file alongside Code.gs. See README.md for the two adminRpc_ cases.
 * Bookings A:O stay compatible with individual edits and public availability.
 * P = series ID, Q = original slot date (survives one-off moves),
 * R = JSON schedule on one member only, including after it has been retired.
 */
const SERIES_HEADERS_ = ['seriesId', 'seriesDate', 'seriesRule'];

function seriesRows_(sh, initialize) {
  const values = sh.getDataRange().getValues();
  const header = values.shift();
  if (header[14] !== 'bookingType') throw new Error('Expected bookingType in Bookings column O.');
  if (!SERIES_HEADERS_.every((name, i) => header[i + 15] === name)) {
    if ([header, ...values].some(r => r.slice(15, 18).some(v => v !== ''))) {
      throw new Error('Bookings columns P–R are in use. Check the series setup.');
    }
    if (initialize) {
      const width = sh.getMaxColumns();
      if (width < 18) sh.insertColumnsAfter(width, 18 - width);
      sh.getRange(1, 16, 1, 3).setValues([SERIES_HEADERS_]);
    }
  }
  return values.map((row, i) => ({ row, num: i + 2 }));
}

function seriesTime_(value) {
  return Utilities.formatDate(new Date(value), TZ, 'HH:mm');
}

function seriesDay_(item) {
  const date = item.row[16];
  return date instanceof Date ? asLocalDate_(date) : String(date || '');
}

function seriesDetails_(row) {
  const b = rowBooking_(row, true);
  return {
    memberCode: b.memberCode, name: b.name, email: b.email, phone: b.phone,
    eventTitle: b.eventTitle, location: b.location, notes: b.notes,
    startTime: seriesTime_(row[6]), endTime: seriesTime_(row[7])
  };
}

function seriesSource_(items, bookingId) {
  const selected = items.find(item => item.row[0] === bookingId);
  const eligible = r => r[14] === 'recurringbooking' && r[11] === 'Approved' &&
    !String(r[0]).startsWith('CAL-IMPORT-');
  if (!selected || !eligible(selected.row)) throw new Error('Choose an approved recurring booking.');
  const row = selected.row;
  const id = row[15];
  let members, owner, rule, candidates;
  if (id) {
    members = items.filter(item => item.row[15] === id);
    owner = members.find(item => item.row[17]);
    if (!owner || members.some(({ row: r }) => r[14] !== 'recurringbooking' ||
      String(r[0]).startsWith('CAL-IMPORT-'))) throw new Error('Check the stored series data.');
    rule = JSON.parse(owner.row[17]);
  } else {
    // Old batches have independent UUIDs. Only offer exact matches for explicit review.
    const details = seriesDetails_(row);
    const weekday = new Date(row[6]).getDay();
    members = items.filter(({ row: r }) => !r[15] && eligible(r) &&
      r[5] === row[5] && r[9] === row[9] && new Date(r[6]).getDay() === weekday &&
      JSON.stringify(seriesDetails_(r)) === JSON.stringify(details)
    ).sort((a, b) => new Date(a.row[6]) - new Date(b.row[6]));
    candidates = members.map(({ row: r }) => ({ id: r[0], date: asLocalDate_(new Date(r[6])) }));
    rule = Object.assign(details, { weekday, intervalWeeks: 1,
      fromDate: candidates[0].date, untilDate: candidates[candidates.length - 1].date });
    owner = selected;
  }
  const revision = Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(members.map(m => m.row.slice(0, 18)))
  ));
  return { id, members, owner, rule, candidates, revision };
}

function getBookingSeries_(d) {
  const source = seriesSource_(seriesRows_(sheet_('Bookings'), false), d.bookingId);
  const slots = source.members.map(item => ({
    id: item.row[0],
    day: source.id ? seriesDay_(item) : asLocalDate_(new Date(item.row[6])),
    start: iso_(item.row[6]),
    approved: item.row[11] === 'Approved'
  })).filter(slot => slot.day);
  return { success: true, rule: source.rule, candidates: source.candidates, revision: source.revision, slots };
}

function seriesDates_(rule) {
  const first = localDate_(rule.fromDate);
  const until = localDate_(rule.untilDate);
  const { weekday, intervalWeeks } = rule;
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error('Invalid weekday.');
  if (!Number.isSafeInteger(intervalWeeks) || intervalWeeks < 1) throw new Error('Enter a whole number of weeks, at least 1.');
  validateHours_(combine_(first, rule.startTime), combine_(first, rule.endTime));
  first.setDate(first.getDate() + (weekday - first.getDay() + 7) % 7);
  const days = [];
  for (let dt = first; dt <= until; dt.setDate(dt.getDate() + 7 * intervalWeeks)) {
    days.push(asLocalDate_(dt));
    if (days.length > MAX_RECURRING_OCCURRENCES) throw new Error('Maximum 104 recurring dates.');
  }
  if (!days.length) throw new Error('No matching weekday in this range.');
  return days;
}

function saveBookingSeries_(d) {
  return withLock_(() => {
    const sh = sheet_('Bookings');
    const items = seriesRows_(sh, true);
    const source = d.bookingId ? seriesSource_(items, d.bookingId) : null;
    if (source && d.revision !== source.revision) throw new Error('Bookings changed. Reopen the series and try again.');
    let members = source ? source.members : [];
    if (source && !source.id) {
      const ids = new Set(d.legacyIds || []);
      members = members.filter(m => ids.has(m.row[0]));
      if (!ids.has(d.bookingId) || members.length !== ids.size) throw new Error('Review the selected bookings again.');
      source.rule.fromDate = asLocalDate_(new Date(members[0].row[6]));
      source.rule.untilDate = asLocalDate_(new Date(members[members.length - 1].row[6]));
    }
    const rule = Object.assign(validateMain_(d, true), {
      fromDate: source ? source.rule.fromDate : d.fromDate, untilDate: d.untilDate,
      weekday: d.weekday, intervalWeeks: d.intervalWeeks, startTime: d.startTime, endTime: d.endTime
    });
    const plan = planSeries_(items, members, source && source.rule, rule);
    return applySeries_(sh, source, members, rule, plan);
  });
}

// Keep exceptions on their original schedule slots. Extending a schedule never
// fills an old gap caused by a block, a conflict or a rejected booking.
function planSeries_(items, members, old, rule) {
  const days = seriesDates_(rule);
  const wanted = new Set(days);
  const existing = new Set();
  const changes = [], removals = [], skipped = [];
  const now = Date.now();
  const sameCycle = old && old.weekday === rule.weekday && old.intervalWeeks === rule.intervalWeeks;
  const changedFields = old ? Object.keys(rule).filter(key =>
    !['fromDate', 'untilDate', 'weekday', 'intervalWeeks'].includes(key) && rule[key] !== old[key]
  ) : [];
  for (const item of members) {
    const r = item.row;
    const day = r[15] ? seriesDay_(item) : asLocalDate_(new Date(r[6]));
    if (!day) continue; // Retired by a previous series edit.
    existing.add(day);
    if (r[11] !== 'Approved' || +new Date(r[6]) <= now) continue;
    if (!wanted.has(day)) {
      removals.push(item);
      continue;
    }
    // Apply only explicitly changed fields, preserving edits to individual dates.
    if (!changedFields.length) continue;
    const details = seriesDetails_(r);
    for (const key of changedFields) details[key] = rule[key];
    const date = new Date(r[6]);
    const start = combine_(date, details.startTime), end = combine_(date, details.endTime);
    if (+start <= now) throw new Error('Cannot move an upcoming booking into the past.');
    validateHours_(start, end);
    changes.push({ item, day, details, start, end,
      rescheduled: changedFields.some(k => ['location', 'startTime', 'endTime'].includes(k)) });
  }
  for (const day of days) {
    if (existing.has(day) || (sameCycle && day <= old.untilDate)) continue;
    const dt = localDate_(day);
    const start = combine_(dt, rule.startTime);
    if (old && +start <= now) continue;
    changes.push({ day, details: rule, start, end: combine_(dt, rule.endTime), rescheduled: true });
  }

  // Check the resulting schedule before writing, including overlaps with other series.
  const replaced = new Set(removals.concat(changes.filter(c => c.item && c.rescheduled).map(c => c.item)));
  const rows = items.filter(m => !replaced.has(m)).map(m => m.row);
  const blocks = getBlocks_();
  const accepted = [];
  for (const c of changes) {
    if (c.rescheduled) {
      const location = c.details.location;
      const block = blocksConflict_(location, c.start, c.end, blocks);
      const reason = block ? 'Blocked: ' + (block.reason || 'Unavailable')
        : conflict_(rows, location, c.start, c.end, null) ? 'Venue already booked' : '';
      if (reason) {
        if (old) throw new Error(asLocalDate_(c.start) + ' — ' + reason + '. No changes saved.');
        skipped.push({ date: c.day, reason });
        continue;
      }
      rows.push(['planned', '', '', '', '', '', c.start, c.end, 0, location, '', 'Approved']);
    }
    accepted.push(c);
  }
  return { changes: accepted, removals, skipped };
}

function applySeries_(sh, source, members, rule, plan) {
  const { changes, removals, skipped } = plan;
  const id = (source && source.id) || Utilities.getUuid();
  const cal = calendar_();
  const undo = [];
  const added = [];
  const updates = changes.filter(c => c.item);
  const events = new Map();
  for (const item of removals.concat(updates.map(c => c.item))) {
    const event = item.row[12] && cal.getEventById(String(item.row[12]));
    if (!event) throw new Error('A linked Calendar event is missing. No changes saved.');
    events.set(item, event);
  }

  function write(item, column, values) {
    const range = sh.getRange(item.num, column, 1, values.length);
    const before = values.map((_, i) => item.row[column - 1 + i] ?? '');
    undo.push(() => range.setValues([before]));
    range.setValues([values]);
  }

  try {
    for (const { item, day, details: b, start, end } of changes) {
      const fields = [b.memberCode, b.name, b.email, b.phone, b.eventTitle, start, end,
        (end - start) / 3600000, b.location, b.notes];
      const description = buildDescription_(b, 'Approved', 'recurringbooking');
      if (item) {
        const event = events.get(item);
        const original = event.getDescription();
        undo.push(() => {
          event.setTitle(item.row[5]);
          event.setTime(new Date(item.row[6]), new Date(item.row[7]));
          event.setLocation(item.row[9]);
          event.setDescription(original);
        });
        if (item.row[5] !== b.eventTitle) event.setTitle(b.eventTitle);
        if (+new Date(item.row[6]) !== +start || +new Date(item.row[7]) !== +end) event.setTime(start, end);
        if (item.row[9] !== b.location) event.setLocation(b.location);
        event.setDescription(description);
        sh.getRange(item.num, 5).setNumberFormat('@');
        write(item, 2, fields);
      } else {
        const event = cal.createEvent(b.eventTitle, start, end, { location: b.location, description });
        undo.push(() => event.deleteEvent());
        added.push([Utilities.getUuid(), ...fields, 'Approved', event.getId(), new Date(),
          'recurringbooking', id, day, !source && !added.length ? JSON.stringify(rule) : '']);
      }
    }
    if (added.length) {
      const first = sh.getLastRow() + 1;
      const extra = first + added.length - 1 - sh.getMaxRows();
      if (extra > 0) sh.insertRowsAfter(sh.getMaxRows(), extra);
      sh.getRange(first, 5, added.length, 1).setNumberFormat('@');
      sh.getRange(first, 16, added.length, 3).setNumberFormat('@');
      const range = sh.getRange(first, 1, added.length, 18);
      undo.push(() => range.clearContent());
      range.setValues(added);
    }
    if (source && !source.id) {
      for (const item of members) {
        sh.getRange(item.num, 16, 1, 3).setNumberFormat('@');
        write(item, 16, [id, asLocalDate_(new Date(item.row[6]))]);
      }
    }
    if (source) write(source.owner, 18, [JSON.stringify(rule)]);
    for (const item of removals) {
      write(item, 12, ['Rejected', '']);
      write(item, 17, ['']);
    }
    SpreadsheetApp.flush();

    // Delete last. If a later deletion fails, restore earlier events with their new IDs.
    const restored = [];
    undo.unshift(() => {
      for (const item of restored) {
        const r = item.row;
        const replacement = cal.createEvent(r[5], new Date(r[6]), new Date(r[7]),
          { location: r[9], description: buildDescription_(seriesDetails_(r), 'Approved', 'recurringbooking') });
        sh.getRange(item.num, 13).setValue(replacement.getId());
      }
    });
    for (const item of removals) {
      events.get(item).deleteEvent();
      restored.push(item);
    }
    return { success: true, createdCount: added.length, updatedCount: updates.length,
      removedCount: removals.length, skippedCount: skipped.length, skipped };
  } catch (error) {
    let incomplete = false;
    for (const restore of undo.reverse()) {
      try { restore(); } catch (failure) { incomplete = true; Logger.log(failure.message); }
    }
    SpreadsheetApp.flush();
    throw new Error(error.message + (incomplete ? ' Check Sheets and Calendar before retrying. Some changes could not be undone.' : ' Changes rolled back.'));
  }
}
