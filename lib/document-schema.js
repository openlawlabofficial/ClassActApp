/**
 * The document editor's schema, without an editor. Collaboration needs it
 * to turn shared document content into the editor's JSON (and back) for
 * documents that are not open. It lists the same schema-defining extensions,
 * configured the same way, as the editor in app.js (ensureTiptapEditor); the
 * browser check scripts/collab/browser-check.mjs compares the two.
 */
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import UniqueID from '@tiptap/extension-unique-id';
import Underline from '@tiptap/extension-underline';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Link from '@tiptap/extension-link';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { Redaction, RedactionBox } from './editor-redaction.js';
import {
  ClassActAttributes, ClassActSection, ClassActDataContainer, ClassActBlock, LegalStructure, LegalCitation, LegalFootnote,
  SplitLine, SplitLineSegment, DocumentField, StructuralElement, CourtHeading, CaptionBlock, AttorneyBlock,
  RepresentationLine, ClosingBlock, SignatureBlock, ApprovalBlock, TitleBlock, CertificateBlock, OrderBlock, DocumentImage,
} from './tiptap-document.js';

/** Node types that carry a stable `id` (the editor's UniqueID types). */
export const ID_TYPES = Object.freeze([
  'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem',
  'table', 'tableRow', 'tableHeader', 'tableCell',
  'classActSection', 'classActDataContainer', 'classActBlock',
  'legalStructure', 'legalCitation', 'legalFootnote', 'splitLine', 'splitLineSegment',
  'documentField', 'structuralElement',
  'courtHeading', 'captionBlock', 'attorneyBlock', 'representationLine', 'closingBlock', 'signatureBlock', 'approvalBlock',
  'titleBlock', 'certificateBlock', 'orderBlock', 'documentImage',
]);

export function documentSchemaExtensions() {
  return [
    StarterKit.configure({ link: false, underline: false }),
    Underline,
    Superscript,
    Subscript,
    Link.configure({ openOnClick: false }),
    TableKit.configure({ table: { resizable: true } }),
    TextStyleKit,
    Redaction,
    RedactionBox,
    ClassActAttributes,
    ClassActSection,
    ClassActDataContainer,
    ClassActBlock,
    LegalStructure,
    LegalCitation,
    LegalFootnote,
    SplitLine,
    SplitLineSegment,
    DocumentField,
    StructuralElement,
    CourtHeading,
    CaptionBlock,
    AttorneyBlock,
    RepresentationLine,
    ClosingBlock,
    SignatureBlock,
    ApprovalBlock,
    TitleBlock,
    CertificateBlock,
    OrderBlock,
    DocumentImage,
    UniqueID.configure({ attributeName: 'id', types: ID_TYPES }),
  ];
}

let cached = null;
export function documentSchema() {
  if (!cached) cached = getSchema(documentSchemaExtensions());
  return cached;
}

/** A short description of a schema, for checking two schemas agree. */
export function schemaSignature(schema) {
  const describe = (spec) => Object.keys(spec.attrs || {}).sort().join(',');
  const nodes = [];
  schema.spec.nodes.forEach((name, spec) => nodes.push(`${name}(${describe(spec)})`));
  const marks = [];
  schema.spec.marks.forEach((name, spec) => marks.push(`${name}(${describe(spec)})`));
  return `${nodes.sort().join(';')}|${marks.sort().join(';')}`;
}
