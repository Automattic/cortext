import { __, sprintf } from '@wordpress/i18n';
import {
	Button,
	Dropdown,
	ExternalLink,
	Spinner,
	TextControl,
} from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';

import { useOpenStreetMap } from '../../openStreetMap';
import { canManageCortextSettings } from '../../settings';
import { searchPlaces } from '../../utils/geocode';
import { placeText, readCoordinates } from '../../utils/place';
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
				{ __(
					'Press Enter to look it up on OpenStreetMap.',
					'cortext'
				) }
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
						onPick( {
							text: result.name,
							coords: result.coords,
							address:
								result.address === result.name
									? ''
									: result.address,
						} )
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

// The address and the coordinates, to type or paste.
function PlaceDetails( {
	address,
	coords,
	isInvalid,
	isSaving,
	onChange,
	onSave,
} ) {
	return (
		<form
			className="cortext-place-edit__details"
			onSubmit={ ( event ) => {
				event.preventDefault();
				onSave();
			} }
		>
			<TextControl
				label={ __( 'Address', 'cortext' ) }
				value={ address }
				onChange={ ( next ) => onChange( { address: next } ) }
			/>
			<TextControl
				label={ __( 'Coordinates', 'cortext' ) }
				value={ coords }
				// Latitude comes first in every language.
				dir="ltr"
				placeholder="38.7223, -9.1393"
				help={
					isInvalid
						? __(
								'Type the latitude and the longitude, like 38.7223, -9.1393.',
								'cortext'
						  )
						: __(
								'Type them, or paste them from a map.',
								'cortext'
						  )
				}
				aria-invalid={ isInvalid || undefined }
				onChange={ ( next ) => onChange( { coords: next } ) }
			/>
			<Button
				type="submit"
				variant="primary"
				size="compact"
				disabled={ isSaving }
			>
				{ __( 'Save place', 'cortext' ) }
			</Button>
		</form>
	);
}

// Looks places up on OpenStreetMap where the site uses it, and only when asked
// (Enter), never as the person types. Picking a result saves its name, address
// and coordinates; they can also be typed, or the text kept on its own.
function PlaceSearch( { text, coords, address, onCommit, onClose } ) {
	const canSearch = useOpenStreetMap();
	const [ query, setQuery ] = useState( text );
	// The address and coordinates typed here, or null while they are the ones
	// the place already has.
	const [ draft, setDraft ] = useState( null );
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
		if (
			next.text === text &&
			next.coords === coords &&
			next.address === address
		) {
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
	// Keeping the same text keeps the address and coordinates it has.
	const details =
		draft ??
		( typed === text ? { address, coords } : { address: '', coords: '' } );
	const point = readCoordinates( details.coords );
	const typedValue = {
		// A place without a name goes by its address or its coordinates.
		text:
			typed ||
			( draft &&
				( details.address.trim() || point.replace( ',', ', ' ) ) ) ||
			'',
		coords: point,
		address: details.address.trim(),
	};
	// Coordinates that can't be read stay on screen, with what to type.
	const isInvalid = details.coords.trim() !== '' && ! point;
	const saveTyped = () => {
		if ( ! isInvalid ) {
			pick( typedValue );
		}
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
							if ( canSearch ) {
								runSearch();
							} else {
								saveTyped();
							}
						}
					} }
					placeholder={
						canSearch
							? __( 'Search for a place…', 'cortext' )
							: __( 'Type a place…', 'cortext' )
					}
					aria-label={
						canSearch
							? __( 'Search for a place', 'cortext' )
							: __( 'Place', 'cortext' )
					}
				/>
			</div>
			{ keepLabel ? (
				<div className="cortext-relation-edit__section">
					<button
						type="button"
						className="cortext-relation-edit__row"
						disabled={ isSaving }
						onClick={ saveTyped }
					>
						<span className="cortext-relation-edit__row-title">
							{ keepLabel }
						</span>
					</button>
				</div>
			) : null }
			{ canSearch || canManageCortextSettings() ? (
				<div className="cortext-relation-edit__section">
					{ canSearch ? (
						<SearchResults
							search={ search }
							onPick={ pick }
							disabled={ isSaving }
						/>
					) : (
						<div className="cortext-relation-edit__empty">
							{ __(
								'To look addresses up on OpenStreetMap, turn it on in Settings, Maps.',
								'cortext'
							) }
						</div>
					) }
				</div>
			) : null }
			<PlaceDetails
				{ ...details }
				isInvalid={ isInvalid }
				isSaving={ isSaving }
				onChange={ ( next ) => setDraft( { ...details, ...next } ) }
				onSave={ saveTyped }
			/>
		</div>
	);
}

export default function PlaceEditor( {
	value,
	coords,
	address,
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
					address={ address ?? '' }
					onCommit={ onCommit }
					onClose={ onClose }
				/>
			) }
		/>
	);
}
