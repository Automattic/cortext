import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { useCallback, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { DOCUMENT_POST_TYPE } from '../collections';
import { canAddPropertyTo } from '../components/fields/AddPropertyForm';
import { rememberAddedField } from './addedFields';
import { notifyCollectionRowsChanged } from './rowInvalidation';

/**
 * A collection's sub-items, as the server reports them. The properties stay
 * when sub-items are off.
 *
 * @param {Function} select       Registry select function.
 * @param {number}   collectionId Collection to read.
 * @return {?{enabled:boolean,parent_field:string,children_field:string}} Null when the collection has no Parent property for them.
 */
export function selectSubItemsSettings( select, collectionId ) {
	return (
		select( coreStore ).getEntityRecord(
			'postType',
			DOCUMENT_POST_TYPE,
			collectionId
		)?.cortext_sub_items ?? null
	);
}

/**
 * Reads and changes whether a collection has sub-items. Every switch reads
 * the collection's record, so they all show the same.
 *
 * @param {number} collectionId Collection to switch.
 * @return {{isOn:boolean,canEdit:boolean,setIsOn:Function}} Switch state.
 */
export default function useSubItemsSwitch( collectionId ) {
	const registry = useRegistry();
	const { invalidateResolution } = useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const { isSavedOn, canEdit } = useSelect(
		( select ) => ( {
			isSavedOn:
				selectSubItemsSettings( select, collectionId )?.enabled ??
				false,
			canEdit: canAddPropertyTo( select, collectionId ),
		} ),
		[ collectionId ]
	);
	// What was asked for, until the collection's record says it.
	const [ pending, setPending ] = useState( null );
	const isSavingRef = useRef( false );

	// Ignores a click while the last one saves. The switch isn't disabled
	// meanwhile: that would take its focus away and close View options.
	const setIsOn = useCallback(
		async ( enabled ) => {
			if ( isSavingRef.current ) {
				return;
			}
			isSavingRef.current = true;
			setPending( enabled );
			try {
				const result = await apiFetch( {
					path: `/cortext/v1/collections/${ collectionId }/sub-items`,
					method: 'PUT',
					data: { enabled },
				} );
				if ( result?.sub_items ) {
					rememberAddedField( result.sub_items.parent_field );
				}
				const record = [ 'postType', DOCUMENT_POST_TYPE, collectionId ];
				invalidateResolution( 'getEntityRecord', record );
				notifyCollectionRowsChanged( collectionId );
				await registry
					.resolveSelect( coreStore )
					.getEntityRecord( ...record );
				createSuccessNotice(
					enabled
						? __( 'Sub-items turned on.', 'cortext' )
						: __( 'Sub-items turned off.', 'cortext' ),
					{ id: 'cortext-sub-items-switch', type: 'snackbar' }
				);
			} catch ( error ) {
				createErrorNotice(
					error?.message ??
						( enabled
							? __( "Couldn't turn on sub-items.", 'cortext' )
							: __( "Couldn't turn off sub-items.", 'cortext' ) ),
					{ id: 'cortext-sub-items-switch', type: 'snackbar' }
				);
			} finally {
				isSavingRef.current = false;
				setPending( null );
			}
		},
		[
			collectionId,
			createErrorNotice,
			createSuccessNotice,
			invalidateResolution,
			registry,
		]
	);

	return {
		isOn: pending ?? isSavedOn,
		canEdit,
		setIsOn,
	};
}
