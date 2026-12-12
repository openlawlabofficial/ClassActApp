const LEGALDOCML_SCHEMA_VERSION = '1.0.0';

const STRUCTURAL_TYPES = new Set(['root', 'section', 'data', 'container', 'heading']);

const DEFAULT_CHILD_ROLE_RULES = {
  document: ['section', 'heading', 'paragraph', 'content', 'list', 'data-container', 'party-list'],
  section: ['section', 'heading', 'paragraph', 'content', 'list', 'data-container', 'party-list'],
  heading: ['paragraph', 'content'],
  'data-container': ['data-item', 'paragraph', 'content'],
  list: ['item'],
  item: ['paragraph', 'content', 'list'],
};

function toSafeTagName(value, fallback = 'content') {
  const raw = String(value || '').trim().toLowerCase();
  const normalized = raw.replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalized || !/^[a-z_]/.test(normalized)) return fallback;
  return normalized;
}

function normalizeAttrs(attrs) {
  if (!attrs || typeof attrs !== 'object') return {};
  return Object.keys(attrs)
    .sort()
    .reduce((acc, key) => {
      if (!key) return acc;
      acc[String(key)] = String(attrs[key] ?? '');
      return acc;
    }, {});
}

function normalizeMeta(meta) {
  return meta && typeof meta === 'object' ? { ...meta } : {};
}

function isTextType(type) {
  return type === 'text';
}

function defaultRoleForType(type) {
  if (type === 'root') return 'document';
  if (type === 'section') return 'section';
  if (type === 'data') return 'data-container';
  if (type === 'participant' || type === 'filing' || type === 'asset' || type === 'evidence') return 'data-item';
  if (type === 'heading') return 'heading';
  return isTextType(type) ? 'paragraph' : 'content';
}

function ensureNodeId(node, fallbackPrefix, path) {
  const existing = String(node?.id || '').trim();
  if (existing) return existing;
  const suffix = path.length ? path.join('-') : '0';
  return `${fallbackPrefix}-${suffix}`;
}

