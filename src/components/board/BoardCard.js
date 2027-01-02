import { forwardRef, useCallback } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { Path, SVG } from '@wordpress/components';

import { INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR } from '../dataViewItemLookup';
import CardTitle from './CardTitle';
import { canEditRow } from '../../documents/readOnly';

// The `dragHandle` icon as one path instead of twelve. A large board draws
// thousands of handles, and their paths would be most of its elements.
const cardHandleIcon = (
	<SVG
		xmlns="http://www.w3.org/2000/svg"
		viewBox="0 0 24 24"
		width={ 16 }
		height={ 16 }
		stroke="currentColor"
		strokeWidth="1.5"
	>
		<Path d="M9.25 5.75H8.75V6.25H9.25ZM9.25 11.75H8.75V12.25H9.25ZM9.25 17.75H8.75V18.25H9.25ZM15.25 5.75H14.75V6.25H15.25ZM15.25 11.75H14.75V12.25H15.25ZM15.25 17.75H14.75V18.25H15.25Z" />
	</SVG>
);

const HANDLE_SELECTOR = '.cortext-board__card-handle';
const GRAB_CONTROLS_SELECTOR = `.cortext-board__card-title, ${ HANDLE_SELECTOR }`;

function hasValue( field, item ) {
	const value = field.getValue
		? field.getValue( { item } )
		: item?.meta?.[ field.id ];
	if ( Array.isArray( value ) ) {
		return value.length > 0;
	}
	return value !== null && value !== undefined && value !== '';
}

// The title and the handle are buttons but still places to grab the card;
// other controls on the card keep their own clicks.
function isCardGrabTarget( target ) {
	const interactive = target?.closest?.(
		INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR
	);
	return ! interactive || interactive.matches( GRAB_CONTROLS_SELECTOR );
}

// One row on the board, or on the calendar. With `onOpen`, the title opens
// the row, and so does a click anywhere on the card outside its editable
// values. Empty values are left off the card. `before` goes ahead of the
// title, like a calendar card's time.
//
// A movable card is dragged from anywhere on it with a mouse, and from its
// handle with a finger, a pen or the keyboard, so a swipe on the card scrolls.
const BoardCard = forwardRef( function Card(
	{
		item,
		titleField,
		mediaField,
		cardFields,
		onOpen,
		drag,
		before,
		className: extraClassName,
		isDragging = false,
		isOverlay = false,
	},
	ref
) {
	const open = useCallback( () => onOpen?.( item ), [ item, onOpen ] );
	const onCardClick = useCallback(
		( event ) => {
			if (
				event.defaultPrevented ||
				event.target.closest?.(
					INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR
				)
			) {
				return;
			}
			open();
		},
		[ open ]
	);
	const onPointerDown = useCallback(
		( event ) => {
			const fromHandle = event.target.closest?.( HANDLE_SELECTOR );
			if (
				isCardGrabTarget( event.target ) &&
				( event.pointerType === 'mouse' || fromHandle )
			) {
				drag?.listeners?.onPointerDown?.( event );
			}
		},
		[ drag ]
	);
	const MediaRender =
		mediaField && hasValue( mediaField, item ) ? mediaField.render : null;
	const shownFields = cardFields.filter(
		( field ) => field.render && hasValue( field, item )
	);
	const savedTitle = titleField?.getValue?.( { item } )?.trim?.();
	const title = savedTitle || __( '(untitled)', 'cortext' );

	// Opening a row loads it for editing, like the table's Open button.
	const canOpen = Boolean( onOpen ) && ! isOverlay && canEditRow( item );
	let className = 'cortext-board__card';
	if ( canOpen ) {
		className += ' cortext-board__card--openable';
	}
	if ( isDragging ) {
		className += ' is-dragging';
	}
	if ( isOverlay ) {
		className += ' is-overlay';
	}
	if ( extraClassName ) {
		className += ` ${ extraClassName }`;
	}

	return (
		// The title button is the keyboard path to the row; the card click
		// is a larger pointer target for the same action.
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
		<div
			ref={ ref }
			className={ className }
			data-row-id={ item.id }
			onClick={ canOpen ? onCardClick : undefined }
			onPointerDown={ drag ? onPointerDown : undefined }
		>
			{ MediaRender ? (
				<div className="cortext-board__card-media">
					<MediaRender item={ item } field={ mediaField } />
				</div>
			) : null }
			<div className="cortext-board__card-header">
				{ before }
				{ canOpen ? (
					<button
						type="button"
						className="cortext-board__card-title"
						onClick={ open }
					>
						<CardTitle item={ item } titleField={ titleField } />
					</button>
				) : (
					<div className="cortext-board__card-title">
						<CardTitle item={ item } titleField={ titleField } />
					</div>
				) }
				{ drag ? (
					<button
						type="button"
						ref={ drag.setActivatorNodeRef }
						className="cortext-board__card-handle"
						{ ...drag.attributes }
						aria-label={ sprintf(
							/* translators: %s: document title */
							__( 'Move: %s', 'cortext' ),
							title
						) }
						onKeyDown={ drag.listeners?.onKeyDown }
					>
						{ cardHandleIcon }
					</button>
				) : null }
			</div>
			{ shownFields.length > 0 ? (
				<div className="cortext-board__card-fields">
					{ shownFields.map( ( field ) => {
						const Render = field.render;
						return (
							// The grid's value class gives card values the
							// grid card's compact editable cells.
							<div
								key={ field.id }
								className="cortext-board__card-field dataviews-view-grid__field-value"
								title={ field.label }
							>
								<Render item={ item } field={ field } />
							</div>
						);
					} ) }
				</div>
			) : null }
		</div>
	);
} );

export default BoardCard;
