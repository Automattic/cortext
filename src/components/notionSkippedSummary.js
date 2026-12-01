import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * Wording for a Notion block type an import is likely to skip, or null for
 * types that get added up as "other blocks".
 *
 * @param {string} type  Notion block type.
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
		case 'table':
			/* translators: %d: number of tables */
			format = _n( '%d table', '%d tables', count, 'cortext' );
			break;
		case 'column_list':
			/* translators: %d: number of column layouts */
			format = _n(
				'%d column layout',
				'%d column layouts',
				count,
				'cortext'
			);
			break;
		case 'image':
			/* translators: %d: number of images */
			format = _n( '%d image', '%d images', count, 'cortext' );
			break;
		case 'video':
			/* translators: %d: number of videos */
			format = _n( '%d video', '%d videos', count, 'cortext' );
			break;
		case 'audio':
			/* translators: %d: number of audio files */
			format = _n( '%d audio file', '%d audio files', count, 'cortext' );
			break;
		case 'file':
			/* translators: %d: number of files */
			format = _n( '%d file', '%d files', count, 'cortext' );
			break;
		case 'pdf':
			/* translators: %d: number of PDFs */
			format = _n( '%d PDF', '%d PDFs', count, 'cortext' );
			break;
		case 'bookmark':
			/* translators: %d: number of bookmarks */
			format = _n( '%d bookmark', '%d bookmarks', count, 'cortext' );
			break;
		case 'link_preview':
			/* translators: %d: number of link previews */
			format = _n(
				'%d link preview',
				'%d link previews',
				count,
				'cortext'
			);
			break;
		case 'embed':
			/* translators: %d: number of embeds */
			format = _n( '%d embed', '%d embeds', count, 'cortext' );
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
