// The site's recent imports and the wording for what each one couldn't
// bring across. Reasons are shared by every import source; see
// `includes/Import/Report.php` for the shape.

import apiFetch from '@wordpress/api-fetch';
import { __, _n, sprintf } from '@wordpress/i18n';

import { kindLabels } from './notionSkippedSummary';

/**
 * GET /cortext/v1/imports — recent imports, newest first.
 *
 * @return {Promise<Array>} Imports.
 */
export function fetchImports() {
	return apiFetch( { path: '/cortext/v1/imports' } ).then(
		( response ) => response?.imports ?? []
	);
}

/**
 * Heading for one reason, with its count.
 *
 * @param {string} reason Reason key from the report.
 * @param {number} count  How many things it covers.
 * @return {string} Heading.
 */
export function reasonLabel( reason, count ) {
	let format;
	switch ( reason ) {
		case 'unsupported_block':
			/* translators: %d: number of Notion blocks with no match in Cortext */
			format = _n(
				'%d block Cortext doesn’t have yet',
				'%d blocks Cortext doesn’t have yet',
				count,
				'cortext'
			);
			break;
		case 'unreadable':
			/* translators: %d: number of Notion pages or blocks the import couldn't read */
			format = _n(
				'%d page or block that couldn’t be read',
				'%d pages or blocks that couldn’t be read',
				count,
				'cortext'
			);
			break;
		case 'link_not_imported':
			/* translators: %d: number of links that still point to Notion */
			format = _n(
				'%d link to a page that wasn’t imported',
				'%d links to pages that weren’t imported',
				count,
				'cortext'
			);
			break;
		case 'unsupported_property':
			/* translators: %d: number of Notion properties with no match in Cortext */
			format = _n(
				'%d property Cortext doesn’t have yet',
				'%d properties Cortext doesn’t have yet',
				count,
				'cortext'
			);
			break;
		case 'save_failed':
			/* translators: %d: number of documents, or document contents, that couldn't be saved */
			format = _n(
				'Couldn’t save %d document',
				'Couldn’t save %d documents',
				count,
				'cortext'
			);
			break;
		case 'file_not_copied':
			/* translators: %d: number of icons, covers and files that couldn't be copied from Notion */
			format = _n(
				'%d file that couldn’t be copied',
				'%d files that couldn’t be copied',
				count,
				'cortext'
			);
			break;
		default:
			/* translators: %d: number of things an import couldn't bring across */
			format = _n(
				'%d thing that didn’t come across',
				'%d things that didn’t come across',
				count,
				'cortext'
			);
	}
	return sprintf( format, count );
}

/**
 * What a reason affected on one document: the names it carries, like
 * property names or the titles of documents that couldn't be saved, or
 * block counts.
 *
 * @param {string} reason   Reason key from the report.
 * @param {Object} document Document entry with `kinds` and `labels`.
 * @return {string} Detail line, or an empty string.
 */
export function documentDetail( reason, document ) {
	if ( reason === 'file_not_copied' ) {
		// Icons and covers by name, files in the content added up, and files
		// in properties by the property's name.
		const kinds = {};
		for ( const [ kind, count ] of Object.entries(
			document.kinds ?? {}
		) ) {
			if ( kind === 'files' ) {
				continue;
			}
			const key = kind === 'icon' || kind === 'cover' ? kind : 'media';
			kinds[ key ] = ( kinds[ key ] ?? 0 ) + count;
		}
		return [
			...kindLabels( kinds ),
			...quoted( document.labels ?? [] ),
		].join( ', ' );
	}
	if ( document.labels?.length ) {
		return quoted( document.labels ).join( ', ' );
	}
	if ( reason === 'link_not_imported' ) {
		const count = documentCount( document );
		return sprintf(
			/* translators: %d: number of links in a document that still point to Notion */
			_n( '%d link', '%d links', count, 'cortext' ),
			count
		);
	}
	if ( reason === 'unsupported_block' || reason === 'unreadable' ) {
		return kindLabels( document.kinds ).join( ', ' );
	}
	return '';
}

/**
 * Names in quotes, like property names or document titles.
 *
 * @param {string[]} names Names.
 * @return {string[]} Quoted names.
 */
function quoted( names ) {
	return names.map( ( name ) =>
		sprintf(
			/* translators: %s: a property name or document title */
			__( '“%s”', 'cortext' ),
			name
		)
	);
}

/**
 * How many things a reason covers on one document.
 *
 * @param {Object} document Document entry with `kinds`.
 * @return {number} Count.
 */
export function documentCount( document ) {
	return Object.values( document.kinds ?? {} ).reduce(
		( sum, count ) => sum + count,
		0
	);
}
