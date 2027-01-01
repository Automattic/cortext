// The wording for what an import of Markdown files couldn't bring across.
// The reasons are the ones every import shares; what they mean for files
// someone chose isn't what they mean for pages in Notion.

import { __, _n, sprintf } from '@wordpress/i18n';

import {
	documentCount,
	documentDetail,
	quote,
	reasonLabel,
} from './importReport';

/**
 * Heading for one reason, with its count.
 *
 * @param {string} reason Reason key from the report.
 * @param {number} count  How many things it covers.
 * @return {string} Heading.
 */
export function markdownLabel( reason, count ) {
	switch ( reason ) {
		case 'unreadable':
			return sprintf(
				/* translators: %d: number of files the import couldn't read */
				_n(
					'%d file that couldn’t be read',
					'%d files that couldn’t be read',
					count,
					'cortext'
				),
				count
			);
		case 'file_not_copied':
			return sprintf(
				/* translators: %d: number of images and other files */
				_n(
					'%d file that wasn’t imported',
					'%d files that weren’t imported',
					count,
					'cortext'
				),
				count
			);
		case 'link_not_imported':
			return sprintf(
				/* translators: %d: number of links whose text stays, without the link */
				_n(
					'%d link that’s now plain text, because what it leads to wasn’t imported',
					'%d links that are now plain text, because what they lead to wasn’t imported',
					count,
					'cortext'
				),
				count
			);
		default:
			return reasonLabel( reason, count );
	}
}

/**
 * Why a file wasn't imported, to follow its name and a colon.
 *
 * @param {string} cause  Cause from the report, or what the summary says of a
 *                        file.
 * @param {string} detail What the cause refers to.
 * @return {string} The reason, or an empty string.
 */
export function fileWhy( cause, detail = '' ) {
	switch ( detail && cause === 'file_damaged' ? detail : cause ) {
		case 'too_large':
			return __( 'too big for a document', 'cortext' );
		case 'file_too_large':
			return detail
				? sprintf(
						/* translators: %s: biggest size, like "5 MB" */
						__( 'bigger than %s', 'cortext' ),
						detail
				  )
				: __( 'too big for this site', 'cortext' );
		case 'link':
			return __( 'a shortcut to another file', 'cortext' );
		case 'locked':
			return __( 'locked with a password', 'cortext' );
		case 'outside':
			return __( 'its path leads out of the folder', 'cortext' );
		case 'not_text':
		case 'damaged':
		case 'file_damaged':
			return __( 'damaged, or not what its name says', 'cortext' );
		case 'file_type_not_allowed':
			return __(
				'this site doesn’t accept that kind of file',
				'cortext'
			);
		case 'not_in_export':
		case 'file_not_in_export':
			return __( 'not among the files you chose', 'cortext' );
		case 'page_not_imported':
			return __( 'its file wasn’t imported', 'cortext' );
		case 'file_failed':
		case 'save_error':
			return detail || __( 'couldn’t save it', 'cortext' );
		case 'unused':
			return __( 'no document uses it', 'cortext' );
		default:
			return '';
	}
}

/**
 * What a reason affected on one document. Lines with causes name it already.
 *
 * @param {string} reason   Reason key from the report.
 * @param {Object} document Document entry with `kinds` and `labels`.
 * @return {string} Detail, or an empty string.
 */
export function markdownDetail( reason, document ) {
	return document.causes?.length || reason === 'file_not_copied'
		? ''
		: documentDetail( reason, document );
}

/**
 * What wasn't imported on a document, each with why.
 *
 * @param {string} reason   Reason key from the report.
 * @param {Object} document Document entry with `causes` and `labels`.
 * @return {Array<Object>} Lines, each `{ text }`.
 */
export function markdownCauses( reason, document ) {
	const causes = document.causes ?? [];
	const explained = new Set( causes.map( ( { label } ) => label ) );
	const items = causes.map( ( { cause, label, detail } ) => [
		label,
		fileWhy( cause, detail ),
	] );
	if ( reason === 'file_not_copied' ) {
		for ( const label of document.labels ?? [] ) {
			if ( ! explained.has( label ) ) {
				items.push( [ label, fileWhy( 'unused' ) ] );
			}
		}
	}
	const lines = items.map( ( [ label, why ] ) => ( {
		text: why
			? sprintf(
					/* translators: 1: a file's name or a link's text, in quotes, 2: why it wasn't imported */
					__( '%1$s: %2$s', 'cortext' ),
					quote( label ),
					why
			  )
			: quote( label ),
	} ) );
	const more = documentCount( document ) - lines.length;
	if ( lines.length && more > 0 ) {
		lines.push( {
			text: sprintf(
				/* translators: %d: how many more the list above leaves out */
				_n( 'And %d more.', 'And %d more.', more, 'cortext' ),
				more
			),
		} );
	}
	return lines;
}

/**
 * What an import of files that were here already added.
 *
 * @param {Object} counts         Counts from the import.
 * @param {number} counts.created Documents made.
 * @return {string} Sentence.
 */
export function againSummary( { created = 0 } ) {
	return created
		? sprintf(
				/* translators: %d: number of documents made */
				_n(
					'%d new document. The rest were already here.',
					'%d new documents. The rest were already here.',
					created,
					'cortext'
				),
				created
		  )
		: __( 'Nothing new: everything was already here.', 'cortext' );
}
