/**
 * Workspace permissions. The same rules are used by the interface (to block
 * or explain an action before it changes anything) and by the reducer on
 * every device (lib/collab/reducer.js), which refuses or holds operations
 * that the author's permissions do not allow, so permissions hold at the
 * data layer and not just on screen.
 *
 * A member has three independent settings:
 *
 *   role         owner, administrator, editor or viewer: what they manage
 *                and whether they edit at all
 *   attorney     whether they are an attorney. With editing access this lets
 *                them give their own attorney approval, sign as the filing
 *                attorney, and record approvals and filings. It does not
 *                change their role.
 *   conflicts    which conflicts they may decide: 'default' (those about
 *                changes they could make themselves), 'full' (all of them,
 *                choosing between versions others made) or 'none'
 *
 * Recording an attorney's approval (an administrator noting that attorney X
 * approved, perhaps outside ClassAct) is a different act from personally
 * approving or signing as that attorney: only the attorney can do the
 * second, for themselves, and no setting lets anyone do it for someone else.
 */

export const CAPABILITIES = Object.freeze({
  READ: 'read',
  EDIT: 'edit',
  // Deciding conflicts: see `conflictRule` and `mayDecide` for the detail.
  RESOLVE: 'resolve',
  ADMIT: 'admit',
  MANAGE_CAMPAIGNS: 'manageCampaigns',
  MANAGE_MEMBERS: 'manageMembers',
  MANAGE_WORKSPACE: 'manageWorkspace',
  // Legally significant actions.
  RECORD_APPROVAL: 'recordApproval', // record an attorney's approval or signature
  RECORD_FILING: 'recordFiling', // record a submission to the court, its confirmation or its return
  ATTORNEY_APPROVE: 'attorneyApprove', // give one's own attorney approval
  ATTORNEY_SIGN: 'attorneySign', // sign as the filing attorney
});

const C = CAPABILITIES;

export const ROLES = Object.freeze({
  owner: {
    label: 'Owner',
    description: 'Manages the workspace, its members and campaigns, edits everything, and can record approval and filing.',
    rank: 50,
    capabilities: [C.READ, C.EDIT, C.ADMIT, C.MANAGE_CAMPAIGNS, C.MANAGE_MEMBERS, C.MANAGE_WORKSPACE, C.RECORD_APPROVAL, C.RECORD_FILING],
  },
  admin: {
    label: 'Administrator',
    description: 'Manages members, campaigns and settings, edits everything, and can record approval and filing.',
    rank: 40,
    capabilities: [C.READ, C.EDIT, C.ADMIT, C.MANAGE_CAMPAIGNS, C.MANAGE_MEMBERS, C.MANAGE_WORKSPACE, C.RECORD_APPROVAL, C.RECORD_FILING],
  },
  editor: {
    label: 'Editor',
    description: 'Edits campaigns, participants, documents, submissions, schedules, tasks and evidence, and prepares submissions.',
    rank: 20,
    capabilities: [C.READ, C.EDIT, C.ADMIT],
  },
  viewer: {
    label: 'Viewer',
    description: 'Reads shared campaigns. Changes they make are held until someone allows them.',
    rank: 10,
    capabilities: [C.READ],
  },
});

/** What attorney status adds for a member who can edit. */
const ATTORNEY_CAPABILITIES = Object.freeze([C.ATTORNEY_APPROVE, C.ATTORNEY_SIGN, C.RECORD_APPROVAL, C.RECORD_FILING]);

export const CONFLICT_SETTINGS = Object.freeze({
  default: {
    label: 'Default',
    description: 'Decides conflicts about changes they could make themselves.',
  },
  full: {
    label: 'Full',
    description: 'Decides any conflict, choosing between versions others made, including approvals and filings. It does not let them make those changes themselves.',
  },
  none: {
    label: 'None',
    description: 'Cannot decide conflicts.',
  },
});

export const ROLE_IDS = Object.freeze(Object.keys(ROLES));
export const CONFLICT_IDS = Object.freeze(Object.keys(CONFLICT_SETTINGS));
export const DEFAULT_JOIN_ROLE = 'editor';
export const DEFAULT_CONFLICTS = 'default';

export function isRole(role) {
  return Object.prototype.hasOwnProperty.call(ROLES, role);
}

export function isConflictSetting(value) {
  return Object.prototype.hasOwnProperty.call(CONFLICT_SETTINGS, value);
}

/**
 * A member's settings, read the same way everywhere. Members recorded
 * before attorney status was separate from roles had the role "attorney":
 * they read as editors who are attorneys, keeping every permission and
 * their identity and history.
 */
export function memberProfile(member) {
  if (!member) return { role: null, attorney: false, conflicts: 'none' };
  if (typeof member === 'string') return memberProfile({ role: member });
  const legacyAttorney = member.role === 'attorney';
  const role = legacyAttorney ? 'editor' : isRole(member.role) ? member.role : null;
  return {
    role,
    attorney: Boolean(member.attorney ?? legacyAttorney) || legacyAttorney,
    conflicts: isConflictSetting(member.conflicts) ? member.conflicts : DEFAULT_CONFLICTS,
  };
}

/** A role as stored, with the old "attorney" role read as editor. */
export function normalizeRole(role) {
  return role === 'attorney' ? 'editor' : isRole(role) ? role : null;
}

/**
 * Whether a member (a profile, a member record or just a role name) may do
 * something. RESOLVE means "may decide some conflicts" (conflicts setting
 * other than none); which conflicts is `mayDecide`'s question.
 */
