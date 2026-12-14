import { Button, Spinner } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { getDate } from '@wordpress/date';
import { createInterpolateElement, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown, chevronUp } from '@wordpress/icons';
import { Badge } from '@wordpress/ui';

import { useDocumentEditedInfo } from './DocumentEditedInfo';
import RevisionChanges from './RevisionChanges';
import { useRevisionAuthor, useRevisions } from '../hooks/useRevisions';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';

// WordPress saves a revision when a document is created, a moment after it.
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
	badgeIntent,
	badgeLabel,
	children,
	onToggleChanges,
	isCurrent,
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
			]
				.filter( Boolean )
				.join( ' ' ) }
		>
			<Button
				className="cortext-revision-history__button"
				variant="tertiary"
				isPressed={ isSelected }
				aria-current={ isCurrent ? 'true' : undefined }
				onClick={ () => onSelect( id ) }
			>
				<span className="cortext-revision-history__main">
					<time
						className="cortext-revision-history__date"
						dateTime={ date }
						title={ label }
					>
						{ shortRevisionDate( date ) }
					</time>
					{ badgeLabel ? (
						<Badge
							className="cortext-revision-history__badge"
							intent={ badgeIntent }
						>
							{ badgeLabel }
						</Badge>
					) : null }
				</span>
				{ authorName ? (
					<span className="cortext-revision-history__author">
						{ authorName }
					</span>
				) : null }
				{ ! authorName && revision?.author ? (
					<RevisionAuthor authorId={ revision.author } />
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

// When the document was created and by whom, as a note under the versions,
// for documents whose first revision is gone (or never existed). It isn't a
// version anyone can open, so it doesn't look like one.
function CreatedNote( { created } ) {
	const time = (
		<time dateTime={ created.iso } title={ created.full }>
			{ shortRevisionDate( created.iso ) }
		</time>
	);
	return (
		<p className="cortext-revision-history__created">
			{ created.by
				? createInterpolateElement(
						sprintf(
							/* translators: %s: name of who created the document. "<time />" is when, e.g. "2 hours ago". */
							__( 'Created <time /> by %s', 'cortext' ),
							created.by
						),
						{ time }
				  )
				: createInterpolateElement(
						/* translators: "<time />" is when the document was created, e.g. "2 hours ago". */
						__( 'Created <time />', 'cortext' ),
						{ time }
				  ) }
		</p>
	);
}

// Whether a revision is the one WordPress saved when the document was
// created. It then stands for the creation, and a separate note would repeat
// it.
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
	// Creation only gets its own note when no version stands for it, and it
	// isn't the current state itself (a document nobody has edited since).
	const showCreatedNote =
		Boolean( editedInfo?.edited ) && hasLoaded && ! creationRevisionId;
	const isFirstLoad =
		isLoading && ! hasResolved && loadedPostIdRef.current !== postId;

	return (
		<>
			{ isFirstLoad ? (
				<div className="cortext-revision-history__loading">
					<Spinner />
				</div>
			) : null }
			{ error ? (
				<p className="cortext-revision-history__empty" role="alert">
					{ error?.message ??
						__( 'Could not load revisions.', 'cortext' ) }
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
				<RevisionRow
					authorName={ currentAuthor }
					badgeIntent="stable"
					badgeLabel={ __( 'Current', 'cortext' ) }
					isCurrent
					isSelected={ ! currentRevisionId }
					onSelect={ exitRevisions }
					revision={ currentRow }
					revisionKey="id"
				/>
				{ data.length > 0
					? data.map( ( revision, index ) => {
							const id = revisionId( revision, revisionKey );
							const isSelected = id === currentRevisionId;
							return (
								<RevisionRow
									key={ id }
									badgeIntent="informational"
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
										isSelected
											? () =>
													setAreChangesOpen(
														( open ) => ! open
													)
											: undefined
									}
								>
									{ isSelected && areChangesOpen ? (
										<RevisionChanges
											isOldest={
												index === data.length - 1
											}
											postId={ postId }
											postType={ postType }
										/>
									) : null }
								</RevisionRow>
							);
					  } )
					: null }
			</ul>
			{ isEmpty ? (
				<p className="cortext-revision-history__created">
					{ __( 'No earlier versions yet.', 'cortext' ) }
				</p>
			) : null }
			{ showCreatedNote ? (
				<CreatedNote created={ editedInfo.created } />
			) : null }
		</>
	);
}
