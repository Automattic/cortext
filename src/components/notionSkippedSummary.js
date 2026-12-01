import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * Wording for a Notion block type an import is likely to skip, or null for
 * types that get added up as "other blocks". `media` counts the files that
 * couldn't be copied into the media library.
 *
 * @param {string} type  Notion block type, or `media`.
 * @param {number} count How many were skipped.
 * @return {string|null} Label with the count filled in.
 */
function label( type, count ) {
	let format;
	switch ( type ) {
		case 'page':
			/* translators: %d: number of Notion pages that couldn't be read */
			format = _n(
				'%d page that couldn’t be read',
				'%d pages that couldn’t be read',
				count,
				'cortext'
			);
			break;
		case 'child_page':
			/* translators: %d: number of Notion child pages */
			format = _n( '%d child page', '%d child pages', count, 'cortext' );
			break;
		case 'child_database':
			/* translators: %d: number of Notion inline collections */
			format = _n( '%d collection', '%d collections', count, 'cortext' );
			break;
		case 'to_do':
			/* translators: %d: number of to-do items */
			format = _n( '%d to-do', '%d to-dos', count, 'cortext' );
			break;
		case 'callout':
			/* translators: %d: number of callouts */
			format = _n( '%d callout', '%d callouts', count, 'cortext' );
			break;
		case 'table_of_contents':
			/* translators: %d: number of tables of contents */
			format = _n(
				'%d table of contents',
				'%d tables of contents',
				count,
				'cortext'
			);
			break;
		case 'synced_block':
			/* translators: %d: number of synced blocks */
			format = _n(
				'%d synced block',
				'%d synced blocks',
				count,
				'cortext'
			);
			break;
		case 'icon':
			/* translators: %d: number of page icons that couldn't be copied */
			format = _n( '%d icon', '%d icons', count, 'cortext' );
			break;
		case 'cover':
			/* translators: %d: number of page covers that couldn't be copied */
			format = _n( '%d cover', '%d covers', count, 'cortext' );
			break;
		case 'mention':
			/* translators: %d: number of links to Notion pages that weren't imported */
			format = _n(
				'%d link to a page that wasn’t imported',
				'%d links to pages that weren’t imported',
				count,
				'cortext'
			);
			break;
		case 'media':
			/* translators: %d: number of images and files that couldn't be copied from Notion */
			format = _n(
				'%d file that couldn’t be copied',
				'%d files that couldn’t be copied',
				count,
				'cortext'
			);
			break;
		default:
			return null;
	}
	return sprintf( format, count );
}

/**
 * One line saying what an import couldn't bring across from Notion, or
 * null when everything did.
 *
 * @param {Object<string,number>} skipped Counts keyed by Notion block type.
 * @return {string|null} The summary line.
 */
export function skippedSummary( skipped ) {
	const parts = [];
	let other = 0;
	for ( const [ type, count ] of Object.entries( skipped ?? {} ) ) {
		if ( ! count ) {
			continue;
		}
		const part = label( type, count );
		if ( part ) {
			parts.push( part );
		} else {
			other += count;
		}
	}
	if ( other ) {
		parts.push(
			sprintf(
				/* translators: %d: number of blocks of other kinds */
				_n( '%d other block', '%d other blocks', other, 'cortext' ),
				other
			)
		);
	}

	if ( ! parts.length ) {
		return null;
	}

	return sprintf(
		/* translators: %s: comma-separated list such as "3 child pages, 1 table" */
		__( 'Not everything came across: %s.', 'cortext' ),
		parts.join( ', ' )
	);
}
