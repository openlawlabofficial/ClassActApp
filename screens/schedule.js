/**
 * Schedule: the agenda list (default), the month calendar and the deadline
 * dialog. The visual timeline is rendered by the Timeline V2 code in app.js.
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import {
  addDays, daysBetween, firstDayOfWeek, formatDate, formatMonthYear, formatRelativeDay, formatTime,
  formatWeekdayLong, isSameDay, parseDateOnly, pluralize, startOfDay, toDateKey, weekdayNames,
} from '../lib/ui/format.js';
import { CRITICAL_WINDOWS, DEADLINE_COLORS, DEFAULT_DEADLINE_COLOR } from '../lib/schedule.js';

/* Shared item markup ------------------------------------------------------ */

function itemBadges(item) {
  return html`
    ${item.kind === 'submission' ? html`<span class="badge badge--neutral">Document</span>` : nothing}
    ${item.kind === 'filing' ? html`<span class="badge badge--accent">Submission</span>` : nothing}
    ${item.hard ? html`<span class="badge badge--danger">Hard deadline</span>` : nothing}
    ${item.overdue ? html`<span class="badge badge--danger">Overdue</span>` : nothing}
    ${item.critical ? html`<span class="badge badge--warning">Due soon</span>` : nothing}
    ${item.completed ? html`<span class="badge badge--success">${{ submission: 'Ready', filing: item.source?.id?.endsWith(':due') ? 'Filed' : 'Done' }[item.kind] || 'Done'}</span>` : nothing}
  `;
}

