import apiFetch from '@wordpress/api-fetch';
import {
	Modal,
	SearchControl,
	Spinner,
	ToggleControl,
} from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, listItem, moveTo as moveIcon } from '@wordpress/icons';
import { addQueryArgs } from '@wordpress/url';

import { documentTitle, listIconForRecord } from '../documents';
import { OUTSIDE_TREE } from '../documents/actions';
import useDebouncedValue from '../hooks/useDebouncedValue';
import { isComposingEvent } from '../utils/keyboard';
import { locationText } from './DocumentLocation';

import './MoveToModal.scss';

const LISTBOX_ID = 'cortext-move-to-places';
// The test site turns this on to compare the list with and without collections.
const SWITCH_KEY = 'cortext.tryMoveCollections';
const canSwitch = () => Boolean( window.cortextTryMoveSwitch );

const optionId = ( id ) => `cortext-move-to-place-${ id }`;

function nowText( locations ) {
	const texts = locations.map( ( location ) => {
		const { value, detail } = locationText( location );
		return [ value, detail ].filter( Boolean ).join( ' · ' );
	} );
	return texts.every( ( text ) => text === texts[ 0 ] )
		? sprintf(
				/* translators: %s: where the documents are now */
				__( 'Now: %s', 'cortext' ),
				texts[ 0 ]
		  )
		: __( 'Now in different places', 'cortext' );
}

/**
 * Picks where documents go: the top level, only their collections, or inside
 * another document found by title. The search field keeps the focus; the
 * arrow keys go through the places and Enter moves.
 *
 * @param {Object}   props
 * @param {Object[]} props.records Documents to move.
 * @param {Function} props.onMove  Runs the move, with the documents as the
 *                                 server has them now, the destination and
 *                                 options for `moveDocuments`. The dialog
 *                                 stays open with the error if it throws.
 * @param {Function} props.onClose Closes the dialog.
 */
