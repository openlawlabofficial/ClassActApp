/**
 * Top app bar: product name, campaign switcher, campaign tabs and the
 * global Import, Help and Settings actions, and the workspace (connectivity)
 * button on its own in the bar's right-hand corner. On phones the campaign tabs
 * become a bottom bar (see styles/shell.css). Every tab renders its icon,
 * but only the current tab shows it: the slot is always reserved, so labels
 * never move when the selection changes.
 */
import { html, nothing } from 'lit-html';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { brandMark, icon } from '../lib/ui/icons.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { connectivityButton, workspaceTag, conflictBanner } from './workspace.js';

const CAMPAIGN_TABS = [
  { key: 'overview', label: 'Overview', icon: 'overview' },
  { key: 'documents', label: 'Documents', icon: 'file' },
  { key: 'submissions', label: 'Submissions', icon: 'gavel' },
  { key: 'schedule', label: 'Schedule', icon: 'calendar' },
  { key: 'search', label: 'Search', icon: 'search' },
  { key: 'data', label: 'Data', icon: 'chart' },
];

function tabRoute(key, campaignId) {
  if (key === 'schedule') return { name: 'schedule', campaignId, scheduleView: state.scheduleView };
  return { name: key, campaignId };
}

function campaignSwitcher(ui, campaign) {
  const campaigns = [...state.campaigns].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  return html`
    <span class="app-bar__divider" aria-hidden="true"></span>
    <button class="switcher" type="button" popovertarget="campaign-switcher" aria-haspopup="menu"
      aria-label=${`Campaign: ${campaign.title || 'Untitled campaign'}. Switch campaign`}>
      <span class="switcher__monogram" aria-hidden="true">${(campaign.title || 'U').trim().charAt(0).toUpperCase()}</span>
      <span class="switcher__label">${campaign.title || 'Untitled campaign'}</span>
      ${icon('chevronsUpDown', 14)}
    </button>
    <div id="campaign-switcher" class="menu" popover role="menu" aria-label="Switch campaign"
      @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
      <div class="menu__label">Campaigns</div>
      ${campaigns.map((item) => html`
        <a class="menu__item" role="menuitemradio" href=${href({ name: 'overview', campaignId: item.id })}
          aria-checked=${item.id === campaign.id ? 'true' : 'false'} @click=${(event) => closePopoverFrom(event.currentTarget)}>
          <span class="menu__check">${item.id === campaign.id ? icon('check', 16) : nothing}</span>
          <span class="menu__item-text">${item.title || 'Untitled campaign'}</span>
          ${workspaceTag(ui, item.id)}
        </a>
      `)}
      <div class="menu__separator" role="separator"></div>
      <a class="menu__item" role="menuitem" href="#/campaigns" @click=${(event) => closePopoverFrom(event.currentTarget)}>
        <span class="menu__check"></span><span class="menu__item-text">All campaigns</span>
      </a>
      <button class="menu__item" role="menuitem" type="button"
        @click=${(event) => { closePopoverFrom(event.currentTarget); ui.actions.openCampaignDialog(); }}>
        <span class="menu__check">${icon('plus', 16)}</span><span class="menu__item-text">New campaign…</span>
      </button>
    </div>
  `;
}

export function appBarTemplate(ui) {
  const route = ui.route();
  const campaign = state.campaigns.find((item) => item.id === state.selectedCampaignId) || null;
  const inCampaign = Boolean(route.campaignId && campaign);
  const activeTab = { submission: 'submissions', document: 'documents' }[route.name] || route.name;

  return html`
    <div class=${`app-bar__inner${ui.collab ? ' app-bar__inner--corner' : ''}`}>
      <a class="app-bar__brand" href="#/campaigns" aria-label="ClassAct, all campaigns">
        ${brandMark(26)}<span class="app-bar__brand-text">Class<span class="app-bar__brand-accent">Act</span></span>
      </a>
      ${campaign ? html`<div class="app-bar__context">${campaignSwitcher(ui, campaign)}</div>` : nothing}
      ${inCampaign ? html`
        <nav class="app-tabs" aria-label="Campaign">
          ${CAMPAIGN_TABS.map((tab) => html`
            <a class="app-tab" href=${href(tabRoute(tab.key, campaign.id))} title=${tab.label}
              aria-current=${activeTab === tab.key ? 'page' : 'false'}>
              <span class="app-tab__inner">${icon(tab.icon, 20)}<span class="app-tab__label">${tab.label}</span></span>
            </a>
          `)}
        </nav>
      ` : nothing}
      <div class="app-bar__actions">
        <a class="button button--secondary button--small app-bar__import" href="#/import" aria-label="Import" title="Import data"
          aria-current=${route.name === 'import' ? 'page' : 'false'}>
          ${icon('upload', 15)}<span class="app-bar__import-label">Import</span>
        </a>
        <span class="app-bar__divider app-bar__divider--utilities" aria-hidden="true"></span>
        <button class="button button--ghost button--icon" type="button" aria-label="Help" title="Help"
          @click=${() => ui.actions.openHelp()}>
          ${icon('help', 18)}
        </button>
        <a class="button button--ghost button--icon" href="#/settings" aria-label="Settings" title="Settings"
          aria-current=${route.name === 'settings' ? 'page' : 'false'}>
          ${icon('settings', 18)}
        </a>
      </div>
      ${ui.collab ? html`<div class="app-bar__corner">${connectivityButton(ui)}</div>` : nothing}
    </div>
    ${ui.collab ? conflictBanner(ui) : nothing}
  `;
}
