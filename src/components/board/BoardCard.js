import { useCallback } from '@wordpress/element';

import { INTERACTIVE_DATA_VIEW_ITEM_IGNORE_SELECTOR } from '../dataViewItemLookup';

function hasValue( field, item ) {
	const value = field.getValue
		? field.getValue( { item } )
		: item?.meta?.[ field.id ];
	if ( Array.isArray( value ) ) {
		return value.length > 0;
	}
	return value !== null && value !== undefined && value !== '';
}

// One row on the board. The title opens the row, and so does a click anywhere
// on the card outside its editable values. Empty values are left off the card.
export default function BoardCard( {
	item,
	titleField,
	mediaField,
	cardFields,
	onOpen,
} ) {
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
	const MediaRender =
		mediaField && hasValue( mediaField, item ) ? mediaField.render : null;
	const TitleRender = titleField?.render;
	const shownFields = cardFields.filter(
		( field ) => field.render && hasValue( field, item )
	);

	return (
		// The title button is the keyboard path to the row; the card click
		// is a larger pointer target for the same action.
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
		<div
			className="cortext-board__card"
			data-row-id={ item.id }
			onClick={ onCardClick }
		>
			{ MediaRender ? (
				<div className="cortext-board__card-media">
					<MediaRender item={ item } field={ mediaField } />
				</div>
			) : null }
			<button
				type="button"
				className="cortext-board__card-title"
				onClick={ open }
			>
				{ TitleRender ? (
					<TitleRender item={ item } field={ titleField } />
				) : null }
			</button>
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
}
