import { __, sprintf } from '@wordpress/i18n';
import { Button, Dropdown, ExternalLink, Spinner } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';

import { searchPlaces } from '../../utils/geocode';
import { placeText } from '../../utils/place';
import { isComposingEvent } from '../../utils/keyboard';
import './PlaceEditor.scss';
import ValueDescription, { useValueDescriptionId } from './ValueDescription';

const SEARCH_IDLE = 'idle';
const SEARCH_LOADING = 'loading';
const SEARCH_DONE = 'done';
const SEARCH_FAILED = 'failed';

function SearchResults( { search, onPick, disabled } ) {
	if ( search.status === SEARCH_IDLE ) {
		return (
			<div className="cortext-relation-edit__empty">
				{ __( 'Press Enter to look it up on the map.', 'cortext' ) }
			</div>
		);
	}
	if ( search.status === SEARCH_LOADING ) {
		return (
			<div className="cortext-relation-edit__loading">
				<Spinner />
			</div>
		);
	}
	if ( search.status === SEARCH_FAILED ) {
		return (
			<div className="cortext-relation-edit__empty" role="alert">
				{ __(
					"Couldn't reach OpenStreetMap. Try again in a moment.",
					'cortext'
				) }
			</div>
		);
	}
	if ( search.results.length === 0 ) {
		return (
			<div className="cortext-relation-edit__empty">
				{ __( 'No places match.', 'cortext' ) }
			</div>
		);
	}
	return (
		<>
			{ search.results.map( ( result ) => (
				<button
					key={ result.id }
					type="button"
					className="cortext-relation-edit__row cortext-place-edit__result"
					disabled={ disabled }
					onClick={ () =>
						onPick( { text: result.name, coords: result.coords } )
					}
				>
					<span className="cortext-relation-edit__row-title">
						{ result.name }
					</span>
					{ result.address !== result.name ? (
						<span className="cortext-place-edit__address">
							{ result.address }
						</span>
					) : null }
				</button>
			) ) }
			<div className="cortext-place-edit__attribution">
				<ExternalLink href="https://www.openstreetmap.org/copyright">
					{ __( '© OpenStreetMap contributors', 'cortext' ) }
				</ExternalLink>
			</div>
		</>
	);
}

// Looks places up on OpenStreetMap only when asked (Enter), never as the
// person types. Picking a result saves its name and coordinates; the typed
// text can also be kept as it is, without coordinates.
function PlaceSearch( { text, coords, onCommit, onClose } ) {
	const [ query, setQuery ] = useState( text );
	const [ search, setSearch ] = useState( {
		status: SEARCH_IDLE,
		results: [],
	} );
	const [ isSaving, setIsSaving ] = useState( false );
	const inputRef = useRef( null );
	const requestRef = useRef( null );

	useEffect( () => {
		inputRef.current?.focus();
		inputRef.current?.select();
		return () => requestRef.current?.abort();
	}, [] );

	const runSearch = async () => {
		const trimmed = query.trim();
		if ( trimmed === '' ) {
			return;
		}
		requestRef.current?.abort();
		const request = new AbortController();
		requestRef.current = request;
		setSearch( { status: SEARCH_LOADING, results: [] } );
		try {
			const results = await searchPlaces( trimmed, {
				signal: request.signal,
			} );
			setSearch( { status: SEARCH_DONE, results } );
		} catch {
			if ( ! request.signal.aborted ) {
				setSearch( { status: SEARCH_FAILED, results: [] } );
			}
		}
	};

	// Stays open on a failed save, so its error shows next to the search.
	const pick = async ( next ) => {
		if ( next.text === text && next.coords === coords ) {
			onClose();
			return;
		}
		setIsSaving( true );
		if ( ( await onCommit( next ) ) !== false ) {
			onClose();
		} else {
			setIsSaving( false );
		}
	};

	const typed = query.trim();
	// Keeping the same text keeps the coordinates it already has.
	const typedValue = {
		text: typed,
		coords: typed === text ? coords : '',
	};
	let keepLabel = null;
	if ( typed !== '' ) {
		keepLabel = sprintf(
			/* translators: %s: text typed in the place search. */
			__( 'Use “%s”', 'cortext' ),
			typed
		);
	} else if ( text !== '' ) {
		keepLabel = __( 'Remove place', 'cortext' );
	}

	return (
		<div className="cortext-relation-edit cortext-place-edit">
			<div className="cortext-relation-edit__searchbar">
				<input
					ref={ inputRef }
					className="cortext-relation-edit__search"
					type="search"
					value={ query }
					onChange={ ( event ) => setQuery( event.target.value ) }
					onKeyDown={ ( event ) => {
						// Enter that ends an IME composition isn't a search.
						if (
							event.key === 'Enter' &&
							! isComposingEvent( event )
						) {
							event.preventDefault();
							runSearch();
						}
					} }
					placeholder={ __( 'Search for a place…', 'cortext' ) }
					aria-label={ __( 'Search for a place', 'cortext' ) }
				/>
			</div>
			{ keepLabel ? (
				<div className="cortext-relation-edit__section">
					<button
						type="button"
						className="cortext-relation-edit__row"
						disabled={ isSaving }
						onClick={ () => pick( typedValue ) }
					>
						<span className="cortext-relation-edit__row-title">
							{ keepLabel }
						</span>
					</button>
				</div>
			) : null }
			<div className="cortext-relation-edit__section">
				<SearchResults
					search={ search }
					onPick={ pick }
					disabled={ isSaving }
				/>
			</div>
		</div>
	);
}

export default function PlaceEditor( {
	value,
	coords,
	onCommit,
	onCancel,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-place-edit__toggle',
	emptyLabel = __( 'Add a place…', 'cortext' ),
} ) {
	const valueId = useValueDescriptionId();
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
					className={ triggerClassName }
					onClick={ onToggle }
					aria-expanded={ isOpen }
					aria-label={ label }
					aria-describedby={ valueId }
				>
					<ValueDescription id={ valueId }>
						{ placeText( value ) || emptyLabel }
					</ValueDescription>
				</Button>
			) }
			renderContent={ ( { onClose } ) => (
				<PlaceSearch
					text={ placeText( value ) }
					coords={ coords ?? '' }
					onCommit={ onCommit }
					onClose={ onClose }
				/>
			) }
		/>
	);
}
