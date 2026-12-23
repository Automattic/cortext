import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	Dropdown,
	Spinner,
	VisuallyHidden,
} from '@wordpress/components';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	Icon,
	box as archiveIcon,
	chevronDown,
	closeSmall,
	plus,
} from '@wordpress/icons';

import { isComposingEvent } from '../../utils/keyboard';
import ValueDescription, {
	useValueDescriptionId,
} from '../fields/ValueDescription';
import useCollectionRows from '../../hooks/useCollectionRows';
import useCollectionRowsByIds from '../../hooks/useCollectionRowsByIds';
import useDebouncedValue from '../../hooks/useDebouncedValue';
import { useRecents } from '../../hooks/useRecents';
import { collectionColorStyle } from '../../documents/collectionColor';
import { useCreateRowDocument } from '../../documents/actions';
import RelationIcon from './RelationIcon';
import {
	archivedRelationLabel,
	isArchivedRelationRef,
	relationIds,
	relationTitle,
} from './relationUtils';

const RELATION_PICKER_PER_PAGE = 25;
const SCROLL_LOAD_MORE_THRESHOLD_PX = 80;
const SEARCH_DEBOUNCE_MS = 150;

function hasResolvedTitle( entry ) {
	return Boolean( entry?.title?.raw || entry?.title?.rendered );
}

function refClassName( baseClassName, ref ) {
	return isArchivedRelationRef( ref )
		? `${ baseClassName } ${ baseClassName }--archived`
		: baseClassName;
}

function archivedTooltip( ref ) {
	return isArchivedRelationRef( ref )
		? __( 'Archived', 'cortext' )
		: undefined;
}

// A related document's title. Screen readers also hear when it's archived,
// which the chip only shows with its icon and colors.
function RefTitle( { refRecord, className } ) {
	if ( ! isArchivedRelationRef( refRecord ) ) {
		return (
			<span className={ className }>{ relationTitle( refRecord ) }</span>
		);
	}
	return (
		<>
			<span className={ className } aria-hidden="true">
				{ relationTitle( refRecord ) }
			</span>
			<VisuallyHidden as="span">
				{ archivedRelationLabel( relationTitle( refRecord ) ) }
			</VisuallyHidden>
		</>
	);
}

// The icon on a related document's chip; an archived one shows that instead.
function RefIcon( { refRecord } ) {
	return isArchivedRelationRef( refRecord ) ? (
		<Icon className="cortext-relation-ref__icon" icon={ archiveIcon } />
	) : (
		<RelationIcon refRecord={ refRecord } />
	);
}

/**
 * The documents a relation points to, as the chips a property shows them
 * in.
 *
 * @param {Object}   props
 * @param {Object[]} props.refs Related documents.
 */
export function RelationChips( { refs } ) {
	return (
		<span className="cortext-relation-edit__toggle-refs">
			{ refs.map( ( ref ) => (
				<span
					key={ ref.id }
					className={ refClassName(
						'cortext-relation-edit__toggle-ref',
						ref
					) }
					style={ collectionColorStyle( ref.collectionColor ) }
					title={ archivedTooltip( ref ) }
				>
					<RefIcon refRecord={ ref } />
					<RefTitle
						refRecord={ ref }
						className="cortext-relation-ref__title"
					/>
				</span>
			) ) }
		</span>
	);
}

function mergeRowsById( previous, incoming ) {
	const merged = new Map();
	previous.forEach( ( row ) => merged.set( row.id, row ) );
	incoming.forEach( ( row ) => merged.set( row.id, row ) );
	return Array.from( merged.values() );
}