export default function MoveToModal( { records, onMove, onClose } ) {
	const [ search, setSearch ] = useState( '' );
	const [ withCollections, setWithCollections ] = useState(
		() =>
			canSwitch() && window.localStorage.getItem( SWITCH_KEY ) === 'true'
	);
	const [ data, setData ] = useState( null );
	const [ activeIndex, setActiveIndex ] = useState( 0 );
	const [ movingTo, setMovingTo ] = useState( null );
	const [ error, setError ] = useState( null );
	const listRef = useRef( null );

	const ids = records.map( ( record ) => record.id ).join( ',' );
	const query = useDebouncedValue( search.trim(), 150 );
	const requestKey = `${ query }|${ withCollections }`;
	useEffect( () => {
		let isCurrent = true;
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/move-places', {
				ids: ids.split( ',' ),
				search: query,
				collections: withCollections,
			} ),
		} ).then(
			( response ) => {
				if ( isCurrent ) {
					setData( { ...response, requestKey } );
					setActiveIndex( 0 );
				}
			},
			( loadError ) => isCurrent && setError( loadError.message )
		);
		return () => {
			isCurrent = false;
		};
	}, [ ids, query, withCollections, requestKey ] );

	const locations = data?.locations ?? [];
	const movable = locations.filter( ( location ) => location.can_edit );
	const skipped = locations.length - movable.length;
	const places = [];
	if ( data && ! query && movable.length > 0 ) {
		if ( movable.some( ( l ) => ! l.cortext_in_tree || l.parent > 0 ) ) {
			places.push( {
				id: 0,
				title: __( 'Top level', 'cortext' ),
				icon: <Icon icon={ moveIcon } size={ 20 } />,
			} );
		}
		if (
			movable.some(
				( l ) =>
					l.cortext_in_tree &&
					! l.is_collection &&
					l.collections.length > 0
			)
		) {
			places.push( {
				id: OUTSIDE_TREE,
				title:
					movable.length > 1
						? __( 'Only in their collections', 'cortext' )
						: __( 'Only in its collections', 'cortext' ),
				icon: <Icon icon={ listItem } size={ 20 } />,
			} );
		}
	}
	if ( data && movable.length > 0 ) {
		data.places.forEach( ( place ) =>
			places.push( {
				id: place.id,
				title: place.title,
				isCollection: place.cortext_defines_trait,
				path: place.path.join( ' / ' ),
				icon: listIconForRecord( place, 16 ),
			} )
		);
	}
	const active = places[ Math.min( activeIndex, places.length - 1 ) ];
	const isMoving = movingTo !== null;
	// Enter waits for the results of what's typed, never the previous ones.
	const isStale =
		data?.requestKey !== `${ search.trim() }|${ withCollections }`;

	const choose = async ( place ) => {
		if ( isMoving || isStale || ! place ) {
			return;
		}
		setMovingTo( place.id );
		setError( null );
		try {
			await onMove( movable, place.id, {
				collectionTitle: place.isCollection ? place.title : undefined,
			} );
			onClose();
		} catch ( moveError ) {
			setError(
				moveError?.message ??
					__( 'Couldn’t move the document.', 'cortext' )
			);
			setMovingTo( null );
		}
	};

	const onKeyDown = ( event ) => {
		if ( isComposingEvent( event ) || places.length === 0 ) {
			return;
		}
		const step = { ArrowDown: 1, ArrowUp: -1 }[ event.key ];
		if ( step ) {
			event.preventDefault();
			const next =
				( places.indexOf( active ) + step + places.length ) %
				places.length;
			setActiveIndex( next );
			listRef.current?.children[ next ]?.scrollIntoView( {
				block: 'nearest',
			} );
		} else if ( event.key === 'Enter' ) {
			event.preventDefault();
			choose( active );
		}
	};

	return (
		<Modal
			className="cortext-move-to"
			title={
				records.length > 1
					? sprintf(
							/* translators: %d: number of documents */
							__( 'Move %d documents to…', 'cortext' ),
							records.length
					  )
					: sprintf(
							/* translators: %s: document title */
							__( 'Move “%s” to…', 'cortext' ),
							documentTitle( records[ 0 ] )
					  )
			}
			onRequestClose={ () => ! isMoving && onClose() }
			size="medium"
		>
			<p className="cortext-move-to__now">
				{ data ? nowText( locations ) : '\u00a0' }
			</p>
			<SearchControl
				__nextHasNoMarginBottom
				// eslint-disable-next-line jsx-a11y/no-autofocus
				autoFocus
				label={ __( 'Search documents', 'cortext' ) }
				placeholder={ __( 'Search documents', 'cortext' ) }
				value={ search }
				onChange={ setSearch }
				onKeyDown={ onKeyDown }
				role="combobox"
				aria-expanded
				aria-controls={ LISTBOX_ID }
				aria-autocomplete="list"
				aria-activedescendant={
					active ? optionId( active.id ) : undefined
				}
			/>
			<ul
				ref={ listRef }
				id={ LISTBOX_ID }
				className="cortext-move-to__places"
				role="listbox"
				aria-label={ __( 'Places', 'cortext' ) }
				aria-busy={ isMoving || isStale }
			>
				{ places.map( ( place, index ) => (
					// The search field keeps the focus and takes the keys.
					// eslint-disable-next-line jsx-a11y/click-events-have-key-events
					<li
						key={ place.id }
						id={ optionId( place.id ) }
						className={
							'cortext-move-to__place' +
							( place === active ? ' is-active' : '' )
						}
						role="option"
						aria-selected={ place === active }
						onMouseMove={ () => setActiveIndex( index ) }
						onClick={ () => choose( place ) }
					>
						<span
							className="cortext-move-to__icon"
							aria-hidden="true"
						>
							{ place.icon }
						</span>
						<span className="cortext-move-to__title">
							{ place.title }
						</span>
						<span className="cortext-move-to__path">
							{ place.path }
						</span>
						{ place.isCollection ? (
							<span className="cortext-move-to__under">
								{ __( 'Under it, not in it', 'cortext' ) }
							</span>
						) : null }
						{ movingTo === place.id ? <Spinner /> : null }
					</li>
				) ) }
				{ data && ! isStale && places.length === 0 ? (
					<li className="cortext-move-to__empty">
						{ query
							? __( 'No documents match.', 'cortext' )
							: __(
									'There’s nowhere else to put it yet.',
									'cortext'
							  ) }
					</li>
				) : null }
				{ data?.has_more ? (
					<li className="cortext-move-to__empty">
						{ __( 'Search to find more documents.', 'cortext' ) }
					</li>
				) : null }
			</ul>
			{ active?.isCollection ? (
				<p className="cortext-move-to__note">
					{ sprintf(
						/* translators: %s: collection title */
						__(
							'Goes under %s in the sidebar. It won’t show up in the collection’s table.',
							'cortext'
						),
						active.title
					) }
				</p>
			) : null }
			{ skipped > 0 ? (
				<p className="cortext-move-to__note">
					{ sprintf(
						/* translators: %d: number of documents */
						_n(
							'%d document stays where it is because you can’t edit it.',
							'%d documents stay where they are because you can’t edit them.',
							skipped,
							'cortext'
						),
						skipped
					) }
				</p>
			) : null }
			{ error ? (
				<p className="cortext-move-to__error" role="alert">
					{ error }
				</p>
			) : null }
			{ canSwitch() ? (
				<div className="cortext-move-to__switch">
					<ToggleControl
						__nextHasNoMarginBottom
						label="Test site only: list collections too"
						checked={ withCollections }
						onChange={ ( next ) => {
							window.localStorage.setItem( SWITCH_KEY, next );
							setWithCollections( next );
						} }
					/>
				</div>
			) : null }
		</Modal>
	);
}
