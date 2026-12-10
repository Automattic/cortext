import { store as coreStore, useEntityRecord } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { useEffect, useMemo } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import useCollectionFields from '../../hooks/useCollectionFields';
import { useDocumentPeekSurface } from '../DocumentPeekProvider';
import TemplateBar from '../TemplateBar';
import TemplatePeekActions from '../TemplatePeekActions';
import { TEMPLATE_POST_TYPE } from '../../templates/constants';
import useTemplateEditing from '../../templates/useTemplateEditing';
import { DOCUMENT_PEEK_KIND, TEMPLATE_PEEK_KIND, getPeekKind } from './kinds';

// Where each peek kind's properties come from (see kinds.js). Each component
// takes the open peek and calls children( { fields, allFields,
// detailLayoutEntries } ) once the fields have loaded, rendering nothing
// before that. A kind can add `traits` and `propertiesRecord` for the
// properties, a `mutationContext` that saves them, a `banner` over the
// editor and toolbar `actions`.

const NO_FIELDS = [];
const GONE_STATUSES = [ 404, 410 ];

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

// A template shows its collection's properties with its own defaults, which
// is also where their changes save. Pending values live here, with the peek,
// so they belong to the template they were typed in.
function TemplateDetailData( { peek, children } ) {
	const { record, hasResolved } = useEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		peek.docId
	);
	const template = useTemplateEditing( record ?? null );
	const loadError = useSelect(
		( select ) =>
			select( coreStore ).getResolutionError( 'getEntityRecord', [
				'postType',
				TEMPLATE_POST_TYPE,
				peek.docId,
			] ),
		[ peek.docId ]
	);
	const { dismissDocument } = useDocumentPeekSurface();
	// A template deleted elsewhere, or reached again with Back after it was
	// deleted here, closes the peek instead of leaving it empty. A load that
	// failed for another reason, like being offline, leaves it open.
	const isGone =
		hasResolved &&
		! record &&
		( ! loadError || GONE_STATUSES.includes( loadError.data?.status ) );
	useEffect( () => {
		if ( isGone ) {
			dismissDocument();
		}
	}, [ dismissDocument, isGone ] );

	if ( isGone ) {
		return null;
	}

	// While it loads, the peek shows its loading pane. The pane on its way
	// out, such as the template a copy was made from, keeps fixed traits, so
	// it never asks for a template's traits as if it were a document.
	if ( ! record ) {
		return children( {
			fields: NO_FIELDS,
			allFields: NO_FIELDS,
			detailLayoutEntries: NO_FIELDS,
			traits: NO_FIELDS,
		} );
	}
	return children( {
		fields: template.fields,
		allFields: template.fields,
		detailLayoutEntries: NO_FIELDS,
		traits: template.traits,
		propertiesRecord: template.fallbackRecord,
		mutationContext: template.mutationContext,
		banner: <TemplateBar collection={ template.collection } />,
		actions: (
			<TemplatePeekActions
				template={ record }
				collectionId={ template.collectionId }
			/>
		),
	} );
}

export const PEEK_DETAIL_DATA = {
	[ DOCUMENT_PEEK_KIND.postType ]: DocumentDetailData,
	[ TEMPLATE_PEEK_KIND.postType ]: TemplateDetailData,
};

export function getPeekDetailData( postType ) {
	return PEEK_DETAIL_DATA[ getPeekKind( postType ).postType ];
}
