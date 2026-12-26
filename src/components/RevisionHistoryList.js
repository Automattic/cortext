import { Button, Spinner } from '@wordpress/components';
import { usePrevious } from '@wordpress/compose';
import { useSelect } from '@wordpress/data';
import { getDate } from '@wordpress/date';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown, chevronUp } from '@wordpress/icons';

import { useDocumentEditedInfo } from './DocumentEditedInfo';
import Chip from './fields/Chip';
import RevisionChanges from './RevisionChanges';
import {
	useRevisionAuthor,
	useRevisions,
	useSettledRevisions,
} from '../hooks/useRevisions';
import {
	fullRevisionDate,
	revisionDay,
	revisionTime,
	shortRevisionDate,
} from '../utils/revisionDate';

// A revision saved this soon after the document was created stands for its
// creation.
const CREATION_REVISION_MS = 60000;

// Less than the height of a row, so taps on two of them are two picks.
const DOUBLE_TAP_PX = 24;
const DOUBLE_TAP_MS = 400;

function revisionId( revision, revisionKey ) {
	return revision?.[ revisionKey ] ?? revision?.id;
}

function RevisionAuthor( { authorId } ) {
	const { user } = useRevisionAuthor( authorId );
	return (
		<span className="cortext-revision-history__author">
			{ user?.name || __( 'Unknown author', 'cortext' ) }
		</span>
	);
}

// When a version was last saved. Saves within 10 minutes of each other share
// one version, and its `date` stays when the first of them was.
function savedAt( revision ) {
	return revision?.modified ?? revision?.date;
}

function RevisionRow( {
	areChangesOpen,
	badges,
	children,
	onToggleChanges,
	isSelected,
	note,
	onSelect,
	revision,
	revisionKey,
} ) {
	const id = revisionId( revision, revisionKey );
	const date = savedAt( revision );
	const label = fullRevisionDate( date );

	return (
		<li
			className={ [
				'cortext-revision-history__item',
				isSelected ? 'is-selected' : '',
			]
				.filter( Boolean )
				.join( ' ' ) }
		>
			<Button
				className="cortext-revision-history__button"
				// The open version is the list's current item, marked like the
				// current document in the sidebar, not as a pressed toggle.
				aria-current={ isSelected ? 'true' : undefined }
				onClick={ () => onSelect( id ) }
			>
				<span className="cortext-revision-history__main">
					<time
						className="cortext-revision-history__date"
						dateTime={ date }
						title={ label }
					>
						{ revisionTime( date ) }
					</time>
					{ revision?.author ? (
						<>
							<span
								className="cortext-revision-history__separator"
								aria-hidden="true"
							>
								·
							</span>
							<RevisionAuthor authorId={ revision.author } />
						</>
					) : null }
					{ badges.length ? (
						<span className="cortext-revision-history__badge">
							{ badges.map( ( badge ) => (
								<Chip
									key={ badge.label }
									label={ badge.label }
									color={ badge.color }
								/>
							) ) }
						</span>
					) : null }
				</span>
				{ note ? (
					<span className="cortext-revision-history__note">
						{ note }
					</span>
				) : null }
			</Button>
			{ onToggleChanges ? (
				<Button
					className="cortext-revision-history__toggle"
					icon={ areChangesOpen ? chevronUp : chevronDown }
					label={
						areChangesOpen
							? __( 'Hide what this version changed', 'cortext' )
							: __( 'Show what this version changed', 'cortext' )
					}
					aria-expanded={ areChangesOpen }
					size="small"
					onClick={ onToggleChanges }
				/>
			) : null }
			{ children }
		</li>
	);
}

// Scrolls the list, and nothing around it, the least it takes to show the open
// version: it may be off the screen, folded.
function scrollToOpenVersion( list ) {
	const scroller = list?.closest( '.interface-complementary-area' );
	const item = list?.querySelector( '[aria-current]' )?.closest( 'li' );
	if ( ! scroller || ! item ) {
		return;
	}
	const room = scroller.getBoundingClientRect();
	const { top, bottom } = item.getBoundingClientRect();
	const handle = scroller.querySelector(
		'.cortext-revision-history__handle'
	);
	const above = top - room.top - ( handle?.offsetHeight ?? 0 );
	if ( above < 0 ) {
		scroller.scrollTop += Math.floor( above );
	} else if ( bottom > room.bottom ) {
		scroller.scrollTop += Math.ceil(
			Math.min( above, bottom - room.bottom )
		);
	}
}

// Whether a revision was saved as the document was created, so it gets the
// Created chip. When and by whom a document was created is in its details.
export function isCreationRevision( revision, created ) {
	if ( ! revision?.date || ! created?.iso ) {
		return false;
	}
	return (
		Math.abs(
			getDate( revision.date ).getTime() -
				getDate( created.iso ).getTime()
		) < CREATION_REVISION_MS
	);
}

