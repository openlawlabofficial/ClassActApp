/**
 * Campaigns: the list every session starts from. Each campaign opens with
 * one click; editing, export and deletion live in its row menu.
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { formatDate, formatRelativeDay, pluralize } from '../lib/ui/format.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { buildScheduleItems, nextScheduleItem } from '../lib/schedule.js';
import { filterByCampaign } from '../lib/workflow.js';
import { workspaceTag } from './workspace.js';

function campaignSummary(campaign, now) {
  const participants = state.participantFilings.filter((item) => item.campaign_id === campaign.id).length;
  const submissions = (state.filings || []).filter((filing) => filing.campaign_id === campaign.id && !filing.archivedAt).length;
  const items = buildScheduleItems({ deadlines: state.deadlines, submissions: state.submissions, filings: state.filings, campaignId: campaign.id, now });
  return { participants, submissions, next: nextScheduleItem(items, now), overdue: items.filter((item) => item.overdue).length };
}

function rowMenu(ui, campaign) {
  const menuId = `campaign-menu-${campaign.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  return html`
    <button class="icon-button campaign-row__menu" type="button" popovertarget=${menuId} aria-haspopup="menu"
      aria-label=${`Actions for ${campaign.title || 'Untitled campaign'}`}>
      ${icon('more', 18)}
    </button>
    <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
      <a class="menu__item" role="menuitem" href=${href({ name: 'overview', campaignId: campaign.id })} @click=${close}>
        ${icon('overview')}<span class="menu__item-text">Open</span>
      </a>
      <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.openCampaignDialog(campaign); }}>
        ${icon('pencil')}<span class="menu__item-text">Edit details…</span>
      </button>
      <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.openExportDialog(campaign); }}>
        ${icon('download')}<span class="menu__item-text">Export bundle…</span>
      </button>
      <div class="menu__separator" role="separator"></div>
      <button class="menu__item menu__item--danger" role="menuitem" type="button"
        @click=${(event) => { close(event); ui.actions.deleteCampaign(campaign.id); }}>
        ${icon('trash')}<span class="menu__item-text">Delete campaign…</span>
      </button>
    </div>
  `;
}

function campaignRow(ui, campaign, now) {
  const summary = campaignSummary(campaign, now);
  const detail = [campaign.case_type, campaign.policy_or_practice].filter(Boolean).join(' · ');
  return html`
    <li class="campaign-row">
      <div class="campaign-row__main">
        <a class="campaign-row__link" href=${href({ name: 'overview', campaignId: campaign.id })}>
          ${campaign.title || 'Untitled campaign'}
        </a>
        ${workspaceTag(ui, campaign.id)}
        <p class="campaign-row__detail">${detail || 'No case type or policy recorded yet'}</p>
      </div>
      <dl class="campaign-row__stats">
        <div><dt>Participants</dt><dd class="tabular-nums">${summary.participants}</dd></div>
        <div><dt>Submissions</dt><dd class="tabular-nums">${summary.submissions}</dd></div>
        <div class="campaign-row__next">
          <dt>Next due</dt>
          <dd>
            ${summary.next
              ? html`<span>${formatDate(summary.next.due, { day: 'numeric', month: 'short' })}</span>
                  <span class="campaign-row__when">${formatRelativeDay(summary.next.due, now)}</span>`
              : html`<span class="campaign-row__none">Nothing scheduled</span>`}
            ${summary.overdue ? html`<span class="badge badge--danger">${summary.overdue} overdue</span>` : nothing}
          </dd>
        </div>
      </dl>
      ${rowMenu(ui, campaign)}
    </li>
  `;
}

export function campaignsTemplate(ui) {
  const now = new Date();
  const campaigns = [...state.campaigns].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

  return html`
    <div class="page">
      <header class="page-header">
        <div class="page-header__text">
          <h1 class="page-title" id="campaigns-title">Campaigns</h1>
          <p class="page-subtitle">
            ${campaigns.length ? pluralize(campaigns.length, 'campaign') : 'Each campaign holds one case: its participants, evidence, submissions and deadlines.'}
          </p>
        </div>
        ${campaigns.length ? html`
          <div class="page-actions">
            <a class="button button--secondary" href="#/import">${icon('upload')}Import</a>
            <button class="button" type="button" @click=${() => ui.actions.openCampaignDialog()}>${icon('plus')}New campaign</button>
          </div>
        ` : nothing}
      </header>

      ${campaigns.length ? html`
        <ul class="campaign-list" aria-labelledby="campaigns-title">
          ${repeat(campaigns, (campaign) => campaign.id, (campaign) => campaignRow(ui, campaign, now))}
        </ul>
      ` : html`
        <section class="section empty-state">
          <span class="empty-state__icon">${icon('folder', 22)}</span>
          <h2 class="empty-state__title">Create your first campaign</h2>
          <p class="empty-state__text">Start a campaign from scratch, import campaigns and participants from CSV files, or explore with a sample campaign.</p>
          <div class="empty-state__actions">
            <button class="button" type="button" @click=${() => ui.actions.openCampaignDialog()}>${icon('plus')}New campaign</button>
            <a class="button button--secondary" href="#/import">${icon('upload')}Import CSV</a>
            <button class="button button--ghost" type="button" @click=${(event) => ui.actions.loadSample(event.currentTarget)}>Load sample campaign</button>
          </div>
        </section>
      `}
    </div>
  `;
}
