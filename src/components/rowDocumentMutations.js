import { useDispatch } from '@wordpress/data';
import { useCallback } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../collections';
import { useRecents } from '../hooks/useRecents';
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

/**
 * Returns a row field saver that also records the row in Recents.
 *
 * @return {Function} Called with the row ID, the field ID, the value and
 *                    `{ recordRecent }`, which is true unless the caller
 *                    says otherwise; resolves to the saved record.
 */
export function useSaveRowDocumentField() {
	const { saveEntityRecord } = useDispatch( 'core' );
	const { touchRecent } = useRecents();

	return useCallback(
		( rowId, fieldId, value, { recordRecent = true } = {} ) => {
			const save = saveRowDocumentField(
				saveEntityRecord,
				rowId,
				fieldId,
				value
			);
			if ( recordRecent ) {
				// The caller handles a failed save.
				save.then(
					( updated ) => touchRecent( { id: updated?.id ?? rowId } ),
					() => {}
				);
			}
			return save;
		},
		[ saveEntityRecord, touchRecent ]
	);
}