// What a restore left on a version: where it came from, or that it holds what
// the restore replaced. A restored version that has since been pruned is
// named without its date.
function restoreNote( revision, revisions, revisionKey ) {
	const fromId = revision?.cortext_restored_from;
	if ( fromId ) {
		const from = revisions.find(
			( candidate ) => revisionId( candidate, revisionKey ) === fromId
		);
		const date = savedAt( from );
		return date
			? sprintf(
					/* translators: %s: when the restored version was saved, e.g. "Dec 13, 2:11 PM". */
					__( 'Restored from %s', 'cortext' ),
					shortRevisionDate( date )
			  )
			: __( 'Restored from an earlier version', 'cortext' );
	}
	return revision?.cortext_before_restore
		? __( 'Before the restore', 'cortext' )
		: null;
}

/**
 * Tells a double tap on a version from two picks. It goes by where the taps
 * land: the first one picks at once, and rows may move under the second as
 * what the version before changed closes. The keyboard only picks.
 *
 * @param {Function} onDoubleTap Called at the second tap, which picks nothing.
 * @return {Function} Handler for clicks on the list, on their way down.
 */
function useDoubleTap( onDoubleTap ) {
	const firstRef = useRef( null );
	return ( event ) => {
		const { clientX, clientY, detail, target, timeStamp } = event;
		const first = firstRef.current;
		firstRef.current = null;
		if ( detail === 0 ) {
			return;
		}
		if (
			first &&
			timeStamp - first.timeStamp < DOUBLE_TAP_MS &&
			Math.hypot( clientX - first.clientX, clientY - first.clientY ) <
				DOUBLE_TAP_PX
		) {
			event.preventDefault();
			event.stopPropagation();
			onDoubleTap();
		} else if ( target.closest( '.cortext-revision-history__button' ) ) {
			firstRef.current = { clientX, clientY, timeStamp };
		}
	};
}

// Versions under the day they were saved, newest first, so each row only
// needs its time.
function groupByDay( rows ) {
	const groups = [];
	rows.forEach( ( row ) => {
		const { key, label } = revisionDay( savedAt( row.revision ) );
		const last = groups[ groups.length - 1 ];
		if ( last && last.key === key ) {
			last.rows.push( row );
			return;
		}
		groups.push( { key, label, rows: [ row ] } );
	} );
	return groups;
}

/**
 * A document's versions, by day.
 *
 * @param {Object}    props
 * @param {?number}   props.currentRevisionId The open version.
 * @param {boolean}   props.isFolded          Whether the list is out of sight.
 * @param {?Function} props.onDoubleTap       Called when a version is tapped twice.
 * @param {Function}  props.onNoVersion       Called when it's folded with no
 *                                            version to show.
 * @param {boolean}   props.opensLatest       Whether the current version opens
 *                                            with the list.
 * @param {number}    props.postId            Document ID.
 * @param {string}    props.postType          Document post type.
 * @param {Function}  props.selectRevision    Opens a version.
 */
