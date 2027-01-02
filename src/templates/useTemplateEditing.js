import { store as coreStore, useEntityRecord } from '@wordpress/core-data';
import { useRegistry } from '@wordpress/data';
import { useCallback, useMemo, useRef, useState } from '@wordpress/element';

import { rowDocumentFieldPayload } from '../components/rowDocumentMutations';
import { DOCUMENT_CHANGED_ERROR } from '../folder/fileRevision';
import useCollectionFields from '../hooks/useCollectionFields';
import {
	TEMPLATE_META_FIELD_VALUES,
	TEMPLATE_POST_TYPE,
	saveTemplateFieldValues,
	templateCollectionId,
} from './actions';

const EMPTY_VALUES = {};
const EMPTY_FIELDS = [];
const NOOP = () => {};

/**
 * What the editor needs to show a template's properties and save them back
 * into the template, which keeps them as defaults instead of row values.
 *
 * @param {?Object} template Template record, or null when the editor holds
 *                           something else.
 * @return {Object} `isTemplate`, `isRowTemplate`, `collectionId`,
 *                  `collection`, `fields`, `traits`, `fallbackRecord` and the
 *                  `mutationContext` that saves the properties.
 */
export default function useTemplateEditing( template ) {
	const isTemplate = Boolean( template );
	const collectionId = templateCollectionId( template );
	const isRowTemplate = Boolean( collectionId );
	const { fields: collectionFields } = useCollectionFields( collectionId );
	const { record: collection } = useEntityRecord(
		'postType',
		'crtxt_document',
		collectionId ?? 0,
		{ enabled: Boolean( collectionId ) }
	);

	const templateId = template?.id ?? null;
	// A property being saved shows its new value until the save lands in the
	// record. The editor stays mounted from one template to the next, so the
	// values in flight belong to the template they were saved for.
	const [ pending, setPending ] = useState( null );
	const pendingValues =
		pending?.templateId === templateId ? pending.values : null;
	// Values whose save was refused, because the template changed somewhere
	// else, wait as unsaved edits of it.
	const { editedRecord } = useEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		templateId ?? 0,
		{ enabled: isRowTemplate }
	);
	const savedValues = isRowTemplate
		? ( editedRecord?.meta ?? template.meta )?.[
				TEMPLATE_META_FIELD_VALUES
		  ] ?? EMPTY_VALUES
		: EMPTY_VALUES;
	const fieldValues = pendingValues ?? savedValues;
	// A save replaces the whole map, so saves run in order and each builds on
	// the values the one before it left.
	const registry = useRegistry();
	const saveChainRef = useRef( Promise.resolve() );

	// Only properties a template can fill in: system ones, rollups and
	// formulas are read-only and would only list empty rows.
	const fields = useMemo(
		() =>
			isRowTemplate && collectionFields
				? collectionFields.filter(
						( field ) => field.editable !== false
				  )
				: EMPTY_FIELDS,
		[ collectionFields, isRowTemplate ]
	);

	// A template isn't a stored document, so it has no traits to load. A row
	// template shows its collection's properties; the others show none.
	const traits = useMemo(
		() =>
			collection
				? [
						{
							id: collection.id,
							title: collection.title?.raw ?? '',
							singular_name:
								collection.meta?.cortext_singular_name ?? '',
						},
				  ]
				: [],
		[ collection ]
	);

	const fallbackRecord = useMemo(
		() =>
			template
				? {
						...template,
						meta: fieldValues,
						cortext_hydrated_meta:
							template.cortext_hydrated_meta ?? {},
				  }
				: null,
		[ fieldValues, template ]
	);

	const saveTemplateField = useCallback(
		( rowId, fieldId, value ) => {
			const save = async () => {
				const entity = [ 'postType', TEMPLATE_POST_TYPE, rowId ];
				const core = registry.select( coreStore );
				const nextValues = {
					...core.getEditedEntityRecord( ...entity )?.meta?.[
						TEMPLATE_META_FIELD_VALUES
					],
					// People come with their guests, and a place with its
					// coordinates, each under its own key.
					...rowDocumentFieldPayload( fieldId, value ).meta,
				};
				if (
					core.getEntityRecordNonTransientEdits( ...entity )?.meta
				) {
					// Saving those edits would bring the old value back, so this
					// one goes with them.
					registry.dispatch( coreStore ).editEntityRecord(
						...entity,
						{
							meta: {
								[ TEMPLATE_META_FIELD_VALUES ]: nextValues,
							},
						},
						{ undoIgnore: true }
					);
					throw Object.assign(
						new Error( 'Waits for the unsaved edits.' ),
						{ code: DOCUMENT_CHANGED_ERROR }
					);
				}
				setPending( { templateId: rowId, values: nextValues } );
				// Cleared by its own values, so it clears even when the editor
				// has moved on to another template meanwhile.
				const clearPending = () =>
					setPending( ( current ) =>
						current?.values === nextValues ? null : current
					);
				let saved;
				try {
					saved = await saveTemplateFieldValues( rowId, nextValues );
				} finally {
					clearPending();
				}
				return {
					id: rowId,
					meta: saved.values,
					cortext_hydrated_meta: saved.hydrated,
				};
			};
			const request = saveChainRef.current.then( save, save );
			saveChainRef.current = request.catch( NOOP );
			return request;
		},
		[ registry ]
	);

	const mutationContext = useMemo(
		() => ( {
			saveRowField: isRowTemplate ? saveTemplateField : null,
			canEditCells: true,
			optionOverrides: {},
			updateFieldOptions: NOOP,
			formatOverrides: {},
			updateFieldFormat: NOOP,
			refreshRows: NOOP,
		} ),
		[ isRowTemplate, saveTemplateField ]
	);

	return {
		isTemplate,
		isRowTemplate,
		templateId,
		collectionId,
		collection: collection ?? null,
		fields,
		traits,
		fallbackRecord,
		mutationContext,
	};
}