export default function RelationEditor( {
	value,
	relation,
	onSave,
	onCancel,
	label,
	defaultOpen = true,
} ) {
	const [ search, setSearch ] = useState( '' );
	const debouncedSearch = useDebouncedValue( search, SEARCH_DEBOUNCE_MS );
	const [ page, setPage ] = useState( 1 );
	const [ accumulatedRows, setAccumulatedRows ] = useState( [] );
	const [ isCreating, setIsCreating ] = useState( false );
	const [ createError, setCreateError ] = useState( '' );
	const searchRef = useRef( null );
	const valueId = useValueDescriptionId();
	const createRowDocument = useCreateRowDocument();
	const { touchRecent } = useRecents();
	const savedIds = useMemo( () => relationIds( value ), [ value ] );
	// Picks made while saves are in flight. `value` only changes when a save
	// returns, so a second pick computed from it would drop the first.
	const [ pickedIds, setPickedIds ] = useState( null );
	const pickedIdsRef = useRef( null );
	const pendingSavesRef = useRef( 0 );
	const selectedIds = pickedIds ?? savedIds;
	const currentRefs = useMemo(
		() => ( Array.isArray( value ) ? value : [ value ] ),
		[ value ]
	);
	const targetCollectionId = Number( relation?.targetCollectionId );
	const isMultiple = relation?.multiple !== false;

	const pickerView = useMemo(
		() => ( {
			type: 'table',
			fields: [],
			sort: null,
			filters: [],
			perPage: RELATION_PICKER_PER_PAGE,
			page,
			search: debouncedSearch,
			layout: {},
		} ),
		[ page, debouncedSearch ]
	);

	const {
		data,
		isLoading,
		paginationInfo,
		refresh: refreshTargetRows,
	} = useCollectionRows( targetCollectionId || null, pickerView, [] );

	// Start over at page 1 when the search or target changes. Keep the old
	// rows visible under the spinner until the new query lands, so the picker
	// does not flash empty while typing.
	useEffect( () => {
		setPage( 1 );
	}, [ debouncedSearch, targetCollectionId ] );

	useEffect( () => {
		// While loading, useCollectionRows still returns the previous query's
		// data. Do not let that stale page replace the accumulated list.
		if ( isLoading ) {
			return;
		}
		if ( page === 1 ) {
			setAccumulatedRows( data );
			return;
		}
		setAccumulatedRows( ( previous ) => mergeRowsById( previous, data ) );
	}, [ data, page, isLoading ] );

	// Some saved relation refs are just IDs. Fetch labels for those only;
	// `/cortext/v1/rows` responses usually already include titles.
	const unresolvedIds = useMemo(
		() =>
			savedIds.filter( ( id ) => {
				const ref = currentRefs.find(
					( entry ) => Number( entry?.id ) === id
				);
				return ! hasResolvedTitle( ref );
			} ),
		[ savedIds, currentRefs ]
	);
	const { rows: byIdRows } = useCollectionRowsByIds(
		targetCollectionId || null,
		unresolvedIds
	);

	const selectedRefs = useMemo( () => {
		return selectedIds.map( ( id ) => {
			const fromValue = currentRefs.find(
				( entry ) => Number( entry?.id ) === id
			);
			if ( hasResolvedTitle( fromValue ) ) {
				return fromValue;
			}
			const fromById = byIdRows.find( ( row ) => row.id === id );
			if ( fromById ) {
				return fromById;
			}
			const fromData = accumulatedRows.find( ( row ) => row.id === id );
			if ( fromData ) {
				return fromData;
			}
			return fromValue || { id };
		} );
	}, [ selectedIds, currentRefs, byIdRows, accumulatedRows ] );

	const unselectedRows = accumulatedRows.filter(
		( row ) => ! selectedIds.includes( row.id )
	);
	const createTitle = search.trim();
	const debouncedCreateTitle = debouncedSearch.trim();
	const isSearchSettled = createTitle === debouncedCreateTitle;
	const hasExactMatch =
		isSearchSettled &&
		createTitle.length > 0 &&
		accumulatedRows.some(
			( row ) =>
				relationTitle( row ).trim().toLowerCase() ===
				createTitle.toLowerCase()
		);
	const canCreate =
		targetCollectionId > 0 &&
		createTitle.length > 0 &&
		isSearchSettled &&
		! isLoading &&
		! hasExactMatch;

	const totalPages = paginationInfo?.totalPages ?? 1;
	const canLoadMore = page < totalPages;

	const handleScroll = useCallback(
		( event ) => {
			if ( isLoading || ! canLoadMore ) {
				return;
			}
			const node = event.currentTarget;
			if (
				node.scrollTop + node.clientHeight >=
				node.scrollHeight - SCROLL_LOAD_MORE_THRESHOLD_PX
			) {
				setPage( ( previous ) => previous + 1 );
			}
		},
		[ isLoading, canLoadMore ]
	);

	// The picks the next save builds on: the local ones while saves are in
	// flight, the saved ones otherwise.
	const currentIds = () => pickedIdsRef.current ?? savedIds;

	// Resolves to whether the save went through. Once every save settles,
	// the editor shows `value` again, which also undoes a failed pick.
	const commit = async ( nextIds ) => {
		pickedIdsRef.current = nextIds;
		setPickedIds( nextIds );
		pendingSavesRef.current += 1;
		let didSave;
		try {
			didSave = ( await onSave( nextIds ) ) !== false;
		} catch {
			didSave = false;
		}
		pendingSavesRef.current -= 1;
		if ( pendingSavesRef.current === 0 ) {
			pickedIdsRef.current = null;
			setPickedIds( null );
		}
		return didSave;
	};

	const toggle = async ( rowId ) => {
		const ids = currentIds();
		if ( isMultiple ) {
			const next = ids.includes( rowId )
				? ids.filter( ( id ) => id !== rowId )
				: [ ...ids, rowId ];
			await commit( next );
			return false;
		}
		return commit( ids.includes( rowId ) ? [] : [ rowId ] );
	};
	const remove = async ( rowId ) => {
		const targetId = Number( rowId );
		await commit( currentIds().filter( ( id ) => id !== targetId ) );
	};
	const keepSearchFocused = ( event ) => {
		event.preventDefault();
	};
	const createRelatedRow = async ( onClose ) => {
		if ( ! canCreate || isCreating ) {
			return;
		}
		setIsCreating( true );
		setCreateError( '' );
		try {
			const created = await createRowDocument( {
				title: createTitle,
				collectionId: targetCollectionId,
			} );
			const createdId = Number( created?.id );
			if ( ! createdId ) {
				throw new Error(
					__( "Couldn't create the related document.", 'cortext' )
				);
			}
			touchRecent( {
				id: createdId,
				collectionId: targetCollectionId,
			} );
			const nextIds = isMultiple
				? [
						...currentIds().filter( ( id ) => id !== createdId ),
						createdId,
				  ]
				: [ createdId ];
			const didSave = await commit( nextIds );
			refreshTargetRows?.();
			setSearch( '' );
			if ( didSave && ! isMultiple ) {
				onClose();
			}
		} catch ( error ) {
			setCreateError(
				error?.message ||
					__( "Couldn't create the related document.", 'cortext' )
			);
		} finally {
			setIsCreating( false );
		}
	};
	useEffect( () => {
		searchRef.current?.focus();
	}, [] );

	return (
		<Dropdown
			defaultOpen={ defaultOpen }
			onToggle={ ( willOpen ) => ! willOpen && onCancel?.() }
			popoverProps={ {
				placement: 'bottom-start',
				className: 'cortext-relation-edit-popover',
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					variant="tertiary"
					className="cortext-relation-edit__toggle"
					onClick={ onToggle }
					aria-expanded={ isOpen }
					aria-label={ label }
					aria-describedby={ valueId }
				>
					<ValueDescription id={ valueId }>
						{ selectedRefs.length ? (
							<RelationChips refs={ selectedRefs } />
						) : (
							<span className="cortext-relation-edit__toggle-placeholder">
								{ __( 'Select…', 'cortext' ) }
							</span>
						) }
					</ValueDescription>
					<Icon
						icon={ chevronDown }
						size={ 16 }
						className="cortext-relation-edit__toggle-chevron"
					/>
				</Button>
			) }
			renderContent={ ( { onClose } ) => (
				<div
					className="cortext-relation-edit"
					onScroll={ handleScroll }
				>
					<div className="cortext-relation-edit__searchbar">
						<input
							ref={ searchRef }
							className="cortext-relation-edit__search"
							type="search"
							value={ search }
							onChange={ ( event ) =>
								setSearch( event.target.value )
							}
							onKeyDown={ async ( event ) => {
								// Enter takes the first match, or creates
								// what was typed when nothing matches.
								if (
									event.key !== 'Enter' ||
									isComposingEvent( event ) ||
									! search.trim()
								) {
									return;
								}
								event.preventDefault();
								// Results for an earlier search would pick
								// the wrong document.
								if ( ! isSearchSettled || isLoading ) {
									return;
								}
								if ( unselectedRows.length > 0 ) {
									// A second Enter shouldn't link the next
									// match too.
									setSearch( '' );
									if (
										await toggle( unselectedRows[ 0 ].id )
									) {
										onClose();
									}
								} else if ( canCreate ) {
									createRelatedRow( onClose );
								}
							} }
							placeholder={ __( 'Search or create…', 'cortext' ) }
							aria-label={ __( 'Search', 'cortext' ) }
						/>
					</div>
					{ selectedIds.length > 0 ? (
						<div className="cortext-relation-edit__section">
							<div className="cortext-relation-edit__section-label">
								{ __( 'Selected', 'cortext' ) }
							</div>
							<div className="cortext-relation-edit__selected-list">
								{ selectedRefs.map( ( ref ) => (
									<span
										key={ ref.id }
										className={ refClassName(
											'cortext-relation-edit__selected-pill',
											ref
										) }
										style={ collectionColorStyle(
											ref.collectionColor
										) }
										title={ archivedTooltip( ref ) }
									>
										<RefIcon refRecord={ ref } />
										<RefTitle
											refRecord={ ref }
											className="cortext-relation-edit__selected-title"
										/>
										<Button
											className="cortext-relation-edit__remove"
											icon={ closeSmall }
											label={ __(
												'Remove relation',
												'cortext'
											) }
											onMouseDown={ keepSearchFocused }
											onClick={ () => remove( ref.id ) }
										/>
									</span>
								) ) }
							</div>
						</div>
					) : null }
					<div className="cortext-relation-edit__section cortext-relation-edit__section--more">
						<div className="cortext-relation-edit__section-label">
							{ __( 'Available', 'cortext' ) }
						</div>
						{ isLoading && accumulatedRows.length === 0 ? (
							<div className="cortext-relation-edit__loading">
								<Spinner />
							</div>
						) : null }
						{ ! isLoading && unselectedRows.length === 0 ? (
							<div className="cortext-relation-edit__empty">
								{ createTitle
									? __( 'No documents match.', 'cortext' )
									: __( 'Nothing available', 'cortext' ) }
							</div>
						) : null }
						{ unselectedRows.map( ( row ) => (
							<button
								key={ row.id }
								type="button"
								className="cortext-relation-edit__row"
								onMouseDown={ keepSearchFocused }
								onClick={ async () => {
									const shouldClose = await toggle( row.id );
									if ( shouldClose ) {
										onClose();
									}
								} }
							>
								<span className="cortext-relation-edit__row-title">
									{ relationTitle( row ) }
								</span>
							</button>
						) ) }
						{ isLoading && accumulatedRows.length > 0 ? (
							<div className="cortext-relation-edit__loading cortext-relation-edit__loading--more">
								<Spinner />
							</div>
						) : null }
						{ canCreate ? (
							<button
								type="button"
								className="cortext-relation-edit__row cortext-relation-edit__row--create"
								onMouseDown={ keepSearchFocused }
								onClick={ () => createRelatedRow( onClose ) }
								disabled={ isCreating }
							>
								<Icon
									icon={ plus }
									className="cortext-relation-edit__row-icon"
								/>
								<span className="cortext-relation-edit__row-title">
									{ sprintf(
										/* translators: %s: title of the document to create */
										__( 'Create “%s”', 'cortext' ),
										createTitle
									) }
								</span>
							</button>
						) : null }
						{ createError ? (
							<div className="cortext-relation-edit__error">
								{ createError }
							</div>
						) : null }
					</div>
				</div>
			) }
		/>
	);
}
