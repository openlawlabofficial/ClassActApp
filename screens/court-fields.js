/**
 * The court picker shared by the campaign dialog, the case dialog and a
 * submission's Court and case step: every listed court, "another court"
 * with its name and e-filing address, and the division (suggested from
 * lib/courts.js, any text allowed).
 */
import { html, nothing } from 'lit-html';
import { COURT_GROUPS, OTHER_COURT_ID, findCourt } from '../lib/courts.js';

export function courtSelect({ name = 'courtId', value = '', id = 'filing-court', required = false } = {}) {
  return html`
    <select id=${id} name=${name} ?required=${required}>
      <option value="" ?selected=${!value}>Choose a court…</option>
      ${COURT_GROUPS.map((group) => html`
        <optgroup label=${group.label}>
          ${group.courts.map((court) => html`<option value=${court.id} ?selected=${court.id === value}>${court.name}${court.system === 'federal' ? ` (${court.shortName})` : ''}</option>`)}
        </optgroup>
      `)}
      <option value=${OTHER_COURT_ID} ?selected=${value === OTHER_COURT_ID}>Another court…</option>
    </select>
  `;
}

/** Court, division and (for another court) its name and e-filing address, as one fieldset. */
export function courtFields({ court = {}, prefix = 'court', onChange }) {
  const known = findCourt(court.id);
  const listId = `${prefix}-divisions`;
  return html`
    <label class="field" for=${`${prefix}-id`}>
      Court
      ${courtSelect({ name: `${prefix}Id`, value: court.id, id: `${prefix}-id` })}
    </label>
    ${court.id === OTHER_COURT_ID ? html`
      <label class="field" for=${`${prefix}-name`}>
        Court name
        <input id=${`${prefix}-name`} name=${`${prefix}Name`} type="text" .value=${court.name || ''} placeholder="e.g. Superior Court of Washington, King County" />
      </label>
      <label class="field" for=${`${prefix}-efiling`}>
        <span>E-filing site <span class="field__optional">(optional)</span></span>
        <input id=${`${prefix}-efiling`} name=${`${prefix}Efiling`} type="url" inputmode="url" .value=${court.efilingUrl || ''} placeholder="https://" />
      </label>
    ` : nothing}
    <label class="field" for=${`${prefix}-division`}>
      <span>${known?.system === 'state' ? 'County or division' : 'Division'} <span class="field__optional">(optional)</span></span>
      <input id=${`${prefix}-division`} name=${`${prefix}Division`} type="text" list=${listId} .value=${court.division || ''}
        placeholder=${known?.divisions?.length ? known.divisions[0] : ''} @change=${onChange || nothing} />
      <datalist id=${listId}>${(known?.divisions || []).map((division) => html`<option value=${division}></option>`)}</datalist>
    </label>
  `;
}

export function readCourtFields(data, prefix = 'court') {
  const id = String(data.get(`${prefix}Id`) || '');
  return {
    id,
    division: String(data.get(`${prefix}Division`) || '').trim(),
    name: String(data.get(`${prefix}Name`) || '').trim(),
    efilingUrl: String(data.get(`${prefix}Efiling`) || '').trim(),
  };
}