export function normalizeLegalDocMlAst(astInput) {
  const sourceRoot = astInput?.root && Array.isArray(astInput.root.children)
    ? astInput.root
    : {
        id: 'draft-root',
        type: 'root',
        children: Array.isArray(astInput?.blocks) ? astInput.blocks : Array.isArray(astInput?.children) ? astInput.children : [],
      };

  const usedIds = new Set();
  const normalizeNode = (node, path = []) => {
    const type = String(node?.type || 'text');
    const role = String(node?.role || defaultRoleForType(type));
    const normalizedIdBase = ensureNodeId(node, type === 'root' ? 'draft-root' : 'node', path);
    let id = normalizedIdBase;
    let dedupe = 1;
    while (usedIds.has(id)) {
      dedupe += 1;
      id = `${normalizedIdBase}-${dedupe}`;
    }
    usedIds.add(id);

    const children = Array.isArray(node?.children)
      ? node.children.map((child, index) => normalizeNode(child, [...path, index])).filter(Boolean)
      : [];

    const structural = STRUCTURAL_TYPES.has(type) || !isTextType(type);
    const hasText = typeof node?.text === 'string' ? node.text : '';

    return {
      id,
      type,
      role,
      attrs: normalizeAttrs(node?.attrs),
      config: node?.config && typeof node.config === 'object' ? { ...node.config } : { mode: 'auto' },
      children: isTextType(type) ? [] : children,
      text: isTextType(type) ? hasText : '',
      meta: normalizeMeta(node?.meta),
      // compatibility fields for existing renderer
      tag: node?.tag || (isTextType(type) ? 'p' : 'div'),
      html: typeof node?.html === 'string' ? node.html : '',
      title: typeof node?.title === 'string' ? node.title : '',
      locked: node?.locked === true,
      lockPosition: node?.lockPosition === true,
      nonDeletable: node?.nonDeletable === true,
      ...(structural ? {} : {}),
    };
  };

  const root = normalizeNode({ ...sourceRoot, type: 'root', role: 'document' }, []);
  root.id = 'draft-root';
  root.role = 'document';
  root.text = '';

  return {
    root,
    defaults: astInput?.defaults && typeof astInput.defaults === 'object' ? astInput.defaults : undefined,
  };
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function validateLegalDocMlAst(ast, options = {}) {
  const enforce = options.enforce === true;
  const errors = [];
  const warnings = [];
  const seenIds = new Set();

  const root = ast?.root;
  if (!root || root.type !== 'root' || root.role !== 'document') {
    errors.push('Root node must exist with type "root" and role "document".');
  }

  const visit = (node, parent = null) => {
    if (!node) return;
    if (!node.id) errors.push('Node missing id.');
    if (seenIds.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    seenIds.add(node.id);

    if (isTextType(node.type)) {
      if (Array.isArray(node.children) && node.children.length > 0) {
        errors.push(`Text node ${node.id} must be a leaf node.`);
      }
    } else if (typeof node.text === 'string' && node.text.trim()) {
      const msg = `Structural node ${node.id} cannot contain raw text.`;
      if (enforce) errors.push(msg);
      else warnings.push(msg);
    }

    if (parent) {
      const allowed = DEFAULT_CHILD_ROLE_RULES[parent.role] || null;
      if (allowed && !allowed.includes(node.role)) {
        const msg = `Role "${node.role}" is not allowed under "${parent.role}".`;
        if (enforce) errors.push(msg);
        else warnings.push(msg);
      }
    }

    (node.children || []).forEach((child) => visit(child, node));
  };

  visit(root, null);
  return { errors, warnings, valid: errors.length === 0 };
}

export function exportLegalDocMlXml(ast) {
  const root = ast?.root;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];

  const renderNode = (node, depth = 0) => {
    const indent = '  '.repeat(depth);
    if (!node) return;

    const tag = isTextType(node.type) ? 'p' : toSafeTagName(node.role, 'content');
    const attrs = {
      id: node.id,
      type: node.type,
      role: node.role,
      ...(node.attrs || {}),
    };

    const attrString = Object.keys(attrs)
      .sort()
      .map((key) => `${key}="${escapeXml(attrs[key])}"`)
      .join(' ');

    if (isTextType(node.type)) {
      lines.push(`${indent}<${tag}${attrString ? ` ${attrString}` : ''}>${escapeXml(node.text || '')}</${tag}>`);
      return;
    }

    const children = Array.isArray(node.children) ? node.children : [];
    if (!children.length) {
      lines.push(`${indent}<${tag}${attrString ? ` ${attrString}` : ''} />`);
      return;
    }

    lines.push(`${indent}<${tag}${attrString ? ` ${attrString}` : ''}>`);
    children.forEach((child) => renderNode(child, depth + 1));
    lines.push(`${indent}</${tag}>`);
  };

  renderNode(root, 0);
  return `${lines.join('\n')}\n`;
}

export function createTemplateExportPayload(template) {
  return {
    schemaVersion: 2,
    templateId: template.id,
    name: template.name,
    description: template.description || '',
    submissionTypes: template.submissionType ? [template.submissionType] : [],
    document: template.document || { type: 'doc', content: [{ type: 'paragraph' }] },
    sequence: template.sequence || [],
    pageConfig: template.pageConfig || {},
    styles: template.styles || {},
    defaultConfigValues: template.defaultConfigValues || {},
  };
}

export function validateTemplateImportPayload(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') errors.push('Template file must contain a JSON object.');
  const isLegacy = payload?.schemaVersion === LEGALDOCML_SCHEMA_VERSION && Array.isArray(payload?.blockTree);
  const isCanonical = Number(payload?.schemaVersion) === 2 && payload?.document?.type === 'doc';
  if (!isLegacy && !isCanonical) {
    errors.push(`Unsupported schemaVersion: ${payload?.schemaVersion || 'missing'}.`);
  }
  if (!payload?.templateId) errors.push('Missing templateId.');
  if (!payload?.name) errors.push('Missing template name.');
  if (!isLegacy && !isCanonical) errors.push('Template must contain a canonical ProseMirror document.');
  return { valid: errors.length === 0, errors };
}

export { LEGALDOCML_SCHEMA_VERSION };
