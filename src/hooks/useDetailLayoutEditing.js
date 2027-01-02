import { __ } from '@wordpress/i18n';
import { store as coreStore } from '@wordpress/core-data';
import { useRegistry, useSelect } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { HIDDEN_PROPERTIES_DROP_TARGET } from '../components/RowProperties';
import { TITLE_FIELD_ID } from '../components/dataViewColumns';
import {
	detailFieldsFromEntries,
	detailLayoutMetaFromEntries,
	editableDetailLayout,
	reorderVisibleDetailEntries,
} from './detailLayout';
import saveDetailLayout from './saveDetailLayout';

// `stayingField` keeps its place even when it is hidden.
function entriesWithHiddenLast( entries, stayingField = null ) {
	const safeEntries = Array.isArray( entries ) ? entries : [];
	const staysInPlace = ( entry ) =>
		entry?.visible !== false || entry.field === stayingField;
	return [
		...safeEntries.filter( staysInPlace ),
		...safeEntries.filter( ( entry ) => ! staysInPlace( entry ) ),
	];
}

function reconcileOptimisticEntries( optimisticEntries, currentEntries ) {
	if ( ! Array.isArray( optimisticEntries ) ) {
		return currentEntries;
	}
	const currentByField = new Map(
		( Array.isArray( currentEntries ) ? currentEntries : [] ).map(
			( entry ) => [ entry.field, entry ]
		)
	);
	const optimisticFields = new Set();
	const reconciledEntries = optimisticEntries.filter( ( entry ) => {
		if (
			! currentByField.has( entry.field ) ||
			optimisticFields.has( entry.field )
		) {
			return false;
		}
		optimisticFields.add( entry.field );
		return true;
	} );
	for ( const entry of currentByField.values() ) {
		if ( ! optimisticFields.has( entry.field ) ) {
			reconciledEntries.push( entry );
		}
	}
	return reconciledEntries;
}

function isEntryVisible( entries, fieldId ) {
	return entries.some(
		( entry ) => entry.field === fieldId && entry.visible !== false
	);
}

// Shows or hides a property. The same entries when it already is that way.
function setEntryVisible( entries, fieldId, visible ) {
	return entries.some(
		( entry ) =>
			entry.field === fieldId && ( entry.visible !== false ) !== visible
	)
		? entries.map( ( entry ) =>
				entry.field === fieldId ? { ...entry, visible } : entry
		  )
		: entries;
}

function reorderDetailLayoutEntries( entries, activeField, overField ) {
	const safeEntries = Array.isArray( entries ) ? entries : [];
	const from = safeEntries.findIndex(
		( entry ) => entry.field === activeField
	);
	const isHiddenGroupDrop = overField === HIDDEN_PROPERTIES_DROP_TARGET;
	const firstHiddenIndex = safeEntries.findIndex(
		( entry ) => entry.visible === false
	);
	let to = safeEntries.findIndex( ( entry ) => entry.field === overField );
	if ( isHiddenGroupDrop ) {
		to = firstHiddenIndex === -1 ? safeEntries.length : firstHiddenIndex;
	}
	if ( from < 0 || to < 0 || ( from === to && ! isHiddenGroupDrop ) ) {
		return safeEntries;
	}
	const activeIsHidden = safeEntries[ from ]?.visible === false;
	const overIsHidden = safeEntries[ to ]?.visible === false;
	const shouldHideActive =
		! activeIsHidden && ( isHiddenGroupDrop || overIsHidden );
	const shouldShowActive =
		activeIsHidden && ( isHiddenGroupDrop || ! overIsHidden );
	const nextEntries = [ ...safeEntries ];
	const [ moved ] = nextEntries.splice( from, 1 );
	let nextMoved = moved;
	if ( shouldHideActive ) {
		nextMoved = { ...moved, visible: false };
	} else if ( shouldShowActive ) {
		nextMoved = { ...moved, visible: true };
	}
	const insertAt = isHiddenGroupDrop && from < to ? to - 1 : to;
	nextEntries.splice( insertAt, 0, nextMoved );
	return nextEntries;
}