function itemActions(ui, item, campaignId) {
  if (item.kind === 'submission') {
    return html`<a class="button button--ghost button--small" href=${href({ name: 'document', campaignId, documentId: item.id })}>Open</a>`;
  }
  if (item.kind === 'filing') {
    return html`<a class="button button--ghost button--small" href=${href({ name: 'submission', campaignId, submissionId: item.filingId, step: item.source?.id?.endsWith(':due') ? null : 'track' })}>Open</a>`;
  }
  const menuId = `deadline-menu-${item.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  return html`
    <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.toggleDeadline(item.id)}>
      ${item.completed ? 'Reopen' : html`${icon('check', 14)}Mark done`}
    </button>
    <button class="icon-button" type="button" popovertarget=${menuId} aria-haspopup="menu" aria-label=${`More actions for ${item.title}`}>
      ${icon('more', 18)}
    </button>
    <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
      <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.openDeadlineDialog({ deadline: item.source }); }}>
        ${icon('pencil')}<span class="menu__item-text">Edit…</span>
      </button>
      <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteDeadline(item.id); }}>
        ${icon('trash')}<span class="menu__item-text">Delete…</span>
      </button>
    </div>
  `;
}

function scheduleItem(ui, item, campaignId, now, { showDate = true } = {}) {
  const when = [item.allDay ? 'All day' : formatTime(item.due), !item.completed && formatRelativeDay(item.due, now)].filter(Boolean).join(' · ');
  return html`
    <li class=${`agenda-item${item.completed ? ' is-completed' : ''}${item.overdue ? ' is-overdue' : ''}`}
      style=${`--item-color: ${item.kind === 'deadline' ? item.color : 'var(--accent)'}`}>
      ${showDate ? html`
        <time class="agenda-item__date" datetime=${item.dateKey}>
          <span class="agenda-item__day">${item.due.getDate()}</span>
          <span class="agenda-item__weekday">${formatDate(item.due, { weekday: 'short' })}</span>
        </time>
      ` : nothing}
      <div class="agenda-item__body">
        <div class="agenda-item__title">
          <strong>${item.title}</strong>
          ${itemBadges(item)}
        </div>
        <span class="meta">${when}</span>
        ${item.description ? html`<p class="agenda-item__description">${item.description}</p>` : nothing}
      </div>
      <div class="agenda-item__actions">${itemActions(ui, item, campaignId)}</div>
    </li>
  `;
}

function emptySchedule(ui) {
  return html`
    <section class="section empty-state">
      <span class="empty-state__icon">${icon('calendar', 22)}</span>
      <h2 class="empty-state__title">Nothing scheduled yet</h2>
      <p class="empty-state__text">Add court dates and filing deadlines. Submissions with a due date appear here too.</p>
      <div class="empty-state__actions">
        <button class="button" type="button" @click=${() => ui.actions.openDeadlineDialog()}>${icon('plus')}Add deadline</button>
      </div>
    </section>
  `;
}

/* Agenda ------------------------------------------------------------------ */

export function agendaTemplate(ui, campaignId, items) {
  const now = new Date();
  if (!items.length) return emptySchedule(ui);

  const overdue = items.filter((item) => item.overdue);
  const upcoming = items.filter((item) => !item.completed && !item.overdue);
  const completed = items.filter((item) => item.completed).reverse();
  const months = new Map();
  upcoming.forEach((item) => {
    const key = `${item.due.getFullYear()}-${item.due.getMonth()}`;
    if (!months.has(key)) months.set(key, { label: formatMonthYear(item.due.getFullYear(), item.due.getMonth()), items: [] });
    months.get(key).items.push(item);
  });

  const group = (title, groupItems, { tone = '', id }) => html`
    <section class="agenda-group" aria-labelledby=${id}>
      <h2 class=${`agenda-group__title${tone ? ` agenda-group__title--${tone}` : ''}`} id=${id}>
        ${title}<span class="agenda-group__count">${groupItems.length}</span>
      </h2>
      <ul class="agenda-list">
        ${repeat(groupItems, (item) => `${item.kind}-${item.id}`, (item) => scheduleItem(ui, item, campaignId, now))}
      </ul>
    </section>
  `;

  return html`
    <div class="agenda">
      ${overdue.length ? group('Overdue', overdue, { tone: 'danger', id: 'agenda-overdue' }) : nothing}
      ${[...months.values()].map((month, index) => group(month.label, month.items, { id: `agenda-month-${index}` }))}
      ${!overdue.length && !upcoming.length ? html`<p class="empty">Nothing coming up. Everything on the schedule is done.</p>` : nothing}
      ${completed.length ? html`
        <details class="disclosure agenda-completed" ?open=${state.agendaShowCompleted}
          @toggle=${(event) => { state.agendaShowCompleted = event.currentTarget.open; }}>
          <summary>${pluralize(completed.length, 'completed item')}</summary>
          <ul class="agenda-list">
            ${repeat(completed, (item) => `${item.kind}-${item.id}`, (item) => scheduleItem(ui, item, campaignId, now))}
          </ul>
        </details>
      ` : nothing}
    </div>
  `;
}

/* Calendar ---------------------------------------------------------------- */

function calendarFocusDate() {
  const focused = parseDateOnly(state.calendarFocusDate);
  if (focused && focused.getMonth() === state.calendarMonth && focused.getFullYear() === state.calendarYear) return focused;
  const selected = parseDateOnly(state.calendarSelectedDate);
  if (selected && selected.getMonth() === state.calendarMonth && selected.getFullYear() === state.calendarYear) return selected;
  const today = new Date();
  if (today.getMonth() === state.calendarMonth && today.getFullYear() === state.calendarYear) return startOfDay(today);
  return new Date(state.calendarYear, state.calendarMonth, 1);
}

function showMonthOf(date) {
  state.calendarMonth = date.getMonth();
  state.calendarYear = date.getFullYear();
}

function moveFocus(ui, date) {
  state.calendarFocusDate = toDateKey(date);
  if (date.getMonth() !== state.calendarMonth || date.getFullYear() !== state.calendarYear) showMonthOf(date);
  ui.renderNow();
  document.querySelector(`.calendar__day[data-date="${state.calendarFocusDate}"]`)?.focus();
}

function onGridKeydown(ui, event) {
  const button = event.target.closest('.calendar__day');
  if (!button) return;
  const current = parseDateOnly(button.dataset.date);
  const firstDay = firstDayOfWeek();
  const offsetInWeek = (current.getDay() - firstDay + 7) % 7;
  const moves = {
    ArrowLeft: () => addDays(current, -1),
    ArrowRight: () => addDays(current, 1),
    ArrowUp: () => addDays(current, -7),
    ArrowDown: () => addDays(current, 7),
    Home: () => addDays(current, -offsetInWeek),
    End: () => addDays(current, 6 - offsetInWeek),
    PageUp: () => new Date(current.getFullYear(), current.getMonth() - 1, Math.min(current.getDate(), 28)),
    PageDown: () => new Date(current.getFullYear(), current.getMonth() + 1, Math.min(current.getDate(), 28)),
  };
  if (!moves[event.key]) return;
  event.preventDefault();
  moveFocus(ui, moves[event.key]());
}

function changeMonth(ui, delta) {
  const target = new Date(state.calendarYear, state.calendarMonth + delta, 1);
  showMonthOf(target);
  state.calendarFocusDate = null;
  ui.invalidate();
}

function goToToday(ui) {
  const today = startOfDay(new Date());
  showMonthOf(today);
  state.calendarSelectedDate = toDateKey(today);
  state.calendarFocusDate = state.calendarSelectedDate;
  ui.invalidate();
}

export function calendarTemplate(ui, campaignId, items) {
  const now = new Date();
  const today = startOfDay(now);
  const firstDay = firstDayOfWeek();
  const names = weekdayNames(firstDay);
  const monthStart = new Date(state.calendarYear, state.calendarMonth, 1);
  const gridStart = addDays(monthStart, -((monthStart.getDay() - firstDay + 7) % 7));
  const focus = calendarFocusDate();
  const byDate = new Map();
  items.forEach((item) => {
    if (!byDate.has(item.dateKey)) byDate.set(item.dateKey, []);
    byDate.get(item.dateKey).push(item);
  });
  const weeks = Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => addDays(gridStart, week * 7 + day)));
  const selectedKey = state.calendarSelectedDate;
  const selectedDate = parseDateOnly(selectedKey);
  const selectedItems = selectedKey ? byDate.get(selectedKey) || [] : [];
  const monthLabel = formatMonthYear(state.calendarYear, state.calendarMonth);

  const select = (date) => {
    state.calendarSelectedDate = toDateKey(date);
    state.calendarFocusDate = state.calendarSelectedDate;
    if (date.getMonth() !== state.calendarMonth) showMonthOf(date);
    ui.invalidate();
  };

  return html`
    <div class="calendar-layout">
      <section class="section calendar" aria-labelledby="calendar-month-label">
        <div class="calendar__nav">
          <button class="button button--secondary button--small" type="button" @click=${() => goToToday(ui)}>Today</button>
          <div class="calendar__arrows">
            <button class="button button--ghost button--icon button--small" type="button" aria-label="Previous month" @click=${() => changeMonth(ui, -1)}>
              ${icon('chevronLeft', 18)}
            </button>
            <button class="button button--ghost button--icon button--small" type="button" aria-label="Next month" @click=${() => changeMonth(ui, 1)}>
              ${icon('chevronRight', 18)}
            </button>
          </div>
          <h2 class="calendar__month" id="calendar-month-label" aria-live="polite">${monthLabel}</h2>
        </div>
        <table class="calendar__grid" role="grid" aria-labelledby="calendar-month-label" @keydown=${(event) => onGridKeydown(ui, event)}>
          <thead>
            <tr>${names.map((name) => html`<th scope="col" abbr=${name.long}><span aria-hidden="true">${name.short}</span></th>`)}</tr>
          </thead>
          <tbody>
            ${weeks.map((week) => html`
              <tr>
                ${week.map((date) => {
                  const key = toDateKey(date);
                  const dayItems = byDate.get(key) || [];
                  const outside = date.getMonth() !== state.calendarMonth;
                  const isToday = isSameDay(date, today);
                  const isSelected = key === selectedKey;
                  const label = `${formatWeekdayLong(date)}${dayItems.length ? `, ${pluralize(dayItems.length, 'item')}` : ''}`;
                  return html`
                    <td role="gridcell" aria-selected=${isSelected ? 'true' : 'false'}>
                      <button type="button" data-date=${key} tabindex=${isSameDay(date, focus) ? '0' : '-1'}
                        class=${`calendar__day${outside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
                        aria-label=${label} aria-current=${isToday ? 'date' : 'false'} @click=${() => select(date)}>
                        <span class="calendar__number">${date.getDate()}</span>
                        ${dayItems.length ? html`
                          <span class="calendar__items" aria-hidden="true">
                            ${dayItems.slice(0, 2).map((item) => html`
                              <span class=${`calendar__item${item.overdue ? ' is-overdue' : ''}${item.completed ? ' is-completed' : ''}`}
                                style=${`--item-color: ${item.kind === 'deadline' ? item.color : 'var(--accent)'}`}>${item.title}</span>
                            `)}
                            ${dayItems.length > 2 ? html`<span class="calendar__more">+${dayItems.length - 2} more</span>` : nothing}
                          </span>
                          <span class="calendar__dots" aria-hidden="true">
                            ${dayItems.slice(0, 3).map((item) => html`<span style=${`--item-color: ${item.kind === 'deadline' ? item.color : 'var(--accent)'}`}></span>`)}
                          </span>
                        ` : nothing}
                      </button>
                    </td>
                  `;
                })}
              </tr>
            `)}
          </tbody>
        </table>
      </section>
      <section class="section calendar-day-panel" aria-labelledby="calendar-selected-title" aria-live="polite">
        ${selectedDate ? html`
          <div class="section__header">
            <div>
              <h2 class="section__title" id="calendar-selected-title">${formatWeekdayLong(selectedDate)}</h2>
              <p class="section__description">${isSameDay(selectedDate, today) ? 'Today' : formatRelativeDay(selectedDate, now)}</p>
            </div>
            <button class="button button--secondary button--small" type="button"
              @click=${() => ui.actions.openDeadlineDialog({ date: selectedKey })}>${icon('plus', 14)}Add</button>
          </div>
          ${selectedItems.length ? html`
            <ul class="agenda-list agenda-list--compact">
              ${repeat(selectedItems, (item) => `${item.kind}-${item.id}`, (item) => scheduleItem(ui, item, campaignId, now, { showDate: false }))}
            </ul>
          ` : html`<p class="empty">Nothing due on this day.</p>`}
        ` : html`
          <h2 class="section__title" id="calendar-selected-title">Choose a day</h2>
          <p class="meta">Select a date to see what is due, or use the arrow keys to move between days.</p>
        `}
      </section>
    </div>
  `;
}

