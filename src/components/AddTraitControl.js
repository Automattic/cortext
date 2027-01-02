import { __, sprintf } from '@wordpress/i18n';
import { Button, Popover, SearchControl, Spinner } from '@wordpress/components';
import { useEntityRecords } from '@wordpress/core-data';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { plus } from '@wordpress/icons';

import DocumentIcon from './DocumentIcon';
import { COLLECTION_ICON } from '../documents';
import { DOCUMENT_POST_TYPE, traitPickerQuery } from '../collections';
import { traitLabel } from '../documents/traits';
import { titleText } from '../documents/title';

import './AddTraitControl.scss';

function mergeCollectionsById( previous, incoming ) {
	const merged = new Map();
	previous.forEach( ( collection ) =>
		merged.set( collection.id, collection )
	);
	incoming.forEach( ( collection ) =>
		merged.set( collection.id, collection )
	);
	return Array.from( merged.values() );
}

function sameCollectionSuggestions( previous, next ) {
	return (
		previous.length === next.length &&
		previous.every(
			( collection, index ) =>
				collection.id === next[ index ]?.id &&
				suggestionLabel( collection ) ===
					suggestionLabel( next[ index ] ) &&
				collection?.meta?.cortext_document_icon ===
					next[ index ]?.meta?.cortext_document_icon
		)
	);
}

function collectionTitle( record ) {
	return titleText( record?.title ).trim() || __( '(untitled)', 'cortext' );
}

// A suggestion names the trait the way its header will on the row.
function suggestionLabel( record ) {
	return traitLabel(
		record?.meta?.cortext_singular_name,
		collectionTitle( record )
	);
}

// The "Add trait" button after a document's property groups, also used by the
// Traits panel and Kind of. It opens a search over the traits not in
// `currentIds` and hands the pick to `onAdd`; the caller owns the write. When
// `onAdd` returns a promise, the search stays open with a spinner on the pick
// until it settles, so it closes as the trait shows up. A line at the top says
// what a trait does, and `help` swaps it for the caller's. `renderToggle` swaps the default
// button for another one, which must forward `ref` so the search can anchor
// to it.
export default function AddTraitControl( {
	currentIds,
	error = null,
	help,
	isSaving = false,
	onAdd,
	renderToggle,
} ) {
	const [ isOpen, setIsOpen ] = useState( false );
	const [ search, setSearch ] = useState( '' );
	const [ page, setPage ] = useState( 1 );
	const [ loadedCollections, setLoadedCollections ] = useState( [] );
	const [ addingId, setAddingId ] = useState( null );
	const buttonRef = useRef( null );

	const trimmedSearch = search.trim();
	const collectionQuery = useMemo(
		() => traitPickerQuery( page, trimmedSearch ),
		[ page, trimmedSearch ]
	);
	const {
		records: collectionPage,
		isResolving,
		hasResolved,
		totalPages = 1,
	} = useEntityRecords( 'postType', DOCUMENT_POST_TYPE, collectionQuery, {
		// The control sits on every document that can take a trait, so it
		// only asks for collections while its search is open.
		enabled: isOpen,
	} );

	useEffect( () => {
		if ( isResolving || ! Array.isArray( collectionPage ) ) {
			return;
		}
		setLoadedCollections( ( current ) => {
			const next =
				page === 1
					? collectionPage
					: mergeCollectionsById( current, collectionPage );
			return sameCollectionSuggestions( current, next ) ? current : next;
		} );
	}, [ collectionPage, isResolving, page ] );

	const suggestions = useMemo(
		() =>
			loadedCollections.filter(
				( record ) => ! currentIds.has( record.id )
			),
		[ currentIds, loadedCollections ]
	);
	const canLoadMore = page < Number( totalPages || 1 );

	const updateSearch = ( nextSearch ) => {
		setSearch( nextSearch );
		setPage( 1 );
		setLoadedCollections( [] );
	};

	const closePicker = () => {
		setIsOpen( false );
		setSearch( '' );
		setPage( 1 );
		setLoadedCollections( [] );
		setAddingId( null );
	};

	const pick = async ( record ) => {
		setAddingId( record.id );
		try {
			await onAdd( record );
		} finally {
			closePicker();
		}
	};

	const onToggle = () => setIsOpen( ( current ) => ! current );

	let emptyMessage = __( 'No more traits.', 'cortext' );
	if ( loadedCollections.length === 0 ) {
		emptyMessage = trimmedSearch
			? sprintf(
					/* translators: %s: what the user searched for. */
					__( 'No traits match “%s”.', 'cortext' ),
					trimmedSearch
			  )
			: __(
					'No collections yet. Create one and you can add it here as a trait.',
					'cortext'
			  );
	}

	const picker = isOpen ? (
		<Popover
			className="cortext-add-trait__popover"
			anchor={ buttonRef.current }
			placement="bottom-start"
			onClose={ closePicker }
			focusOnMount
		>
			<p className="cortext-add-trait__help">
				{ help ??
					__(
						'Pick a trait to give this document its properties.',
						'cortext'
					) }
			</p>
			<SearchControl
				__nextHasNoMarginBottom
				value={ search }
				onChange={ updateSearch }
				placeholder={ __( 'Search traits', 'cortext' ) }
			/>
			<div className="cortext-add-trait__suggestions">
				{ isResolving ? <Spinner /> : null }
				{ suggestions.map( ( record ) => (
					<Button
						key={ record.id }
						className="cortext-add-trait__suggestion"
						disabled={ addingId !== null }
						accessibleWhenDisabled
						aria-busy={ addingId === record.id || undefined }
						onClick={ () => pick( record ) }
					>
						<DocumentIcon
							icon={
								record?.meta?.cortext_document_icon ||
								COLLECTION_ICON
							}
							size={ 18 }
						/>
						<span>{ suggestionLabel( record ) }</span>
						{ addingId === record.id ? <Spinner /> : null }
					</Button>
				) ) }
				{ ! isResolving && canLoadMore ? (
					<Button
						className="cortext-add-trait__load-more"
						variant="tertiary"
						onClick={ () => setPage( ( current ) => current + 1 ) }
					>
						{ __( 'Load more traits', 'cortext' ) }
					</Button>
				) : null }
				{ hasResolved &&
				! isResolving &&
				! canLoadMore &&
				suggestions.length === 0 ? (
					<p className="cortext-add-trait__empty">{ emptyMessage }</p>
				) : null }
			</div>
		</Popover>
	) : null;

	const errorMessage = error ? (
		<p className="cortext-add-trait__error" role="alert">
			{ error }
		</p>
	) : null;

	// A custom toggle sits inline among other buttons, so it gets no wrapper.
	if ( renderToggle ) {
		return (
			<>
				{ renderToggle( {
					ref: buttonRef,
					isOpen,
					onToggle,
					disabled: isSaving,
				} ) }
				{ picker }
				{ errorMessage }
			</>
		);
	}

	return (
		<div className="cortext-add-trait">
			<div className="cortext-add-trait__row">
				<Button
					ref={ buttonRef }
					className="cortext-add-trait__button"
					icon={ plus }
					size="small"
					variant="tertiary"
					disabled={ isSaving }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				>
					{ __( 'Add trait', 'cortext' ) }
				</Button>
				{ isSaving ? <Spinner /> : null }
			</div>
			{ picker }
			{ errorMessage }
		</div>
	);
}