// Owns one collection's detail-layout editing: which fields show, their order,
// inline and edit-mode reordering, hide/show toggles, and the optimistic save
// to that collection's `cortext_detail_layout`. The `isLayoutEditing` toggle is
// shared (one button drives every group), so a multi-collection row can reorder
// each collection's properties independently. Used by the document-properties
// block for the source collection and by each additional collection group.
export default function useDetailLayoutEditing( {
	collectionId,
	fields = [],
	allFields,
	detailLayoutEntries,
	rowId,
	isLayoutEditing,
} ) {
	const [ optimisticEntries, setOptimisticEntries ] = useState( null );
	const [ saveError, setSaveError ] = useState( null );
	const lastSaveRef = useRef( null );
	const registry = useRegistry();

	const canEditLayout = useSelect(
		( select ) =>
			collectionId
				? select( coreStore ).canUser( 'update', {
						kind: 'postType',
						name: 'crtxt_document',
						id: collectionId,
				  } ) === true
				: false,
		[ collectionId ]
	);
	const isSavingLayout = useSelect(
		( select ) =>
			collectionId
				? select( coreStore ).isSavingEntityRecord(
						'postType',
						'crtxt_document',
						collectionId
				  )
				: false,
		[ collectionId ]
	);

	const visibleFields = useMemo(
		() => ( Array.isArray( fields ) ? fields : [] ),
		[ fields ]
	);
	const layoutFields = useMemo(
		() => ( Array.isArray( allFields ) ? allFields : visibleFields ),
		[ allFields, visibleFields ]
	);
	const layoutPropertyFields = useMemo(
		() => layoutFields.filter( ( field ) => field.id !== TITLE_FIELD_ID ),
		[ layoutFields ]
	);
	const currentEntries = useMemo(
		() =>
			Array.isArray( detailLayoutEntries )
				? detailLayoutEntries
				: layoutPropertyFields.map( ( field ) => ( {
						field: field.id,
						visible: true,
				  } ) ),
		[ layoutPropertyFields, detailLayoutEntries ]
	);

	useEffect( () => {
		setOptimisticEntries( null );
	}, [ collectionId, rowId ] );
	// Clear a stale save error when (re)entering edit mode; errors raised during
	// editing stay visible because this only fires on the transition.
	useEffect( () => {
		if ( isLayoutEditing ) {
			setSaveError( null );
		}
	}, [ isLayoutEditing ] );

	const layoutEntries = useMemo(
		() => reconcileOptimisticEntries( optimisticEntries, currentEntries ),
		[ currentEntries, optimisticEntries ]
	);

	// `change` turns some entries into others. It runs on the ones on screen,
	// and again on the saved ones, which another session may have changed.
	const saveLayoutChange = useCallback(
		async ( change ) => {
			const nextEntries = change( layoutEntries );
			if (
				! collectionId ||
				! canEditLayout ||
				nextEntries === layoutEntries
			) {
				return;
			}
			const save = {};
			lastSaveRef.current = save;
			setOptimisticEntries( nextEntries );
			setSaveError( null );
			try {
				await saveDetailLayout( registry, collectionId, ( saved ) =>
					detailLayoutMetaFromEntries(
						change(
							editableDetailLayout( layoutPropertyFields, saved )
								.entries
						)
					)
				);
			} catch ( error ) {
				setSaveError(
					error?.message ??
						__( "Couldn't save the property layout.", 'cortext' )
				);
			}
			// From here the collection holds it, with what others changed.
			if ( lastSaveRef.current === save ) {
				setOptimisticEntries( null );
			}
		},
		[
			canEditLayout,
			collectionId,
			layoutEntries,
			layoutPropertyFields,
			registry,
		]
	);
	const handleInlineLayoutReorder = useCallback(
		( activeField, overField ) => {
			if ( isSavingLayout ) {
				return;
			}
			saveLayoutChange( ( entries ) =>
				reorderVisibleDetailEntries( entries, activeField, overField )
			);
		},
		[ isSavingLayout, saveLayoutChange ]
	);
	const inlineLayoutFields = useMemo( () => {
		return optimisticEntries
			? detailFieldsFromEntries( layoutFields, layoutEntries )
			: visibleFields;
	}, [ layoutEntries, layoutFields, optimisticEntries, visibleFields ] );
	const layoutEditingFields = useMemo( () => {
		const fieldsById = new Map(
			layoutFields.map( ( field ) => [ field.id, field ] )
		);
		return entriesWithHiddenLast( layoutEntries )
			.map( ( entry ) => {
				const field = fieldsById.get( entry.field );
				return field
					? {
							...field,
							cortextDetailVisible: entry.visible !== false,
					  }
					: null;
			} )
			.filter( Boolean );
	}, [ layoutEntries, layoutFields ] );
	const handleLayoutEditReorder = useCallback(
		( activeField, overField ) => {
			const reorder = ( entries, stayingField ) => {
				const ordered = entriesWithHiddenLast( entries, stayingField );
				const next = reorderDetailLayoutEntries(
					ordered,
					activeField,
					overField
				);
				return next === ordered ? entries : next;
			};
			// Dropping among the hidden ones hides it. That is settled here,
			// whatever happened to the property it was dropped on.
			const isVisible = isEntryVisible(
				reorder( layoutEntries ),
				activeField
			);
			saveLayoutChange( ( entries ) =>
				setEntryVisible(
					reorder( entries, isVisible ? overField : null ),
					activeField,
					isVisible
				)
			);
		},
		[ layoutEntries, saveLayoutChange ]
	);
	const handleLayoutVisibilityToggle = useCallback(
		( fieldId ) => {
			const isVisible = ! isEntryVisible( layoutEntries, fieldId );
			saveLayoutChange( ( entries ) =>
				setEntryVisible( entries, fieldId, isVisible )
			);
		},
		[ layoutEntries, saveLayoutChange ]
	);

	const isLayoutEditingEnabled = isLayoutEditing && canEditLayout;
	const propertyFieldsForDisplay = isLayoutEditingEnabled
		? layoutEditingFields
		: inlineLayoutFields;
	const visiblePropertyCount = inlineLayoutFields.filter(
		( field ) => field.id !== TITLE_FIELD_ID
	).length;
	let layoutReorderHandler;
	if ( isLayoutEditingEnabled ) {
		layoutReorderHandler = handleLayoutEditReorder;
	} else if ( canEditLayout ) {
		layoutReorderHandler = handleInlineLayoutReorder;
	}
	const layoutVisibilityHandler = isLayoutEditingEnabled
		? handleLayoutVisibilityToggle
		: undefined;
	return {
		propertyFieldsForDisplay,
		layoutReorderHandler,
		layoutVisibilityHandler,
		canEditLayout,
		isLayoutEditingEnabled,
		saveError,
		visiblePropertyCount,
		hasLayoutProperties: layoutPropertyFields.length > 0,
	};
}
