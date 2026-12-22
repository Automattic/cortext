import { __, _n, sprintf } from '@wordpress/i18n';
import {
	Button,
	Icon,
	Popover,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { Menu } from '@wordpress/ui';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import {
	backup,
	brush,
	chevronRight,
	code,
	cog,
	copy,
	formatListBullets,
	pencil,
	replace,
	trash,
} from '@wordpress/icons';

import ChangeFieldTypePopover from './ChangeFieldTypePopover';
import EditOptionsPopover from './EditOptionsPopover';
import EditRollupPopover from './EditRollupPopover';
import FieldFormatPopover from './FieldFormatPopover';
import FormulaConfig from './FormulaConfig';
import FieldSettingsPopover from './FieldSettingsPopover';
import RenameFieldInline from './RenameFieldInline';
import {
	useCollectionFieldsContext,
	useMappedField,
} from '../CollectionFieldsContext';
import { useIsSchemaFrozen } from '../collectionFieldsContextObject';
import Infotip from '../Infotip';
import {
	useDeleteField,
	useDuplicateField,
	useUpdateFormulaExpression,
} from '../../hooks/useFieldMutations';

const SIDE_SUBMENU_SELECTOR = [
	'.cortext-format-submenu',
	'.cortext-format-submenu__flyout',
	'.cortext-table-calculation-submenu',
].join( ', ' );

const TYPES_WITH_OPTIONS = new Set( [ 'select', 'multiselect' ] );
const FORMATTABLE_TYPES = new Set( [ 'number', 'date', 'datetime' ] );

// The server rejects these conversions, so do not offer them.
const UNCONVERTIBLE_SOURCE_TYPES = new Set( [
	'relation',
	'rollup',
	'formula',
	'unique_id',
	'files',
	'person',
] );

export default function FieldActionsMenu( {
	recordId,
	collectionId,
	field,
	className = 'cortext-field-actions',
	triggerButton,
	triggerContent,
	renamingPrefix,
	closeMenuRef,
	onFieldOptionsSaved,
	onFieldFormatSaved,
	onOpenFormat,
	onRowsChanged,
	onCloseMenu,
	renderViewGroups,
} ) {
	const [ isRenaming, setIsRenaming ] = useState( false );
	const [ isMenuOpen, setIsMenuOpen ] = useState( false );
	const [ isFormatting, setIsFormatting ] = useState( false );
	const [ isEditingOptions, setIsEditingOptions ] = useState( false );
	const [ isEditingFormula, setIsEditingFormula ] = useState( false );
	const [ isEditingRollup, setIsEditingRollup ] = useState( false );
	const [ isEditingSettings, setIsEditingSettings ] = useState( false );
	const [ isChangingType, setIsChangingType ] = useState( false );
	const [ shouldFocusFormat, setShouldFocusFormat ] = useState( false );
	const [ confirmDelete, setConfirmDelete ] = useState( false );
	const formatItemRef = useRef( null );
	const closeTimerRef = useRef( null );
	const optionsAnchorRef = useRef( null );
	const popupRef = useRef( null );
	const keepFocusOnCloseRef = useRef( false );
	const duplicate = useDuplicateField( collectionId );
	const remove = useDeleteField( collectionId );
	const updateFormula = useUpdateFormulaExpression( collectionId );
	const { fields } = useCollectionFieldsContext();
	const isSchemaFrozen = useIsSchemaFrozen();
	// Title and the built-in properties have no record to rename or delete,
	// so their menu only has view actions.
	const showPropertyActions = ! isSchemaFrozen && Boolean( recordId );
	const mappedField = useMappedField( recordId );
	const activeField = useMemo( () => {
		const source = mappedField ?? field ?? null;
		if ( ! source || ! field ) {
			return source;
		}
		return {
			...source,
			...( field.cortextElements !== undefined
				? { cortextElements: field.cortextElements }
				: {} ),
			...( field.cortextFormat !== undefined
				? { cortextFormat: field.cortextFormat }
				: {} ),
		};
	}, [ field, mappedField ] );
	const label = activeField?.label || `#${ recordId }`;
	const description = activeField?.description?.trim() ?? '';
	const fieldType =
		activeField?.cortextType ??
		activeField?.cortextFieldType ??
		activeField?.type;
	const canFormat = FORMATTABLE_TYPES.has( fieldType );
	const supportsOptions = TYPES_WITH_OPTIONS.has( fieldType );
	const supportsFormula = fieldType === 'formula';
	const isRollup = fieldType === 'rollup';
	// A synced collection's source fills this property in, with its own type,
	// and it stays as long as the source has it.
	const isSynced = activeField?.cortextSynced === true;
	const canChangeType =
		Boolean( fieldType ) &&
		! UNCONVERTIBLE_SOURCE_TYPES.has( fieldType ) &&
		! isSynced;
	const initialOptions = useMemo(
		() => ( supportsOptions ? activeField?.cortextElements ?? [] : [] ),
		[ supportsOptions, activeField ]
	);
	const [ formulaError, setFormulaError ] = useState( '' );
	const dependentRollups = useMemo( () => {
		const fieldList = Array.isArray( fields ) ? fields : [];
		return fieldList.filter(
			( candidate ) =>
				candidate.cortextType === 'rollup' &&
				( candidate.rollupRelationFieldId === recordId ||
					candidate.rollupTargetFieldId === recordId )
		);
	}, [ fields, recordId ] );
	const dependentFormulas = useMemo( () => {
		const fieldList = Array.isArray( fields ) ? fields : [];
		const deletedIds = new Set( [ Number( recordId ) ] );
		const dependents = [];
		let found = true;
		while ( found ) {
			found = false;
			for ( const candidate of fieldList ) {
				const candidateId = Number( candidate.recordId );
				if (
					! candidateId ||
					deletedIds.has( candidateId ) ||
					candidate.cortextType !== 'formula'
				) {
					continue;
				}
				const deps = Array.isArray( candidate.formulaDepFieldIds )
					? candidate.formulaDepFieldIds.map( Number )
					: [];
				if ( deps.some( ( depId ) => deletedIds.has( depId ) ) ) {
					dependents.push( candidate );
					deletedIds.add( candidateId );
					found = true;
				}
			}
		}
		return dependents;
	}, [ fields, recordId ] );

	const cancelClose = useCallback( () => {
		if ( closeTimerRef.current ) {
			clearTimeout( closeTimerRef.current );
			closeTimerRef.current = null;
		}
	}, [] );
	const scheduleClose = useCallback( () => {
		cancelClose();
		closeTimerRef.current = setTimeout( () => {
			setIsFormatting( false );
			setShouldFocusFormat( false );
			closeTimerRef.current = null;
		}, 180 );
	}, [ cancelClose ] );
	const openFormat = useCallback(
		( focus = false ) => {
			cancelClose();
			onOpenFormat?.();
			setShouldFocusFormat( focus );
			setIsFormatting( true );
		},
		[ cancelClose, onOpenFormat ]
	);
	useEffect( () => () => cancelClose(), [ cancelClose ] );

	const closeFormat = useCallback( () => {
		cancelClose();
		setIsFormatting( false );
		setShouldFocusFormat( false );
	}, [ cancelClose ] );

	const closeMenu = useCallback( () => {
		cancelClose();
		setIsFormatting( false );
		setShouldFocusFormat( false );
		setIsMenuOpen( false );
		onCloseMenu?.();
	}, [ cancelClose, onCloseMenu ] );

	useEffect( () => {
		if ( ! closeMenuRef ) {
			return undefined;
		}
		closeMenuRef.current = closeMenu;
		return () => {
			if ( closeMenuRef.current === closeMenu ) {
				closeMenuRef.current = null;
			}
		};
	}, [ closeMenu, closeMenuRef ] );

	const closeFormatAndFocusTrigger = useCallback( () => {
		closeFormat();
		window.requestAnimationFrame( () => {
			formatItemRef.current?.focus();
		} );
	}, [ closeFormat ] );

	const openFormatFromKeyboard = useCallback(
		( event ) => {
			if (
				! [ 'ArrowRight', 'Enter', ' ', 'Spacebar' ].includes(
					event.key
				)
			) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			openFormat( true );
		},
		[ openFormat ]
	);

	// tech-debt.md#td-wp-menu-popover-limitations: Format lives here; Calculate
	// is injected by table headers. Both are sibling popovers that act like
	// submenus, so pressing or focusing inside them keeps the menu open.
	const onMenuOpenChange = useCallback(
		( nextOpen, details ) => {
			if ( nextOpen ) {
				keepFocusOnCloseRef.current = false;
				setIsMenuOpen( true );
				return;
			}
			const leftFor =
				details?.reason === 'focus-out'
					? details.event?.relatedTarget
					: details?.event?.target;
			if ( leftFor?.closest?.( SIDE_SUBMENU_SELECTOR ) ) {
				details.cancel();
				return;
			}
			closeMenu();
		},
		[ closeMenu ]
	);

	// tech-debt.md#td-wp-menu-popover-limitations: the popup lives in the main
	// document, so the menu only sees presses there. In the editor canvas the
	// trigger sits in the iframe, so listen there too.
	useEffect( () => {
		const anchor = optionsAnchorRef.current;
		const triggerDocument = anchor?.ownerDocument;
		// A table header's drag handle forwards its clicks to the trigger, so
		// the whole header cell counts as the trigger.
		const triggerArea = anchor?.closest( 'th' ) ?? anchor;
		if (
			! isMenuOpen ||
			! triggerDocument ||
			triggerDocument === document
		) {
			return undefined;
		}
		const onPointerDown = ( event ) => {
			if (
				triggerArea.contains( event.target ) ||
				event.target.closest?.( SIDE_SUBMENU_SELECTOR )
			) {
				return;
			}
			closeMenu();
		};
		triggerDocument.addEventListener( 'pointerdown', onPointerDown, true );
		return () =>
			triggerDocument.removeEventListener(
				'pointerdown',
				onPointerDown,
				true
			);
	}, [ isMenuOpen, closeMenu ] );

	const onDuplicate = useCallback( async () => {
		try {
			await duplicate.run( recordId );
			onRowsChanged?.();
		} catch {
			// surfaced via duplicate.error.
		}
	}, [ duplicate, onRowsChanged, recordId ] );

	const onConfirmDelete = useCallback( async () => {
		try {
			await remove.run( recordId );
			onRowsChanged?.();
		} finally {
			setConfirmDelete( false );
		}
	}, [ remove, onRowsChanged, recordId ] );

	const menuContext = {
		Menu,
		closeMenu,
		closeFormat,
		label,
		fieldType,
		scheduleClose,
		cancelClose,
		// For an item that opens something which takes focus itself.
		keepFocusOnClose: () => {
			keepFocusOnCloseRef.current = true;
		},
	};

	if ( isRenaming ) {
		return (
			<span className={ className }>
				{ renamingPrefix ? (
					<span className="cortext-field-actions__renaming-prefix">
						{ renamingPrefix }
					</span>
				) : null }
				<RenameFieldInline
					recordId={ recordId }
					initialTitle={ label }
					onDone={ () => {
						setIsRenaming( false );
					} }
				/>
			</span>
		);
	}

	// A frozen collection's field menu only offers view actions. Without any,
	// show the plain label instead of an empty menu.
	if ( ! showPropertyActions && ! renderViewGroups ) {
		return <span className={ className }>{ triggerContent ?? label }</span>;
	}

	return (
		<span className={ className } ref={ optionsAnchorRef }>
			<Menu.Root
				key={ `field-actions-${
					recordId ?? field?.id
				}-${ fieldType }` }
				open={ isMenuOpen }
				onOpenChange={ onMenuOpenChange }
				modal={ false }
			>
				<Menu.Trigger
					render={
						triggerButton ?? (
							<Button variant="tertiary" label={ label } />
						)
					}
				>
					{ triggerContent ?? label }
				</Menu.Trigger>
				{ description ? (
					<Infotip
						description={ description }
						label={ sprintf(
							/* translators: %s: property name */
							__( 'About %s', 'cortext' ),
							label
						) }
						placement="bottom"
					/>
				) : null }
				<Menu.Popup
					ref={ popupRef }
					style={ { minWidth: '240px' } }
					// tech-debt.md#td-wp-menu-popover-limitations: take focus back to
					// the trigger only from the menu itself. Items that open a
					// popover or the Delete dialog move focus there, and taking it
					// back would close it. Rename's input and Add filter's panel take
					// focus only after the menu decides, so they are flagged.
					finalFocus={ () => {
						if ( keepFocusOnCloseRef.current ) {
							return false;
						}
						const active =
							popupRef.current?.ownerDocument.activeElement;
						return (
							! active ||
							active === document.body ||
							Boolean( active.closest( '[role="menu"]' ) )
						);
					} }
				>
					{ /* Every item carries an icon, so labels line up across a group. */ }
					{ showPropertyActions && (
						<>
							<Menu.Group>
								<Menu.Item
									prefix={
										<Menu.PrefixIcon icon={ pencil } />
									}
									onClick={ () => {
										keepFocusOnCloseRef.current = true;
										setIsRenaming( true );
									} }
								>
									<Menu.ItemLabel>
										{ __( 'Rename', 'cortext' ) }
									</Menu.ItemLabel>
								</Menu.Item>
								{ canFormat ? (
									<Menu.Item
										ref={ formatItemRef }
										closeOnClick={ false }
										prefix={
											<Menu.PrefixIcon icon={ brush } />
										}
										suffix={
											<Icon
												icon={ chevronRight }
												size={ 16 }
											/>
										}
										onClick={ () => openFormat() }
										onKeyDown={ openFormatFromKeyboard }
										onMouseEnter={ () => openFormat() }
										onMouseLeave={ scheduleClose }
									>
										<Menu.ItemLabel>
											{ __( 'Format', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) : null }
								{ supportsOptions ? (
									<Menu.Item
										prefix={
											<Menu.PrefixIcon
												icon={ formatListBullets }
											/>
										}
										onClick={ () =>
											setIsEditingOptions( true )
										}
									>
										<Menu.ItemLabel>
											{ __( 'Edit options…', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) : null }
								{ supportsFormula ? (
									<Menu.Item
										prefix={
											<Menu.PrefixIcon icon={ code } />
										}
										onClick={ () => {
											setFormulaError( '' );
											setIsEditingFormula( true );
										} }
									>
										<Menu.ItemLabel>
											{ __( 'Edit formula…', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) : null }
								{ isRollup ? (
									<Menu.Item
										prefix={
											<Menu.PrefixIcon icon={ backup } />
										}
										onClick={ () =>
											setIsEditingRollup( true )
										}
									>
										<Menu.ItemLabel>
											{ __( 'Edit rollup…', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) : null }
								{ canChangeType ? (
									<Menu.Item
										prefix={
											<Menu.PrefixIcon icon={ replace } />
										}
										onClick={ () =>
											setIsChangingType( true )
										}
									>
										<Menu.ItemLabel>
											{ __( 'Change type…', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) : null }
								<Menu.Item
									prefix={ <Menu.PrefixIcon icon={ cog } /> }
									onClick={ () =>
										setIsEditingSettings( true )
									}
								>
									<Menu.ItemLabel>
										{ __(
											'Property settings…',
											'cortext'
										) }
									</Menu.ItemLabel>
								</Menu.Item>
							</Menu.Group>
						</>
					) }
					{ renderViewGroups ? (
						<>
							{ showPropertyActions && <Menu.Separator /> }
							{ renderViewGroups( menuContext ) }
						</>
					) : null }
					{ showPropertyActions && (
						<>
							<Menu.Separator />
							<Menu.Group>
								<Menu.Item
									prefix={ <Menu.PrefixIcon icon={ copy } /> }
									onClick={ onDuplicate }
								>
									<Menu.ItemLabel>
										{ __( 'Duplicate', 'cortext' ) }
									</Menu.ItemLabel>
								</Menu.Item>
								{ /* tech-debt.md#td-wp-menu-popover-limitations: Menu.Item has no
								     destructive variant, so style Delete with a class. */ }
								{ isSynced ? null : (
									<Menu.Item
										className="cortext-column-header-actions__destructive-item"
										prefix={
											<Menu.PrefixIcon icon={ trash } />
										}
										onClick={ () =>
											setConfirmDelete( true )
										}
									>
										<Menu.ItemLabel>
											{ __( 'Delete…', 'cortext' ) }
										</Menu.ItemLabel>
									</Menu.Item>
								) }
							</Menu.Group>
						</>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ isFormatting && canFormat ? (
				<FieldFormatPopover
					recordId={ recordId }
					field={ activeField }
					anchor={ formatItemRef.current }
					focusOnMount={ shouldFocusFormat ? 'firstElement' : false }
					onClose={ closeFormat }
					onCloseWithFocus={ closeFormatAndFocusTrigger }
					onSaved={ ( nextFormat ) => {
						onFieldFormatSaved?.( recordId, nextFormat );
						onRowsChanged?.();
					} }
					onMouseEnter={ () => openFormat() }
					onMouseLeave={ scheduleClose }
				/>
			) : null }
			{ confirmDelete ? (
				<ConfirmDialog
					onConfirm={ onConfirmDelete }
					onCancel={ () => setConfirmDelete( false ) }
					confirmButtonText={ __( 'Delete', 'cortext' ) }
				>
					<p>
						{ __(
							'Delete this property? Existing values for this property will be removed from every document.',
							'cortext'
						) }
					</p>
					{ dependentRollups.length > 0 ? (
						<p>
							{ sprintf(
								/* translators: %d: number of dependent rollup properties */
								_n(
									'This also deletes %d rollup that uses it:',
									'This also deletes %d rollups that use it:',
									dependentRollups.length,
									'cortext'
								),
								dependentRollups.length
							) }{ ' ' }
							{ dependentRollups
								.map( ( candidate ) => candidate.label )
								.join( ', ' ) }
						</p>
					) : null }
					{ dependentFormulas.length > 0 ? (
						<p>
							{ sprintf(
								/* translators: %d: number of dependent formula properties */
								_n(
									'This also deletes %d formula that uses it:',
									'This also deletes %d formulas that use it:',
									dependentFormulas.length,
									'cortext'
								),
								dependentFormulas.length
							) }{ ' ' }
							{ dependentFormulas
								.map( ( candidate ) => candidate.label )
								.join( ', ' ) }
						</p>
					) : null }
				</ConfirmDialog>
			) : null }
			{ isEditingOptions && supportsOptions ? (
				<Popover
					anchor={ optionsAnchorRef.current }
					placement="bottom-start"
					onClose={ () => setIsEditingOptions( false ) }
					focusOnMount="firstElement"
					className="cortext-edit-options-popover-host"
				>
					<EditOptionsPopover
						recordId={ recordId }
						fieldType={ fieldType }
						initialOptions={ initialOptions }
						onOptionsSaved={ ( nextOptions ) =>
							onFieldOptionsSaved?.( recordId, nextOptions )
						}
						onRowsChanged={ onRowsChanged }
						onRequestClose={ () => setIsEditingOptions( false ) }
					/>
				</Popover>
			) : null }
			{ isEditingFormula && supportsFormula ? (
				<Popover
					anchor={ optionsAnchorRef.current }
					placement="bottom-start"
					onClose={ () => setIsEditingFormula( false ) }
					focusOnMount="firstElement"
					className="cortext-formula-popover-host"
				>
					<div className="cortext-data-view-toolbar-popover__content">
						<FormulaConfig
							initialExpression={
								activeField?.formulaExpression ?? ''
							}
							isBusy={ updateFormula.isBusy }
							errorMessage={
								formulaError || updateFormula.error?.message
							}
							backLabel={ __( 'Cancel', 'cortext' ) }
							submitLabel={ __( 'Save formula', 'cortext' ) }
							excludeRecordId={ recordId }
							onBack={ () => setIsEditingFormula( false ) }
							onError={ setFormulaError }
							onSubmit={ async ( expression ) => {
								setFormulaError( '' );
								await updateFormula.run( recordId, expression );
								setIsEditingFormula( false );
								onRowsChanged?.();
							} }
						/>
					</div>
				</Popover>
			) : null }
			{ isEditingRollup && isRollup ? (
				<EditRollupPopover
					recordId={ recordId }
					collectionId={ collectionId }
					anchor={ optionsAnchorRef.current }
					onClose={ () => setIsEditingRollup( false ) }
					onSaved={ onRowsChanged }
				/>
			) : null }
			{ isEditingSettings ? (
				<FieldSettingsPopover
					recordId={ recordId }
					anchor={ optionsAnchorRef.current }
					onFieldOptionsSaved={ onFieldOptionsSaved }
					onRowsChanged={ onRowsChanged }
					onClose={ () => setIsEditingSettings( false ) }
				/>
			) : null }
			{ isChangingType && canChangeType ? (
				<ChangeFieldTypePopover
					anchor={ optionsAnchorRef.current }
					collectionId={ collectionId }
					recordId={ recordId }
					currentType={ activeField?.cortextIconType ?? fieldType }
					onOptionsSaved={ ( nextOptions ) =>
						onFieldOptionsSaved?.( recordId, nextOptions )
					}
					onClose={ () => {
						setIsChangingType( false );
						onRowsChanged?.();
					} }
				/>
			) : null }
		</span>
	);
}