export function can(subject, capability) {
  const profile = memberProfile(subject);
  if (!profile.role) return false;
  if (capability === C.RESOLVE) return profile.conflicts !== 'none' && (profile.conflicts === 'full' || ROLES[profile.role].capabilities.includes(C.EDIT));
  if (ROLES[profile.role].capabilities.includes(capability)) return true;
  return profile.attorney && ROLES[profile.role].capabilities.includes(C.EDIT) && ATTORNEY_CAPABILITIES.includes(capability);
}

export function roleLabel(role) {
  const normalized = normalizeRole(role);
  return normalized ? ROLES[normalized].label : 'Member';
}

/** "Editor", "Administrator · Attorney" … */
export function profileLabel(subject) {
  const profile = memberProfile(subject);
  return `${roleLabel(profile.role)}${profile.attorney ? ' · Attorney' : ''}`;
}

/** Roles a member may give to someone else. Only owners make owners. */
export function assignableRoles(actor) {
  const profile = memberProfile(actor);
  if (!can(profile, C.MANAGE_MEMBERS)) return [];
  return ROLE_IDS.filter((role) => role !== 'owner' || profile.role === 'owner');
}

/**
 * Whether `actor` may change or remove a member who has `target`'s role.
 * Administrators manage everyone but owners; owners manage everyone.
 */
export function canManageMember(actor, target) {
  const actorProfile = memberProfile(actor);
  if (!can(actorProfile, C.MANAGE_MEMBERS)) return false;
  if (normalizeRole(memberProfile(target).role) === 'owner') return actorProfile.role === 'owner';
  return true;
}

/** Whether members with this role are Autobase indexers (they confirm the shared order). */
export function isIndexerRole(role) {
  const normalized = normalizeRole(role);
  return normalized === 'owner' || normalized === 'admin';
}

/* Conflicts and authorisations --------------------------------------------- */

/**
 * What a decision about a change made by someone else needs: approving or
 * signing for oneself becomes the authority to record approvals.
 */
export function decisionCapability(capability) {
  return capability === C.ATTORNEY_APPROVE || capability === C.ATTORNEY_SIGN ? C.RECORD_APPROVAL : capability;
}

/**
 * Whether a member may decide a conflict, or authorise held changes, whose
 * changes need `needs` (capabilities). Default: only if they could make
 * those changes themselves. Full: any. None: never.
 */
export function mayDecide(subject, needs = []) {
  const profile = memberProfile(subject);
  if (!profile.role || profile.conflicts === 'none') return false;
  if (profile.conflicts === 'full') return true;
  return [C.EDIT, ...needs].every((need) => can(profile, decisionCapability(need)));
}

/* Plain-language descriptions ------------------------------------------------ */

const NEEDS = {
  [C.EDIT]: { action: 'make changes', who: 'Owners, administrators and editors', short: 'Editing access' },
  [C.RECORD_APPROVAL]: { action: 'record attorney approval or signatures', who: 'Owners, administrators and attorneys who can edit', short: 'Recording approval' },
  [C.RECORD_FILING]: { action: 'record filing with the court', who: 'Owners, administrators and attorneys who can edit', short: 'Recording filing' },
  [C.ATTORNEY_APPROVE]: { action: 'give attorney approval', who: 'Attorneys who can edit', short: 'Attorney approval' },
  [C.ATTORNEY_SIGN]: { action: 'sign as the filing attorney', who: 'Attorneys who can edit', short: 'Attorney signature' },
  [C.MANAGE_CAMPAIGNS]: { action: 'add, remove or delete shared campaigns', who: 'Owners and administrators', short: 'Managing campaigns' },
  [C.MANAGE_MEMBERS]: { action: 'manage members', who: 'Owners and administrators', short: 'Managing members' },
  [C.MANAGE_WORKSPACE]: { action: 'change workspace settings', who: 'Owners and administrators', short: 'Workspace settings' },
  [C.RESOLVE]: { action: 'decide conflicts', who: 'Members whose conflict permissions allow it', short: 'Deciding conflicts' },
};

export function describeNeed(capability) {
  return NEEDS[capability] || { action: 'do that', who: 'Owners and administrators', short: 'Permission' };
}

/**
 * The smallest change to a member's settings that would let them do what
 * `needs` asks: attorney status for approving and signing as themselves,
 * the editor role for editing, the administrator role for recording on
 * others' behalf or managing. Returns { role, attorney, conflicts } or null
 * when nothing short of ownership would do.
 */
export function suggestedGrant(subject, needs = []) {
  const profile = memberProfile(subject);
  const next = { ...profile };
  const want = new Set(needs);
  if (want.has(C.ATTORNEY_APPROVE) || want.has(C.ATTORNEY_SIGN)) next.attorney = true;
  if ([...want].some((need) => need !== C.READ) && !can({ ...next, role: next.role }, C.EDIT)) next.role = 'editor';
  if ([C.MANAGE_CAMPAIGNS, C.MANAGE_MEMBERS, C.MANAGE_WORKSPACE].some((need) => want.has(need))) next.role = next.role === 'owner' ? 'owner' : 'admin';
  for (const need of [C.RECORD_APPROVAL, C.RECORD_FILING]) {
    if (want.has(need) && !can(next, need)) next.role = next.role === 'owner' ? 'owner' : 'admin';
  }
  if (want.has(C.RESOLVE) && next.conflicts === 'none') next.conflicts = 'default';
  return [...want].every((need) => can(next, need)) ? next : null;
}

/** Whether `profile` already has everything `needs` asks for. */
export function satisfies(subject, needs = []) {
  return needs.every((need) => can(subject, need));
}
