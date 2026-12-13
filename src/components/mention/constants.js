export const MENTION_FORMAT = 'cortext/mention';
export const MENTION_CLASS = 'cortext-mention';
export const MENTION_ATTRIBUTE = 'data-crtxt-mention';
// How a mentioned document is loaded, so every caller shares one cached
// record. `status` tells which documents can still be mentioned.
export const MENTION_TARGET_QUERY = {
	context: 'edit',
	_fields: 'id,link,status,title',
};
// A mention of a page outside Cortext: a plain link shown as a chip with the
// site's icon. It has no `data-crtxt-mention`, so it never counts as a
// backlink.
export const LINK_MENTION_FORMAT = 'cortext/link-mention';
export const LINK_MENTION_CLASS = 'cortext-link-mention';
export const LINK_MENTION_ICON_ATTRIBUTE = 'data-crtxt-link-icon';
export const PERSON_FORMAT = 'cortext/person-mention';
export const PERSON_CLASS = 'cortext-person-mention';
export const PERSON_ATTRIBUTE = 'data-crtxt-user';

export const PROPERTY_FORMAT = 'cortext/property';
export const PROPERTY_CLASS = 'cortext-property';
export const PROPERTY_ATTRIBUTE = 'data-crtxt-property';
// Marks a reference whose property is empty. Its text is then the property
// name, shown as a placeholder: a non-editable format with no text would be
// dropped from the saved content.
export const PROPERTY_EMPTY_ATTRIBUTE = 'data-crtxt-empty';
// Marks a reference to a property the row doesn't have: deleted, from a
// collection the row left, or pasted from another document. It keeps its last
// text, struck out, and shows nothing on the public page.
export const PROPERTY_MISSING_ATTRIBUTE = 'data-crtxt-missing';
