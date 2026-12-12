import { Button, Spinner } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { dateI18n, getDate, getSettings, humanTimeDiff } from '@wordpress/date';
import { useSelect } from '@wordpress/data';
import {
	createInterpolateElement,
	useEffect,
	useRef,
} from '@wordpress/element';
import {
	ComplementaryArea,
	store as interfaceStore,
} from '@wordpress/interface';
import { __, sprintf } from '@wordpress/i18n';

import { useDocumentEditedInfo } from './DocumentEditedInfo';
import {
	INSPECTOR_SCOPE,
	DOCUMENT_INSPECTOR,
	REVISION_HISTORY_PANEL,
} from './editorPanelConstants';
import {
	useRevisionAuthor,
	useRevisionControls,
	useRevisions,
} from '../hooks/useRevisions';

export { REVISION_HISTORY_PANEL } from './editorPanelConstants';

const DAY_IN_MILLISECONDS = 86400000;
// WordPress saves a revision when a document is created, a moment after it.
const CREATION_REVISION_MS = 60000;

function revisionId( revision, revisionKey ) {
	return revision?.[ revisionKey ] ?? revision?.id;
}

function formatRevisionTime( dateValue ) {
	if ( ! dateValue ) {
		return '';
	}
	const date = getDate( dateValue );
	const now = getDate( null );
	if ( now.getTime() - date.getTime() > DAY_IN_MILLISECONDS ) {
		return dateI18n( getSettings().formats.datetimeAbbreviated, date );
	}
	return humanTimeDiff( date );
}

function fullRevisionTime( dateValue ) {
	return dateValue
		? dateI18n( getSettings().formats.datetime, getDate( dateValue ) )
		: '';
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
	authorName,
	badgeLabel,
	isCurrent,
	isSelected,
	onSelect,
	revision,
	revisionKey,
} ) {
	const id = revisionId( revision, revisionKey );
	const date = revision?.date ?? revision?.modified;
	const label = fullRevisionTime( date );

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
						{ formatRevisionTime( date ) }
					</time>
					{ badgeLabel ? (
						<span className="cortext-revision-history__badge">
							{ badgeLabel }
						</span>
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
		</li>
	);
}

// When the document was created and by whom, as a note under the versions,
// for documents whose first revision is gone (or never existed). It isn't a
// version anyone can open, so it doesn't look like one.
function CreatedNote( { created } ) {
	const time = (
		<time dateTime={ created.iso } title={ created.full }>
			{ formatRevisionTime( created.iso ) }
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

function RevisionHistoryList( {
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
			{ hasResolved && ! error && data.length === 0 ? (
				<p className="cortext-revision-history__empty">
					{ __( 'No revisions yet.', 'cortext' ) }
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
					badgeLabel={ __( 'Current', 'cortext' ) }
					isCurrent
					isSelected={ ! currentRevisionId }
					onSelect={ exitRevisions }
					revision={ currentRow }
					revisionKey="id"
				/>
				{ data.length > 0
					? data.map( ( revision ) => {
							const id = revisionId( revision, revisionKey );
							return (
								<RevisionRow
									key={ id }
									badgeLabel={
										id === creationRevisionId
											? __( 'Created', 'cortext' )
											: null
									}
									revision={ revision }
									revisionKey={ revisionKey }
									isSelected={ id === currentRevisionId }
									onSelect={ selectRevision }
								/>
							);
					  } )
					: null }
			</ul>
			{ editedInfo &&
			loadedPostIdRef.current === postId &&
			! creationRevisionId ? (
				<CreatedNote created={ editedInfo.created } />
			) : null }
		</>
	);
}

export default function RevisionHistoryPanel( { postId, postType } ) {
	const { isAvailable, currentRevisionId, exitRevisions, selectRevision } =
		useRevisionControls( { postId, postType } );
	const activeArea = useSelect(
		( select ) =>
			select( interfaceStore ).getActiveComplementaryArea(
				INSPECTOR_SCOPE
			),
		[]
	);

	useEffect( () => {
		if (
			isAvailable &&
			currentRevisionId &&
			activeArea !== REVISION_HISTORY_PANEL &&
			activeArea !== DOCUMENT_INSPECTOR
		) {
			exitRevisions();
		}
	}, [ activeArea, currentRevisionId, exitRevisions, isAvailable ] );

	if ( ! isAvailable ) {
		return null;
	}

	// The area renders its children only while it is open, so the history is
	// requested when the panel opens, not with every document.
	return (
		<ComplementaryArea
			scope={ INSPECTOR_SCOPE }
			identifier={ REVISION_HISTORY_PANEL }
			title={ __( 'History', 'cortext' ) }
			closeLabel={ __( 'Close history', 'cortext' ) }
			isPinnable={ false }
			className="editor-sidebar__panel cortext-revision-history"
			headerClassName="cortext-revision-history__header"
			header={
				<div className="cortext-revision-history__header-row">
					<strong>{ __( 'History', 'cortext' ) }</strong>
				</div>
			}
		>
			<RevisionHistoryList
				currentRevisionId={ currentRevisionId }
				exitRevisions={ exitRevisions }
				postId={ postId }
				postType={ postType }
				selectRevision={ selectRevision }
			/>
		</ComplementaryArea>
	);
}
