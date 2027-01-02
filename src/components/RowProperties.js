/**
 * Property panel for a row document. It renders one row per collection field
 * with the edit control that matches the field type. Row detail chrome and the
 * locked document-properties editor block both mount this. The block's public
 * markup comes from `DocumentPropertiesBlock::render()` in PHP.
 *
 * Reads the post's edited title and initial meta from `editorStore` so the
 * live values stay in sync with the locked `core/post-title` block above.
 * Row property edits save as minimal REST patches, not through the post
 * autosave.
 */

import { speak } from '@wordpress/a11y';
import apiFetch from '@wordpress/api-fetch';
import { Button, CheckboxControl } from '@wordpress/components';
import { useMergeRefs, useViewportMatch } from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useRegistry, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import {
	Fragment,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { dragHandle, external, seen, unseen } from '@wordpress/icons';
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	pointerWithin,
	useDroppable,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	SortableContext,
	defaultAnimateLayoutChanges,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable';

import {
	DateEditor,
	RowMutationContext,
	SelectEditor,
	formatDisplay,
} from './EditableCell';
import { TITLE_FIELD_ID } from './dataViewColumns';
import { DOCUMENT_CHANGED_ERROR } from '../folder/fileRevision';
import { getEditedPostType, onUpToDate } from '../folder/openEditors';
import { TEMPLATE_META_FIELD_VALUES } from '../templates/constants';
import FieldActionsMenu from './fields/FieldActionsMenu';
import RollupInvalidHint from './fields/RollupInvalidHint';
import { FieldTypeIcon } from './fields/fieldTypes';
import Infotip from './Infotip';
import MultiselectEdit from './MultiselectEdit';
import FilesEdit from './fields/FilesEdit';
import PersonEdit from './fields/PersonEdit';
import PlaceEditor from './fields/PlaceEditor';
import LoadedUrlLink from './fields/UrlLink';
import UrlPropertyControl from './fields/UrlPropertyControl';
import { toRecordId } from '../hooks/fieldIds';
import { elementsFromOptions } from '../hooks/optionElements';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import useRelationTargetStatuses from '../hooks/useRelationTargetStatuses';
import useClaimEditingKeys from '../hooks/useClaimEditingKeys';
import { useSaveRowDocumentField } from './rowDocumentMutations';
import { isComposingEvent } from '../utils/keyboard';
import { linkAddress, showsUrlTitle } from '../utils/urlLabel';
import { useActiveEditor } from './ActiveEditorContext';
import { changedProperties } from './revisionPropertyChanges';
import { useRevisionProperties } from './RevisionPropertiesContext';
import {
	isRowDetailFieldEditable,
	isValidNumberDraft,
	parseNumberPropertyValue,
	relationTargetCollectionId,
	rowDetailDisplayFieldType as displayFieldType,
	rowDetailFieldType as fieldType,
	splitPropertyPatch,
	usesHydratedValue,
	valueForField,
} from './rowDetailUtils';
import RelationEditor from './relations/RelationEditor';
import useDropLanding from '../hooks/useDropLanding';
import dragAnnouncements from './dragAnnouncements';
import { DROP_MOVE_DURATION, DROP_RETURN_DURATION } from './dropLanding';
import { withRelationTargetStatuses } from './relations/relationUtils';
import {
	isPlaceValue,
	placeCoordsKey,
	placeAddressKey,
	placeDetails,
	placeMapUrl,
	placeText,
} from '../utils/place';

const selectMetaEdits = ( select, rowId ) =>
	select( coreStore ).getEntityRecordNonTransientEdits(
		'postType',
		getEditedPostType( rowId ),
		rowId
	)?.meta;

export const HIDDEN_PROPERTIES_DROP_TARGET =
	'cortext-row-properties-hidden-drop-target';
const ROW_PROPERTY_SAVE_DEBOUNCE_MS = 500;

function rowPropertiesCollisionDetection( args ) {
	const pointerCollisions = pointerWithin( args );
	const hiddenDropTarget = pointerCollisions.find(
		( collision ) => collision.id === HIDDEN_PROPERTIES_DROP_TARGET
	);
	return hiddenDropTarget ? [ hiddenDropTarget ] : closestCenter( args );
}

function emptyLabel() {
	return (
		<span className="cortext-row-detail__empty-value">
			{ __( 'Empty', 'cortext' ) }
		</span>
	);
}

function ReadOnlyProperty( {
	value,
	coords,
	address,
	rowId,
	urlMeta,
	canLoadUrlTitle = false,
	type,
	elements,
	format,
	field,
	collectionId,
	isStatic = false,
	onSaved,
} ) {
	if ( field?.cortextRollupInvalid ) {
		return (
			<div className="cortext-row-detail__readonly">
				<RollupInvalidHint
					recordId={ field.cortextRecordId }
					reason={ field.cortextRollupInvalid }
					collectionId={ collectionId }
					isStatic={ isStatic }
					onSaved={ onSaved }
				/>
			</div>
		);
	}
	const display =
		showsUrlTitle( type, format ) && linkAddress( value ) ? (
			<LoadedUrlLink
				rowId={ rowId }
				fieldId={ field.id }
				value={ value }
				meta={ urlMeta }
				canLoad={ canLoadUrlTitle }
			/>
		) : (
			formatDisplay( value, type, {
				elements,
				format,
				coords,
				address,
			} )
		);
	return (
		<div className="cortext-row-detail__readonly">
			{ display === '' ? emptyLabel() : display }
		</div>
	);
}

function EmptyHiddenPropertiesDropZone( { placeholderHeight } ) {
	const { isOver, setNodeRef } = useDroppable( {
		id: HIDDEN_PROPERTIES_DROP_TARGET,
	} );
	return (
		<div
			ref={ setNodeRef }
			className="cortext-row-detail__property-hidden-dropzone-wrap"
		>
			{ placeholderHeight ? (
				<div
					className="cortext-row-detail__property-hidden-placeholder"
					style={ { height: placeholderHeight } }
				/>
			) : null }
			<div className="cortext-row-detail__property-hidden-separator">
				<span>{ __( 'Hidden properties', 'cortext' ) }</span>
			</div>
			<div
				className={
					'cortext-row-detail__property-hidden-dropzone' +
					( isOver ? ' is-over' : '' )
				}
				aria-label={ __(
					'Drop properties here to hide them',
					'cortext'
				) }
			/>
		</div>
	);
}

function RowPropertyDragOverlay( {
	data,
	field,
	formatOverrides,
	localFormatOverrides,
	localOptionOverrides,
	optionOverrides,
	width,
} ) {
	if ( ! field ) {
		return null;
	}
	const type = fieldType( field );
	const displayType = displayFieldType( field );
	const value = valueForField( field, data );
	const elements =
		localOptionOverrides?.[ field.id ] ??
		optionOverrides?.[ field.id ] ??
		field.cortextElements ??
		field.elements ??
		[];
	let format = field.cortextFormat;
	if ( formatOverrides?.[ field.id ] !== undefined ) {
		format = formatOverrides[ field.id ];
	}
	if ( localFormatOverrides?.[ field.id ] !== undefined ) {
		format = localFormatOverrides[ field.id ];
	}
	let propertyIcon = null;
	if ( isCollectionField( field ) ) {
		propertyIcon = (
			<FieldTypeIcon
				type={ field.cortextIconType ?? type }
				className="cortext-row-detail__property-type-icon"
			/>
		);
	}
	return (
		<div
			className="cortext-row-detail__property cortext-row-detail__property--layout-editing cortext-row-detail__property-drag-overlay"
			style={ width ? { width } : undefined }
		>
			<div className="cortext-row-detail__property-label">
				<span className="cortext-row-detail__property-label-icon-slot">
					<span
						className="cortext-row-detail__property-layout-chip components-button"
						aria-hidden="true"
					/>
					{ propertyIcon }
				</span>
				<span className="cortext-row-detail__property-label-content">
					<span className="cortext-row-detail__property-label-text">
						{ field.label }
					</span>
				</span>
			</div>
			<div className="cortext-row-detail__property-value">
				<div className="cortext-row-detail__property-value-content">
					<ReadOnlyProperty
						value={ value }
						type={ displayType }
						elements={ elements }
						format={ format }
						field={ field }
						rowId={ data.editContext?.rowId }
						urlMeta={ data.urlMeta }
						isStatic
					/>
				</div>
			</div>
		</div>
	);
}

function HiddenPropertiesSeparator() {
	const { setNodeRef, transform, transition } = useSortable( {
		id: HIDDEN_PROPERTIES_DROP_TARGET,
	} );
	const style = {
		transform: transformToString( transform ),
		transition,
	};
	return (
		<div
			ref={ setNodeRef }
			style={ style }
			className="cortext-row-detail__property-hidden-separator"
		>
			<span>{ __( 'Hidden properties', 'cortext' ) }</span>
		</div>
	);
}

function isCollectionField( field ) {
	return (
		field?.id?.startsWith?.( 'field-' ) &&
		Boolean( field.cortextRecordId ?? field.recordId )
	);
}

function withoutKey( object, key ) {
	const next = { ...( object ?? {} ) };
	delete next[ key ];
	return next;
}

function saveErrorMessage( error ) {
	return error?.message || __( "Couldn't save this value.", 'cortext' );
}

function shouldDebouncePropertySave( field ) {
	const type = fieldType( field );
	return [ 'text', 'email', 'phone', 'url', 'number' ].includes( type );
}

function savedMetaValue( updated, fieldId, fallback ) {
	if (
		updated?.meta &&
		Object.prototype.hasOwnProperty.call( updated.meta, fieldId )
	) {
		return updated.meta[ fieldId ];
	}
	return fallback;
}

function savedHydratedMetaValue( updated, fieldId, fallback ) {
	if (
		updated?.cortext_hydrated_meta &&
		Object.prototype.hasOwnProperty.call(
			updated.cortext_hydrated_meta,
			fieldId
		)
	) {
		return updated.cortext_hydrated_meta[ fieldId ];
	}
	if (
		updated?.meta &&
		Object.prototype.hasOwnProperty.call( updated.meta, fieldId )
	) {
		return updated.meta[ fieldId ];
	}
	return fallback;
}

function savedTitleValue( updated, fallback ) {
	return updated?.title?.raw ?? updated?.title?.rendered ?? fallback ?? '';
}

function stableValueString( value ) {
	if ( Array.isArray( value ) ) {
		return `[${ value.map( stableValueString ).join( ',' ) }]`;
	}
	if ( value && typeof value === 'object' ) {
		return `{${ Object.keys( value )
			.sort()
			.map( ( key ) => `${ key }:${ stableValueString( value[ key ] ) }` )
			.join( ',' ) }}`;
	}
	return JSON.stringify( value );
}

function propertyValuesEqual( first, second ) {
	if ( Object.is( first, second ) ) {
		return true;
	}
	if (
		first === null ||
		first === undefined ||
		second === null ||
		second === undefined
	) {
		return ( first ?? '' ) === ( second ?? '' );
	}
	if ( typeof first !== 'object' && typeof second !== 'object' ) {
		return String( first ) === String( second );
	}
	return stableValueString( first ) === stableValueString( second );
}

function relationConfigForField( field ) {
	return {
		targetCollectionId: relationTargetCollectionId( field ),
		multiple: field.relation?.multiple ?? field.relationMultiple ?? true,
	};
}

function EditablePropertyText( { label, inputMode, value, onChange } ) {
	const textValue =
		value === null || value === undefined ? '' : String( value );
	const [ draft, setDraft ] = useState( textValue );
	const [ isFocused, setIsFocused ] = useState( false );
	// The value when the field took focus, which Escape goes back to.
	const focusValueRef = useRef( textValue );
	const controlRef = useRef( null );
	const resizeControl = useCallback( () => {
		const control = controlRef.current;
		if ( ! control ) {
			return;
		}
		const width =
			control.getBoundingClientRect?.().width ?? control.clientWidth;
		control.style.height = '30px';
		if ( ! Number.isFinite( width ) || width < 24 ) {
			return;
		}
		control.style.height = `${ Math.max( 30, control.scrollHeight ) }px`;
	}, [] );

	useEffect( () => {
		if ( ! isFocused ) {
			setDraft( textValue );
		}
	}, [ isFocused, textValue ] );

	useLayoutEffect( () => {
		resizeControl();
	}, [ draft, resizeControl ] );

	useLayoutEffect( () => {
		const control = controlRef.current;
		if (
			! control ||
			typeof window === 'undefined' ||
			typeof window.ResizeObserver === 'undefined'
		) {
			return undefined;
		}
		let frame = null;
		const scheduleResize = () => {
			if ( frame ) {
				window.cancelAnimationFrame( frame );
			}
			frame = window.requestAnimationFrame( () => {
				frame = null;
				resizeControl();
			} );
		};
		const observer = new window.ResizeObserver( scheduleResize );
		observer.observe( control );
		scheduleResize();
		return () => {
			observer.disconnect();
			if ( frame ) {
				window.cancelAnimationFrame( frame );
			}
		};
	}, [ resizeControl ] );

	return (
		<textarea
			aria-label={ label }
			ref={ controlRef }
			className="cortext-row-detail__property-editable-text"
			inputMode={ inputMode }
			placeholder={ isFocused ? '' : __( 'Empty', 'cortext' ) }
			rows={ 1 }
			value={ draft }
			onBlur={ () => setIsFocused( false ) }
			onChange={ ( event ) => {
				const next = event.currentTarget.value.replace(
					/[\r\n]+/g,
					' '
				);
				setDraft( next );
				onChange( next );
			} }
			onFocus={ () => {
				focusValueRef.current = draft;
				setIsFocused( true );
			} }
			onKeyDown={ ( event ) => {
				if ( isComposingEvent( event ) ) {
					return;
				}
				if ( event.key === 'Enter' ) {
					event.preventDefault();
				} else if (
					event.key === 'Escape' &&
					draft !== focusValueRef.current
				) {
					setDraft( focusValueRef.current );
					onChange( focusValueRef.current );
					speak( __( 'Edit cancelled.', 'cortext' ) );
				}
			} }
		/>
	);
}

function EditableNumberPropertyText( { label, value, format, onChange } ) {
	const textValue =
		value === null || value === undefined ? '' : String( value );
	const inputRef = useRef( null );
	const committedTextRef = useRef( textValue );
	const committedValueRef = useRef( value ?? null );
	// The value when the field took focus, which Escape goes back to.
	const focusValueRef = useRef( value ?? null );
	const [ draft, setDraft ] = useState( textValue );
	const [ isFocused, setIsFocused ] = useState( false );
	const formattedDisplay = useMemo( () => {
		if ( textValue === '' || ! format ) {
			return textValue;
		}
		return formatDisplay( value, 'number', { format } );
	}, [ format, textValue, value ] );
	const formattedValue =
		typeof formattedDisplay === 'string' ? formattedDisplay : textValue;
	const hasRichDisplay =
		formattedDisplay !== '' && typeof formattedDisplay !== 'string';
	const showRawInputValue = useCallback(
		( input ) => {
			input.value = textValue;
			setDraft( textValue );
			setIsFocused( true );
		},
		[ textValue ]
	);
	const focusRawInputValue = useCallback(
		( input ) => {
			showRawInputValue( input );
			input.focus();
			input.select();
		},
		[ showRawInputValue ]
	);
	const handleInputInteractionStart = useCallback(
		( event ) => {
			event.stopPropagation();
			if (
				! isFocused ||
				event.currentTarget.ownerDocument.activeElement !==
					event.currentTarget
			) {
				focusRawInputValue( event.currentTarget );
			}
		},
		[ focusRawInputValue, isFocused ]
	);
	const stopInputPropagation = useCallback( ( event ) => {
		event.stopPropagation();
	}, [] );

	useEffect( () => {
		committedTextRef.current = textValue;
		committedValueRef.current = value ?? null;

		if ( ! isFocused ) {
			setDraft( textValue );
		}
	}, [ isFocused, textValue, value ] );

	useLayoutEffect( () => {
		if ( isFocused ) {
			inputRef.current?.focus();
			inputRef.current?.select();
		}
	}, [ isFocused ] );

	const commitDraft = useCallback(
		( nextDraft ) => {
			if ( ! isValidNumberDraft( nextDraft ) ) {
				return;
			}

			setDraft( nextDraft );
			const parsed = parseNumberPropertyValue( nextDraft );

			if ( parsed.complete ) {
				const normalized =
					parsed.value === null ? '' : String( parsed.value );
				if ( ! Object.is( parsed.value, committedValueRef.current ) ) {
					onChange( parsed.value );
				}
				committedValueRef.current = parsed.value;
				committedTextRef.current = normalized;
			}
		},
		[ onChange ]
	);

	if ( hasRichDisplay && ! isFocused ) {
		return (
			<Button
				className="cortext-row-detail__property-trigger"
				variant="tertiary"
				onMouseDown={ stopInputPropagation }
				onPointerDown={ stopInputPropagation }
				onClick={ ( event ) => {
					event.stopPropagation();
					setDraft( textValue );
					setIsFocused( true );
				} }
				aria-label={ label }
			>
				{ formattedDisplay }
			</Button>
		);
	}

	return (
		<input
			ref={ inputRef }
			aria-label={ label }
			className="cortext-row-detail__property-editable-text"
			inputMode="decimal"
			placeholder={ isFocused ? '' : __( 'Empty', 'cortext' ) }
			type="text"
			value={ isFocused ? draft : formattedValue }
			onClick={ stopInputPropagation }
			onBlur={ () => {
				setIsFocused( false );
				const parsed = parseNumberPropertyValue( draft );

				if ( parsed.valid && parsed.complete ) {
					setDraft(
						parsed.value === null ? '' : String( parsed.value )
					);
					return;
				}

				setDraft( committedTextRef.current );
			} }
			onChange={ ( event ) => commitDraft( event.currentTarget.value ) }
			onMouseDown={ handleInputInteractionStart }
			onPointerDown={ handleInputInteractionStart }
			onFocus={ ( event ) => {
				focusValueRef.current = committedValueRef.current;
				// The resting value may include formatting (for example
				// thousands separators). Swap the DOM value immediately so
				// keyboard input after focus edits the raw number.
				showRawInputValue( event.currentTarget );
			} }
			onKeyDown={ ( event ) => {
				if ( event.key !== 'Escape' || isComposingEvent( event ) ) {
					return;
				}
				const focusValue = focusValueRef.current;
				const focusText =
					focusValue === null ? '' : String( focusValue );
				if ( draft === focusText ) {
					return;
				}
				setDraft( focusText );
				if ( ! Object.is( committedValueRef.current, focusValue ) ) {
					onChange( focusValue );
					committedValueRef.current = focusValue;
					committedTextRef.current = focusText;
				}
				speak( __( 'Edit cancelled.', 'cortext' ) );
			} }
		/>
	);
}

function PropertyControl( {
	field,
	rowId,
	value,
	coords,
	address,
	urlMeta,
	canLoadUrlTitle,
	elements,
	relation,
	onChange,
	onHydratedChange,
	onOptionsSaved,
	onRowsChanged,
} ) {
	const type = fieldType( field );
	const label = field.label;

	if ( type === 'checkbox' ) {
		return (
			<CheckboxControl
				label=""
				aria-label={ label }
				checked={ Boolean( value ) }
				onChange={ ( next ) => onChange( next ) }
				__nextHasNoMarginBottom
			/>
		);
	}

	if ( type === 'number' ) {
		return (
			<EditableNumberPropertyText
				label={ label }
				value={ value }
				format={ field.cortextFormat }
				onChange={ onChange }
			/>
		);
	}

	if ( type === 'select' ) {
		return (
			<SelectEditor
				recordId={ field.cortextRecordId ?? toRecordId( field.id ) }
				value={ value }
				elements={ elements }
				onCommit={ ( next ) => {
					onChange( next );
					return true;
				} }
				onOptionsSaved={ onOptionsSaved }
				onRowsChanged={ onRowsChanged }
				label={ label }
				defaultOpen={ false }
				triggerClassName="cortext-row-detail__property-trigger cortext-select-edit__toggle"
				placeholder={ __( 'Empty', 'cortext' ) }
			/>
		);
	}

	if ( type === 'multiselect' ) {
		return (
			<MultiselectEdit
				recordId={ field.cortextRecordId ?? toRecordId( field.id ) }
				value={ Array.isArray( value ) ? value : [] }
				elements={ elements }
				onSave={ onChange }
				onOptionsSaved={ onOptionsSaved }
				onRowsChanged={ onRowsChanged }
				label={ label }
				defaultOpen={ false }
				triggerClassName="cortext-row-detail__property-trigger cortext-multiselect-edit__toggle"
			/>
		);
	}

	if ( type === 'date' || type === 'datetime' ) {
		return (
			<DateEditor
				value={ value }
				type={ type }
				format={ field.cortextFormat }
				onCommit={ ( next ) => {
					onChange( next );
					return true;
				} }
				label={ label }
				defaultOpen={ false }
				triggerClassName="cortext-row-detail__property-trigger cortext-date-edit__toggle"
				emptyLabel={ __( 'Empty', 'cortext' ) }
				contentClassName="cortext-row-detail__date-popover"
				closeOnCommit={ false }
			/>
		);
	}

	if ( type === 'place' ) {
		const text = placeText( value );
		return (
			<div className="cortext-row-detail__place">
				<PlaceEditor
					value={ value }
					coords={ coords }
					address={ address }
					onCommit={ onChange }
					label={ label }
					defaultOpen={ false }
					triggerClassName="cortext-row-detail__property-trigger cortext-place-edit__toggle"
					emptyLabel={ __( 'Empty', 'cortext' ) }
				/>
				{ text ? (
					<Button
						icon={ external }
						size="small"
						href={ placeMapUrl(
							text,
							isPlaceValue( value ) ? value.coords : coords
						) }
						target="_blank"
						rel="noopener noreferrer"
						label={ __( 'Open in OpenStreetMap', 'cortext' ) }
					/>
				) : null }
			</div>
		);
	}

	if ( type === 'relation' ) {
		return (
			<RelationEditor
				value={ Array.isArray( value ) ? value : [] }
				relation={ relation }
				onSave={ onHydratedChange }
				onCancel={ () => {} }
				label={ label }
				defaultOpen={ false }
			/>
		);
	}

	if ( type === 'files' ) {
		return (
			<FilesEdit
				rowId={ rowId }
				value={ value }
				onSave={ onHydratedChange }
				label={ label }
				defaultOpen={ false }
				triggerClassName="cortext-row-detail__property-trigger cortext-files-edit__toggle"
			/>
		);
	}

	if ( type === 'person' ) {
		return (
			<PersonEdit
				rowId={ rowId }
				value={ value }
				single={ field.cortextFormat?.person_single === true }
				onSave={ onHydratedChange }
				label={ label }
				defaultOpen={ false }
				triggerClassName="cortext-row-detail__property-trigger cortext-person-edit__toggle"
			/>
		);
	}

	if ( showsUrlTitle( type, field.cortextFormat ) ) {
		return (
			<UrlPropertyControl
				label={ label }
				rowId={ rowId }
				fieldId={ field.id }
				value={ value }
				meta={ urlMeta }
				canLoad={ canLoadUrlTitle }
				onChange={ onChange }
			/>
		);
	}

	let textInputMode;
	if ( type === 'email' ) {
		textInputMode = 'email';
	} else if ( type === 'url' ) {
		textInputMode = 'url';
	} else if ( type === 'phone' ) {
		textInputMode = 'tel';
	}

	return (
		<EditablePropertyText
			label={ label }
			inputMode={ textInputMode }
			value={ value ?? '' }
			onChange={ onChange }
		/>
	);
}

function PropertyLabel( {
	collectionId,
	field,
	onFieldOptionsSaved,
	onFieldFormatSaved,
	onRowsChanged,
} ) {
	const recordId = field.cortextRecordId ?? toRecordId( field.id );
	const description = field.description?.trim() ?? '';
	if ( ! collectionId || ! recordId ) {
		return (
			<>
				<span className="cortext-row-detail__property-label-text">
					{ field.label }
				</span>
				{ description ? (
					<Infotip
						description={ description }
						label={ sprintf(
							/* translators: %s: property name */
							__( 'About %s', 'cortext' ),
							field.label
						) }
						placement="bottom"
					/>
				) : null }
			</>
		);
	}

	const configureLabel = sprintf(
		/* translators: %s: property name. */
		__( 'Configure %s property', 'cortext' ),
		field.label
	);

	return (
		<FieldActionsMenu
			recordId={ recordId }
			collectionId={ collectionId }
			field={ field }
			className="cortext-row-detail__property-label-actions"
			triggerButton={
				<Button
					className="cortext-row-detail__property-label-button"
					variant="tertiary"
					label={ configureLabel }
				/>
			}
			triggerContent={
				<span className="cortext-row-detail__property-label-content">
					<span className="cortext-row-detail__property-label-text">
						{ field.label }
					</span>
				</span>
			}
			onFieldOptionsSaved={ onFieldOptionsSaved }
			onFieldFormatSaved={ onFieldFormatSaved }
			onRowsChanged={ onRowsChanged }
		/>
	);
}

function transformToString( transform ) {
	if ( ! transform ) {
		return undefined;
	}
	const { x = 0, y = 0, scaleX = 1, scaleY = 1 } = transform;
	return `translate3d(${ x }px, ${ y }px, 0) scaleX(${ scaleX }) scaleY(${ scaleY })`;
}

// The dropped property waits hidden while its copy lands on its place, so it
// goes there at once instead of sliding under the copy.
function animateUnlessDropped( args ) {
	return args.wasDragging ? false : defaultAnimateLayoutChanges( args );
}

function skipSortableLayoutAnimation() {
	return false;
}

function blurActiveLayoutChip( node ) {
	const activeElement = node?.ownerDocument?.activeElement;
	if (
		activeElement?.classList?.contains(
			'cortext-row-detail__property-layout-chip'
		)
	) {
		activeElement.blur();
	}
}

function measuredElementWidth( node ) {
	const width = node?.getBoundingClientRect?.().width;
	return Number.isFinite( width ) && width > 0 ? width : null;
}

function measuredElementHeight( node ) {
	const height = node?.getBoundingClientRect?.().height;
	return Number.isFinite( height ) && height > 0 ? height : null;
}

function findPropertyElement( container, fieldId ) {
	if ( ! container || ! fieldId ) {
		return null;
	}
	return (
		Array.from(
			container.querySelectorAll( '[data-cortext-property-id]' )
		).find(
			( node ) => node.dataset.cortextPropertyId === String( fieldId )
		) ?? null
	);
}

function RowProperty( {
	canReorderLayout,
	collectionId,
	data,
	field,
	formatOverrides,
	handleFieldFormatSaved,
	handleFieldOptionsSaved,
	isLayoutEditing,
	isSaveLocked,
	isDragging,
	isCollapsedForHiddenDrop,
	localFormatOverrides,
	localOptionOverrides,
	onLayoutVisibilityToggle,
	optionOverrides,
	refreshComputedValue,
	refreshRows,
	reorderAttributes,
	reorderListeners,
	rowRef,
	rowId,
	rowStyle,
	saveError,
	update,
	updateHydratedField,
} ) {
	const relation = relationConfigForField( field );
	const revisionProperties = useRevisionProperties();
	const isRevisionModified =
		Boolean( revisionProperties?.previousMeta ) &&
		changedProperties(
			[ field ],
			revisionProperties.previousMeta,
			revisionProperties.meta
		).length > 0;
	const editContext = { collectionId, rowId };
	const isEditable =
		! isSaveLocked && isRowDetailFieldEditable( field, editContext );
	const value = valueForField( field, data );
	const type = fieldType( field );
	const displayType = displayFieldType( field );
	const isVisibleInLayout = field.cortextDetailVisible !== false;
	// A rollup's value comes from the server, so changing its settings also
	// refetches this row's value for it.
	const onFieldChanged =
		type === 'rollup'
			? () => {
					refreshComputedValue?.( field.id );
					refreshRows?.();
			  }
			: refreshRows;
	const elements =
		localOptionOverrides?.[ field.id ] ??
		optionOverrides?.[ field.id ] ??
		field.cortextElements ??
		field.elements ??
		[];
	let format = field.cortextFormat;
	if ( formatOverrides?.[ field.id ] !== undefined ) {
		format = formatOverrides[ field.id ];
	}
	if ( localFormatOverrides?.[ field.id ] !== undefined ) {
		format = localFormatOverrides[ field.id ];
	}
	const displayField =
		elements !== field.cortextElements || format !== field.cortextFormat
			? {
					...field,
					cortextElements: elements,
					cortextFormat: format,
			  }
			: field;
	let propertyIcon = null;
	if ( isCollectionField( field ) ) {
		propertyIcon = (
			<FieldTypeIcon
				type={ field.cortextIconType ?? type }
				className="cortext-row-detail__property-type-icon"
			/>
		);
	}
	// With changes shown, a property that changed since the revision before
	// also shows what it held then, crossed out like removed text. Relations,
	// files and people only kept IDs then, so they keep just the outline.
	let previousDisplay = null;
	if ( isRevisionModified && ! usesHydratedValue( field ) ) {
		const previousMeta = revisionProperties.previousMeta;
		previousDisplay = formatDisplay(
			previousMeta[ field.id ] ?? null,
			displayType,
			{
				elements,
				format,
				...placeDetails( previousMeta, field.id ),
			}
		);
	}
	// A title belongs to the saved address of the current version.
	const canLoadUrlTitle =
		Boolean( rowId ) &&
		! revisionProperties?.meta &&
		! data.unsavedFieldIds.includes( field.id );
	let propertyValue = (
		<ReadOnlyProperty
			value={ value }
			rowId={ rowId }
			urlMeta={ data.urlMeta }
			canLoadUrlTitle={ canLoadUrlTitle }
			{ ...placeDetails( data.meta, field.id ) }
			type={ displayType }
			elements={ elements }
			format={ format }
			field={ field }
			collectionId={ collectionId }
			onSaved={ onFieldChanged }
		/>
	);
	if ( isEditable ) {
		propertyValue = (
			<PropertyControl
				field={ displayField }
				rowId={ rowId }
				value={ value }
				{ ...placeDetails( data.meta, field.id ) }
				urlMeta={ data.urlMeta }
				canLoadUrlTitle={ canLoadUrlTitle }
				elements={ elements }
				relation={ relation }
				onChange={ ( next ) =>
					update( { [ field.id ]: next }, { field } )
				}
				onHydratedChange={ ( next ) =>
					updateHydratedField( field, next )
				}
				onOptionsSaved={ ( nextOptions ) =>
					handleFieldOptionsSaved(
						field.cortextRecordId ?? toRecordId( field.id ),
						nextOptions
					)
				}
				onRowsChanged={ refreshRows }
			/>
		);
	}

	return (
		<div
			ref={ rowRef }
			style={ rowStyle }
			data-cortext-property-id={ field.id }
			className={
				'cortext-row-detail__property' +
				( isEditable
					? ' cortext-row-detail__property--editable'
					: ' cortext-row-detail__property--readonly' ) +
				( isLayoutEditing
					? ' cortext-row-detail__property--layout-editing'
					: '' ) +
				( isVisibleInLayout ? '' : ' is-hidden' ) +
				// Not `is-dragging`: the block editor fades anything with that
				// class in the canvas to 10%.
				( isDragging ? ' cortext-drop-placeholder' : '' ) +
				( isCollapsedForHiddenDrop
					? ' is-collapsed-for-hidden-drop'
					: '' ) +
				( isRevisionModified ? ' is-revision-modified' : '' )
			}
		>
			<div className="cortext-row-detail__property-label">
				<span className="cortext-row-detail__property-label-icon-slot">
					{ canReorderLayout ? (
						<Button
							className="cortext-row-detail__property-layout-chip"
							aria-label={ __( 'Reorder property', 'cortext' ) }
							icon={ dragHandle }
							size="small"
							variant="tertiary"
							{ ...reorderAttributes }
							{ ...reorderListeners }
						/>
					) : null }
					{ propertyIcon }
				</span>
				<PropertyLabel
					collectionId={ collectionId }
					field={ displayField }
					onFieldOptionsSaved={ handleFieldOptionsSaved }
					onFieldFormatSaved={ handleFieldFormatSaved }
					onRowsChanged={ onFieldChanged }
				/>
			</div>
			<div className="cortext-row-detail__property-value">
				<div className="cortext-row-detail__property-value-content">
					{ previousDisplay !== null ? (
						<div className="cortext-row-detail__revision-change">
							<del className="cortext-row-detail__revision-previous revision-diff-removed">
								{ previousDisplay === ''
									? __( 'Empty', 'cortext' )
									: previousDisplay }
							</del>
							{ propertyValue }
						</div>
					) : (
						propertyValue
					) }
					{ saveError ? (
						<div
							className="cortext-row-detail__property-error"
							role="alert"
						>
							{ saveError }
						</div>
					) : null }
				</div>
				{ isLayoutEditing ? (
					<Button
						className="cortext-row-detail__property-visibility"
						icon={ isVisibleInLayout ? seen : unseen }
						label={
							isVisibleInLayout
								? __( 'Hide in documents', 'cortext' )
								: __( 'Show in documents', 'cortext' )
						}
						isPressed={ isVisibleInLayout }
						size="small"
						variant="tertiary"
						onClick={ () => onLayoutVisibilityToggle?.( field.id ) }
					/>
				) : null }
			</div>
		</div>
	);
}

function SortableRowProperty( props ) {
	const shouldSuppressDropAnimation =
		props.suppressDropAnimation && ! props.activeLayoutFieldId;
	const {
		attributes,
		isDragging,
		listeners,
		setNodeRef,
		transform,
		transition,
	} = useSortable( {
		id: props.field.id,
		animateLayoutChanges: shouldSuppressDropAnimation
			? skipSortableLayoutAnimation
			: animateUnlessDropped,
	} );
	const shouldDisableHiddenDropMotion =
		props.isDroppingIntoEmptyHiddenDrop || props.isCollapsedForHiddenDrop;
	const shouldDisableMotion =
		shouldDisableHiddenDropMotion || shouldSuppressDropAnimation;
	const style = {
		transform: shouldDisableMotion
			? undefined
			: transformToString( transform ),
		transition: shouldDisableMotion ? 'none' : transition,
	};

	return (
		<RowProperty
			{ ...props }
			canReorderLayout
			isDragging={
				isDragging && props.activeLayoutFieldId === props.field.id
			}
			reorderAttributes={ attributes }
			reorderListeners={ listeners }
			rowRef={ setNodeRef }
			rowStyle={ style }
		/>
	);
}

/*
 * Renders the row's collection-field properties as document chrome above the
 * block editor. Public pages get the PHP render of the same block instead.
 *
 * @param {Object}   props
 * @param {number}   props.collectionId Collection whose properties this group shows.
 * @param {Array}    props.fields       Fields shown for this row.
 * @param {boolean}  props.isLayoutEditing Whether the user is arranging properties.
 * @param {boolean}  [props.isSaveLocked] Whether membership removal has locked field saves.
 * @param {Function} [props.isCollectionSaveLocked] Synchronously reads the
 *                                               authoritative collection lock.
 * @param {Function} props.onLayoutReorder Reorders fields from the properties list.
 * @param {Function} props.onLayoutVisibilityToggle Shows or hides a field in the layout.
 * @param {Function} [props.registerPendingSaveFlusher] Registers an async
 *                                               collection-scoped save barrier.
 * @param {number}   [props.rowId]      The current row ID.
 * @param {Object}   [props.row]        Fallback row record for values outside editor state,
 *                                      such as relations and rollups.
 */
export default function RowProperties( {
	collectionId,
	fields,
	isLayoutEditing = false,
	isCollectionSaveLocked,
	isSaveLocked = false,
	onLayoutReorder,
	onLayoutVisibilityToggle,
	registerPendingSaveFlusher,
	row,
	rowId: providedRowId,
} ) {
	const {
		saveRowField,
		optionOverrides,
		updateFieldOptions,
		formatOverrides,
		updateFieldFormat,
		refreshRows,
	} = useContext( RowMutationContext );
	const saveRowDocumentField = useSaveRowDocumentField();
	const stackedClass = useViewportMatch( 'small', '<' )
		? ' cortext-row-detail__properties--stacked'
		: '';
	const [ localOptionOverrides, setLocalOptionOverrides ] = useState( {} );
	const [ localFormatOverrides, setLocalFormatOverrides ] = useState( {} );
	const [ activeLayoutFieldId, setActiveLayoutFieldId ] = useState( null );
	const [ activeLayoutOverId, setActiveLayoutOverId ] = useState( null );
	const [ activeLayoutOverlayWidth, setActiveLayoutOverlayWidth ] =
		useState( null );
	const [ activeLayoutPlaceholderHeight, setActiveLayoutPlaceholderHeight ] =
		useState( null );
	const [
		suppressedDropAnimationFieldId,
		setSuppressedDropAnimationFieldId,
	] = useState( null );
	const propertiesRef = useRef( null );
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding();
	// Escape on a property never sends focus to the canvas.
	const claimEditingKeysRef = useClaimEditingKeys();
	const rowsRef = useMergeRefs( [ propertiesRef, claimEditingKeysRef ] );
	const isMountedRef = useRef( true );
	const pendingSavesRef = useRef( new Map() );
	const inFlightSavesRef = useRef( new Set() );
	const { registerPendingSaves } = useActiveEditor();
	const failedSavesRef = useRef( new Map() );
	const saveTimersRef = useRef( new Map() );
	const fieldSaveVersionsRef = useRef( new Map() );
	const handleFieldOptionsSaved = useCallback(
		( recordId, nextOptions ) => {
			const fieldId = `field-${ recordId }`;
			const elements = elementsFromOptions( nextOptions ) || [];
			setLocalOptionOverrides( ( current ) => ( {
				...current,
				[ fieldId ]: elements,
			} ) );
			updateFieldOptions?.( recordId, nextOptions );
		},
		[ updateFieldOptions ]
	);
	const handleFieldFormatSaved = useCallback(
		( recordId, nextFormat ) => {
			const fieldId = `field-${ recordId }`;
			setLocalFormatOverrides( ( current ) => ( {
				...current,
				[ fieldId ]: nextFormat ?? null,
			} ) );
			updateFieldFormat?.( recordId, nextFormat );
		},
		[ updateFieldFormat ]
	);
	// Row writes use core-data, but this panel still reads from `editorStore`
	// and the REST row. Keep in-flight (`local*`) and saved (`committed*`) values
	// here until row reads move too.
	const [ committedMeta, setCommittedMeta ] = useState( {} );
	const [ committedHydratedMeta, setCommittedHydratedMeta ] = useState( {} );
	const [ committedTitle, setCommittedTitle ] = useState( undefined );
	const [ localMeta, setLocalMeta ] = useState( {} );
	const [ localTitle, setLocalTitle ] = useState( undefined );
	const [ fieldErrors, setFieldErrors ] = useState( {} );
	// Saves refused because the document changed somewhere else, by field id.
	// Their values are unsaved edits of the document until the person chooses.
	const [ refusedSaves, setRefusedSaves ] = useState( {} );
	const registry = useRegistry();
	const sourceRowId = providedRowId ?? row?.id;
	const rowId = sourceRowId;
	const relationTargetStatuses = useRelationTargetStatuses( rowId );
	// Rollups are computed when the row is read, so after one changes its
	// settings the panel asks the row for the new value.
	const refreshComputedValue = useCallback(
		async ( fieldId ) => {
			if ( ! rowId ) {
				return;
			}
			try {
				const fresh = await apiFetch( {
					path: `/wp/v2/crtxt_documents/${ rowId }?context=edit&_fields=cortext_hydrated_meta`,
				} );
				setCommittedHydratedMeta( ( current ) => ( {
					...current,
					[ fieldId ]:
						fresh?.cortext_hydrated_meta?.[ fieldId ] ?? null,
				} ) );
			} catch {
				// The value catches up the next time the row loads.
			}
		},
		[ rowId ]
	);
	const sensors = useSensors(
		useSensor( PointerSensor, { activationConstraint: { distance: 4 } } ),
		useSensor( KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		} )
	);

	// The locked `core/post-title` block above already exposes the title;
	// duplicating it as a property row would give the user two edit surfaces
	// for the same value.
	const propertyFields = useMemo(
		() =>
			Array.isArray( fields )
				? fields.filter( ( field ) => field.id !== TITLE_FIELD_ID )
				: [],
		[ fields ]
	);

	const revisionProperties = useRevisionProperties();
	const { title, meta, hydratedMeta } = useSelect(
		( select ) => ( {
			title: select( editorStore ).getEditedPostAttribute( 'title' ),
			meta: select( editorStore ).getEditedPostAttribute( 'meta' ) ?? {},
			hydratedMeta: select( editorStore ).getEditedPostAttribute(
				'cortext_hydrated_meta'
			),
		} ),
		[]
	);

	const clearSaveTimer = useCallback( ( fieldId ) => {
		const timer = saveTimersRef.current.get( fieldId );
		if ( timer ) {
			clearTimeout( timer );
			saveTimersRef.current.delete( fieldId );
		}
	}, [] );

	const clearLocalFieldValue = useCallback( ( fieldId ) => {
		if ( fieldId === TITLE_FIELD_ID ) {
			setLocalTitle( undefined );
			return;
		}
		setLocalMeta( ( current ) => withoutKey( current, fieldId ) );
	}, [] );

	const applyLocalFieldValue = useCallback( ( fieldId, value ) => {
		if ( fieldId === TITLE_FIELD_ID ) {
			setLocalTitle( value ?? '' );
			return;
		}
		setLocalMeta( ( current ) => ( {
			...current,
			[ fieldId ]: value,
		} ) );
	}, [] );

	const clearCommittedValues = useCallback( () => {
		setCommittedMeta( {} );
		setCommittedHydratedMeta( {} );
		setCommittedTitle( undefined );
	}, [] );

	const applyCommittedFieldValue = useCallback(
		( fieldId, entry, updated ) => {
			if ( fieldId === TITLE_FIELD_ID ) {
				setCommittedTitle( savedTitleValue( updated, entry.value ) );
				return;
			}

			// A place's save also returns its coordinates and address.
			const details = Object.fromEntries(
				[ placeCoordsKey( fieldId ), placeAddressKey( fieldId ) ]
					.filter( ( key ) =>
						Object.prototype.hasOwnProperty.call(
							updated?.meta ?? {},
							key
						)
					)
					.map( ( key ) => [ key, updated.meta[ key ] ] )
			);
			setCommittedMeta( ( current ) => ( {
				...current,
				[ fieldId ]: savedMetaValue( updated, fieldId, entry.value ),
				...details,
			} ) );
			if ( entry.hasHydratedValue ) {
				setCommittedHydratedMeta( ( current ) => ( {
					...current,
					[ fieldId ]: savedHydratedMetaValue(
						updated,
						fieldId,
						entry.value
					),
				} ) );
			} else {
				setCommittedHydratedMeta( ( current ) =>
					withoutKey( current, fieldId )
				);
			}
		},
		[]
	);
	const persistFieldValue = useCallback(
		( nextRowId, fieldId, value ) =>
			saveRowField
				? saveRowField( nextRowId, fieldId, value )
				: // The router and the editor record the open document in
				  // Recents, not each property saved in it.
				  saveRowDocumentField( nextRowId, fieldId, value, {
						recordRecent: false,
				  } ),
		[ saveRowDocumentField, saveRowField ]
	);

	const trackFieldSave = useCallback( ( save ) => {
		inFlightSavesRef.current.add( save );
		const forget = () => inFlightSavesRef.current.delete( save );
		save.then( forget, forget );
		return save;
	}, [] );

	const flushQueuedFieldSave = useCallback(
		async ( fieldId, { preserveState = true, rethrow = false } = {} ) => {
			const entry = pendingSavesRef.current.get( fieldId );
			if ( ! entry ) {
				return null;
			}

			pendingSavesRef.current.delete( fieldId );
			clearSaveTimer( fieldId );

			try {
				const updated = await trackFieldSave(
					persistFieldValue( entry.rowId, fieldId, entry.value )
				);
				const failedEntry = failedSavesRef.current.get( fieldId );
				if ( failedEntry?.version === entry.version ) {
					failedSavesRef.current.delete( fieldId );
				}
				if ( ! preserveState || ! isMountedRef.current ) {
					return updated;
				}
				const isLatestSave =
					fieldSaveVersionsRef.current.get( fieldId ) ===
					entry.version;
				if ( isLatestSave ) {
					if ( entry.announceLabel ) {
						speak(
							sprintf(
								/* translators: %s: property name, like "Status". */
								__( '%s saved.', 'cortext' ),
								entry.announceLabel
							)
						);
					}
					applyCommittedFieldValue( fieldId, entry, updated );
					setFieldErrors( ( current ) =>
						withoutKey( current, fieldId )
					);
					clearLocalFieldValue( fieldId );
				}
				refreshRows?.();
				if ( collectionId ) {
					notifyCollectionRowsChanged( collectionId );
				}
				return updated;
			} catch ( error ) {
				if (
					error?.code === DOCUMENT_CHANGED_ERROR &&
					selectMetaEdits( registry.select, entry.rowId )
				) {
					if ( isMountedRef.current ) {
						setRefusedSaves( ( current ) => ( {
							...current,
							[ fieldId ]: entry,
						} ) );
					}
					if ( rethrow ) {
						throw error;
					}
					return null;
				}
				const isLatestSave =
					fieldSaveVersionsRef.current.get( fieldId ) ===
					entry.version;
				if ( preserveState && isMountedRef.current && isLatestSave ) {
					// Keep the failed value available to the collection-scoped
					// save barrier. A second removal attempt can retry it instead
					// of silently discarding the local edit.
					failedSavesRef.current.set( fieldId, entry );
					setFieldErrors( ( current ) => ( {
						...current,
						[ fieldId ]: saveErrorMessage( error ),
					} ) );
				}
				if ( rethrow ) {
					throw error;
				}
				return null;
			}
		},
		[
			applyCommittedFieldValue,
			clearLocalFieldValue,
			clearSaveTimer,
			collectionId,
			persistFieldValue,
			refreshRows,
			registry,
			trackFieldSave,
		]
	);

	const queueFieldSave = useCallback(
		(
			fieldId,
			value,
			{ debounce = false, rethrow = false, field = null } = {}
		) => {
			if (
				! rowId ||
				isSaveLocked ||
				isCollectionSaveLocked?.( collectionId ) === true
			) {
				return null;
			}

			applyLocalFieldValue( fieldId, value );
			setFieldErrors( ( current ) => withoutKey( current, fieldId ) );

			const version =
				( fieldSaveVersionsRef.current.get( fieldId ) ?? 0 ) + 1;
			fieldSaveVersionsRef.current.set( fieldId, version );
			failedSavesRef.current.delete( fieldId );
			pendingSavesRef.current.set( fieldId, {
				rowId,
				value,
				version,
				hasHydratedValue: usesHydratedValue( field ?? { id: fieldId } ),
				// Values picked from a menu are announced once saved. Typed
				// ones save as they're typed, which would be too chatty.
				announceLabel: debounce ? null : field?.label,
			} );
			clearSaveTimer( fieldId );

			if ( debounce ) {
				const timer = setTimeout(
					() => flushQueuedFieldSave( fieldId ),
					ROW_PROPERTY_SAVE_DEBOUNCE_MS
				);
				saveTimersRef.current.set( fieldId, timer );
				return null;
			}

			return flushQueuedFieldSave( fieldId, { rethrow } );
		},
		[
			applyLocalFieldValue,
			clearSaveTimer,
			collectionId,
			flushQueuedFieldSave,
			isCollectionSaveLocked,
			isSaveLocked,
			rowId,
		]
	);

	const flushAllPendingSaves = useCallback(
		async ( {
			preserveState = true,
			rethrow = false,
			retryFailed = true,
		} = {} ) => {
			// Keep draining until no edit queued while an earlier request was in
			// flight remains. This is what makes the function a real barrier before
			// a collection membership (and its fields) can disappear.
			while ( true ) {
				saveTimersRef.current.forEach( ( timer ) =>
					clearTimeout( timer )
				);
				saveTimersRef.current.clear();

				// A timer may already have started its request before this barrier
				// ran. Wait for raw promises so failures also block membership PUTs.
				const active = Array.from( inFlightSavesRef.current );
				if ( active.length > 0 ) {
					const activeResults = await Promise.allSettled( active );
					const failed = activeResults.find(
						( result ) => result.status === 'rejected'
					);
					if ( failed ) {
						if ( rethrow ) {
							throw failed.reason;
						}
						return false;
					}
					continue;
				}

				// Failed values are intentionally retried on a later barrier call.
				// Callers that opt out leave them queued for that barrier.
				const entriesByField = new Map(
					retryFailed ? failedSavesRef.current : undefined
				);
				pendingSavesRef.current.forEach( ( entry, fieldId ) =>
					entriesByField.set( fieldId, entry )
				);
				const entries = Array.from( entriesByField.entries() );
				if ( entries.length === 0 ) {
					return true;
				}
				pendingSavesRef.current.clear();
				if ( retryFailed ) {
					failedSavesRef.current.clear();
				}
				const errors = [];

				for ( const [ fieldId, entry ] of entries ) {
					// If the user edited this field after the snapshot, leave the newer
					// entry queued; the next loop iteration will save it.
					if (
						( pendingSavesRef.current.get( fieldId )?.version ??
							0 ) > entry.version
					) {
						continue;
					}
					pendingSavesRef.current.set( fieldId, entry );
					try {
						await flushQueuedFieldSave( fieldId, {
							preserveState,
							rethrow: true,
						} );
					} catch ( error ) {
						errors.push( error );
					}
				}

				if ( errors.length > 0 ) {
					if ( rethrow ) {
						throw errors[ 0 ];
					}
					return false;
				}
			}
		},
		[ flushQueuedFieldSave ]
	);
	const flushAllPendingSavesRef = useRef( flushAllPendingSaves );
	flushAllPendingSavesRef.current = flushAllPendingSaves;
	const participatesInParentSaveRegistry = Boolean(
		collectionId && registerPendingSaveFlusher
	);

	useEffect( () => {
		if ( ! participatesInParentSaveRegistry ) {
			return undefined;
		}
		const unregister = registerPendingSaveFlusher( collectionId, () =>
			flushAllPendingSavesRef.current( { rethrow: true } )
		);
		return () => {
			// Collapsing the properties block unmounts this component. Hand the
			// resulting flush promise to the parent before unregistering so a
			// later membership removal cannot overtake the orphaned save.
			const pendingSave = flushAllPendingSavesRef.current( {
				preserveState: false,
				rethrow: true,
			} );
			if ( typeof unregister === 'function' ) {
				unregister( pendingSave );
			} else {
				// A third-party registry that does not return an unregister callback
				// cannot retain the promise; still prevent an unhandled rejection.
				pendingSave.catch( () => {} );
			}
		};
	}, [
		collectionId,
		participatesInParentSaveRegistry,
		registerPendingSaveFlusher,
	] );

	// Saves queued or in flight when an action like Archive asks the editor
	// to flush. Resolves false if any of them fails, so the action can stop.
	useEffect(
		() =>
			registerPendingSaves( async () => {
				const didFlushQueued = await flushAllPendingSaves();
				const results = await Promise.allSettled( [
					...inFlightSavesRef.current,
				] );
				return (
					didFlushQueued &&
					results.every( ( result ) => result.status === 'fulfilled' )
				);
			} ),
		[ flushAllPendingSaves, registerPendingSaves ]
	);

	useEffect( () => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			if ( ! participatesInParentSaveRegistry ) {
				flushAllPendingSavesRef.current( { preserveState: false } );
			}
		};
	}, [ participatesInParentSaveRegistry ] );

	useEffect( () => {
		// Losing focus only flushes edits that have not been sent yet. A value
		// the server already rejected would be rejected again on every blur.
		const flushOnExit = () => {
			flushAllPendingSaves( { retryFailed: false } );
		};
		const flushOnVisibilityChange = () => {
			if ( document.visibilityState === 'hidden' ) {
				flushAllPendingSaves( { retryFailed: false } );
			}
		};
		window.addEventListener( 'blur', flushOnExit );
		window.addEventListener( 'beforeunload', flushOnExit );
		document.addEventListener(
			'visibilitychange',
			flushOnVisibilityChange
		);
		return () => {
			window.removeEventListener( 'blur', flushOnExit );
			window.removeEventListener( 'beforeunload', flushOnExit );
			document.removeEventListener(
				'visibilitychange',
				flushOnVisibilityChange
			);
		};
	}, [ flushAllPendingSaves ] );

	const previousSourceRowIdRef = useRef( sourceRowId );
	useEffect( () => {
		if ( previousSourceRowIdRef.current === sourceRowId ) {
			return;
		}
		previousSourceRowIdRef.current = sourceRowId;
		flushAllPendingSaves( { preserveState: false } );
		clearCommittedValues();
		setLocalMeta( {} );
		setLocalTitle( undefined );
		setFieldErrors( {} );
		setRefusedSaves( {} );
	}, [ clearCommittedValues, flushAllPendingSaves, sourceRowId ] );

	const refreshOtherViews = useCallback( () => {
		refreshRows?.();
		if ( collectionId ) {
			notifyCollectionRowsChanged( collectionId );
		}
	}, [ collectionId, refreshRows ] );

	useEffect(
		() =>
			rowId
				? onUpToDate( rowId, () => {
						clearCommittedValues();
						refreshOtherViews();
				  } )
				: undefined,
		[ clearCommittedValues, refreshOtherViews, rowId ]
	);

	// Once the person has chosen, a refused value was either saved with the
	// document or discarded, and the document has the right one.
	const isRefusedPending = useSelect(
		( select ) => Boolean( selectMetaEdits( select, rowId ) ),
		[ rowId ]
	);
	useEffect( () => {
		const entries = Object.entries( refusedSaves );
		if ( isRefusedPending || ! entries.length ) {
			return;
		}
		const record = registry
			.select( coreStore )
			.getRawEntityRecord(
				'postType',
				getEditedPostType( rowId ),
				rowId
			);
		// A template has the values of its properties in one.
		const values =
			record?.meta?.[ TEMPLATE_META_FIELD_VALUES ] ?? record?.meta;
		entries.forEach( ( [ fieldId, entry ] ) => {
			applyCommittedFieldValue( fieldId, entry, {
				...record,
				meta: values,
			} );
			clearLocalFieldValue( fieldId );
		} );
		setRefusedSaves( {} );
		refreshOtherViews();
	}, [
		applyCommittedFieldValue,
		clearLocalFieldValue,
		isRefusedPending,
		refreshOtherViews,
		refusedSaves,
		registry,
		rowId,
	] );

	useEffect( () => {
		const rowMeta = row?.meta ?? {};
		const caughtUpFieldIds = Object.entries( committedMeta )
			.filter(
				( [ fieldId, value ] ) =>
					Object.prototype.hasOwnProperty.call( rowMeta, fieldId ) &&
					propertyValuesEqual( rowMeta[ fieldId ], value )
			)
			.map( ( [ fieldId ] ) => fieldId );
		if ( caughtUpFieldIds.length === 0 ) {
			return;
		}
		setCommittedMeta( ( current ) => {
			let next = current;
			caughtUpFieldIds.forEach( ( fieldId ) => {
				if ( Object.prototype.hasOwnProperty.call( next, fieldId ) ) {
					next = withoutKey( next, fieldId );
				}
			} );
			return next;
		} );
		setCommittedHydratedMeta( ( current ) => {
			let next = current;
			caughtUpFieldIds.forEach( ( fieldId ) => {
				if ( Object.prototype.hasOwnProperty.call( next, fieldId ) ) {
					next = withoutKey( next, fieldId );
				}
			} );
			return next;
		} );
	}, [ committedMeta, row ] );

	useEffect( () => {
		if (
			committedTitle === undefined ||
			! propertyValuesEqual(
				row?.title?.raw ?? row?.title?.rendered ?? '',
				committedTitle
			)
		) {
			return;
		}
		setCommittedTitle( undefined );
	}, [ committedTitle, row ] );

	const data = useMemo( () => {
		const storeHydratedMeta =
			hydratedMeta && Object.keys( hydratedMeta ).length > 0
				? hydratedMeta
				: null;
		const fallbackHydratedMeta = row?.cortext_hydrated_meta ?? {};
		let displayTitle = '';
		if ( localTitle !== undefined ) {
			displayTitle = localTitle;
		} else if ( committedTitle !== undefined ) {
			displayTitle = committedTitle;
		} else if ( typeof title === 'string' ) {
			displayTitle = title;
		} else {
			displayTitle = row?.title?.raw ?? row?.title?.rendered ?? '';
		}
		return {
			row,
			title: displayTitle,
			meta: {
				...( meta ?? {} ),
				...( row?.meta ?? {} ),
				...committedMeta,
				...localMeta,
				...revisionProperties?.meta,
			},
			hydratedMeta: withRelationTargetStatuses(
				{
					...( storeHydratedMeta ?? {} ),
					...fallbackHydratedMeta,
					...committedHydratedMeta,
					...revisionProperties?.hydratedMeta,
				},
				relationTargetStatuses
			),
			// Link titles come with the row: in `meta` from the rows
			// endpoint, in the hydrated values from core-data.
			urlMeta: {
				...( row?.meta ?? {} ),
				...( storeHydratedMeta ?? {} ),
				...fallbackHydratedMeta,
			},
			unsavedFieldIds: Object.keys( localMeta ),
			editContext: { collectionId, rowId },
		};
	}, [
		collectionId,
		committedHydratedMeta,
		committedMeta,
		committedTitle,
		hydratedMeta,
		localMeta,
		localTitle,
		meta,
		relationTargetStatuses,
		revisionProperties,
		row,
		rowId,
		title,
	] );

	const update = useCallback(
		( patch, options = {} ) => {
			const split = splitPropertyPatch( patch );
			if ( split.title !== undefined ) {
				queueFieldSave( TITLE_FIELD_ID, split.title, {
					debounce: shouldDebouncePropertySave( {
						id: TITLE_FIELD_ID,
						cortextFieldType: 'title',
					} ),
				} );
			}
			if ( split.meta ) {
				Object.entries( split.meta ).forEach(
					( [ fieldId, value ] ) => {
						queueFieldSave( fieldId, value, {
							debounce: shouldDebouncePropertySave(
								options.field ?? { id: fieldId }
							),
							field: options.field,
						} );
					}
				);
			}
		},
		[ queueFieldSave ]
	);
	// Properties by name, for screen readers.
	const accessibility = useMemo( () => {
		const labels = new Map(
			propertyFields.map( ( field ) => [ field.id, field.label ] )
		);
		return {
			announcements: dragAnnouncements( ( item ) =>
				item.id === HIDDEN_PROPERTIES_DROP_TARGET
					? __( 'Hidden properties', 'cortext' )
					: labels.get( item.id )
			),
		};
	}, [ propertyFields ] );
	const canReorderLayout =
		typeof onLayoutReorder === 'function' && propertyFields.length > 1;
	const handleDragStart = useCallback(
		( event ) => {
			finishLanding();
			const activeFieldId = event.active?.id ?? null;
			const activeProperty = findPropertyElement(
				propertiesRef.current,
				activeFieldId
			);
			setActiveLayoutFieldId( activeFieldId );
			setActiveLayoutOverId( null );
			setSuppressedDropAnimationFieldId( null );
			setActiveLayoutOverlayWidth(
				measuredElementWidth( activeProperty ) ??
					event.active?.rect?.current?.initial?.width ??
					measuredElementWidth( propertiesRef.current )
			);
			setActiveLayoutPlaceholderHeight(
				measuredElementHeight( activeProperty ) ??
					event.active?.rect?.current?.initial?.height ??
					null
			);
		},
		[ finishLanding ]
	);
	const handleDragOver = useCallback( ( event ) => {
		setActiveLayoutOverId( event.over?.id ?? null );
	}, [] );
	const sortableIds = useMemo( () => {
		return propertyFields.flatMap( ( field, index ) => {
			const startsHiddenGroup =
				isLayoutEditing &&
				field.cortextDetailVisible === false &&
				propertyFields[ index - 1 ]?.cortextDetailVisible !== false;
			return startsHiddenGroup
				? [ HIDDEN_PROPERTIES_DROP_TARGET, field.id ]
				: [ field.id ];
		} );
	}, [ isLayoutEditing, propertyFields ] );
	const handleDragEnd = useCallback(
		( event ) => {
			const { active, over } = event;
			const droppedIntoEmptyHidden =
				isLayoutEditing &&
				over?.id === HIDDEN_PROPERTIES_DROP_TARGET &&
				! propertyFields.some(
					( field ) => field.cortextDetailVisible === false
				);
			setActiveLayoutFieldId( null );
			setActiveLayoutOverId( null );
			setActiveLayoutOverlayWidth( null );
			setActiveLayoutPlaceholderHeight( null );
			setSuppressedDropAnimationFieldId(
				droppedIntoEmptyHidden ? active?.id ?? null : null
			);
			blurActiveLayoutChip( propertiesRef.current );
			const ownerWindow =
				propertiesRef.current?.ownerDocument?.defaultView ?? window;
			if ( ! over || active.id === over.id ) {
				prepareLanding( null, {
					duration: DROP_RETURN_DURATION,
					ownerWindow,
				} );
				return;
			}
			// A property dropped into the empty hidden group lands as it
			// leaves the list, with no slide.
			if ( ! droppedIntoEmptyHidden ) {
				prepareLanding( null, {
					duration: DROP_MOVE_DURATION,
					ownerWindow,
				} );
			}
			onLayoutReorder?.( active.id, over.id );
		},
		[ isLayoutEditing, onLayoutReorder, prepareLanding, propertyFields ]
	);
	const handleDragCancel = useCallback( () => {
		prepareLanding( null, {
			duration: DROP_RETURN_DURATION,
			ownerWindow:
				propertiesRef.current?.ownerDocument?.defaultView ?? window,
		} );
		setActiveLayoutFieldId( null );
		setActiveLayoutOverId( null );
		setActiveLayoutOverlayWidth( null );
		setActiveLayoutPlaceholderHeight( null );
		setSuppressedDropAnimationFieldId( null );
		blurActiveLayoutChip( propertiesRef.current );
	}, [ prepareLanding ] );

	const updateHydratedField = useCallback(
		async ( field, next ) => {
			if ( ! collectionId || ! rowId ) {
				return null;
			}
			const fieldId = field?.id;
			if ( ! fieldId ) {
				return null;
			}
			return queueFieldSave( fieldId, next, {
				field,
				rethrow: true,
			} );
		},
		[ collectionId, queueFieldSave, rowId ]
	);

	if ( propertyFields.length === 0 ) {
		return null;
	}

	const hasHiddenFields = propertyFields.some(
		( field ) => field.cortextDetailVisible === false
	);
	const activeLayoutField = activeLayoutFieldId
		? propertyFields.find( ( field ) => field.id === activeLayoutFieldId )
		: null;
	const isDroppingIntoEmptyHidden =
		isLayoutEditing &&
		! hasHiddenFields &&
		activeLayoutFieldId &&
		activeLayoutOverId === HIDDEN_PROPERTIES_DROP_TARGET;
	const fieldCountLabel = sprintf(
		/* translators: %d: number of properties on the document. */
		_n( '%d property', '%d properties', propertyFields.length, 'cortext' ),
		propertyFields.length
	);
	const saveLockedForRender =
		isSaveLocked || isCollectionSaveLocked?.( collectionId ) === true;
	const renderProperty = ( field ) =>
		canReorderLayout ? (
			<SortableRowProperty
				key={ field.id }
				collectionId={ collectionId }
				data={ data }
				field={ field }
				activeLayoutFieldId={ activeLayoutFieldId }
				formatOverrides={ formatOverrides }
				handleFieldFormatSaved={ handleFieldFormatSaved }
				handleFieldOptionsSaved={ handleFieldOptionsSaved }
				isCollapsedForHiddenDrop={
					isDroppingIntoEmptyHidden &&
					field.id === activeLayoutFieldId
				}
				isDroppingIntoEmptyHiddenDrop={ isDroppingIntoEmptyHidden }
				isLayoutEditing={ isLayoutEditing }
				isSaveLocked={ saveLockedForRender }
				localFormatOverrides={ localFormatOverrides }
				localOptionOverrides={ localOptionOverrides }
				onLayoutVisibilityToggle={ onLayoutVisibilityToggle }
				optionOverrides={ optionOverrides }
				refreshComputedValue={ refreshComputedValue }
				refreshRows={ refreshRows }
				rowId={ rowId }
				saveError={ fieldErrors[ field.id ] }
				suppressDropAnimation={
					suppressedDropAnimationFieldId === field.id
				}
				update={ update }
				updateHydratedField={ updateHydratedField }
			/>
		) : (
			<RowProperty
				key={ field.id }
				canReorderLayout={ false }
				collectionId={ collectionId }
				data={ data }
				field={ field }
				formatOverrides={ formatOverrides }
				handleFieldFormatSaved={ handleFieldFormatSaved }
				handleFieldOptionsSaved={ handleFieldOptionsSaved }
				isCollapsedForHiddenDrop={ false }
				isLayoutEditing={ isLayoutEditing }
				isSaveLocked={ saveLockedForRender }
				localFormatOverrides={ localFormatOverrides }
				localOptionOverrides={ localOptionOverrides }
				onLayoutVisibilityToggle={ onLayoutVisibilityToggle }
				optionOverrides={ optionOverrides }
				refreshComputedValue={ refreshComputedValue }
				refreshRows={ refreshRows }
				rowId={ rowId }
				saveError={ fieldErrors[ field.id ] }
				update={ update }
				updateHydratedField={ updateHydratedField }
			/>
		);

	const rows = (
		<div
			ref={ rowsRef }
			className={ `cortext-row-detail__properties cortext-row-detail__properties--rows${ stackedClass }` }
			aria-label={ fieldCountLabel }
			aria-disabled={ saveLockedForRender || undefined }
		>
			{ propertyFields.map( ( field, index ) => {
				const startsHiddenGroup =
					isLayoutEditing &&
					field.cortextDetailVisible === false &&
					propertyFields[ index - 1 ]?.cortextDetailVisible !== false;
				return (
					<Fragment key={ field.id }>
						{ startsHiddenGroup ? (
							<HiddenPropertiesSeparator
								key={ HIDDEN_PROPERTIES_DROP_TARGET }
							/>
						) : null }
						{ renderProperty( field ) }
					</Fragment>
				);
			} ) }
			{ isLayoutEditing && ! hasHiddenFields ? (
				<EmptyHiddenPropertiesDropZone
					key={ HIDDEN_PROPERTIES_DROP_TARGET }
					placeholderHeight={
						isDroppingIntoEmptyHidden
							? activeLayoutPlaceholderHeight
							: null
					}
				/>
			) : null }
		</div>
	);

	if ( ! canReorderLayout ) {
		return rows;
	}

	return (
		<DndContext
			sensors={ sensors }
			accessibility={ accessibility }
			collisionDetection={ rowPropertiesCollisionDetection }
			onDragCancel={ handleDragCancel }
			onDragEnd={ handleDragEnd }
			onDragOver={ handleDragOver }
			onDragStart={ handleDragStart }
		>
			<SortableContext
				items={ sortableIds }
				strategy={ verticalListSortingStrategy }
			>
				{ rows }
			</SortableContext>
			<DragOverlay
				className={ stackedClass.trim() }
				dropAnimation={ dropAnimation }
			>
				{ activeLayoutField ? (
					<div className="cortext-drag-lift">
						<RowPropertyDragOverlay
							data={ data }
							field={ activeLayoutField }
							formatOverrides={ formatOverrides }
							localFormatOverrides={ localFormatOverrides }
							localOptionOverrides={ localOptionOverrides }
							optionOverrides={ optionOverrides }
							width={ activeLayoutOverlayWidth }
						/>
					</div>
				) : null }
			</DragOverlay>
		</DndContext>
	);
}
