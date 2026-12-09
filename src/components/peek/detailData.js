import { useMemo } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import useCollectionFields from '../../hooks/useCollectionFields';
import { DOCUMENT_PEEK_KIND, getPeekKind } from './kinds';

// Where each peek kind's properties come from (see kinds.js). Each component
// takes the open peek and calls children( { fields, allFields,
// detailLayoutEntries } ) once the fields have loaded, rendering nothing
// before that.

// EntityRoute adds this title field for full-page rows. Do the same here so
// RowProperties and RowDetailView get the same field shape.
function withTitleField( fields ) {
	return [
		{
			id: 'title',
			label: __( 'Title', 'cortext' ),
			cortextType: 'title',
			editable: true,
			getValue: ( { item } ) =>
				item?.title?.raw ?? item?.title?.rendered ?? '',
		},
		...fields,
	];
}

// A row's properties are its collection's fields, plus the title. The field
// lists only change with the collection's fields, so a mode switch doesn't
// hand the editor new arrays.
function DocumentDetailData( { peek, children } ) {
	const { detailFields, allDetailFields, detailLayoutEntries } =
		useCollectionFields( peek.collectionId ?? null );
	const fields = useMemo(
		() => ( detailFields ? withTitleField( detailFields ) : undefined ),
		[ detailFields ]
	);
	const allFields = useMemo(
		() =>
			allDetailFields ? withTitleField( allDetailFields ) : undefined,
		[ allDetailFields ]
	);
	if ( ! fields ) {
		return null;
	}
	return children( { fields, allFields, detailLayoutEntries } );
}

export const PEEK_DETAIL_DATA = {
	[ DOCUMENT_PEEK_KIND.postType ]: DocumentDetailData,
};

export function getPeekDetailData( postType ) {
	return PEEK_DETAIL_DATA[ getPeekKind( postType ).postType ];
}
