import { Button, Dropdown } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { humanTimeDiff } from '@wordpress/date';
import { __, sprintf } from '@wordpress/i18n';
import { backup } from '@wordpress/icons';

import { formatInSiteTimeZone } from '../utils/siteDate';

import './DocumentEditedInfo.scss';

const DOCUMENT_POST_TYPE = 'crtxt_document';
const RELATIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// "2 hours ago" for the last week, then a short date on the site's clock. The
// year only shows when it isn't the current one.
function shortDate( moment, now ) {
	if ( now.getTime() - moment.getTime() < RELATIVE_WINDOW_MS ) {
		return humanTimeDiff( moment, now );
	}
	const year = ( date ) => formatInSiteTimeZone( date, { year: 'numeric' } );
	return formatInSiteTimeZone( moment, {
		month: 'short',
		day: 'numeric',
		...( year( moment ) === year( now ) ? {} : { year: 'numeric' } ),
	} );
}

function fullDate( moment ) {
	return formatInSiteTimeZone( moment, {
		dateStyle: 'long',
		timeStyle: 'short',
	} );
}

function parseDate( value ) {
	const moment = new Date( value ?? '' );
	return Number.isNaN( moment.getTime() ) ? null : moment;
}

function datePart( moment, now ) {
	return {
		iso: moment.toISOString(),
		short: shortDate( moment, now ),
		full: fullDate( moment ),
	};
}

/**
 * Works out what the document's history button says: a short label for its
 * tooltip, and who created and last edited it for its popover. A document
 * nobody has edited since it was created only says when it was created, so
 * the same person and date don't show twice. An imported one says when that
 * was too if its file had a creation date, and otherwise says it instead of
 * when it was created, which is the same moment.
 *
 * @param {Object} record Document record with the created, modified and
 *                        imported fields.
 * @param {Date}   now    Moment the relative dates count from.
 * @return {Object|null} `{ label, created, edited, imported, isCreatedByImport }`,
 *                       or null when the record has no creation date yet. The
 *                       dates hold `{ by, iso, short, full }`; `edited` is null
 *                       when it would repeat the creation, and `imported` when
 *                       the document was made in Cortext. `imported` only has
 *                       `by` when it stands in for `created`.
 */
export function documentEditedInfo( record, now = new Date() ) {
	const createdAt = parseDate( record?.created_at );
	if ( ! createdAt ) {
		return null;
	}
	const created = {
		by: record.created_by || '',
		...datePart( createdAt, now ),
	};
	const modifiedAt = parseDate( record.modified_at );
	const sameAuthor =
		( record.modified_by_id ?? 0 ) === ( record.created_by_id ?? 0 );
	const edited =
		modifiedAt &&
		! ( sameAuthor && shortDate( modifiedAt, now ) === created.short )
			? { by: record.modified_by || '', ...datePart( modifiedAt, now ) }
			: null;

	const importedAt = parseDate( record.imported_at );
	const isCreatedByImport = Boolean(
		importedAt && ! record.created_before_import
	);
	const imported = importedAt
		? {
				by: isCreatedByImport ? created.by : '',
				...datePart( importedAt, now ),
		  }
		: null;

	let label;
	if ( edited ) {
		label = edited.by
			? sprintf(
					/* translators: 1: when the document was last edited, e.g. "2 hours ago" or "Nov 3", 2: name of who edited it */
					__( 'Edited %1$s by %2$s', 'cortext' ),
					edited.short,
					edited.by
			  )
			: sprintf(
					/* translators: %s: when the document was last edited, e.g. "2 hours ago" or "Nov 3" */
					__( 'Edited %s', 'cortext' ),
					edited.short
			  );
	} else if ( isCreatedByImport ) {
		label = imported.by
			? sprintf(
					/* translators: 1: when the document was imported, e.g. "2 hours ago" or "Nov 3", 2: name of who imported it */
					__( 'Imported %1$s by %2$s', 'cortext' ),
					imported.short,
					imported.by
			  )
			: sprintf(
					/* translators: %s: when the document was imported, e.g. "2 hours ago" or "Nov 3" */
					__( 'Imported %s', 'cortext' ),
					imported.short
			  );
	} else {
		label = created.by
			? sprintf(
					/* translators: 1: when the document was created, e.g. "2 hours ago" or "Nov 3", 2: name of who created it */
					__( 'Created %1$s by %2$s', 'cortext' ),
					created.short,
					created.by
			  )
			: sprintf(
					/* translators: %s: when the document was created, e.g. "2 hours ago" or "Nov 3" */
					__( 'Created %s', 'cortext' ),
					created.short
			  );
	}
	return { label, created, edited, imported, isCreatedByImport };
}

function Entry( { title, entry } ) {
	return (
		<>
			<dt>{ title }</dt>
			<dd>
				{ entry.by ? `${ entry.by } · ` : null }
				<time dateTime={ entry.iso } title={ entry.full }>
					{ entry.short }
				</time>
			</dd>
		</>
	);
}

/**
 * Who created the document and who edited it last, from the saved record, so
 * it follows every save. Null until the record has a creation date.
 *
 * @param {number} postId Document ID.
 * @return {Object|null} Output of `documentEditedInfo()`.
 */
export function useDocumentEditedInfo( postId ) {
	const record = useSelect(
		( select ) =>
			postId
				? select( coreStore ).getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						postId
				  )
				: null,
		[ postId ]
	);
	return documentEditedInfo( record );
}

/**
 * The "Last edited", "Created" and "Imported" lines, in the peek's clock
 * popover and the editor's document details.
 *
 * @param {Object} props
 * @param {Object} props.info Output of `documentEditedInfo()`.
 */
export function DocumentEditedDetails( { info } ) {
	return (
		<dl className="cortext-document-edited__details">
			{ info.edited ? (
				<Entry
					title={ __( 'Last edited', 'cortext' ) }
					entry={ info.edited }
				/>
			) : null }
			{ info.isCreatedByImport ? null : (
				<Entry
					title={ __( 'Created', 'cortext' ) }
					entry={ info.created }
				/>
			) }
			{ info.imported ? (
				<Entry
					title={ __( 'Imported', 'cortext' ) }
					entry={ info.imported }
				/>
			) : null }
		</dl>
	);
}

/**
 * Clock button for the peek's top bar. Its tooltip says when the document was
 * last edited and by whom; clicking it shows who created it and who edited it
 * last. The editor's top bar has the History button instead, and its
 * document details show who created the document and who edited it last.
 *
 * @param {Object} props
 * @param {number} props.postId    Document ID.
 * @param {string} props.className Class for the button, to match its toolbar.
 * @param {string} props.size      Button size, to match its toolbar.
 */
export default function DocumentEditedInfo( { postId, className, size } ) {
	const info = useDocumentEditedInfo( postId );
	if ( ! info ) {
		return null;
	}
	return (
		<Dropdown
			className="cortext-document-edited"
			contentClassName="cortext-document-edited__popover"
			popoverProps={ { placement: 'bottom-end' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className={ className }
					size={ size }
					icon={ backup }
					label={ info.label }
					showTooltip
					isPressed={ isOpen }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				/>
			) }
			renderContent={ () => <DocumentEditedDetails info={ info } /> }
		/>
	);
}
