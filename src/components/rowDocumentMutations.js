import { DOCUMENT_POST_TYPE } from '../collections';
import { TITLE_FIELD_ID } from './dataViewColumns';
import { isPersonValue, personMeta } from '../utils/person';
import { isPlaceValue, placeMeta } from '../utils/place';

export function rowDocumentFieldPayload( fieldId, value ) {
	if ( fieldId === TITLE_FIELD_ID ) {
		return { title: value ?? '' };
	}

	if ( isPlaceValue( value ) ) {
		return { meta: placeMeta( fieldId, value ) };
	}

	if ( isPersonValue( value ) ) {
		return { meta: personMeta( fieldId, value ) };
	}

	return { meta: { [ fieldId ]: value } };
}

export function saveRowDocumentField(
	saveEntityRecord,
	rowId,
	fieldId,
	value
) {
	return saveEntityRecord(
		'postType',
		DOCUMENT_POST_TYPE,
		{
			id: rowId,
			...rowDocumentFieldPayload( fieldId, value ),
		},
		{ throwOnError: true }
	);
}