/* Deadline dialog ----------------------------------------------------------- */

/**
 * Add a deadline (optionally on `date`) or edit `deadline`.
 * `onSave(values)` persists; `onDelete()` is offered when editing.
 */
export function openDeadlineDialog({ deadline = null, date = '', onSave, onDelete }) {
  const editing = Boolean(deadline);
  const presetColors = DEADLINE_COLORS.map((color) => color.value);
  let color = deadline?.color || DEFAULT_DEADLINE_COLOR;
  let error = '';
  let saving = false;

  const dialog = openDialog({
    size: 'md',
    content: (dialogRef) => html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(dialogRef, { title: editing ? 'Edit deadline' : 'Add deadline' })}
        <div class="dialog__body">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          <label class="field" for="deadline-name">
            Name
            <input id="deadline-name" name="name" type="text" required autofocus placeholder="For example: Opposition brief due"
              .value=${deadline?.name || ''} />
          </label>
          <div class="form-grid">
            <label class="field" for="deadline-date">
              Date
              <input id="deadline-date" name="date" type="date" required .value=${deadline?.date || date || ''} />
            </label>
            <label class="field" for="deadline-time">
              <span>Time <span class="field__optional">(optional)</span></span>
              <input id="deadline-time" name="time" type="time" .value=${deadline?.time || ''} />
              <span class="field__hint">Without a time, it is due at the end of the day.</span>
            </label>
          </div>
          <fieldset class="field">
            <legend>Colour</legend>
            <div class="swatches">
              ${DEADLINE_COLORS.map((option) => html`
                <label class="swatch" title=${option.label}>
                  <input type="radio" name="color" value=${option.value} .checked=${color === option.value}
                    aria-label=${option.label} @change=${() => { color = option.value; }} />
                  <span class="swatch__chip" style=${`--swatch: ${option.value}`}></span>
                </label>
              `)}
              <label class="swatch swatch--custom" title="Custom colour">
                <input type="color" aria-label="Custom colour" .value=${presetColors.includes(color) ? '#888888' : color}
                  @input=${(event) => { color = event.currentTarget.value; dialog.update(); }} />
                <span class="swatch__chip" style=${presetColors.includes(color) ? '' : `--swatch: ${color}; background: ${color}`}></span>
              </label>
            </div>
          </fieldset>
          <label class="field" for="deadline-description">
            <span>Notes <span class="field__optional">(optional)</span></span>
            <textarea id="deadline-description" name="description" rows="2" .value=${deadline?.description || ''}></textarea>
          </label>
          <label class="field" for="deadline-critical">
            Mark as due soon
            <select id="deadline-critical" name="critical">
              ${CRITICAL_WINDOWS.map((option) => html`
                <option value=${option.value} ?selected=${Number(deadline?.critical || 7) === option.value}>${option.label}</option>
              `)}
            </select>
            <span class="field__hint">From then on it is highlighted on the schedule and the campaign overview.</span>
          </label>
          <label class="checkbox-field">
            <input name="hard" type="checkbox" .checked=${Boolean(deadline?.hard)} />
            <span class="checkbox-field__text">
              <span>Hard deadline</span>
              <span class="field__hint">A date that can’t move, such as a court-ordered filing deadline.</span>
            </span>
          </label>
        </div>
        <footer class="dialog__footer">
          ${editing ? html`
            <button class="button button--danger-secondary dialog__footer-start" type="button"
              @click=${async () => { if (await onDelete()) dialogRef.close('deleted'); }}>Delete</button>
          ` : nothing}
          <button class="button button--secondary" type="button" @click=${() => dialogRef.close('cancel')}>Cancel</button>
          <button class="button" type="submit" ?disabled=${saving}>${saving ? 'Saving…' : 'Save deadline'}</button>
        </footer>
      </form>
    `,
  });

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    const dateValue = form.elements.date.value;
    if (!name || !dateValue) {
      error = !name ? 'Give the deadline a name.' : 'Choose the date it is due.';
      dialog.update();
      (!name ? form.elements.name : form.elements.date).focus();
      return;
    }
    saving = true;
    dialog.update();
    await onSave({
      name,
      date: dateValue,
      time: form.elements.time.value,
      description: form.elements.description.value.trim(),
      critical: Number(form.elements.critical.value) || 7,
      hard: form.elements.hard.checked,
      color,
    });
    dialog.close('saved');
  }

  return dialog;
}

/** One-line summary for the schedule header. */
export function scheduleSummary(items, now = new Date()) {
  const open = items.filter((item) => !item.completed);
  const overdue = open.filter((item) => item.overdue).length;
  const thisWeek = open.filter((item) => !item.overdue && daysBetween(now, item.due) <= 7).length;
  if (!items.length) return 'Deadlines, document due dates and submission deadlines for this campaign.';
  return [
    pluralize(open.length, 'open item'),
    overdue && `${overdue} overdue`,
    thisWeek && `${thisWeek} due in the next 7 days`,
  ].filter(Boolean).join(' · ');
}
