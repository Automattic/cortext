import { __ } from '@wordpress/i18n';

export const ROLE_ADMIN = 'admin';
export const ROLE_EDITOR = 'editor';
export const ROLE_AUTHOR = 'author';
export const ROLE_NONE = 'none';

// Asks the server to let the person's WordPress role decide again.
export const FOLLOW_BLOG = 'blog';

// Most to least.
const ROLES = [ ROLE_ADMIN, ROLE_EDITOR, ROLE_AUTHOR, ROLE_NONE ];

export function roleLabel( role ) {
	switch ( role ) {
		case ROLE_ADMIN:
			return __( 'Admin', 'cortext' );
		case ROLE_EDITOR:
			return __( 'Editor', 'cortext' );
		case ROLE_AUTHOR:
			return __( 'Author', 'cortext' );
		default:
			return __( 'No access', 'cortext' );
	}
}

export function roleDescription( role ) {
	switch ( role ) {
		case ROLE_ADMIN:
			return __(
				'Reads and changes every document, plus these settings.',
				'cortext'
			);
		case ROLE_EDITOR:
			return __(
				'Reads and changes every document, private ones included.',
				'cortext'
			);
		case ROLE_AUTHOR:
			return __(
				"Works in their own documents. Sees other people's only once published, on the site.",
				'cortext'
			);
		default:
			return __(
				"Can't open Cortext. Sees published pages on the site.",
				'cortext'
			);
	}
}

/**
 * The roles to choose from, most to least.
 *
 * @param {string[]} give Roles the current user may give.
 */
export function rolesToGive( give ) {
	return ROLES.filter( ( role ) => give.includes( role ) );
}
