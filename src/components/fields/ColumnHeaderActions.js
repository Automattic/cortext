/* global MutationObserver */
import { __, isRTL } from '@wordpress/i18n';
import { Button, Dropdown, Icon } from '@wordpress/components';
import {
	createPortal,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { DataViewsContext } from '@wordpress/dataviews/wp';
import {
	arrowDown,
	arrowLeft,
	arrowRight,
	arrowUp,
	chevronRight,
	column,
	funnel,
	math,
	plus,
	tableColumnAfter,
	tableColumnBefore,
	unseen,
} from '@wordpress/icons';

import './ColumnHeaderActions.scss';

import AddFieldPopover from './AddFieldPopover';
import FieldActionsMenu from './FieldActionsMenu';
import {
	dataViewFieldIcon,
	FieldTypeIcon,
	SystemFieldIcon,
} from './fieldTypes';
import { RowMutationContext } from '../EditableCell';
import { useMappedField } from '../CollectionFieldsContext';
import { useIsSchemaFrozen } from '../collectionFieldsContextObject';
import { TableCalculationPopover } from '../TableCalculationMenu';
import { GHOST_FIELD_ID, TITLE_FIELD_ID } from '../dataViewColumns';
import { withColumnCalculation } from '../tableCalculations';

// Projects Cortext controls into DataViews' table header:
//
// - `[data-cortext-field-marker]` marks every column: a custom property with
//   its record ID, Title and the built-in properties with their column ID.
//   We hide DataViews' trigger (see
//   `tech-debt.md#td-dataviews-header-extension-slots`) and portal in one menu
//   with the view actions, plus Rename / Duplicate / Delete for custom
//   properties. The marker is only the anchor; the real button is a sibling
//   so the column drag handle can still forward clicks to it.
// - `th.dataviews-view-table__actions-column` — `+` button in the
//   row-actions column header that opens the same `AddFieldPopover`
//   as the toolbar Add field trigger. See `tech-debt.md#td-dataviews-actions-column-piggyback`.
//
// The invisible anchor lets this component find its wrapper. A
// MutationObserver re-syncs portals after DataViews rewrites the header.
export default function ColumnHeaderActions( {
	collectionId,
	fields,
	view,
	onChangeView,
	onFieldOptionsSaved,
	onFieldFormatSaved,
	onFieldCreated,
	onRowsChanged,
} ) {
	const isSchemaFrozen = useIsSchemaFrozen();
	const anchorRef = useRef( null );
	const [ targets, setTargets ] = useState( [] );

	useEffect( () => {
		const anchor = anchorRef.current;
		if ( ! anchor ) {
			return undefined;
		}
		const wrapper = anchor.closest( '.cortext-data-view' );
		if ( ! wrapper ) {
			return undefined;
		}

		const sync = () => {
			const next = [];
			wrapper
				.querySelectorAll( '[data-cortext-field-marker]' )
				.forEach( ( marker ) => {
					const th = marker.closest( 'th' );
					// While rows are selected, DataViews renders a visually
					// hidden copy of each header label, so a header can hold
					// two markers. Mount one set of actions per header.
					if ( ! th || next.some( ( target ) => target.th === th ) ) {
						return;
					}
					// Custom properties mark their header with the record ID;
					// Title and the built-in properties with their column ID.
					const value = marker.getAttribute(
						'data-cortext-field-marker'
					);
					const recordId = Number( value );
					if ( Number.isFinite( recordId ) && recordId > 0 ) {
						next.push( {
							key: `field-${ recordId }`,
							kind: 'field',
							recordId,
							columnId: `field-${ recordId }`,
							th,
						} );
					} else if ( value ) {
						next.push( {
							key: `column-${ value }`,
							kind: 'field',
							recordId: null,
							columnId: value,
							th,
						} );
					}
				} );
			// The add-field button lives in DataViews' actions column header.
			// Row actions keep that column rendered, so we no longer need a
			// synthetic table column for it. See `tech-debt.md#td-dataviews-actions-column-piggyback`.
			const actionsTh = wrapper.querySelector(
				'th.dataviews-view-table__actions-column'
			);
			if ( actionsTh ) {
				next.push( {
					key: 'add-field',
					kind: 'add',
					th: actionsTh,
				} );
			}

			setTargets( ( prev ) => {
				if ( prev.length !== next.length ) {
					return next;
				}
				const same = prev.every(
					( t, i ) => t.key === next[ i ].key && t.th === next[ i ].th
				);
				return same ? prev : next;
			} );
		};

		sync();
		const observer = new MutationObserver( sync );
		observer.observe( wrapper, { childList: true, subtree: true } );
		return () => observer.disconnect();
	}, [] );

	return (
		<>
			<span
				ref={ anchorRef }
				className="cortext-column-header-actions-anchor"
				aria-hidden="true"
			/>
			{ targets.map( ( target ) => {
				if ( target.kind === 'field' ) {
					return createPortal(
						<FieldActions
							recordId={ target.recordId }
							columnId={ target.columnId }
							collectionId={ collectionId }
							fields={ fields }
							view={ view }
							onChangeView={ onChangeView }
							onFieldOptionsSaved={ onFieldOptionsSaved }
							onFieldFormatSaved={ onFieldFormatSaved }
							onRowsChanged={ onRowsChanged }
						/>,
						target.th,
						target.key
					);
				}
				if ( isSchemaFrozen ) {
					return null;
				}
				return createPortal(
					<AddFieldTrigger
						collectionId={ collectionId }
						onFieldCreated={ onFieldCreated }
						onRowsChanged={ onRowsChanged }
					/>,
					target.th,
					`${ target.key }-${ collectionId }`
				);
			} ) }
		</>
	);
}

function FieldActions( {
	recordId,
	columnId,
	collectionId,
	fields,
	view,
	onChangeView,
	onFieldOptionsSaved,
	onFieldFormatSaved,
	onRowsChanged,
} ) {
	const [ isCalculating, setIsCalculating ] = useState( false );
	const [ shouldFocusCalculation, setShouldFocusCalculation ] =
		useState( false );
	const calculationItemRef = useRef( null );
	const closeFieldMenuRef = useRef( null );
	const closeTimerRef = useRef( null );
	// `useCollectionFields` already fetched these records with `context: 'edit'`
	// and ran them through `mapField`. Read label/type/options from the cached
	// field so the header skips `useEntityRecord`'s `default`-context resolver
	// trip, which would otherwise flash `#${ recordId }` before the title
	// arrives. See the tech-debt note in `useCollectionFields`.
	const mappedField = useMappedField( recordId );
	const { formatOverrides } = useContext( RowMutationContext );
	const dataViewId = columnId;
	const formatOverride = formatOverrides?.[ dataViewId ];
	const effectiveField = useMemo( () => {
		// Title and the built-in properties have no record: read them from
		// the view's fields.
		if ( ! recordId ) {
			return (
				( Array.isArray( fields ) ? fields : [] ).find(
					( candidate ) => candidate.id === dataViewId
				) ?? null
			);
		}
		if ( ! mappedField || formatOverride === undefined ) {
			return mappedField;
		}
		return { ...mappedField, cortextFormat: formatOverride };
	}, [ dataViewId, fields, formatOverride, mappedField, recordId ] );
	const fieldType = effectiveField?.cortextType;
	const canSort = effectiveField?.enableSorting !== false;
	const canHide = effectiveField?.enableHiding !== false;

	// Add filter does what DataViews' own column menu does: add an empty
	// filter for this column and open its panel. That state lives in
	// DataViews, so read it from its context.
	const dataViews = useContext( DataViewsContext );
	const dataViewsField = dataViews.fields?.find(
		( candidate ) => candidate.id === dataViewId
	);
	const canAddFilter =
		Boolean( dataViewsField ) &&
		! ( dataViews.view?.filters ?? [] ).some(
			( filter ) => filter.field === dataViewId
		) &&
		Boolean( dataViewsField.hasElements || dataViewsField.Edit ) &&
		dataViewsField.filterBy !== false &&
		! dataViewsField.filterBy?.isPrimary;
	const dispatchAddFilter = useCallback( () => {
		dataViews.setOpenedFilter( dataViewId );
		dataViews.setIsShowingFilter( true );
		dataViews.onChangeView( {
			...dataViews.view,
			page: 1,
			filters: [
				...( dataViews.view?.filters ?? [] ),
				{
					field: dataViewId,
					value: undefined,
					operator: dataViewsField?.filterBy?.operators?.[ 0 ],
				},
			],
		} );
	}, [ dataViewId, dataViews, dataViewsField ] );

	// Match the field-format submenu: leave a small grace window while the
	// pointer crosses the gap between the row and the flyout.
	const cancelClose = useCallback( () => {
		if ( closeTimerRef.current ) {
			clearTimeout( closeTimerRef.current );
			closeTimerRef.current = null;
		}
	}, [] );
	const scheduleClose = useCallback( () => {
		cancelClose();
		closeTimerRef.current = setTimeout( () => {
			setIsCalculating( false );
			setShouldFocusCalculation( false );
			closeTimerRef.current = null;
		}, 180 );
	}, [ cancelClose ] );
	const closeCalculation = useCallback( () => {
		setIsCalculating( false );
		setShouldFocusCalculation( false );
		cancelClose();
	}, [ cancelClose ] );
	const openCalculation = useCallback(
		( focus = false ) => {
			cancelClose();
			setShouldFocusCalculation( focus );
			setIsCalculating( true );
		},
		[ cancelClose ]
	);
	useEffect( () => () => cancelClose(), [ cancelClose ] );

	const openCalculationFromKeyboard = useCallback(
		( event, beforeOpen ) => {
			if (
				! [ 'ArrowRight', 'Enter', ' ', 'Spacebar' ].includes(
					event.key
				)
			) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			beforeOpen?.();
			openCalculation( true );
		},
		[ openCalculation ]
	);

	const closeCalculationAndFocusTrigger = useCallback( () => {
		closeCalculation();
		window.requestAnimationFrame( () => {
			calculationItemRef.current?.focus();
		} );
	}, [ closeCalculation ] );
	const closeFieldMenu = useCallback( () => {
		if ( closeFieldMenuRef.current ) {
			closeFieldMenuRef.current();
			return;
		}
		closeCalculation();
	}, [ closeCalculation ] );

	const label = effectiveField?.label || dataViewId;
	const calculationField = useMemo(
		() => ( {
			id: dataViewId,
			label,
			cortextType: fieldType ?? 'text',
		} ),
		[ dataViewId, fieldType, label ]
	);
	const visibleFields = useMemo(
		() => ( Array.isArray( view?.fields ) ? view.fields : [] ),
		[ view ]
	);
	const sortField = view?.sort?.field ?? null;
	const sortDirection = view?.sort?.direction ?? null;
	const isSorted = sortField === dataViewId;

	// The table's columns in order: the view's fields that still exist, so a
	// stale id (like the legacy ghost column) doesn't count. Title moves like
	// any other column.
	const columns = useMemo( () => {
		const knownIds = new Set(
			( Array.isArray( fields ) ? fields : [] ).map( ( f ) => f.id )
		);
		return visibleFields.filter( ( id ) => knownIds.has( id ) );
	}, [ fields, visibleFields ] );
	const columnIndex = columns.indexOf( dataViewId );
	// Left and right are on screen, so they flip in right-to-left languages.
	const leftStep = isRTL() ? 1 : -1;
	const canMoveTo = ( step ) =>
		columnIndex >= 0 &&
		columnIndex + step >= 0 &&
		columnIndex + step < columns.length;
	const canMoveLeft = canMoveTo( leftStep );
	const canMoveRight = canMoveTo( -leftStep );

	// Insert left/right offers the properties this view hides, picked the way
	// DataViews' own column menu does: no title, no media, nothing that can't
	// be hidden.
	const hiddenFields = useMemo( () => {
		const fieldList = Array.isArray( fields ) ? fields : [];
		return fieldList
			.filter(
				( candidate ) =>
					candidate.id !== TITLE_FIELD_ID &&
					candidate.id !== GHOST_FIELD_ID &&
					candidate.type !== 'media' &&
					candidate.enableHiding !== false &&
					! visibleFields.includes( candidate.id )
			)
			.sort( ( a, b ) => a.label.localeCompare( b.label ) );
	}, [ fields, visibleFields ] );

	const dispatchInsert = useCallback(
		( fieldId, side ) => {
			if ( columnIndex < 0 ) {
				return;
			}
			const after = ( side === 'right' ) !== isRTL();
			const at = after ? columnIndex + 1 : columnIndex;
			onChangeView( {
				...view,
				fields: [
					...columns.slice( 0, at ),
					fieldId,
					...columns.slice( at ),
				],
			} );
		},
		[ columnIndex, columns, onChangeView, view ]
	);

	const dispatchSort = useCallback(
		( direction ) => {
			onChangeView( {
				...view,
				sort: { field: dataViewId, direction },
			} );
		},
		[ onChangeView, view, dataViewId ]
	);

	const dispatchMove = useCallback(
		( step ) => {
			const to = columnIndex + step;
			if ( columnIndex < 0 || to < 0 || to >= columns.length ) {
				return;
			}
			const order = columns.slice();
			order.splice( columnIndex, 1 );
			order.splice( to, 0, dataViewId );
			onChangeView( { ...view, fields: order } );
		},
		[ columnIndex, columns, dataViewId, onChangeView, view ]
	);

	const dispatchHide = useCallback( () => {
		const next = visibleFields.filter( ( id ) => id !== dataViewId );
		onChangeView( { ...view, fields: next } );
	}, [ onChangeView, view, dataViewId, visibleFields ] );

	const renderViewGroups = useCallback(
		( { Menu, closeFormat, keepFocusOnClose } ) => (
			<>
				{ canSort ? (
					<Menu.RadioGroup
						value={ isSorted ? sortDirection : null }
						onValueChange={ dispatchSort }
					>
						<Menu.RadioItem
							value="asc"
							closeOnClick
							prefix={ <Menu.PrefixIcon icon={ arrowUp } /> }
						>
							<Menu.ItemLabel>
								{ __( 'Sort ascending', 'cortext' ) }
							</Menu.ItemLabel>
						</Menu.RadioItem>
						<Menu.RadioItem
							value="desc"
							closeOnClick
							prefix={ <Menu.PrefixIcon icon={ arrowDown } /> }
						>
							<Menu.ItemLabel>
								{ __( 'Sort descending', 'cortext' ) }
							</Menu.ItemLabel>
						</Menu.RadioItem>
					</Menu.RadioGroup>
				) : null }
				<Menu.Group>
					{ canAddFilter ? (
						<Menu.Item
							prefix={ <Menu.PrefixIcon icon={ funnel } /> }
							onClick={ () => {
								keepFocusOnClose();
								dispatchAddFilter();
							} }
						>
							<Menu.ItemLabel>
								{ __( 'Add filter', 'cortext' ) }
							</Menu.ItemLabel>
						</Menu.Item>
					) : null }
					<Menu.Item
						ref={ calculationItemRef }
						closeOnClick={ false }
						prefix={ <Menu.PrefixIcon icon={ math } /> }
						suffix={ <Icon icon={ chevronRight } size={ 16 } /> }
						onClick={ () => {
							closeFormat?.();
							openCalculation();
						} }
						onKeyDown={ ( event ) =>
							openCalculationFromKeyboard( event, closeFormat )
						}
						onMouseEnter={ () => {
							closeFormat?.();
							openCalculation();
						} }
						onMouseLeave={ scheduleClose }
					>
						<Menu.ItemLabel>
							{ __( 'Calculate', 'cortext' ) }
						</Menu.ItemLabel>
					</Menu.Item>
					{ canHide ? (
						<Menu.Item
							prefix={ <Menu.PrefixIcon icon={ unseen } /> }
							onClick={ dispatchHide }
						>
							<Menu.ItemLabel>
								{ __( 'Hide in view', 'cortext' ) }
							</Menu.ItemLabel>
						</Menu.Item>
					) : null }
					{ /* Moving and inserting are rare, so they share one submenu
					   and keep the menu short enough not to scroll. */ }
					<Menu.SubmenuRoot>
						<Menu.SubmenuTrigger
							prefix={ <Menu.PrefixIcon icon={ column } /> }
						>
							<Menu.ItemLabel>
								{ __( 'Column', 'cortext' ) }
							</Menu.ItemLabel>
						</Menu.SubmenuTrigger>
						<Menu.Popup>
							<Menu.Item
								prefix={
									<Menu.PrefixIcon icon={ arrowLeft } />
								}
								disabled={ ! canMoveLeft }
								onClick={ () => dispatchMove( leftStep ) }
							>
								<Menu.ItemLabel>
									{ __( 'Move left', 'cortext' ) }
								</Menu.ItemLabel>
							</Menu.Item>
							<Menu.Item
								prefix={
									<Menu.PrefixIcon icon={ arrowRight } />
								}
								disabled={ ! canMoveRight }
								onClick={ () => dispatchMove( -leftStep ) }
							>
								<Menu.ItemLabel>
									{ __( 'Move right', 'cortext' ) }
								</Menu.ItemLabel>
							</Menu.Item>
							{ hiddenFields.length > 0
								? [
										[
											'left',
											tableColumnBefore,
											__( 'Insert left', 'cortext' ),
										],
										[
											'right',
											tableColumnAfter,
											__( 'Insert right', 'cortext' ),
										],
								  ].map( ( [ side, icon, insertLabel ] ) => (
										<Menu.SubmenuRoot key={ side }>
											<Menu.SubmenuTrigger
												prefix={
													<Menu.PrefixIcon
														icon={ icon }
													/>
												}
											>
												<Menu.ItemLabel>
													{ insertLabel }
												</Menu.ItemLabel>
											</Menu.SubmenuTrigger>
											<Menu.Popup>
												{ hiddenFields.map(
													( hiddenField ) => (
														<Menu.Item
															key={
																hiddenField.id
															}
															prefix={
																<Menu.PrefixIcon
																	icon={ dataViewFieldIcon(
																		hiddenField
																	) }
																/>
															}
															onClick={ () =>
																dispatchInsert(
																	hiddenField.id,
																	side
																)
															}
														>
															<Menu.ItemLabel>
																{
																	hiddenField.label
																}
															</Menu.ItemLabel>
														</Menu.Item>
													)
												) }
											</Menu.Popup>
										</Menu.SubmenuRoot>
								  ) )
								: null }
						</Menu.Popup>
					</Menu.SubmenuRoot>
				</Menu.Group>
			</>
		),
		[
			canAddFilter,
			canHide,
			canMoveLeft,
			canMoveRight,
			canSort,
			dispatchAddFilter,
			dispatchHide,
			dispatchInsert,
			dispatchMove,
			dispatchSort,
			hiddenFields,
			isSorted,
			leftStep,
			openCalculation,
			openCalculationFromKeyboard,
			scheduleClose,
			sortDirection,
		]
	);

	return (
		<>
			<FieldActionsMenu
				recordId={ recordId }
				collectionId={ collectionId }
				field={ effectiveField }
				className="cortext-column-header-actions"
				triggerButton={
					<Button
						className="dataviews-view-table-header-button cortext-column-header-trigger"
						variant="tertiary"
					/>
				}
				triggerContent={
					<span className="cortext-column-header-content">
						{ recordId ? (
							<FieldTypeIcon
								type={
									effectiveField?.cortextIconType ?? fieldType
								}
								className="cortext-column-header-type-icon"
							/>
						) : (
							<SystemFieldIcon
								fieldId={ dataViewId }
								className="cortext-column-header-type-icon cortext-column-header-system-icon"
							/>
						) }
						<span className="cortext-column-header-label">
							{ label }
						</span>
						{ isSorted ? (
							<span
								className="cortext-column-header-sort-indicator"
								aria-hidden="true"
							>
								{ sortDirection === 'asc' ? '↑' : '↓' }
							</span>
						) : null }
					</span>
				}
				closeMenuRef={ closeFieldMenuRef }
				onFieldOptionsSaved={ onFieldOptionsSaved }
				onFieldFormatSaved={ onFieldFormatSaved }
				onOpenFormat={ closeCalculation }
				onRowsChanged={ onRowsChanged }
				onCloseMenu={ closeCalculation }
				renderViewGroups={ renderViewGroups }
			/>
			{ isCalculating ? (
				<TableCalculationPopover
					anchor={ calculationItemRef.current }
					field={ calculationField }
					selected={ view?.calculations?.[ dataViewId ] }
					focusOnMount={
						shouldFocusCalculation ? 'firstElement' : false
					}
					onPick={ ( calculation ) => {
						onChangeView(
							withColumnCalculation(
								view,
								dataViewId,
								calculation
							)
						);
						closeFieldMenu();
					} }
					onClose={ closeCalculationAndFocusTrigger }
					onMouseEnter={ () => openCalculation() }
					onMouseLeave={ scheduleClose }
				/>
			) : null }
		</>
	);
}

function AddFieldTrigger( { collectionId, onFieldCreated, onRowsChanged } ) {
	return (
		<span className="cortext-column-header-actions cortext-column-header-actions--add">
			<Dropdown
				contentClassName="cortext-data-view-toolbar-popover"
				popoverProps={ { placement: 'bottom-end' } }
				renderToggle={ ( { isOpen, onToggle } ) => (
					<Button
						icon={ plus }
						label={ __( 'Add property', 'cortext' ) }
						size="compact"
						onClick={ onToggle }
						isPressed={ isOpen }
					/>
				) }
				renderContent={ ( { onClose } ) => (
					<div className="cortext-data-view-toolbar-popover__content">
						<AddFieldPopover
							collectionId={ collectionId }
							onCreate={ ( created ) => {
								onFieldCreated?.( created );
								if (
									created?.type === 'rollup' ||
									created?.type === 'formula' ||
									created?.type === 'unique_id'
								) {
									onRowsChanged?.();
								}
								onClose();
							} }
						/>
					</div>
				) }
			/>
		</span>
	);
}
