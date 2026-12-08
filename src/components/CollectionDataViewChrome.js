import {
	Button,
	CheckboxControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews/wp';
import { useMemo } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import {
	box as archiveIcon,
	closeSmall,
	moveTo as moveIcon,
	trash,
} from '@wordpress/icons';

// `layout` replaces DataViews' own layout, for layouts Cortext renders itself.
// `viewOptions` shows first in View options:
// tech-debt.md#td-dataviews-view-options-slot.
export function DataViewsChrome( {
	footer,
	header,
	viewControls = null,
	viewOptions = null,
	layoutSwitcher,
	layout = <DataViews.Layout />,
	newButton = null,
} ) {
	return (
		<>
			<HStack
				alignment="top"
				justify="space-between"
				className="dataviews__view-actions"
				spacing={ 1 }
			>
				{ header }
				<HStack
					justify="start"
					expanded={ false }
					className="dataviews__search"
					data-cortext-focus-region="search"
				>
					<DataViews.Search />
					<DataViews.FiltersToggle />
				</HStack>
				<HStack
					spacing={ 1 }
					expanded={ false }
					style={ { flexShrink: 0 } }
					data-cortext-focus-region="view-controls"
				>
					{ viewControls }
					{ layoutSwitcher }
					<DataViews.ViewConfig title={ __( 'Settings', 'cortext' ) }>
						{ viewOptions }
					</DataViews.ViewConfig>
					{ newButton }
				</HStack>
			</HStack>
			<DataViews.FiltersToggled className="dataviews-filters__container" />
			{ layout }
			{ footer }
		</>
	);
}

export function DataViewsBulkSelectionControls( {
	className = 'dataviews-bulk-actions-footer__container',
	selectedIds,
	visibleIds,
	onArchiveSelected,
	onMoveSelected,
	onClearSelection,
	onDeleteSelected,
	onToggleVisibleSelection,
} ) {
	const selectedSet = useMemo(
		() => new Set( selectedIds ),
		[ selectedIds ]
	);
	const selectedCount = selectedIds.length;
	const visibleCount = visibleIds.length;
	const selectedVisibleCount = visibleIds.filter( ( id ) =>
		selectedSet.has( id )
	).length;
	const allVisibleSelected =
		visibleCount > 0 && selectedVisibleCount === visibleCount;
	const hasVisibleSelection = selectedVisibleCount > 0;

	const countLabel =
		selectedCount > 0
			? sprintf(
					/* translators: %d: number of selected documents. */
					_n(
						'%d document selected',
						'%d documents selected',
						selectedCount,
						'cortext'
					),
					selectedCount
			  )
			: sprintf(
					/* translators: %d: number of visible documents. */
					_n(
						'%d document',
						'%d documents',
						visibleCount,
						'cortext'
					),
					visibleCount
			  );

	return (
		<HStack expanded={ false } className={ className } spacing={ 3 }>
			<CheckboxControl
				className="dataviews-view-table-selection-checkbox"
				__nextHasNoMarginBottom
				checked={ allVisibleSelected }
				indeterminate={ ! allVisibleSelected && hasVisibleSelection }
				onChange={ onToggleVisibleSelection }
				aria-label={
					allVisibleSelected
						? __( 'Deselect visible', 'cortext' )
						: __( 'Select visible', 'cortext' )
				}
			/>
			<span className="dataviews-bulk-actions-footer__item-count">
				{ countLabel }
			</span>
			<HStack
				className="dataviews-bulk-actions-footer__action-buttons"
				expanded={ false }
				spacing={ 1 }
			>
				{ selectedCount > 0 && (
					<Button
						icon={ moveIcon }
						label={ __( 'Move selected', 'cortext' ) }
						onClick={ onMoveSelected }
						size="compact"
						showTooltip
						tooltipPosition="top"
					/>
				) }
				{ selectedCount > 0 && (
					<Button
						icon={ archiveIcon }
						label={ __( 'Archive selected', 'cortext' ) }
						onClick={ onArchiveSelected }
						size="compact"
						showTooltip
						tooltipPosition="top"
					/>
				) }
				{ selectedCount > 0 && (
					<Button
						icon={ trash }
						isDestructive
						label={ __( 'Move selected to Trash', 'cortext' ) }
						onClick={ onDeleteSelected }
						size="compact"
						showTooltip
						tooltipPosition="top"
					/>
				) }
				{ selectedCount > 0 && (
					<Button
						icon={ closeSmall }
						label={ __( 'Clear selection', 'cortext' ) }
						onClick={ onClearSelection }
						size="compact"
						showTooltip
						tooltipPosition="top"
					/>
				) }
			</HStack>
		</HStack>
	);
}

export function DataViewsSelectionFooter( {
	enabled,
	selectedIds,
	visibleIds,
	totalItems,
	totalPages,
	onArchiveSelected,
	onMoveSelected,
	onClearSelection,
	onDeleteSelected,
	onToggleVisibleSelection,
} ) {
	const showBulkControls = enabled && totalItems > 0;
	const showPagination = totalItems > 0 && totalPages > 1;

	if ( ! showBulkControls && ! showPagination ) {
		return null;
	}

	return (
		<div className="dataviews-footer">
			<HStack
				alignment="center"
				justify="end"
				className="dataviews-footer__content"
			>
				{ showBulkControls ? (
					<DataViewsBulkSelectionControls
						selectedIds={ selectedIds }
						visibleIds={ visibleIds }
						onArchiveSelected={ onArchiveSelected }
						onMoveSelected={ onMoveSelected }
						onClearSelection={ onClearSelection }
						onDeleteSelected={ onDeleteSelected }
						onToggleVisibleSelection={ onToggleVisibleSelection }
					/>
				) : null }
				<DataViews.Pagination />
			</HStack>
		</div>
	);
}

export function DataViewStateShell( { children, status } ) {
	return (
		<div className="cortext-data-view-shell">
			<div
				className={ `cortext-data-view cortext-data-view--${ status }` }
			>
				<div className="cortext-data-view__state">{ children }</div>
			</div>
		</div>
	);
}
