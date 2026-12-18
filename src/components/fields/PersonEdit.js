import { __, sprintf } from '@wordpress/i18n';
import { Button, Popover, SearchControl } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';

import './PersonEdit.scss';

import useDebouncedValue from '../../hooks/useDebouncedValue';
import { isComposingEvent } from '../../utils/keyboard';
import ValueDescription, { useValueDescriptionId } from './ValueDescription';
import { PEOPLE_PER_PAGE, searchPeople } from '../mention/peopleDirectory';
import PersonChips, {
	PersonChip,
	peopleFromValue,
	personKey,
} from './PersonChips';

// Person cell and property editor. The popover lists the people on the row
// with a remove button each, and searches the members who can open the row
// to add more. A name that matches nobody can go in as a guest, someone
// without an account on the site. A field limited to one person swaps
// instead of adding. Each change saves straight away, like the files editor.

const SEARCH_DEBOUNCE_MS = 200;

// The endpoint's page cap.
const MAX_PER_PAGE = 20;

export default function PersonEdit( {
	rowId,
	value,
	single = false,
	onSave,
	onCancel,
	label,
	defaultOpen = true,
	triggerClassName = 'cortext-person-edit__toggle',
} ) {
	const [ anchor, setAnchor ] = useState( null );
	const [ isOpen, setIsOpen ] = useState( defaultOpen );
	const [ current, setCurrent ] = useState( () => peopleFromValue( value ) );
	const valueId = useValueDescriptionId();
	const [ search, setSearch ] = useState( '' );
	// `null` until the first search answers. `resultsFor` is the term the
	// results answer, so "Add" only shows once that very term found nobody.
	const [ results, setResults ] = useState( null );
	const [ resultsFor, setResultsFor ] = useState( null );
	const currentRef = useRef( current );
	const searchRef = useRef( null );
	const debouncedSearch = useDebouncedValue( search, SEARCH_DEBOUNCE_MS );
	// People already on the row are left out of the results, so ask for
	// enough to still fill the list.
	const perPage = Math.min( MAX_PER_PAGE, PEOPLE_PER_PAGE + current.length );

	useEffect( () => {
		const next = peopleFromValue( value );
		currentRef.current = next;
		setCurrent( next );
	}, [ value ] );

	useEffect( () => {
		if ( ! isOpen ) {
			return;
		}
		// Only the latest search shows; an earlier, slower one is dropped.
		let stale = false;
		searchPeople( debouncedSearch, rowId, perPage ).then( ( people ) => {
			if ( ! stale ) {
				setResults( people );
				setResultsFor( debouncedSearch );
			}
		} );
		return () => {
			stale = true;
		};
	}, [ isOpen, debouncedSearch, rowId, perPage ] );

	const save = ( next ) => {
		currentRef.current = next;
		setCurrent( next );
		onSave( {
			users: next
				.filter( ( person ) => ! person.guest )
				.map( ( person ) => person.id ),
			guests: next
				.filter( ( person ) => person.guest )
				.map( ( { name, email } ) =>
					email ? { name, email } : { name }
				),
		} );
	};

	const close = () => {
		setIsOpen( false );
		setSearch( '' );
		onCancel?.();
	};

	const add = ( person ) => {
		if ( single ) {
			save( [ person ] );
			close();
			return;
		}
		save( [ ...currentRef.current, person ] );
		setSearch( '' );
		searchRef.current?.focus();
	};

	const remove = ( person ) => {
		save( currentRef.current.filter( ( entry ) => entry !== person ) );
		searchRef.current?.focus();
	};

	const chosen = new Set( current.map( ( person ) => person.id ) );
	const suggestions = ( results ?? [] ).filter(
		( person ) => ! chosen.has( person.id )
	);
	// Offered once the search for exactly what's typed has answered with
	// nobody.
	const guestName = search.trim();
	const canAddGuest =
		guestName !== '' &&
		resultsFor === search &&
		results.length === 0 &&
		! current.some(
			( person ) =>
				person.guest &&
				person.name.toLocaleLowerCase() ===
					guestName.toLocaleLowerCase()
		);

	return (
		<>
			<Button
				ref={ setAnchor }
				className={ triggerClassName }
				variant="tertiary"
				onClick={ () => setIsOpen( true ) }
				aria-expanded={ isOpen }
				aria-label={ label }
				aria-describedby={ valueId }
			>
				<ValueDescription id={ valueId }>
					{ current.length > 0 ? (
						<PersonChips people={ current } />
					) : (
						<span className="cortext-select-edit__placeholder">
							{ single
								? __( 'Add a person…', 'cortext' )
								: __( 'Add people…', 'cortext' ) }
						</span>
					) }
				</ValueDescription>
			</Button>
			{ isOpen && anchor ? (
				<Popover
					anchor={ anchor }
					placement="bottom-start"
					onClose={ close }
					// The search box, even when chosen people come first.
					focusOnMount="firstInputElement"
				>
					<div className="cortext-person-edit">
						{ current.length > 0 ? (
							<ul className="cortext-person-edit__chosen">
								{ current.map( ( person, index ) => (
									<li
										key={ personKey( person, index ) }
										className="cortext-person-edit__chosen-item"
									>
										<PersonChip person={ person } />
										<button
											type="button"
											className="cortext-person-edit__remove"
											aria-label={ sprintf(
												/* translators: %s: person name */
												__( 'Remove %s', 'cortext' ),
												person.name
											) }
											onClick={ () => remove( person ) }
										>
											×
										</button>
									</li>
								) ) }
							</ul>
						) : null }
						<SearchControl
							ref={ searchRef }
							__nextHasNoMarginBottom
							label={ __( 'Search people', 'cortext' ) }
							placeholder={ __( 'Search people', 'cortext' ) }
							value={ search }
							onChange={ setSearch }
							onKeyDown={ ( event ) => {
								// Enter takes the first match, or adds a guest
								// when nobody matches.
								if (
									event.key !== 'Enter' ||
									isComposingEvent( event ) ||
									! guestName
								) {
									return;
								}
								event.preventDefault();
								// Results for an earlier search would pick
								// the wrong person.
								if ( resultsFor !== search ) {
									return;
								}
								if ( suggestions.length > 0 ) {
									add( suggestions[ 0 ] );
								} else if ( canAddGuest ) {
									add( {
										id: 0,
										guest: true,
										name: guestName,
									} );
								}
							} }
						/>
						{ suggestions.length > 0 ? (
							<ul
								className="cortext-person-edit__results"
								aria-label={ __( 'People', 'cortext' ) }
							>
								{ suggestions.map( ( person ) => (
									<li key={ person.id }>
										<Button
											className="cortext-person-edit__result"
											onClick={ () => add( person ) }
										>
											<PersonChip person={ person } />
										</Button>
									</li>
								) ) }
							</ul>
						) : null }
						{ canAddGuest ? (
							<Button
								className="cortext-person-edit__result cortext-person-edit__add-guest"
								onClick={ () =>
									add( {
										id: 0,
										guest: true,
										name: guestName,
									} )
								}
							>
								{ sprintf(
									/* translators: %s: name typed in the people search */
									__( 'Add “%s”', 'cortext' ),
									guestName
								) }
							</Button>
						) : null }
						{ ! canAddGuest &&
						results !== null &&
						suggestions.length === 0 ? (
							<p className="cortext-person-edit__empty">
								{ __( 'No people match.', 'cortext' ) }
							</p>
						) : null }
					</div>
				</Popover>
			) : null }
		</>
	);
}
