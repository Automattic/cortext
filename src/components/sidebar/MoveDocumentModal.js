import { __, sprintf } from '@wordpress/i18n';
import { Modal, SearchControl } from '@wordpress/components';
import { useMemo, useRef, useState } from '@wordpress/element';
import { Icon, pages } from '@wordpress/icons';

import './MoveDocumentModal.scss';

import { moveDestinations } from '../document-tree';
import { documentTitle, useDocumentRecord } from '../../documents';
import { documentFeatures } from '../../documents/capabilities';
import { isComposingEvent } from '../../utils/keyboard';

const LISTBOX_ID = 'cortext-move-document-places';

function optionId( id ) {
	return `cortext-move-document-place-${ id }`;
}

function canHoldChildren( record ) {
	return documentFeatures( record ).hierarchy;
}

function MovePlaceIcon( { record } ) {
	const { listIcon } = useDocumentRecord( record );
	return listIcon( 16 );
}

/**
 * Picks where a document goes: the top level or inside another document it
 * can move into, found by name. The search field keeps the focus; the arrow
 * keys go through the places and Enter moves it.
 *
 * @param {Object}   props
 * @param {Object}   props.record  Document being moved.
 * @param {Array}    props.records Loaded tree records.
 * @param {Function} props.onMove  Called with the id of the new parent, 0 for
 *                                 the top level.
 * @param {Function} props.onClose Closes the picker.
 */
export default function MoveDocumentModal( {
	record,
	records,
	onMove,
	onClose,
} ) {
	const [ query, setQuery ] = useState( '' );
	const [ activeIndex, setActiveIndex ] = useState( 0 );
	const listRef = useRef( null );

	const destinations = useMemo( () => {
		const topLevel = __( 'Top level', 'cortext' );
		return moveDestinations( record.id, records, canHoldChildren ).map(
			( place ) => ( {
				...place,
				title: place.record ? documentTitle( place.record ) : topLevel,
				path: place.ancestors.map( documentTitle ).join( ' / ' ),
			} )
		);
	}, [ record.id, records ] );
	const places = useMemo( () => {
		const needle = query.trim().toLocaleLowerCase();
		return needle
			? destinations.filter( ( place ) =>
					place.title.toLocaleLowerCase().includes( needle )
			  )
			: destinations;
	}, [ destinations, query ] );
	const active = places[ Math.min( activeIndex, places.length - 1 ) ];

	const choose = ( place ) => {
		onClose();
		onMove( place.id );
	};

	const moveActive = ( index ) => {
		setActiveIndex( index );
		listRef.current
			?.querySelector( `#${ optionId( places[ index ].id ) }` )
			?.scrollIntoView?.( { block: 'nearest' } );
	};

	const onKeyDown = ( event ) => {
		if ( places.length === 0 || isComposingEvent( event ) ) {
			return;
		}
		const index = places.indexOf( active );
		if ( event.key === 'ArrowDown' ) {
			event.preventDefault();
			moveActive( ( index + 1 ) % places.length );
		} else if ( event.key === 'ArrowUp' ) {
			event.preventDefault();
			moveActive( ( index - 1 + places.length ) % places.length );
		} else if ( event.key === 'Enter' ) {
			event.preventDefault();
			choose( active );
		}
	};

	return (
		<Modal
			className="cortext-move-document"
			title={ sprintf(
				/* translators: %s: title of the document being moved */
				__( 'Move “%s” to…', 'cortext' ),
				documentTitle( record )
			) }
			onRequestClose={ onClose }
			size="medium"
		>
			<SearchControl
				__nextHasNoMarginBottom
				// The picker opens to find a place, so it starts in the search.
				// eslint-disable-next-line jsx-a11y/no-autofocus
				autoFocus
				label={ __( 'Search for a place', 'cortext' ) }
				placeholder={ __( 'Search documents', 'cortext' ) }
				value={ query }
				onChange={ ( next ) => {
					setQuery( next );
					setActiveIndex( 0 );
				} }
				onKeyDown={ onKeyDown }
				role="combobox"
				aria-expanded
				aria-controls={ LISTBOX_ID }
				aria-autocomplete="list"
				aria-activedescendant={
					active ? optionId( active.id ) : undefined
				}
			/>
			{ places.length === 0 ? (
				<p className="cortext-move-document__empty">
					{ query
						? __( 'No documents match.', 'cortext' )
						: __(
								'There’s nowhere else to put it yet.',
								'cortext'
						  ) }
				</p>
			) : (
				<ul
					ref={ listRef }
					id={ LISTBOX_ID }
					className="cortext-move-document__places"
					role="listbox"
					aria-label={ __( 'Places', 'cortext' ) }
				>
					{ places.map( ( place ) => (
						// The search field keeps the focus and takes the keys.
						// eslint-disable-next-line jsx-a11y/click-events-have-key-events
						<li
							key={ place.id }
							id={ optionId( place.id ) }
							className={
								'cortext-move-document__place' +
								( place === active ? ' is-active' : '' )
							}
							role="option"
							aria-selected={ place === active }
							onMouseMove={ () =>
								setActiveIndex( places.indexOf( place ) )
							}
							onClick={ () => choose( place ) }
						>
							<span
								className="cortext-move-document__icon"
								aria-hidden="true"
							>
								{ place.record ? (
									<MovePlaceIcon record={ place.record } />
								) : (
									<Icon icon={ pages } size={ 16 } />
								) }
							</span>
							<span className="cortext-move-document__title">
								{ place.title }
							</span>
							{ place.path ? (
								<span className="cortext-move-document__path">
									{ place.path }
								</span>
							) : null }
						</li>
					) ) }
				</ul>
			) }
		</Modal>
	);
}