export function RevisionHistoryList( {
	currentRevisionId,
	isFolded = false,
	onDoubleTap,
	onNoVersion,
	opensLatest = false,
	postId,
	postType,
	selectRevision,
} ) {
	const { data, isLoading, hasResolved, error, revisionKey } = useRevisions(
		postType,
		postId
	);
	// Until the latest version matches the document, the list waits, so no
	// one opens a version that is about to be replaced.
	const hasSettled = useSettledRevisions( postType, postId );

	const editedInfo = useDocumentEditedInfo( postId );
	// Whether the open version lists what it changed. It stays as set while
	// moving between versions.
	const [ areChangesOpen, setAreChangesOpen ] = useState( true );

	const oldestRevision = data[ data.length - 1 ];
	const creationRevisionId = isCreationRevision(
		oldestRevision,
		editedInfo?.created
	)
		? revisionId( oldestRevision, revisionKey )
		: null;
	// Only the first load shows a spinner. Each save reloads the list, and
	// what's shown stays put until the new list is in, so the panel doesn't
	// jump while someone types.
	const loadedPostIdRef = useRef( null );
	if ( hasResolved ) {
		loadedPostIdRef.current = postId;
	}
	const hasLoaded = loadedPostIdRef.current === postId && hasSettled;
	const isEmpty = hasLoaded && ! error && data.length === 0;
	const isFirstLoad =
		! hasSettled ||
		( isLoading && ! hasResolved && loadedPostIdRef.current !== postId );

	// A phone opens the current version with the list, and follows it if a save
	// in progress makes a newer one, until the reader picks another or leaves.
	// The save may also replace the version picked.
	const latestId = hasSettled ? revisionId( data[ 0 ], revisionKey ) : null;
	const openedIdRef = useRef( null );
	const isDirty = useSelect(
		( select ) => select( editorStore ).isEditedPostDirty(),
		[]
	);
	const isGone =
		currentRevisionId &&
		! data.some(
			( revision ) =>
				revisionId( revision, revisionKey ) === currentRevisionId
		);
	useEffect( () => {
		// The reader picked one first, so leaving it opens no other.
		if ( currentRevisionId && openedIdRef.current === null ) {
			openedIdRef.current = false;
		}
		if (
			opensLatest &&
			latestId &&
			! isDirty &&
			latestId !== currentRevisionId &&
			( isGone || ( currentRevisionId ?? null ) === openedIdRef.current )
		) {
			openedIdRef.current = latestId;
			selectRevision( latestId );
		}
	}, [
		currentRevisionId,
		isDirty,
		isGone,
		latestId,
		opensLatest,
		selectRevision,
	] );
	// Folded before the current version opened, it waits for it, if there is one.
	const hasNoVersion =
		! currentRevisionId && ( error || ( hasLoaded && ! latestId ) );
	useEffect( () => {
		if ( isFolded && hasNoVersion ) {
			onNoVersion();
		}
	}, [ hasNoVersion, isFolded, onNoVersion ] );
	const onListClick = useDoubleTap( onDoubleTap );
	const listRef = useRef();
	useEffect( () => {
		if ( opensLatest && hasLoaded && currentRevisionId ) {
			scrollToOpenVersion( listRef.current );
		}
	}, [ currentRevisionId, hasLoaded, isFolded, opensLatest ] );
	// Unfolded, it gives focus to the version the reader comes back from.
	const wasFolded = usePrevious( isFolded );
	useEffect( () => {
		if ( wasFolded && ! isFolded ) {
			listRef.current
				?.querySelector( '[aria-current]' )
				?.focus( { preventScroll: true } );
		}
	}, [ isFolded, wasFolded ] );

	// The latest version matches the document, so it is the current one.
	const rows = ( hasSettled ? data : [] ).map( ( revision, index ) => {
		const id = revisionId( revision, revisionKey );
		const isSelected = id === currentRevisionId;
		// The Created chip already says what the first version is; there's
		// nothing before it to list changes against.
		const hasChanges = isSelected && id !== creationRevisionId;
		const badges = [];
		if ( index === 0 ) {
			badges.push( {
				label: __( 'Current', 'cortext' ),
				color: 'green',
			} );
		}
		if ( id === creationRevisionId ) {
			badges.push( { label: __( 'Created', 'cortext' ), color: 'blue' } );
		}
		return {
			revision,
			element: (
				<RevisionRow
					key={ id }
					badges={ badges }
					note={ restoreNote( revision, data, revisionKey ) }
					revision={ revision }
					revisionKey={ revisionKey }
					isSelected={ isSelected }
					onSelect={ selectRevision }
					areChangesOpen={ areChangesOpen }
					onToggleChanges={
						hasChanges && ! opensLatest
							? () => setAreChangesOpen( ( open ) => ! open )
							: undefined
					}
				>
					{ hasChanges && areChangesOpen ? (
						<RevisionChanges
							isOldest={ index === data.length - 1 }
							postId={ postId }
							postType={ postType }
						/>
					) : null }
				</RevisionRow>
			),
		};
	} );

	return (
		<>
			{ isFirstLoad ? (
				<div className="cortext-revision-history__loading">
					<Spinner />
				</div>
			) : null }
			{ error ? (
				<p className="cortext-revision-history__error" role="alert">
					{ error?.message ??
						__( "Couldn't load the versions.", 'cortext' ) }
				</p>
			) : null }
			<ul
				ref={ listRef }
				onClickCapture={ onDoubleTap ? onListClick : undefined }
				className="cortext-revision-history__list"
				aria-label={ sprintf(
					/* translators: %d: document id. */
					__( 'Versions for document %d', 'cortext' ),
					postId
				) }
			>
				{ groupByDay( rows ).map( ( group ) => (
					<li
						key={ group.key || 'undated' }
						className="cortext-revision-history__day"
					>
						{ group.label ? (
							<h3 className="cortext-revision-history__day-label">
								{ group.label }
							</h3>
						) : null }
						<ul className="cortext-revision-history__day-list">
							{ group.rows.map( ( row ) => row.element ) }
						</ul>
					</li>
				) ) }
			</ul>
			{ isEmpty ? (
				<p className="cortext-revision-history__no-versions">
					{ __( 'No versions saved yet.', 'cortext' ) }
				</p>
			) : null }
		</>
	);
}
