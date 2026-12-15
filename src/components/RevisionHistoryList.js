import { Button, Spinner } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { getDate } from '@wordpress/date';
import { useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown, chevronUp } from '@wordpress/icons';

import { useDocumentEditedInfo } from './DocumentEditedInfo';
import Chip from './fields/Chip';
import RevisionChanges from './RevisionChanges';
import { useRevisionAuthor, useRevisions } from '../hooks/useRevisions';
import {
	fullRevisionDate,
	revisionDay,
	revisionTime,
} from '../utils/revisionDate';

// A revision saved this soon after the document was created stands for its
// creation.
const CREATION_REVISION_MS = 60000;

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

function RevisionRow( {
	areChangesOpen,
	authorName,
	badgeColor,
	badgeLabel,
	children,
	onToggleChanges,
	isSelected,
	onSelect,
	revision,
	revisionKey,
} ) {
	const id = revisionId( revision, revisionKey );
	const date = revision?.date ?? revision?.modified;
	const label = fullRevisionDate( date );

	return (
		<li
			className={ [
				'cortext-revision-history__item',
				isSelected ? 'is-selected' : '',
				onToggleChanges ? 'has-toggle' : '',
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
					{ authorName || revision?.author ? (
						<span
							className="cortext-revision-history__separator"
							aria-hidden="true"
						>
							·
						</span>
					) : null }
					{ authorName ? (
						<span className="cortext-revision-history__author">
							{ authorName }
						</span>
					) : null }
					{ ! authorName && revision?.author ? (
						<RevisionAuthor authorId={ revision.author } />
					) : null }
					{ badgeLabel ? (
						<span className="cortext-revision-history__badge">
							<Chip label={ badgeLabel } color={ badgeColor } />
						</span>
					) : null }
				</span>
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

// Whether a revision was saved as the document was created, so it gets the
// Created chip. When and by whom a document was created is in its details.
function isCreationRevision( revision, created ) {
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

// Versions under the day they were saved, newest first, so each row only
// needs its time.
function groupByDay( rows ) {
	const groups = [];
	rows.forEach( ( row ) => {
		const { key, label } = revisionDay( row.date );
		const last = groups[ groups.length - 1 ];
		if ( last && last.key === key ) {
			last.rows.push( row );
			return;
		}
		groups.push( { key, label, rows: [ row ] } );
	} );
	return groups;
}

export function RevisionHistoryList( {
	currentRevisionId,
	exitRevisions,
	postId,
	postType,
	selectRevision,
} ) {
	const { record: currentRecord } = useEntityRecord(
		'postType',
		postType,
		postId
	);
	const { data, isLoading, hasResolved, error, revisionKey } = useRevisions(
		postType,
		postId
	);

	const editedInfo = useDocumentEditedInfo( postId );
	// Whether the open version lists what it changed. It stays as set while
	// moving between versions.
	const [ areChangesOpen, setAreChangesOpen ] = useState( true );

	const currentRow = {
		id: `current-${ postId }`,
		modified: currentRecord?.modified,
	};
	const currentAuthor =
		editedInfo?.edited?.by || editedInfo?.created?.by || null;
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
	const hasLoaded = loadedPostIdRef.current === postId;
	const isEmpty = hasLoaded && ! error && data.length === 0;
	const isFirstLoad =
		isLoading && ! hasResolved && loadedPostIdRef.current !== postId;

	const rows = [
		{
			date: currentRow.modified,
			element: (
				<RevisionRow
					key={ currentRow.id }
					authorName={ currentAuthor }
					badgeColor="green"
					badgeLabel={ __( 'Current', 'cortext' ) }
					isSelected={ ! currentRevisionId }
					onSelect={ exitRevisions }
					revision={ currentRow }
					revisionKey="id"
				/>
			),
		},
		...data.map( ( revision, index ) => {
			const id = revisionId( revision, revisionKey );
			const isSelected = id === currentRevisionId;
			// The Created chip already says what the first version is; there's
			// nothing before it to list changes against.
			const hasChanges = isSelected && id !== creationRevisionId;
			return {
				date: revision?.date ?? revision?.modified,
				element: (
					<RevisionRow
						key={ id }
						badgeColor="blue"
						badgeLabel={
							id === creationRevisionId
								? __( 'Created', 'cortext' )
								: null
						}
						revision={ revision }
						revisionKey={ revisionKey }
						isSelected={ isSelected }
						onSelect={ selectRevision }
						areChangesOpen={ areChangesOpen }
						onToggleChanges={
							hasChanges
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
		} ),
	];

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
					{ __( 'No earlier versions yet.', 'cortext' ) }
				</p>
			) : null }
		</>
	);
}
