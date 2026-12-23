# Tech debt and upstream gaps

A running log of the workarounds in this codebase. Most are here because a primitive is missing in WordPress core or Gutenberg rather than because we cut corners.

The doc has two sections. **Upstream opportunities** are gaps in Gutenberg, WordPress, or supporting libraries; if upstream fills them, the corresponding plugin code disappears. **Internal debt** is work we own to schedule.

Each entry has a stable slug anchor (`td-…`). Code that works around an entry should tag itself with `tech-debt.md#td-slug` (not every entry has tags yet), so `grep -r 'tech-debt.md#td-row-sort-split' src/` lights up every spot affected. Entries follow **What** (the problem), **Where** (the load-bearing code), and **Solution** (how this gets cleaner).

Pair with [decisions.md](decisions.md) for the choices we have made peace with. New product work lives in GitHub issues and milestones.

---

## Upstream opportunities

### DataViews and field views

<a id="td-dataviews-inline-editing"></a>

**DataViews has no inline cell editing.**

**What.** DataViews (v18, when this was written) can display values and edit them through a separate `DataForm`, but it cannot turn a displayed cell into an inline editor. Cortext mounts its editor from `field.render`, even though the API documents it as a display renderer. Each cell owns its edit state and sends saves through `RowMutationContext` because `field.render` only receives `{ item }`. The same layer handles Tab and Shift+Tab: they move focus to the next value in the order on screen, without opening it (`useTabBetweenValues`). Table, grid, and list all use this path.

DataViews renders a real `<table>`. Cortext sets `table-layout: fixed` so resized columns act as constraints, then places the editor over a display shell with `position: absolute`. The table only measures the display state while a cell is being edited. The shell has a 40px `min-height` to match the default TextControl, NumberControl, and SelectControl height in WordPress 7.1. DataViews normally sets row height through the cell's density-specific `padding-block`; Cortext removes that padding and recreates each height on the shell so the hover and edit backgrounds reach the row edges. Balanced and comfortable keep DataViews 18's 12px and 16px padding. Compact changes 4px to 0 so the row matches the 40px editor floor. Compact remains the default in `createDefaultView` and `DEFAULT_LAYOUTS`.

Collections render inside the editor canvas, where the block editor's writing flow moves focus to the canvas on any Escape nobody claimed and steps out of the canvas on Tab. Its listener runs before React's, so cells and properties claim those keys from a listener on their container (`useClaimEditingKeys`) instead of in their own handlers.

**Where.** `src/components/EditableCell.js`, `RowMutationContext` in `src/components/CollectionDataViews.js`, `src/hooks/useClaimEditingKeys.js`, `src/hooks/useTabBetweenValues.js`, plus the `.cortext-editable-cell`, `.cortext-cell-checkbox`, and `.cortext-data-view .dataviews-view-table` rules in `src/components/CollectionDataViews.scss`.

**Solution.** An `editable` mode on DataViews layouts that uses each field's `Edit` per value, an `onSaveItem(item, changes)` prop on `<DataViews>`, native cell-to-cell keyboard navigation where the layout supports it, and a documented path for controls rendered inline. That would remove `RowMutationContext`, `useTabBetweenValues`, most of `EditableCell`, and the overlay / height pin / density mirror.

<a id="td-dataviews-multiselect-control"></a>

**DataViews cannot manage Cortext options from its array control.**

**What.** DataViews (v18, when this was written) renders arrays with `FormTokenField`, but that control has no hooks for managing Cortext options. Select and Multiselect share a picker that lets users create, recolor, rename, delete, and migrate options from a cell, so multiselect cells still need a custom editor.

**Where.** `src/components/MultiselectEdit.js`.

**Solution.** Add hooks for custom option rendering and option management to the array control, or add a `multiselect` control that DataForm and a future inline-edit mode can resolve from `Edit: 'multiselect'`.

<a id="td-dataviews-layout-slots"></a>

**DataViews has no layout extension slots (append rows or footer).**

**What.** DataViews owns layout markup but exposes no place to add content. Cortext needs two slots.

The first is an append row at the bottom of a layout for the "+ New" affordance. Table and list use a Cortext footer mounted just outside `<DataViews>`, with a CSS layer that works around DataViews' default `height: 100%`. Grid is trickier: the button needs to sit with the cards, so Cortext finds the last rendered `.dataviews-view-grid__row` and portals a grid cell into it. Empty grid views fall back to a local grid shell until DataViews renders a real grid row.

The second is a footer row for column summaries and table-level bulk actions. The calculation footer has to find the rendered `.dataviews-view-table`, watch for it with a `MutationObserver`, and portal a `<tfoot>` into the table after DataViews renders. Table bulk-action controls share that footer row so selected-row controls and column summaries sit on one line. Calculations also need rows after search/filter but before pagination, which DataViews does not hand back; Cortext runs DataViews' `filterSortAndPaginate` helper a second time with `page` and `perPage` removed.

**Where.** `DataViewNewRowButton` in `src/components/DataViewNewRowButton.js`, `GridNewRowPortal` in `src/components/GridNewRowPortal.js`, `TableCalculationsFooter` in `src/components/TableCalculationsFooter.js`, the footer mount and second filtering pass in `src/components/CollectionDataViews.js`, and the footer / new-row-card / footer-row rules in `src/components/CollectionDataViews.scss`, `src/components/CollectionDataViews.grid.scss`, and `src/components/CollectionDataViews.list.scss`.

**Solution.** Upstream needs an append-item slot per layout (covers "+ New"), a table `renderFooter` / `renderSummaryRow` slot (covers calculations and table-level bulk actions), and a helper that returns filtered rows before pagination (covers summary computation). The internal `view.calculations` storage concern is separate; see [td-table-calculations-schema](#td-table-calculations-schema).

<a id="td-dataviews-option-color"></a>

**DataViews `Option` type has no `color`.**

**What.** DataViews's `Option` shape is `{ value, label, description? }`. Cortext's select / multiselect options can carry a `color` for chip rendering, so `color` is attached as an extra key on each element. DataViews ignores unknown keys today, but a stricter validator upstream would strip it, breaking colored chips silently.

**Where.** `elementsFromOptions` in `src/hooks/fieldMapping.js`. Read by `Chip` (`src/components/fields/Chip.js`) via `formatDisplay` in `src/components/EditableCell.js`.

**Solution.** Add `color` (or a generic decoration slot) to DataViews's `Option` type upstream.

<a id="td-dataviews-column-interactions"></a>

**DataViews table columns lack interaction extension points.**

**What.** DataViews persists table column order in `view.fields` and widths in `view.layout.styles`, but exposes no table-column interaction layer: no resize handles, min/max width contract, double-click autofit, reorder callback, drag preview, stable header/cell refs, or supported way to opt into `table-layout: fixed`. Cortext therefore portals resize and dnd-kit drag handles into DataViews-rendered `<th>` elements, snapshots header geometry during drag, slides every cell of the moving columns with inline transforms, copies the header into a second table for the dragged copy, relies on DataViews keying `<th>`/`<td>` by field so a saved order moves the same nodes, mutates inline widths during resize for immediate feedback, and overrides internal table/cell wrapper CSS so narrow columns behave as hard constraints rather than intrinsic-size hints. Double-click autofit is the trickiest piece because there is no measurement hook upstream; the workaround clones the cell into a hidden subtree that recreates every ancestor affecting layout. See the comment block in `DataViewColumnInteractions.js` for the measurement details.

**Where.** `src/components/DataViewColumnInteractions.js`, `src/components/dataViewColumns.js`, the `DataViewColumnInteractions` mount in `src/components/CollectionDataViews.js`, and the column affordance / table wrapper rules in `src/components/DataViewColumnInteractions.scss` and `src/components/CollectionDataViews.scss`.

**Solution.** DataViews table-column APIs that cover `onChangeFields`, `onChangeColumnStyle`, resize handle rendering, per-field min/max widths, double-click autofit, drag overlay/insertion affordances, and stable header/cell slots or refs. If DataViews owned that layer, Cortext could drop the portal/DOM-query adapter, the wrapper min-width overrides, most of the dnd-kit column glue, the cloned-measurement gymnastics, and the direct DOM mutation used for live resize feedback.

<a id="td-dataviews-header-extension-slots"></a>

**DataViews has no per-column header extension slots.**

**What.** DataViews' column-header dropdown (Sort / Add filter / Move / Insert / Hide) is a closed list: no `field.menuItems` hook for Rename / Duplicate / Delete or Calculate, and no header accessory slot for the field-description help icon. To keep one menu per column, in one order, Cortext hides DataViews' built-in trigger on every `<th>` via CSS and portals its own trigger in: Sort / Add filter / Calculate / Hide / Move / Insert, _plus_ field management for custom properties. Title and the built-in properties get the view actions only. Insert left/right rebuilds DataViews' list of hidden properties and its insert position, and Add filter rebuilds DataViews' own item, so they have to stay in sync by hand. Add filter also needs DataViews' internal filter state (`setOpenedFilter`, `setIsShowingFilter`): a pnpm patch (`patches/@wordpress__dataviews@22.2.0.patch`) exports `DataViewsContext`, and `ColumnHeaderActions` renders inside `<DataViews>` to read it. Custom field descriptions add a small help trigger next to that replacement header trigger. The drag-handle click-forward (`DataViewColumnInteractions`) iterates header buttons and skips `display: none` ones via `offsetParent`, so it lands on whichever trigger is visible.

**Where.** `src/components/fields/ColumnHeaderActions.js` (table-only items and the header portal), `src/components/fields/FieldActionsMenu.js` (shared field actions and description help trigger), `src/components/fields/ColumnHeaderActions.scss` (custom header layout and help-trigger z-index), `src/components/CollectionDataViews.scss` (`.dataviews-view-table th:has(.cortext-column-header-marker) .dataviews-view-table-header-button:not(.cortext-column-header-trigger) { display: none }`), the markers in `src/hooks/fieldMapping.js` and `src/components/CollectionDataViewFields.js`, `patches/@wordpress__dataviews@22.2.0.patch`, and `src/components/DataViewColumnInteractions.js` (visible-button click forward).

**Solution.** Two header extension points: a `field.menuItems` array or render prop appended to the built-in dropdown, plus a header accessory/help slot rendered next to the label. With those, Cortext's columns keep DataViews' own Sort, Add filter, Move and Insert, and the DataViews patch goes away. Other consumers (Pattern Manager, Pages, Site Editor) would benefit too.

<a id="td-dataviews-actions-column-piggyback"></a>

**Add-field header piggybacks on the DataViews actions column.**

**What.** The table's `+ add field` button sits in DataViews' row-actions column header. `ColumnHeaderActions` finds `th.dataviews-view-table__actions-column` and portals the button there; CSS hides the built-in "Actions" label and keeps the header cell sticky on the right. The old synthetic `__add_field` column leaked into `view.fields`. Using the actions column avoids that, but still depends on DataViews internals. The create-field flow also reveals the new trailing column itself: it carries the created field ID back to `CollectionDataViews`, waits until the field marker exists in the rendered header, then scrolls `.dataviews-layout__container` to the right edge.

**Where.** `src/components/fields/ColumnHeaderActions.js` (actions-column lookup and portal), `src/components/CollectionDataViews.js` and `src/components/dataViewScroll.js` (created-field reveal and layout scroll), `src/components/CollectionDataViews.scss` (`.dataviews-view-table__actions-column` overrides), and the legacy `__add_field` cleanup in `src/components/CollectionDataViews.js`.

**Solution.** A trailing table-header slot, an add-column slot, or a header action area separate from per-row actions, plus refs for the table scroll wrapper and rendered headers. Then the portal targets a real extension point, the reveal code stops querying DataViews DOM, and the sticky/header-label CSS disappears.

<a id="td-dataviews-table-layout-overrides"></a>

**Table layout overrides couple to DataViews internals.**

**What.** DataViews ships `table-layout: auto; width: 100%` plus per-cell padding rules. Cortext flips to `table-layout: fixed; width: max-content` with explicit per-cell widths so adding or removing a field doesn't reflow every other column. The actions-column header override keeps the add-field button pinned beside the row kebabs. The table sizes to its content and scrolls horizontally on overflow. Depends on DataViews' class names and selector specificity staying put.

DataViews 22.2 also opens every row with an empty cell, a `tr::before` drawn as a table cell with its own `col`, that is the table's edge padding and fades the columns scrolling out under it. Cortext keeps a 44px column for the row checkbox, so the two made a double gutter. The checkbox now draws over DataViews' cell: its own column is 1px wide (a column with no width takes the 1% DataViews gives every `col`), its content is positioned over the cell before it, and the `col` rules carry `[class]` to outrank DataViews'. DataViews also draws a line inside the actions column while columns continue under it; Cortext hides it, since it draws its own at the column's edge. A DataViews release that renames or reshapes that cell brings the gutter or the line back.

**Where.** `src/components/CollectionDataViews.scss`, around the `.dataviews-view-table` block, and the checkbox and actions-column rules tagged with this entry.

**Solution.** A `tableLayout` (or similar) prop on DataViews so consumers can pick between "auto with redistribution" and "fixed with content-sized columns", plus per-field `width` hints so columns can be pinned without overriding DataViews CSS, and a way to size or turn off the table's edge padding so a consumer's own first column can be the gutter.

<a id="td-dataviews-query-capability-contract"></a>

**DataViews has no query-capability contract for custom field types.**

**What.** Each Cortext field type advertises its sortable / filterable / text-like / storage-type / supported-operators contract via `FieldTypeRegistry`, a local stand-in. WordPress post meta and DataViews each know part of that story, but neither exposes the whole contract for custom field types today. The client uses the registry to decide whether a sort or filter can go to the server; PHP validates the same contract from the collection schema. Mirroring the contract in both places is fragile and falls back to client mode whenever the answer is "no" (see [td-row-sort-split](#td-row-sort-split) and [td-row-filter-split](#td-row-filter-split) for the consequences).

**Where.** `FieldTypeRegistry` in `src/hooks/`, `serverFilterNode` / `buildQueryPlan` in `src/hooks/useCollectionRows.js`, and `RowsFilterQuery::validate_sort()` / `validate_filter_fields` in `includes/Rest/RowsFilterQuery.php`.

**Solution.** A first-class query-capability contract for custom fields, either on DataViews directly or on WordPress post meta. Custom types would declare sortable / filterable operators once; consumers (DataViews, REST) would consume that declaration without each consumer re-mirroring the contract.

<a id="td-dataviews-relation-primitive"></a>

**DataViews has no relation/reference field primitive.**

**What.** Relation fields store row post IDs, but the UI behaves like a reference field: search rows in another collection, pick one or many, create a missing row, show row chips, and open the row from the chip. DataViews has no `relation` / `reference` field type and DataForm has no async record picker that accepts a target entity/query and cardinality. Cortext maps relations to the closest DataViews metadata type, carries relation-specific metadata on the field object, renders relation chips from `field.render`, ships a custom picker that pages and searches `/cortext/v1/rows`, and routes chip clicks through its own peek state. The picker also asks REST to put exact title matches on the first page, so "Create row" does not offer a duplicate just because the match would otherwise sit later in the results.

**Where.** `mapField` / `buildRender` in `src/hooks/fieldMapping.js`, `src/components/relations/RelationEditor.js`, `src/components/RowProperties.js`, `src/hooks/useCollectionRowsByIds.js`, `RowsController`'s `include` handling, `RowsFilterQuery::apply_search_order_clauses()`, `src/components/relations/RelationReferences.js`, `src/components/relations/relationUtils.js`, `src/components/DocumentPeekProvider.js`, `src/components/DocumentPeekHost.js`, `src/components/CurrentViewModeContext.js`, relation setup in `src/components/fields/AddFieldPopover.js`, and the `.cortext-relation-*` rules in `src/components/CollectionDataViews.scss` and `src/components/RowDetailView.scss`.

**Solution.** A generic reference field/control in DataViews/DataForm: target entity config, single vs multi cardinality, async search with a selected-record resolver, optional create-new button, token/chip rendering hooks, and a supported action slot for opening or navigating to referenced records. Cortext would still own the backend relation sync and reverse-field semantics, but could drop most of the custom picker, chip, search-order guard, and open-action code.

<a id="td-dataviews-row-reorder"></a>

**DataViews has no row reorder API.**

**What.** Manual order lives on the row posts, but DataViews doesn't give row refs, drag handles, drop targets, or an `onReorder` hook. Cortext decorates the layouts after DataViews renders them: finds rows by internal class selectors, matches them to `rows` by visible index, portals dnd-kit handles into the first table cell or the list row, and uses the grid card itself as the drag activator. It places fixed drop targets over row gaps, clones part of each row or card for the drag preview, and holds CSS transforms while the REST request and refetch finish.

That makes row reorder sensitive to DataViews DOM changes: density classes, bulk-selection cells, fullscreen mode, block embedding, and scroll containers all matter. Grid still uses before/after card targets because a linear row gap doesn't map cleanly to a two-dimensional card layout.

**Where.** `src/components/DataViewRowReorder.js`, `src/components/SubItemRowReorder.js` (tables with sub-items), `src/components/RowDragHandle.js`, the mount in `src/components/CollectionDataViews.js`, and the row-reorder rules in `src/components/DataViewRowReorder.scss`.

**Solution.** Stable row ids/refs, a row-handle render prop, keyboard-aware reorder callbacks, a table/list gap model, and row preview/drop indicator hooks. Cortext would keep the REST/manual-order policy and drop the selectors, MutationObserver, portals, and transform bookkeeping.

<a id="td-dataviews-custom-layouts"></a>

**DataViews has no way to add a layout.**

**What.** DataViews renders only its own layouts: it returns nothing for a `view.type` it doesn't know, its layout menu lists only its own layouts, and it doesn't export the context a layout reads. Cortext's board is its own layout. A board view keeps `type: 'board'` with the board's settings in `layoutByType.board` and its card fields in `fieldsByType.board`. DataViews gets a grid view without pages or groups, so search, filters and view options still work, and Cortext renders the columns in place of `DataViews.Layout`. Because the stock layout menu can't offer Board, collection views use a Cortext layout menu for every layout. The board loads every row of the collection in client mode, since its columns can't page.

**Where.** `src/components/dataViewLayouts.js`, the board branches of `withActiveLayout` and `mergeDataViewsChange` in `src/components/dataViewAdapter.js`, `src/components/board/`, the `layout` and `layoutSwitcher` props of `DataViewsChrome` in `src/components/CollectionDataViewChrome.js`, and the board rendering in `src/components/CollectionDataViews.js` and `src/components/PublicDataView.js`.

**Solution.** A layout registry in DataViews (type, label, icon, component, view options) with the context exported, so a layout can read the view, fields and data like the built-in ones. Cortext would register the board, drop the grid stand-in and its own layout menu, and keep the column and move logic.

<a id="td-dataviews-selection-page-local"></a>

**DataViews selection is page-local.**

**What.** DataViews accepts a controlled `selection`, but layouts only receive the IDs for rows in the current `data` array. Its built-in clicks are page-local too: table rows handle plain and modifier clicks, grid cards handle modifier clicks, and neither layout gives consumers shift-range selection across the rendered page. Cortext needs selected row IDs to survive pagination and needs the selected row objects later for bulk Trash actions and partial-failure cleanup. `CollectionDataViews` keeps the real selection state: selected IDs, a cache of selected row objects seen on previous pages, a shift-click anchor, and a capture-phase click-intent layer that translates DataViews' visible-page selection changes into Cortext's persistent selection.

DataViews also places its own bulk actions toolbar in the table and grid headers. That toolbar counts and acts on the current page only, so with rows selected on another page it shows "1 item selected" while Cortext's footer shows "3 documents selected", and its Archive and Trash buttons would only touch the visible row. Cortext hides it and keeps its footer controls. While anything is selected, DataViews also makes the header select-all checkbox inert and sends focus to its toolbar, so Cortext hides that checkbox and moves lost focus to the footer's select-all checkbox. The same state renders a visually hidden copy of each header label, so header actions mount once per header cell rather than once per marker. DataViews checkboxes also forward each click to a hidden native input next to the visible control; the click-intent layer treats that second click as a click on the control.

**Where.** Selection state, `captureSelectionIntent`, `getSelectionClickTarget`, and `moveLostFocusToFooterCheckbox` in `src/components/CollectionDataViews.js`, the hidden toolbar and header checkbox rules in `src/components/CollectionDataViews.scss`, the per-cell target dedupe in `src/components/fields/ColumnHeaderActions.js`, helper functions in `src/components/dataViewSelection.js`, and coverage in `tests/js/components/dataViewSelection.test.js` plus `tests/e2e/specs/data-view-block.spec.js`.

**Solution.** DataViews treats selection as a persistent ID set, with range selection and consistent modifier behavior across table and grid, and does not filter hidden IDs out of the controlled value before handing it to layouts. Bulk actions also need either all selected items, or an item resolver for selected IDs that are not on the current page. Once the header toolbar can count and act on the full selection, Cortext can drop its footer controls and the hiding rule.

<a id="td-dataviews-loading-skeletons"></a>

**Loading skeletons track DataViews layouts by hand.**

**What.** DataViews has no loading slot for individual layouts. Cortext renders `CollectionRowsSkeleton` beside `<DataViews>` while the first page loads; without it, the collection pane collapses and jumps when rows arrive. The placeholder has table/list row variants and a grid card variant, so switching layouts does not briefly show the wrong shape. The brittle part is sizing: the table/list skeleton copies DataViews row heights for compact, balanced, and comfortable density. The grid skeleton has its own card size and gap, so it can drift from the real grid when DataViews changes its markup or the user changes density.

**Where.** `CollectionRowsSkeleton` in `src/components/Skeleton.js`, the rows-skeleton mount in `src/components/CollectionDataViews.js`, and the `.cortext-collection-skeleton` / `.cortext-data-view__rows-skeleton` rules in `src/components/Skeleton.scss` and `src/components/CollectionDataViews.scss`.

**Solution.** A loading slot per layout, or at least row/card size CSS variables. Cortext could then follow the active layout instead of copying its constants.

<a id="td-dataviews-view-state-shape"></a>

**DataViews view state has one active layout shape.**

**What.** DataViews emits one active `view` shape: one `type`, one `fields` array, and one `layout` object. Cortext needs layout switches to preserve table columns, grid/list display fields, density, card media settings, and query state without one layout overwriting another. The adapter stores Cortext-owned buckets (`layoutByType` and `fieldsByType`) beside the DataViews view, hydrates the active layout before render, and merges DataViews changes back into the canonical view after each change. Block attributes and public DataViews state now carry keys upstream does not know about. When a new layout setting is added, the adapter, normalizer, and public renderer all need to move together.

**Where.** `src/components/dataViewAdapter.js`, `src/components/dataViewViewState.js`, `normalizeView` in `src/components/dataViewColumns.js`, the DataViews mounts in `src/components/CollectionDataViews.js` and `src/components/PublicDataView.js`, and the saved named views in `src/components/collectionViewConfig.js` (block attributes for embedded blocks, `cortext_view_config` meta for full-page collections). The Notion importer writes the same shape from PHP (`Importer::with_view_settings` in `includes/Notion/Importer.php`) and hashes it to tell later whether the view changed in Cortext, so it has to match what the normalizer keeps; a test in `tests/js/components/dataViewColumns.test.js` guards that.

**Solution.** Native per-layout settings on DataViews would let Cortext map to upstream's shape instead of carrying separate buckets. One cleanup does not need to wait for upstream: move the shared `infiniteScrollEnabled` and `startPosition` key list into `dataViewViewState.js`. Cortext strips both keys in the adapter, the saved-view normalizer, and the public renderer because its data loaders use page-based pagination. Those checks protect different boundaries, but they should not carry separate copies of the contract.

<a id="td-dataviews-grid-density"></a>

**Grid column count ignores density and padding.**

**What.** DataViews (v18, when this was written) counts grid columns with a fixed 32px gap and the container's outer width. The CSS uses a 16px, 24px, or 32px gap depending on density, and it places the cards inside a padded content area. Because the calculation and the rendered grid use different measurements, DataViews can choose the wrong column count near a breakpoint. A row may leave space for another card or squeeze its cards below the selected preview size. Cortext keeps and saves the native density setting, so it inherits the mismatch.

**Where.** `useGridColumns` in DataViews' grid preview-size picker calculates the count. Cortext stores the setting in `layoutForGridDataViews` in `src/components/dataViewAdapter.js` and lets DataViews render the corresponding gap.

**Solution.** DataViews should calculate columns from the content width and the rendered gap.

<a id="td-dataviews-grid-card-composition"></a>

**DataViews grid has no card composition hooks.**

**What.** Cortext keeps the native grid for density, grouping, selection, and keyboard behavior, then reshapes each card with CSS. The rules move the media, title, fields, badges, actions, and selection checkbox by relying on DataViews class names, direct children, and sibling order. Row reorder clones the same private structure for its drag preview. A markup change can break the live card and its preview independently.

**Where.** The card layout in `src/components/CollectionDataViews.grid.scss`, `cloneGridCardPreview` in `src/components/DataViewRowReorder.js`, and the grid-preview rules in `src/components/DataViewRowReorder.scss`.

**Solution.** DataViews could expose documented card parts or render slots. Cortext can also switch the grid to DataViews' free-composition mode and render the card DOM locally. That removes the private selectors, but Cortext would then own card selection, grouping, keyboard behavior, and row-drag integration. Moving to a local grid is a layout migration and is too large for this upgrade PR.

<a id="td-dataviews-list-row-hooks"></a>

**DataViews list lacks row-open and compact metadata hooks.**

**What.** DataViews list is close enough to use, but it does not expose the pieces Cortext needs for the list it wants: opening a row from the blank part of the row, keeping focus without a selected-row state, showing metadata as a compact inline run, and placing "+ New" as the last row. Cortext keeps the native layout and fills those gaps locally: empty controlled selection, capture-phase pointer and keyboard handlers for row open, CSS that reshapes DataViews' title/media/field/action DOM, and a footer button styled like a row. The parts to watch are the `.dataviews-view-list [role="row"]` lookup, `.dataviews-view-list__item` as the focus/open target, and the CSS grid/contents overrides that put title, metadata, media, and actions on one row.

**Where.** List open/focus handling in `src/components/CollectionDataViews.js`, list row lookup in `src/components/dataViewItemLookup.js`, list reorder decoration in `src/components/DataViewRowReorder.js`, `DataViewNewRowButton`'s `list-row` presentation, and the list rules in `src/components/CollectionDataViews.list.scss`.

**Solution.** Row activation/focus hooks, a way to disable selected-row state without losing focus, a compact metadata list variant, and an append-row/item slot. If the native list never grows that shape, write a small Cortext list layout instead of piling more CSS on DataViews internals.

<a id="td-dataviews-group-by-buckets"></a>

**DataViews groups rows by exact value only.**

**What.** DataViews groups rows by whatever the field's `getValue` returns (`getDataByGroup`), one group per distinct value, and `view.groupBy` only carries `field`, `direction` and `showLabel`. Cortext gathers dates by day, week, month or year and numbers by range by handing DataViews a field of its own for the grouping (`src/utils/groupBuckets.js`): its value is the bucket's label, its sort the bucket's start, and the saved view keeps `granularity` or `range` on `groupBy`. A property whose type no longer fits its bucket groups by each value through the same field. That field has to stay out of DataViews' sort menu, so DataViews gets a copy that can't sort while Cortext's own filtering sorts with it. When the server pages a grouped view it orders by the field's raw value, which keeps each bucket in one run, so within a bucket rows follow the value rather than the view's sort. Text by first letter, a Status by its groups in a table, relative dates and a second level of grouping still don't exist, and a Notion view grouped one of those ways comes in without its grouping, with a note in the import.

**Where.** `src/utils/groupBuckets.js`, `adaptViewForDataViews` and `mergeViewChange` in `src/components/dataViewAdapter.js`, `ViewTranslator::GROUPINGS` in `includes/Notion/ViewTranslator.php`, and the `view_group` and `view_subgroup` notes in `src/components/notionSkippedSummary.js`.

**Solution.** A group key per field that can differ from its value (for example a `getGroupValue` and group label on the field, or a `granularity` on `view.groupBy` for date and number fields), group order taken from the field's `elements` when it has them, and an optional `subGroupBy`. The bucket field would then go, along with its sort-menu copy, and the server could order by the bucket so the view's sort applies inside each one.

<a id="td-dataviews-board-calendar-layouts"></a>

**DataViews has no calendar or timeline layout.**

**What.** DataViews (v18, when this was written) lays out records as a table, grid, list or activity feed. Cortext uses the first three and draws its own board ([td-dataviews-custom-layouts](#td-dataviews-custom-layouts)). Notion views are often boards, calendars or timelines. An import brings a board in as a board, or as a table grouped by its property when the board groups by something other than a Status, Select or Multi-select. A calendar, timeline, chart, map or form comes in as a plain table, with a note saying so. Cortext's own collections can't show calendars or timelines either.

**Where.** `ViewTranslator::LAYOUTS` in `includes/Notion/ViewTranslator.php` and the `view_layout` note in `src/components/notionSkippedSummary.js`.

**Solution.** Calendar and timeline layouts in DataViews, driven by a date or date-range field. Cortext would add them to its layout switcher and map Notion's calendars and timelines onto them instead of onto tables.

<a id="td-dataviews-action-menu-icons"></a>

**DataViews' menus drop the icons of actions and properties.**

**What.** DataViews (v22, when this was written) lists an item's actions in a `@wordpress/ui` menu with only each action's label: it ignores `action.icon`, and runs primary and other actions together with no separator. Its Add filter menu and View options (the properties list and the Sort by select) show properties by name only, and its Field API has no icon at all: it normalizes fields into a fixed shape that drops anything it doesn't know. Cortext's row actions define icons and its properties have type icons (the ones in their column headers), so without help those two menus would be plain text next to Cortext's menus with icons. A label can't carry an icon (DataViews treats it as a string and trims it for buttons), and the items carry nothing to target them by, so Cortext patches the package.

**Where.** `patches/@wordpress__dataviews@22.2.0.patch` (listed under `patchedDependencies` in `pnpm-workspace.yaml`), in all three of the package's builds (Cortext imports `build-wp`): row actions pass their icon to `Menu.Item`'s `prefix` as a `Menu.PrefixIcon`; normalized fields keep an `icon`, the filters carry it, and Add filter draws it the same way, as do the properties list and the Sort by select in View options (the select's items get it inside their label, since `@wordpress/ui`'s select items have no icon slot). Cortext sets that `icon` on its fields through `dataViewFieldIcon()` in `src/components/fields/fieldTypes.js`, used for `dataViewFields` in `src/components/CollectionDataViews.js`. The icons come out at `Menu.PrefixIcon`'s 16px, smaller than the 24px of Cortext's other menus.

**Solution.** DataViews rendering `action.icon` the same way with a separator between primary and other actions, and an optional `icon` in its Field API that Add filter (and other lists of fields) show. Then the patch goes, Cortext renames the field property if upstream picks another name, and DataViews updates stop needing the patch rebuilt.

<a id="td-dataviews-view-options-slot"></a>

**DataViews' View options take no extra controls.**

**What.** `DataViews.ViewConfig` renders a fixed list: sort, density, items per page and properties. It calls all of it Appearance. Cortext adds a Sub-items switch before them, which isn't about looks, so the pnpm patch lets the component take a `title` for the heading and `children` to render first.

**Where.** `patches/@wordpress__dataviews@22.2.0.patch`, three lines in `build-wp` only (the build Cortext imports), and `viewOptions` in `src/components/CollectionDataViewChrome.js`.

**Solution.** A slot and a title in `DataViews.ViewConfig` upstream. Then these lines leave the patch.

### WordPress components

<a id="td-checkboxcontrol-hide-label"></a>

**`CheckboxControl` ignores `hideLabelFromVision`.**

**What.** `CheckboxControl` always renders its `label` prop as a visible `<label>` next to the input regardless of `hideLabelFromVision` (verified against `node_modules/@wordpress/components/build-module/checkbox-control/index.mjs`). DataViews columns already show the field label in the header, so passing `label={ label }` echoed it next to every checkbox. Cortext passes `aria-label={ label }` instead, which the component forwards to the underlying input. Screen readers still get a label; sighted users no longer see it twice. Risk: the next contributor reaches for `label` (the documented prop) and the duplicate quietly returns.

**Where.** Checkbox cell in `src/components/EditableCell.js`.

**Solution.** Honor `hideLabelFromVision` on `CheckboxControl`. The `tech-debt.md#td-checkboxcontrol-hide-label` comment next to `aria-label` is the signal until then.

<a id="td-textcontrol-row-height"></a>

**Sidebar rename input pinned via WP component internals.**

**What.** The page-row rename uses `<TextControl size="compact">` to produce a 32px input for a 32px row. The wrappers around the input still add vertical space, so opening rename used to make the row jump by a few pixels. Cortext pins `height`, `min-height`, and `max-height` to `$grid-unit-40` and removes `padding-block` from every layer in the `BaseControl > field > InputControl > container` chain. This relies on the internal classes `.components-base-control`, `.components-base-control__field`, `.components-input-control`, `.components-input-control__container`, and `.components-input-control__input`. If WordPress changes that markup, the height pin can stop working without an obvious error.

**Where.** The `&__rename` block in `src/components/Sidebar.scss`. The e2e test `keeps the rename input inside the page row height` in `tests/e2e/specs/sidebar-layout.spec.js` is the tripwire: it asserts the input never overflows the row's bounding rect, so a WP-internals refactor would surface there before reaching production.

**Solution.** Either a "fit-the-row" size for `TextControl` (or a CSS variable hook for input height), or replace the rename `TextControl` with a plain `<input>` styled to match the row. The plain input is the more reliable path: drops the WP-internals coupling, but adds a small amount of styling and accessibility plumbing that comes free today.

<a id="td-wp-menu-popover-limitations"></a>

**`@wordpress/ui` Menu and `@wordpress/components` Popover are missing primitives.**

**What.** The property menu uses `@wordpress/ui`'s `Menu` (Base UI underneath), and its side menus use `Popover` from `@wordpress/components`. Gaps in both push policy into Cortext.

-   `Menu` only sees presses in its own document. Its popup portals to the main document, but the property menu's trigger sits inside Gutenberg's editor iframe (table headers and property labels), so clicks in the canvas never reach it. Cortext listens for `pointerdown` in the trigger's document while the menu is open and closes it unless the press lands on the trigger's header cell (the column drag handle forwards its clicks to the trigger) or in a side menu.
-   `Menu.Item` has no destructive variant. Cortext paints Delete red with a className and one CSS rule, scoped to rows without `data-highlighted` so the highlight keeps its own colors.
-   Submenus only accept menu primitives. `Menu.SubmenuTrigger` opens a `Menu.Popup` that only takes menu items, but Cortext's Format and Calculate submenus have tile previews, labelled value rows, and nested popovers. They stay as sibling popovers with a manual hover bridge, and the menu cancels its `onOpenChange` close when a press lands in `.cortext-format-submenu`, `.cortext-format-submenu__flyout`, or `.cortext-table-calculation-submenu`, or when focus moves into one. The menu also sits in `@wordpress/ui`'s overlay slot, which stacks above every classic `Popover`, so the side menus carry a z-index above the slot's; otherwise a flyout that flips left opens under the menu.
-   `Menu` returns focus to its trigger when it closes, even when an item has just moved focus into something it opened: Rename's input commits on blur, Add filter's panel and the settings popovers close, and the Delete dialog loses the keyboard. The property menu's `finalFocus` only takes focus back from a menu (its own popup or a side menu), and never after Rename or Add filter, whose targets take focus too late for that check.
-   Nested `Popover` outside-clicks do not close the host. `Popover` handles outside clicks one popover at a time. In the option editor, after a color edit the first click outside both popovers only closed the small option menu; the main picker stayed open. Cortext listens for `pointerdown` while the option menu is open and asks the host to close when the click lands outside both popovers.
-   Cascading `Popover` has no fallback placement. `Popover` can shift a submenu along the cross axis but does not try a left-side fallback when a `right-start` cascade runs past the viewport edge. Cortext measures the outer menu and the portaled submenu and switches between `right-start`, `left-start`, and `bottom-start` based on clip detection.

**Where.** `src/components/fields/FieldActionsMenu.js` (trigger-document listener, side-menu cancel, `finalFocus`, hover bridge), `src/components/fields/ColumnHeaderActions.js` and `src/components/fields/ColumnHeaderActions.scss` (destructive item class and rule), `FieldFormatPopover`, `FieldFormatPopover.scss` and `TableCalculationMenu` (sibling submenus and their z-index), `useSubmenuPlacement` in `src/hooks/useSubmenuPlacement.js`, and `EditOptionsPopover` in `src/components/fields/EditOptionsPopover.js` (nested popover dismiss).

**Solution.** Upstream fixes in Gutenberg: `Menu` dismissal that also watches the trigger's document, a destructive menu-item variant, submenus that accept arbitrary content, coordinated dismissal for nested popovers, and configurable placement fallbacks.

<a id="td-wp-meta-query-compares"></a>

**`WP_Meta_Query` is missing compares row filtering needs.**

**What.** `RowsMetaQuery` keeps row filters on WordPress's native meta-query tree instead of building a parallel SQL compiler, but core's compares do not cover every operator Cortext needs. `LIKE` always wraps both sides, so starts-with and ends-with need one-sided patterns. Multi-value fields need "no meta row has this value" for `isNone` / `notContains`, which is not the same as a plain `!=` join. "Is empty" (no row, or an empty one) built from core's `NOT EXISTS` OR `= ''` joins every meta row of each document once per filter, so it is a subquery instead. Title filters also live on `wp_posts.post_title`, outside post meta, so they ride through a sentinel clause.

**Where.** `RowsMetaQuery` in `includes/Rest/RowsMetaQuery.php`, called from `RowsFilterQuery::meta_query_sql()`.

**Solution.** `WP_Meta_Query` grows one-sided `LIKE` compares and value-bearing negative `NOT EXISTS` compares, and its `= ''` branch of an OR stops joining on the post id alone. A structured title-query helper in `WP_Query` would cover the title sentinel separately. `RowsMetaQuery` then shrinks back toward a thin adapter or disappears.

### Block editor and Gutenberg shell

<a id="td-gutenberg-scrollbar-select"></a>

**Block editor selects on scrollbar drag.**

**What.** Gutenberg selects a block on any `mousedown` that bubbles up to the block wrapper. Inside the data-view block, dragging the dataviews scrollbar fires a mousedown on the scrolling element and pulls a bounding box around the whole block. Gutenberg has no primitive for "this region scrolls, don't select on click." Cortext listens for `mousedown` on `.cortext-data-view` in capture phase, sniffs scrollbar-gutter clicks by geometry (target's computed `overflow-x/y` is `auto`/`scroll`, the element actually overflows, and the click landed past `clientWidth` or `clientHeight`), then `stopPropagation` so the event never reaches Gutenberg. Cell, row, and header clicks keep bubbling and select normally.

**Where.** The mousedown effect on `tableWrapperRef` in `src/components/CollectionDataViews.js`.

**Solution.** A Gutenberg API for declaring interactive scroll regions on a block (or a way to opt mousedowns out of selection per descendant). The brittleness is in browser scrollbar pseudo-element behavior; the day someone introduces an overlay-scrollbar shim or a custom scroll library, this needs rethinking.

<a id="td-workspace-notices-prefix-filter"></a>

**Workspace notices filtered by id prefix.**

**What.** Gutenberg's editor store fires off its own "Page updated" snackbar on every successful save. Autosave runs constantly here, so that toast would never stop popping up. The workaround is a custom `SnackbarList` that only shows notices whose id starts with `cortext-`; everything else gets dropped on the floor, including any third-party plugin notice or a future first-party one we'd actually want to surface.

**Where.** `CortextSnackbars` in `src/components/Canvas.js`, paired with the `id: 'cortext-autosave-error'` we set on the autosave error notice in `src/hooks/useAutosave.js`.

**Solution.** A way to suppress the editor's default save notice, or scope notices per surface so we don't have to share a global stream. Until then, anything Cortext wants visible has to opt in with a `cortext-` id.

<a id="td-gutenberg-block-chrome-slot"></a>

**Block editor has no non-serialized before/after block chrome slot.**

**What.** Document identity actions ("Add icon" / "Add cover") are editor chrome, but the ideal visual placement is immediately before the document title inside the block canvas. Persisting an actions block put UI into post content, while portalling controls into the iframe coupled Cortext to BlockList DOM and block hover/selection behavior. The current compromise renders editor-only actions from the canvas shell, outside the persisted `BlockList`, and inserts only the real dynamic blocks (`cortext/document-icon`, `cortext/document-cover`) into content.

**Where.** `DocumentIdentityActions` and `EnsureHeaderBlocks` in `src/components/EditorBody.js`.

**Solution.** A non-serialized block chrome slot/fill, e.g. "before/after this block" keyed by `clientId`, block name, and root list. Fills would participate in editor layout and focus order but stay out of block order, list view, serialization, copy/paste, movers, undo history as content, and frontend rendering. Cortext could then render the identity actions before the root `core/post-title` without storing a fake block or querying iframe DOM.

<a id="td-command-palette-host-glue"></a>

**Command palette embedding needs host glue.**

**What.** Cortext uses `@wordpress/commands` for command registration and palette state, but the stock menu is built for wp-admin. On the Cortext screen the palette needs to be scoped to the app: keep Core's commands out, avoid a second cmd+K menu, return focus to the workspace after a command runs, and put workspace recents in their own section instead of mixing them into suggestions. That leaves some glue in Cortext: a local data registry, a `wp-core-commands` dequeue, a bundled stylesheet import, a canvas ref for focus return, and a local command-menu renderer.

The awkward bit is `CortextCommandMenu`. `@wordpress/commands` has a built-in "Recent" group, but that means recently used commands, not Cortext workspace history, and there is no public way to add a custom group. So Cortext renders the menu itself while still reading from the upstream command store. That is better than patching `node_modules` or poking the DOM after render, but upgrades need a close look at the upstream menu markup, CSS classes, keyboard behavior, and `cmdk` wiring. The user-facing placeholder is still Core's generic "Search commands and settings" string too.

**Where.** `src/components/CommandPalette.js`, `src/components/CortextCommandMenu.js`, the `canvasRef` passed from `src/router.js`, `dequeue_core_command_palette` in `includes/Admin/Screen.php`, the `@wordpress/commands` stylesheet import in `src/index.scss`, and Cortext command-menu overrides in `src/styles/global/_command-palette.scss`.

**Solution.** Make app-owned palettes less ad hoc: a scoped command registry or namespace API, a supported way for full-screen admin apps to opt out of Core's admin palette, a custom input label, an explicit focus-return target or after-close callback, and a group/section API for registered commands or command loaders. With those, Cortext keeps registering commands through `@wordpress/commands`, renders workspace recents through an upstream extension point, and drops the local menu renderer plus most of this shell-specific wiring.

<a id="td-autosave-save-completion"></a>

**Autosave has to infer save completion.**

**What.** `savePost()` gives a promise when Cortext starts the save. If a save is already running, though, Gutenberg only tells us about it through selectors like `isSavingPost()` and `didPostSaveRequestFail()`. There is no promise to await. `flushNow()` has to keep its own small list of waiters and release them when `isSaving` flips back to false.

The same selector shape affects user-visible save side effects. `didPostSaveRequestSucceed()` and `didPostSaveRequestFail()` are level signals, not one-shot events. They can stay true after the save that set them, so mounting autosave on a different row or changing `recentTarget` can otherwise replay an old success into status and Recents. The hook tracks the previous `isSaving` value and only treats success as current when this hook observed the save finish.

Edits made while `savePost()` is in flight can disappear. When the request finishes, WordPress may mark a newer edit as saved even though it was never sent. Cortext captures Core Data's edit reference after `savePost()` has prepared the request. If that reference changes before the request finishes, the hook serializes the current content once and reapplies it with `undoIgnore`. A normal autosave then goes back through the debounce and minimum save interval. An explicit flush keeps saving until one request finishes without a newer client edit, but still respects the minimum interval between requests. REST failures also resolve the `savePost()` promise, so the hook checks `didPostSaveRequestFail()` before reporting success. REST responses do not change the edit reference, so server-side normalization cannot start another save by itself.

**Where.** `savePromiseRef`, `savingWaitersRef`, `prevIsSavingRef`, `performSave`, `flushNow`, and the save-status effect in `src/hooks/useAutosave.js`.

**Solution.** Gutenberg associates each response with the edits sent in that request and leaves later edits dirty. It should also return the active promise from `savePost()` or expose completion state for each request. Cortext could then remove the edit-reference check, content reapply, waiter bookkeeping, and local `isSaving` edge detection.

<a id="td-gutenberg-header-boundary"></a>

**Block editor controls do not understand Cortext's header boundary.**

**What.** Gutenberg block locks keep cover, icon, title, and row properties from moving, but the root list still has no idea that Cortext's body starts after those blocks. Cortext repairs bad order with block-editor store actions and hides protected insertion points, but three bits of Gutenberg behavior still leak through. First, the first body block gets a live "move up" button even though moving it above the title would be wrong; Cortext waits for the toolbar, finds `.block-editor-block-mover-button.is-up-button`, and sets `disabled` / `aria-disabled` itself. Second, Gutenberg only shows the default empty-body appender when the whole root list is empty. A row with title/properties and no body is not empty by that test, so Cortext supplies its own first-block prompt after the header. Third, every document carries the properties block, and on pages and in collections without fields it renders nothing. Gutenberg still selects it as the block before the first body block, for example after removing that block or on Backspace at its start, and a block without an element cannot take focus; the properties block hands the selection to the block before it, the title. If Gutenberg renames mover classes or changes the appender contract, this code needs another pass.

**Where.** `HeaderPrefixToolbarGuard`, `syncHeaderBoundaryMoveUpButtons`, `HeaderAwareRootAppender`, and the header-prefix correction in `src/components/EditorBody.js`, plus the selection hand-off in `src/blocks/document-properties/edit.js`, with coverage in `tests/e2e/specs/editor-header-blocks.spec.js` and `tests/e2e/specs/data-view-block.spec.js`.

**Solution.** A block-list boundary policy for root lists: a minimum insertion index, a minimum move target, empty-body detection that ignores locked chrome, selection that skips header blocks without an element, and mover/appender state from that same boundary. Then Cortext declares "body blocks start after the title/properties prefix" once and drops the toolbar DOM query, the mutation observer, the local button-state restoration, the selection hand-off, and the custom root appender.

<a id="td-row-detail-toolbar-isolation"></a>

**Row detail toolbars rely on local editor-surface isolation.**

**What.** Row peek and modal now keep their toolbars separate from the parent page editor. The fix is local and covered by e2e: each row editor gets its own `SlotFillProvider`, the row surface says it has no block inspector, and the parent page toolbar is hidden while peek/modal owns the screen. The plumbing stays in the debt log because Gutenberg's toolbar path still runs through `BlockControls`, SlotFill, and portaled popovers, and there is no clean public primitive for saying "this nested editor owns its toolbar and inspector." Cortext avoids the unsafe inspector entrypoint instead of building a row-scoped inspector in this pass.

**Where.** `src/components/RowEditor.js` (`SlotFillProvider` and `EditorSurfaceProvider`), `src/components/EditorSurfaceContext.js`, `src/blocks/data-view/edit.js` (`hasBlockInspector` around the DataView toolbar button), `src/components/RowDetailView.js` (body class while side/modal is open), and `src/styles/global/_shell-root.scss` (parent canvas toolbar hiding).

**Solution.** Editor-instance-scoped `BlockControls`, toolbar popovers, and `InspectorControls`. Cortext then drops the local `SlotFillProvider`, the `hasBlockInspector` context, and the parent-toolbar body class. If row peek/modal needs block settings before that exists upstream, build a row-scoped inspector deliberately rather than routing those actions to the parent inspector.

<a id="td-page-transitions-snapshot"></a>

**Page transitions hold a browser snapshot by hand.**

**What.** Page-to-page navigation rebuilds the editor provider inside the same workspace pane. A normal View Transition cross-fade can expose the empty editor frame while Gutenberg, cover media, and the editor iframe catch up. Cortext keeps the old `cortext-canvas` snapshot above the new one until the new editor says it has painted, then fades the old snapshot away. Import and Published also need a plain opacity fade, because Chrome's default `plus-lighter` blend washes two light panes toward white. That leaves Cortext with a `data-cortext-view-transition` mode on `:root`, custom `::view-transition-*` CSS, a long-running hold animation, and promise plumbing around `startViewTransition()` because the browser update callback may run after `withViewTransition()` has already returned.

`Canvas` can receive the target record before `EditorProvider` has switched `core/editor` to that post. Header repairs made during that gap update the outgoing editor and disappear when hydration finishes. `EnsureHeaderBlocks` therefore checks the current editor post ID before inserting, removing or relocking anything; removing a block in that gap edits the outgoing document, which then autosaves without it. Surface focus waits for a full paint for a related reason: selection updates can stay batched past a single animation frame.

**Where.** `withViewTransition` in `src/hooks/viewTransition.js`, the `hold-old-canvas`, `reveal-old-canvas`, and `pane-crossfade` rules in `src/styles/global/_view-transitions.scss`, pane switching in `src/router/EntityRoute.js`, document switching in `src/components/Canvas.js`, opening a peek full screen in `src/components/DocumentPeekProvider.js` (the peek joins the route's transition through `joinNextViewTransition` and holds like the old canvas), editor readiness in `src/components/EditorBody.js`, and the navigation lifecycle coverage in `tests/e2e/specs/navigation-lifecycle.spec.js`.

**Solution.** Cortext needs either a first-class hold/release hook in the View Transitions API or a reliable post-scoped "ready and painted" signal from Gutenberg. Either API would let Cortext remove the mode flag, long CSS hold animation, post-ID guard, and extra focus delay.

<a id="td-collection-owner-block-template"></a>

**Full-page collections need a dynamic block-template hook.**

**What.** A full-page collection needs a locked `cortext/data-view` block whose `collectionId` is the collection post's own ID. WordPress and Gutenberg can give a CPT a static template, but not one that fills attributes from the just-created post and then treats that block as the body. See [td-collection-owner-body-contract](#td-collection-owner-body-contract) for the local workarounds this gap produces.

**Where.** No code on the upstream side; the workarounds live in the internal entry linked above.

**Solution.** A dynamic block-template registration that reads attributes from the current post at insert time. Either an option on `register_post_type` (`template_callback`) or a `block-templates`-style API that supports per-post resolved attributes. With that, the post-insert seed, backfill, and editor fallback go away.

<a id="td-color-palette-per-property"></a>

**Block color support has one palette for text and background.**

**What.** A callout carries either a text color or a light background, and the two need different values: a dark readable hue for text, a see-through tint for the box. Core's color support offers one palette for every color property of a block. Cortext registers 18 entries for `cortext/callout` (nine text colors plus nine `-tint` backgrounds), so the sidebar's text picker also lists the tints (under "Default", next to the theme's colors) and its background picker lists the text colors. The tints can't use a `-background` suffix either, because core builds classes as `has-{slug}-background-color` and a `gray-background` slug would produce the same class as the background for `gray`. The toolbar menu splits the list back into Text and Background by the `-tint` suffix, and looks the current color up in every origin so a theme color picked in the sidebar still shows.

**Where.** `Callout::add_palette()` in `includes/Block/Callout.php` and the `TINT_SUFFIX` split in `src/blocks/callout/edit.js`.

**Solution.** Per-property palettes in theme.json and block supports (for example `settings.color.palette` for text and `settings.color.backgroundPalette` for backgrounds, falling back to the shared one), with the color panel reading the right list for each control. Cortext then registers nine text colors and nine backgrounds with plain slugs, and the toolbar reads each list directly instead of splitting by name.

<a id="td-icon-registry-coverage"></a>

**Library icons can't render on the server.**

**What.** Document icons and callouts store icons from `@wordpress/icons` by name, chosen from the full JS set (341 glyphs in 15.4). PHP has no way to turn those names into SVG, so the public page gets an empty marker that `frontend.js` fills in, which means loading the icon library in the browser for one glyph. WordPress 7.0 added a server-side icon registry (`wp_get_icon()`, used by `core/icon`), but it registers 88 icons under `core/` names, so most saved names have no server-side match. Core also has no emoji in `core/icon` and no icon picker component, which is why the callout ships its own emoji and icon picker instead of embedding `core/icon`.

**Where.** The `wp` branch of `DocumentIconBlock::icon_markup()` in `includes/Editor/DocumentIconBlock.php` (shared by `includes/Block/Callout.php`), the marker hydration in `src/frontend.js`, and `IconPicker` in `src/components/DocumentIdentityControls.js`.

**Solution.** Register the full `@wordpress/icons` set in the server registry (or ship a generated PHP map with it), and add an icon picker component to `@wordpress/components` that `core/icon` and plugins share, ideally with an emoji tab. With the registry complete, Cortext renders glyphs with `wp_get_icon()` and drops the public hydration script for icons.

<a id="td-list-view-drop-preview"></a>

**List View keeps its drop target to itself.**

**What.** Dragging a block in List View shows where it lands only in the tree. The target lives in local state inside `useListViewDropZone`, so the canvas can't show the block there or scroll to the spot. Cortext reads the preview row List View paints for the drop (`.block-editor-list-view-drop-indicator--preview`), works out the parent and position from its `aria-level` and the rows around it, checks them against the block editor store, and tells the store with `showInsertionPoint`; the canvas shows the copy of the dragged blocks at the store's insertion point, as it does for a drag in the canvas itself. The check only trusts a spot when the row right above the preview is the block before it (or inside it) or the parent itself, which rules out the rows List View leaves out of its rendered window; a collapsed parent takes the block at the end, as List View does. This depends on List View's markup and on copying that one rule: if either changes, the copy stops showing or drifts, and the e2e test fails.

**Where.** `readTreeDropTarget()`, `placeTreeDrop()` and `useCanvasDropPreview()` in `src/hooks/useCanvasDropPreview.js`, used by `CortextListViewSidebar` in `src/components/CortextListViewSidebar.js`.

**Solution.** Have `useListViewDropZone` call `showInsertionPoint` (and `hideInsertionPoint` when the drag ends) with the real target. Then `useCanvasDropPreview.js` only has to scroll the canvas: delete `readTreeDropTarget()` and `placeTreeDrop()`. The copy (`src/hooks/useBlockDropCopy.js`) already follows the store and needs no change.

<a id="td-canvas-drop-copy"></a>

**The canvas only marks a drop with a line.**

**What.** The editor has no way to show the dragged blocks where they will land, so Cortext draws a copy of them in the canvas and works around the editor's own look of a drag. That relies on its internals: the empty stand-in with the block's id that the editor adds while a block is dragged by itself, the `is-dragging` styles, the class names of the insertion line and the drop zone, and the `hide-during-dragging` animation, which moves the block toolbar out of the way. Cortext also sends the canvas a `dragend` when a drag that started outside it is cancelled: in WordPress 7.2 the canvas never hears of it and brings its line back. If any of these changes, a drag can flicker, show two marks or leave a line behind, and the e2e test fails.

**Where.** `src/hooks/canvasDropGhost.js`, `src/hooks/useBlockDropCopy.js` and the `data-cortext-drop-copy` and `hide-during-dragging` rules in `src/styles/global/_shell-root.scss`.

**Solution.** Have the block editor show the dragged blocks at its insertion point, then delete all of it. Newer versions of `@wordpress/compose` listen for `dragend` outside the canvas too, so that part can go once the minimum WordPress version has them.

### Other libraries

<a id="td-dnd-kit-inert"></a>

**dnd-kit does not observe `inert`.**

**What.** Collapsed branches of the page tree stay mounted so the expand/collapse animation can run. The wrapper gets `inert` so focus, screen readers, and click events skip the subtree, but dnd-kit doesn't pay attention to that. It walks its registered droppables in JavaScript, asks each one for its bounding rect, and treats them as live drop targets whether anything visible is there or not. Without intervention, a drag can land on a row you cannot see. The workaround is to thread an `isHidden` prop down through `PageRow` and pass `disabled: isHidden` to every `useDroppable`. Anything else that wants this animation pattern has to do the same drilling.

**Where.** The `isHidden` prop chain through `src/components/sidebar/DocumentRow.js`, plus the wrapper's `inert` attribute in the same file.

**Solution.** dnd-kit honors `inert` (or computed `pointer-events: none`) on an ancestor, letting consumers drop the prop-drilling. Any tree-shaped surface that uses a CSS-clipped collapse animation has to thread `disabled` through its rows itself until then.

<a id="td-wordbless-wordpress-7-tag"></a>

**WorDBless has not tagged its WordPress 7 support yet.**

**What.** The PHP test suite follows WorDBless's `trunk` branch because the latest tagged release only accepts WordPress 6.6, while trunk accepts WordPress 7. `composer.lock` pins the commit used by CI, so installs are repeatable. A dependency update can still move the branch before a release is cut.

**Where.** The `automattic/wordbless` requirement in `composer.json` and its pinned source reference in `composer.lock`.

**Solution.** Move back to a tagged constraint as soon as WorDBless publishes a release that accepts WordPress 7. The lockfile already protects normal installs; adding another manual commit pin to `composer.json` would only create a second value to maintain.

---

## Internal debt

### Rows and storage

<a id="td-rows-not-in-core-data"></a>

**Collection views read rows outside `core-data`.**

**What.** Collection views (table, grid, list, and board layouts) read their rows from `/cortext/v1/rows`, not from `core-data`. That endpoint is the cheaper read: 25 rows take about 7 ms, while the same 25 `/wp/v2` records take about 35 to 43 ms, even with REST `meta` limited to each document's own fields. Most of that difference is `content.rendered`, which a collection view never shows, and the per-row enrichment in `RowsController::filter_rest_prepare_row`, which the rows endpoint does once per page. Moving the view onto `core-data` would not make its rows collaborative either: records primed from a `getEntityRecords` list do not join real-time sync, and a row opened after being primed that way does not join it at all.

The document someone has open reads through `core-data`, loaded on its own with `getEntityRecord`, which is the load that joins sync. Field saves and row creation go through `saveEntityRecord`; duplicate, trash, and restore put the server's canonical record into `core-data` too.

`useCollectionRows` owns the fetch state, its `requestId` race guard, the manual `refresh()` counter, and the server/client query planner. After a cell save, the view replaces that row with the save response (the REST record, with `meta` merged with `cortext_hydrated_meta`), so the new value shows as soon as the save returns. It then reads the page again in the background, about 400 ms after the last save and never while a cell save is in flight, so footer calculations, order, filters, formulas, and other rows catch up. A read that started before a save returned keeps the saved row.

What is left of the manual synchronization:

-   `refresh()` handles, called after row creation, duplicate, trash, archive, select option changes, and the batched refresh after cell saves.
-   The row, trash, and archive invalidation events in `src/hooks/rowInvalidation.js`, `src/hooks/documentTrashInvalidation.js`, and `src/hooks/documentArchiveInvalidation.js`. They only reach views in the same tab. Another session's edits, including rollups fed by rows in other collections, show up after a reload. A per-collection "collection changed" signal from the server, checked cheaply by the client, would cover those and replace the events.
-   `RowMutationContext`, which carries the save callback and refresh handle to cells (also driven by [td-dataviews-inline-editing](#td-dataviews-inline-editing)).
-   The optimistic `lastPage = ceil((totalItems+1)/perPage)` calculation in `onCreated`, which can use stale pagination totals.
-   `RowProperties` keeps optimistic values because the row it receives can be stale after `core-data` saves a change.

`saveEntityRecord` also invalidates every resolved `getEntityRecords` query for `crtxt_document`, including the ones that hold no rows. Each field save and row creation refetches the document lists mounted at the time: the workspace page list, the collections list, and the home fallback. That adds three requests per save, but the cell no longer waits for them. Editor saves cost the same, because `savePost` goes through `saveEntityRecord` too. Duplicate, trash, and restore avoid it: they receive the record without invalidation and then invalidate only the lists in `src/documents/invalidation.js`.

The row editor mounts inside a subregistry, which makes it look like row saves are split across two stores. They are not. `withRegistryProvider` in `@wordpress/editor` builds that subregistry with only `core/block-editor` and `core/editor` and passes the root registry as its fallback, so `core` resolves to the root. Property saves, editor autosave, and inline grid saves all reach the same entity store and share its per-record lock, so they serialize against each other. This is worth stating because the subregistry suggests the opposite. Real-time collaboration changes what a partial save sends: when a sync document exists for the row, the post-type pre-persist hook adds it to `meta`, so every partial cell save carries it too.

**Where.** Writes are in `src/components/rowDocumentMutations.js`, `src/components/rowDocumentCreation.js`, and `src/documents/mutations.js`. The row patch and background refresh are `patchRow` in `src/hooks/useCollectionRows.js` and `saveRowField` in `src/components/CollectionDataViews.js`. Custom reads and manual cache synchronization remain in `src/hooks/useCollectionRows.js`, `src/hooks/useCollectionRowsByIds.js`, `src/hooks/rowInvalidation.js`, `src/hooks/documentTrashInvalidation.js`, `src/hooks/useTrashedDocuments.js`, `src/components/CollectionDataViews.js`, `src/components/RowProperties.js`, `src/components/relations/RelationEditor.js`, `src/components/lifecycle/LifecycleView.js`, and `src/router/EntityRoute.js`.

**Solution.** Keep collection views on `/cortext/v1/rows` and keep the open document on `core-data`. Add a per-collection "collection changed" signal (a last-changed stamp on the server that views check cheaply), and refresh a view's page when it moves. That removes the invalidation events and most `refresh()` calls, and it brings other sessions' edits and cross-collection rollups into open views without a reload. A row that is open renders from its `core-data` record, so local and remote edits to it show up right away.

The list refetch after each save needs a `core-data` change upstream (WordPress/gutenberg#81321), not a change here. Revisit `/wp/v2` reads for views only if records can skip `content.rendered` without becoming incomplete in `core-data`, the per-row enrichment is batched across a page, and list-loaded records can join sync.

Cross-document views such as Trash can stay behind `/cortext/v1/documents/*` endpoints.

<a id="td-field-meta-global-delete"></a>

**Field-meta cleanup uses a global delete.**

**What.** `Field::cleanup_after_delete` calls `delete_post_meta_by_key( "field-<id>" )`, which wipes that key from every post, not just Cortext documents. A collision is unlikely because `<id>` is the globally unique ID of a `crtxt_field`, but the code does not enforce the boundary. A scoped `DELETE` joining `wp_posts` and requiring `p.post_type = 'crtxt_document'` would make that boundary explicit. WorDBless cannot execute the JOIN, so this needs a real database test rather than a mock that only appears to cover it.

**Where.** `Field::cleanup_after_delete` in `includes/PostType/Field.php`.

**Solution.** Stand up an integration environment with a real `wpdb` (`wp-env` + WP_PHPUnit), move the cleanup to a scoped JOIN, and keep WorDBless for the parts that don't need a real database.

### Row query capabilities

<a id="td-row-sort-split"></a>

**Sorting support is split between REST and client mode.**

**What.** Server sort supports title, the built-in dates and people, scalar collection fields (text-like fields, number, date/datetime, select in option order, checkbox), Person properties by display name, and Relations by their first chip's title. A grouped view also sends its grouped field, which REST orders by before the sort. With no explicit sort, REST uses oldest-first ordering so new rows land at the bottom of the table.

The client reads each field's `sortable` capability from REST (`cortext_capabilities` on field records, `fields[].sortable` in the rows response) instead of keeping its own type list. The split that's left is client mode: multiselect values and scalar Rollups can sort in DataViews but not on the server, so sorting by them fetches every page and sorts locally. Files and list-style Rollups can't sort anywhere; their column menu has no Sort actions, and saved views drop sorts on them.

**Where.** The query planner in `src/hooks/useCollectionRows.js`, saved-view reconciliation in `src/components/CollectionDataViews.js`, `FieldTypeRegistry`, and `RowsFilterQuery::validate_sort()`.

**Solution.** Give multiselect values and Rollups a server order (see [td-display-value-sort](#td-display-value-sort)), then remove the fetch-all fallback, keeping client-only sorting only for view state the rows endpoint can't express.

<a id="td-row-filter-split"></a>

**Filtering support is split between REST and client mode.**

**What.** Server-side filtering supports the documented operator set, title filters, split-term search, and nested `AND` / `OR` groups through `RowsFilterQuery` and `RowsMetaQuery`. When the server cannot handle a filter, the hook falls back to client mode, fetches all pages, applies grouped filters in a small Cortext wrapper, and lets DataViews handle the remaining flat search/sort/pagination work.

The cost is another split support matrix. The client checks field type, operator, grouping, and value shape before choosing server mode. PHP validates the same contract from the collection schema. Display-value fields are still client-only, and grouped filters only go server-side when every descendant is supported. The root cause is the missing capability contract tracked in [td-dataviews-query-capability-contract](#td-dataviews-query-capability-contract); this entry covers the internal consolidation work that follows once that lands.

**Where.** `serverFilterNode` / `buildQueryPlan` in `src/hooks/useCollectionRows.js`, `filterSortAndPaginateWithGroups` in `src/components/groupedFilters.js`, `RowsFilterQuery`, `RowsMetaQuery`, and `prefillFromFilters` in `src/components/CollectionDataViews.js`.

**Solution.** Make the server-owned capability map the only local source of truth, then shrink it if DataViews or WordPress grows a first-class query-capability contract for custom fields. Display-value fields need dedicated query semantics instead of pretending stored meta is the UI value.

<a id="td-display-value-sort"></a>

**Rollups, Files and Person guests still have no server sort by display value.**

**What.** For these properties the stored value is an internal handle or isn't stored at all, while the useful sort is the displayed value. Relations, Person properties and the built-in people already sort by display value through correlated subqueries that read the live title or display name (see the 2026-12-08 entry in `docs/decisions.md`). Files would sort by filename through the same kind of subquery on attachments. Rollups can't: their value is computed from the related rows and never stored, so ordering by it needs either materialized values or computing them in SQL per request. Scalar Rollups sort in client mode today, and list-style Rollups and Files can't sort.

Person guests (people without an account, in `person-guests-<id>`) don't count for the Person sort either: their names sit in a JSON list the query can't read portably, so a row with only guests sorts with the empty ones. Sorting them needs their names in a column SQL can order by, such as one meta row per guest name or a row in the value index.

**Where.** `RowsFilterQuery::field_order_sql()`; the Rollup and Files cases in `mapField` (`src/hooks/fieldMapping.js`).

**Solution.** Add a Files subquery on the Relation pattern. Decide Rollups in their own issue, with benchmark data choosing between materialization and per-request computation.

### Public document rendering

<a id="td-document-header-in-content"></a>

**The document header lives in `post_content`.**

**What.** The title, properties, icon, and cover are stored as locked blocks in `post_content`, but their data lives elsewhere: `post_title`, the collection's fields, the `cortext_document_icon` meta, and `_thumbnail_id`. Every writer has to place the blocks that match that data. `DocumentIdentity::prepend_header_blocks` adds the title and properties on insert, the seeder builds the icon and cover with `DocumentIdentity::with_identity_blocks`, and the editor adds whatever is missing when it opens an editable document. A document whose icon or cover meta is set some other way, for example over REST, shows neither in a read-only view or on the public page until someone opens it in the editor and it saves.

**Where.** `includes/PostType/DocumentIdentity.php`, the header repair in `src/components/EditorBody.js`, and each writer that sets the icon or cover meta.

**Solution.** Render the header from the document's data instead of from stored blocks: canvas chrome above `BlockCanvas` in the editor, and the template on the public page. Then strip the header blocks from stored content. Until then, any new writer of the icon or cover meta has to write the matching block too.

<a id="td-published-styles-second-copy"></a>

**Published pages style some pieces a second time.**

**What.** A published page loads `frontend.css`, not the editor's bundles, so whatever the editor styles in a file the front end doesn't import gets written again in `src/frontend.scss`. Callouts, bookmarks, to-do lists, chips, the document icon block and person and link mentions share one partial with the editor. Document mentions, the cover, the icon's own sizes and the links in a view's cells are still two copies. Document properties go further: the page renders them in PHP with its own markup and classes, while the editor draws them with the row detail's React components, so the published rules restate the editor's sizes, fonts and spacing by hand. The published table's header height is set the same way, since the editor's header is a different button. Nothing ties the copies together, so a change to one side drifts until someone compares the two.

**Where.** `src/frontend.scss` (the mention, document identity, cell and document properties sections), against `src/components/mention/mention.scss`, `src/blocks/document-cover/edit.scss`, `src/components/DocumentIcon.scss`, `src/components/CollectionDataViews.scss` and `src/components/RowDetailView.scss`; the properties markup in `includes/Editor/DocumentPropertiesBlock.php`.

**Solution.** Move each remaining piece to a partial keyed on the classes both sides render, as `src/blocks/document-icon/_style.scss` does, and give published properties the row detail's classes so one set of rules draws both. A check that renders a document in the canvas and on its page and compares computed styles would catch the next drift.

### Editor and workspace UX

<a id="td-block-canvas-style-runtime-bridge"></a>

**DataViews' bundled Emotion styles miss the BlockCanvas iframe.**

**What.** Since WordPress 7.1, core's `StyleProvider` registers the BlockCanvas iframe with the shared style-runtime. Core styles now reach the canvas without Cortext's old registration bridge. One problem remains: the `@wordpress/dataviews/wp` build includes copies of parts of `@wordpress/components` and `@wordpress/ui`. They run on the `@emotion/react` instance bundled with Cortext, so their styles land in the parent page unless Cortext gives them a cache pointed at the iframe.

`BlockCanvasStyleProvider` creates that cache with DataViews' Emotion instance and waits to mount the canvas children until the cache is ready. This avoids an unstyled first render without copying private component CSS into Cortext.

**Where.** `BlockCanvasStyleProvider` and the `BlockCanvas` mount in `src/components/EditorBody.js`, plus the direct `@emotion/react` and `@emotion/cache` dependencies in `package.json`.

**Solution.** The cache has to stay while `@wordpress/dataviews/wp` ships its own component copies because one Emotion module cannot provide context to another. Cortext can remove `CacheProvider` and the two Emotion dependencies when DataViews stops bundling those copies or exports a document provider built on the same Emotion instance.

<a id="td-canvas-interface-skeleton-clone"></a>

**Canvas carries a local copy of `InterfaceSkeleton`.**

**What.** An earlier build resolved `InterfaceSkeleton` through a WordPress runtime that did not expose the component, so Cortext copied the part of the shell it uses. The copy now owns the secondary-sidebar animation, media-query listeners, a `ResizeObserver`, and the upstream `interface-interface-skeleton__*` class contract. Cortext still loads the upstream stylesheet, so a markup, breakpoint, or animation change can leave the local shell behind.

**Where.** `CanvasInterfaceSkeleton`, `AnimatedSecondarySidebar`, and `useMediaQuery` in `src/components/Canvas.js`; the upstream stylesheet and class overrides in `src/components/Canvas.scss`; and `tests/js/components/Canvas.test.js`.

**Solution.** The current build bundles `@wordpress/interface`, and the installed package exports `InterfaceSkeleton`, so this can be removed now. Restore the package component and keep the small Cortext layout overrides. If Cortext later chooses to own a different shell, give it Cortext classes and styles instead of copying the upstream DOM contract.

<a id="td-data-view-block-height"></a>

**Embedded data-view block has no width/height controls.**

**What.** The `cortext/data-view` block exposes `align` (default / wide / full) for width but nothing for height. The block sizes to its content: short tables fit their rows, long tables grow with the page, and empty blocks fall back to DataViews' no-results state. That default is easy to understand, but authors still can't say "show 10 rows and scroll the rest." A long table stretches the document.

**Where.** `src/blocks/data-view/block.json` (no `height` attribute today). The block-mode size rule lives in `src/components/CollectionDataViews.scss` next to the `.wp-block-cortext-data-view .cortext-data-view > .dataviews-wrapper` override.

**Solution.** Add a `height` (or "rows visible") attribute to the block with an inspector control, and clamp the shell to that value when set. A density-aware default would help, but the per-block control is the part that matters.

<a id="td-table-calculations-schema"></a>

**Table calculations live on the DataViews view shape.**

**What.** Calculation state stays in Cortext but is attached to the DataViews view object: `view.calculations` rides along inside each named view's saved `view`, because that object is what block attributes and the `cortext_view_config` meta persist. `normalizeView` prunes stale calculation entries when fields disappear or their type changes. That keeps the saved shape honest, but it is Cortext state attached to a DataViews object that upstream knows nothing about. The upstream side of the workaround (table footer slot) is tracked in [td-dataviews-layout-slots](#td-dataviews-layout-slots); this entry covers the internal storage concern that exists independently.

**Where.** `src/components/tableCalculations.js`, calculation persistence in `src/components/dataViewColumns.js`, and the named views in `src/components/collectionViewConfig.js` and `includes/Collections/ViewConfig.php`.

**Solution.** Each named view is already a Cortext entry (`slug`, `title`, `view`). Move `calculations` from `view` onto that entry so the DataViews view keeps upstream's shape. Until then, keep the calculation key in `view` clearly documented as Cortext-owned so DataViews upgrades don't strip it.

<a id="td-collection-views-last-write"></a>

**A collection's views save as one whole config.**

**What.** Every change to a full-page collection's views (sorting, filtering, adding or deleting a view) sends the whole named-view config, and the last request wins. Two sessions open on the same collection overwrite each other: a session loaded before another one added a view drops that view on its next change, without an error. Embedded blocks behave the same way through post content, but there the change only lands when the document saves. The same goes for a second data-view block on a collection's own page that points at that collection: it shares the collection's saved views, so the two overwrite each other.

**Where.** `src/hooks/useCollectionViews.js` sends the config; `PUT /cortext/v1/collections/{id}/views` in `includes/Rest/CollectionsController.php` stores it through `includes/Collections/ViewConfig.php`.

**Solution.** Send a version or hash of the config the change started from and answer 409 when the stored one moved on, then reload and reapply. Per-view writes (one view at a time) would also narrow the window. Real-time collaboration on collections would replace both.

<a id="td-row-properties-dnd"></a>

**Row properties editing has its own dnd layer.**

**What.** Row properties edit their layout inline. The UI has drag handles beside labels, a `Hidden properties` divider, an empty drop target for hiding properties, and a drag overlay sized to the row so relation chips wrap the same way while dragging. This cannot reuse the DataViews row reorder adapter ([td-dataviews-row-reorder](#td-dataviews-row-reorder)): it writes `detail_layout`, not table row order.

Keep this local for now, but treat it as custom drag-and-drop code. It measures the dragged row, stops stale dnd-kit state from showing on the source row, blurs the handle after drop, and special-cases the empty hidden section. Before changing row-property spacing, chip wrapping, or dnd-kit overlays, check this path instead of assuming the table behavior applies.

**Where.** `src/components/RowProperties.js` owns the `DndContext`, `DragOverlay`, hidden-property target, and layout reorder callbacks. `src/components/RowDetailView.scss` handles the drag handle, source-row hiding, overlay sizing, and hidden-drop-zone visuals. `src/blocks/document-properties/edit.js` maps the drag events into `detail_layout` saves.

**Solution.** If another surface needs the same visible/hidden property list, extract a small shared primitive. Otherwise keep the code here until Gutenberg or DataViews exposes a field-list reorder primitive with hidden items and drop zones. Then RowProperties can shrink to the `detail_layout` save policy.

<a id="td-favorites-row-shape"></a>

**Favorite rows have their own sidebar-row shape.**

**What.** Favorites look like sidebar rows, but they are not normal page-tree rows. They are shortcuts, they should never show the active selection state, and they are sortable only inside the Favorites section. Sharing the whole row as both a navigation button and a dnd-kit sortable handle made clicks repaint the hover state and feel like a flash. The current row splits those jobs: the icon is the drag handle, the title is a plain navigation button, and the star is the remove action. It works, but Favorites carry a small custom row shape alongside the tree's `DocumentRow`.

**Where.** `src/components/SidebarFavorites.js`, plus the `.cortext-sidebar__favorite-*` rules in `src/components/Sidebar.scss` and `src/styles/global/_shell-root.scss`.

**Solution.** Extract a shared sidebar-row primitive with explicit slots for title navigation, drag handle, menu/actions, selected state, and shortcut-only rows. Then `DocumentRow` and `SidebarFavorites` can share the same interaction contract without reusing the wrong DOM shape for Favorites.

<a id="td-recents-call-site-wired"></a>

**Recents tracking is wired at each call site.**

**What.** There is no workspace activity layer. Each surface that counts as a visit or edit calls `touchRecent` itself: route resolution, page autosave, sidebar rename, row field save, row creation, and relation-created rows. That makes the behavior easy to understand, but future write paths can forget to update recents unless the reviewer knows to look for it.

**Where.** `src/router/EntityRoute.js`, `src/hooks/useAutosave.js`, `src/documents/actions.js`, `src/documents/hooks.js`, `src/components/CollectionDataViews.js`, and `src/components/relations/RelationEditor.js`.

**Solution.** If more activity surfaces appear, move this behind a small workspace activity helper or event. Route visits can stay in the router, but writes should eventually report through the same mutation path instead of each component remembering to call `touchRecent`. If row mutations get a single shared path ([td-rows-not-in-core-data](#td-rows-not-in-core-data)), that would be a natural time to centralize row touches too.

<a id="td-document-layer-thin"></a>

**Cortext document layer is still thin.**

**What.** Pages, full-page collections, and rows all opt into `cortext-document`. The shared reader (`Cortext\Documents`, `GET /cortext/v1/documents`, `useDocuments`) now gives trash, document lists, and recents the same shape instead of making each screen rebuild its own version. The layer is still thin: pages use the page tree and `core-data`; full-page collections mount in Canvas, but keep `collection/` URLs and collection-shaped recents; rows still use `useCollectionRows`. Restore/delete still fan out through page-tree refresh, row invalidation, collection context refresh, and Trash refresh. Favorites and recents use the document service for row paths, but routing, URL targets, and activity tracking still ask "page, collection, or row?" where they should only need "document." Relation chips open row documents, but still depend on local row URL helpers (`rowRoute` / `rowHref`) and `slug` in relation responses.

**Where.** `includes/Documents.php`, `includes/PostType/Document.php`, `includes/Rest/DocumentsController.php`, `includes/Rest/RecentsController.php`, relation slug hydration and row `kind` output in `includes/Rest/RowsController.php`, `src/components/Canvas.js`, `src/documents/favorites.js`, `useFavoriteToggle` in `src/documents/hooks.js`, `src/hooks/useDocuments.js`, `src/hooks/useTrashedDocuments.js`, `src/components/lifecycle/LifecycleView.js`, `src/router/useResolveEntity.js`, `src/router/EntityRoute.js`, `src/router/entityRouteReducer.js`, `rowRoute` / `rowHref` in `src/components/relations/relationUtils.js`, `src/hooks/documentTrashInvalidation.js`, and `src/hooks/rowInvalidation.js`.

**Solution.** Keep `Cortext\Documents` as the cross-type reader, then move shared document behavior behind it one piece at a time: URL targets, invalidation, activity/recents, and trash refresh. Individual records can still use `core-data` or row endpoints where WordPress models them well. Cross-type views can stay under `/cortext/v1/documents`; shared document features should not rebuild the same page/row branching every time.

<a id="td-frontend-bundle-split"></a>

**DataView block shares a frontend bundle with page chrome.**

**What.** The `cortext-frontend` script and style handle serves double duty: it hydrates the DataView block (React, DataViews, field renderers) and provides general page chrome (body font, content column, title styles). Both `Assets.php` and the render callback in `DataView.php` enqueue the same handle, creating a registration race where the first caller's dependency list wins and the second is silently ignored. The DataView block should provision its own script and style (e.g. `cortext-data-view-view`) via `viewScript`/`viewStyle` in `block.json` or its own dedicated handles in the render callback, so its dependencies (`wp-components`, `wp-api-fetch`, etc.) are self-contained. `cortext-frontend`, if it makes sense to exist, should only cover general concerns: page chrome, light/dark mode toggle, etc.

**Where.** `includes/Block/DataView.php` (render callback enqueue), `includes/Frontend/Assets.php` (page-level enqueue), `src/frontend.js` (single entry point for both concerns).

**Solution.** Split `src/frontend.js` into two entry points: one for page chrome (`cortext-frontend`) and one for the DataView block (`cortext-data-view-view`). The block entry handles hydration and declares its own dependencies. The page entry stays minimal. Update `webpack.config.js` with the new entry point, and update `DataView.php` to enqueue the block-specific handle.

<a id="td-bulk-row-trash-fanout"></a>

**Bulk row trash fans out through per-row REST calls.**

**What.** Bulk row trash still calls the same document REST delete endpoint as the single-row action. The client sends one `DELETE /wp/v2/crtxt_documents/<id>` request per selected row, capped at four concurrent requests by `allSettledWithConcurrency`. That cap keeps a large selection from flooding the server, and the `Promise.allSettled`-style result list keeps partial failures easy to handle. It is acceptable for the current DataView scale, but not a real bulk operation: moving 100 rows to Trash still means 100 REST writes, just in a small queue. There is no atomic all-or-nothing behavior, no server-side progress state, and no way to resume if the browser goes away mid-run.

**Where.** `requestDeleteRows` in `src/components/CollectionDataViews.js`, the queue helper in `src/components/allSettledWithConcurrency.js`, and coverage in `tests/js/components/allSettledWithConcurrency.test.js`.

**Solution.** If collections start moving large row sets to Trash, add a collection-row bulk trash endpoint or an async job endpoint with progress polling. That endpoint should own permission checks, trash order, partial-failure reporting, and cleanup. Then the DataView action can send selected IDs once instead of managing a client-side queue.

<a id="td-sidebar-tree-local-cache"></a>

**The sidebar tree keeps its own record cache outside `core-data`.**

**What.** The lazy sidebar tree loads each branch page with `apiFetch` and keeps the records in local state. Edits saved through `core-data` (title, icon, status, slug) never reach those snapshots, so the tree patches them by hand. The selected record gets an overlay of its `core-data` fields, and when the selection moves, the outgoing record's last fields are written into the snapshots. That covers the common case, but it is a copy of what `core-data` would do for free, and it has gaps:

-   The values written on selection change are whatever `core-data` held at that moment, saved or not. If the save then fails, the row shows a value the server never stored.
-   A branch refetch that started before a save can resolve after the selection moves and put the pre-save copy back.
-   Membership changes still need the `cortext:sidebar-tree-changed` event, because the local cache has no other invalidation path.

**Where.** `useSidebarTree` in `src/components/sidebar/useSidebarTree.js` (`loadBranch`, `refreshBranch`, `overlaySidebarTreeRecord`, and the selection-change write), `notifySidebarTreeChanged` in `src/hooks/sidebarTreeInvalidation.js`, and its callers in `src/documents/actions.js`, `src/router/EntityRoute.js`, `src/components/DocumentInspectorSidebar.js`, and `src/components/ImportPane.js`.

**Solution.** Load each branch page through `getEntityRecords`, with the totals from `getEntityRecordsTotalItems` and `getEntityRecordsTotalPages`, and await branches with `resolveSelect` when revealing the selected record. Saves then update every loaded row on their own, the selection-change write goes away, and the overlay only has to cover unsaved edits on the selected record. Leave `context` out of the branch query: `core-data` stores list items by the query's `context`, and saves land in `default`, so a query with an explicit `context: 'edit'` never sees them. The entity's `baseURLParams` still sends `context=edit` on the request. Pagination order and the cross-page dedupe in `mergeRecords` need to survive the move. Membership changes can keep the event at first and move to `invalidateResolution` afterwards.

<a id="td-collection-owner-body-contract"></a>

**Collection canvases use a self-referencing owner block.**

**What.** A full-page collection needs a locked `cortext/data-view` block whose `collectionId` is the collection post's own ID. WordPress and Gutenberg can give a CPT a static template, but not one that fills attributes from the just-created post and then treats that block as the body. Cortext works around that in a few places: PHP seeds the serialized block when a document becomes a collection, the editor adds the block if content is still empty, CSS hides body appenders and owner-block chrome, a SlotFill moves the data-view panels into the Collection tab, and the block hides "Change collection" so the owner cannot point away from itself. See [td-collection-owner-block-template](#td-collection-owner-block-template) for the upstream alternative.

**Where.** `Document::build_data_view_block_markup()` and `Document::seed_data_view_block()` in `includes/PostType/Document.php` (seeded when a document becomes a collection, via `includes/Taxonomy/TraitTaxonomy.php`), `src/components/CanvasOwnerInspector.js`, owner-block handling in `src/components/EditorBody.js`, `src/blocks/data-view/edit.js`, `src/components/DocumentInspectorSidebar.js`, and the owner rules in `src/styles/global/_shell-root.scss`.

**Solution.** Build a single internal body-owner contract: a Cortext primitive that takes a post and a block name, locks the body to that block, owns inserter/chrome/inspector policy, and keeps public serialization predictable. Then the post-insert seed, backfill, editor fallback, SlotFill routing, and owner CSS shrink or disappear, independently of whether upstream ever lands a dynamic block-template hook.

<a id="td-menu-systems-and-action-descriptors"></a>

**Menus come from two components, and each action is defined once per menu.**

**What.** Cortext's menus are drawn by two WordPress components: the classic `DropdownMenu` and `MenuItem` (the sidebar, view tabs, new-row menus) and `@wordpress/ui`'s `Menu` (DataViews' row actions and filters, and every column's menu). Each has its own sizes, icon placement and highlight, which CSS evens out by role and class names that aren't a public API. The same document actions (favorite, lock, duplicate, archive, trash) are also written three times, in the sidebar, the row actions and the inspector, each with its own label and icon. Their icons don't match (the sidebar's archive is a box, the row's a folder). The next change to a menu should start here.

**Where.** The shared menu rules in `src/styles/global/_wp-components.scss`; the actions in `src/components/sidebar/DocumentRow.js`, `src/components/CollectionDataViews.js` and `src/components/DocumentInspectorSidebar.js`.

**Solution.** One descriptor per document action (label, icon, when it applies, what it does) that the three surfaces read. Moving the classic menus to `@wordpress/ui`'s `Menu` too would leave one component to style, but WordPress still tells plugins to keep `DropdownMenu` while that package is experimental, so that waits until `DropdownMenu` is deprecated or `@wordpress/ui` is stable. [td-wp-menu-popover-limitations](#td-wp-menu-popover-limitations) lists what the move costs.

### Field management UX

<a id="td-field-management-panel"></a>

**Field management still needs a panel outside the table.**

**What.** Field actions live in one shared menu, but there is still no collection-level field manager. Table users get the menu from column headers. Row-detail users get it from clickable property labels. Grid and list users can manage fields only after opening a row; those layouts still have no direct "Manage fields" entry point.

**Where.** `src/components/fields/FieldActionsMenu.js` (shared field actions), `src/components/fields/ColumnHeaderActions.js` (table-header trigger), `src/components/RowProperties.js` and `src/blocks/document-properties/edit.js` (row-property labels and field snapshot context). `ColumnHeaderActions` still mounts only when `view.type === 'table'` (`src/components/CollectionDataViews.js`).

**Solution.** A toolbar "Manage fields" panel listing every custom field with per-row rename / duplicate / delete, available in every layout.

<a id="td-select-no-options-on-create"></a>

**Select / multi-select fields ship with no options.**

**What.** Add field creates the field as soon as you click a type; there is no second step for type-specific setup. For select / multi-select, the column starts with no options. Users can add options from the shared field menu, but the create flow still leaves them with an empty property first.

**Where.** `src/components/fields/AddFieldPopover.js` (no options input), plus the after-creation path in `src/components/fields/FieldActionsMenu.js` and `src/components/fields/EditOptionsPopover.js`. The REST route already accepts an `options` array; the create UI just doesn't expose it.

**Solution.** Add a setup step during field creation, or open the options editor immediately after creating a select / multi-select field. Until then, users fix empty select fields through the shared field menu.

### Schema migrations

<a id="td-collection-duplication-relations"></a>

**Collection duplication cannot clone relation schema.**

**What.** Duplicating a full-page collection creates another `crtxt_document`, gives it its own `crtxt_trait` mirror term, and copies field posts that stand on their own. It skips relations because a relation is really a pair: the forward field plus the reverse field on another collection. A safe copy has to create or update both sides, keep the cardinality, and remap IDs without touching the original relation. Until that exists, the REST response lists skipped fields and the sidebar tells the user the copy is missing columns. Rollups that read through a skipped relation belong in the same bucket; they are not useful until the copied schema has its own relation target. Formulas that read a skipped relation, or read a formula that does, are skipped and listed too.

**Where.** `DocumentDuplicator::duplicate()`, `clone_schema()`, and `remap_rollup_references()` in `includes/Documents/DocumentDuplicator.php`; the notice flows through `src/documents/actions.js` and `src/components/Sidebar.js`. Coverage lives in `tests/php/test-document-duplicator.php` and `tests/php/test-rest-collections.php`.

**Solution.** Add a relation-aware schema copy step. It should clone and remap the forward and reverse fields together, or skip every dependent field, including rollups that point at skipped relations. The duplicate should never carry references back to the source collection's fields. Once that exists, the sidebar notice can name the exact skipped field types instead of treating them all as generic missing columns.

### Testing infrastructure

<a id="td-wordbless-row-coverage"></a>

**WorDBless can't validate the rows endpoint's SQL paths.**

**What.** WorDBless uses `Db_Less_Wpdb`, an in-memory store. Calls to `wp_insert_post` and `get_post` work through the object cache, but `WP_Query` SQL returns no results. `InMemoryPostsQuery` handles the simple query shapes used by document listing, page-trash cascades, and row reads: post type, status, parent, taxonomy membership, `meta_key` / `meta_value`, search, ordering, projection, and pagination. `InMemoryTermStore` stores the term relationships those queries need. These shims let `RowsController` tests insert rows and retrieve them through real `GET /cortext/v1/rows` requests, with both full and ID-only response shapes.

WorDBless still cannot run the SQL that Cortext assembles outside `WP_Query`'s normal arguments. That includes the custom joins, grouped filters, comparisons, search order, and indexed filter/sort reads built by `RowsFilterQuery`, `RowsMetaQuery`, `RowsQueryScope`, and the field-value index. The readable-index test can only confirm that an ID-only request selected the index branch. Its empty result does not show whether the returned IDs, order, totals, or pagination are correct. A bad join, `meta_query` compare, title sentinel, index predicate, or projected row response could still pass here.

**Where.** `tests/php/InMemoryPostsQuery.php`, `tests/php/InMemoryTermStore.php`, `tests/php/test-in-memory-posts-query.php`, `tests/php/test-in-memory-term-store.php`, `tests/php/test-rest-rows-controller.php`, `tests/php/test-field-value-read-query.php`, and the document/cascade suites that use the same shims.

**Solution.** Keep the in-memory shim for simple document queries, but test the row endpoint against a real `wpdb` before treating sort/filter/pagination as covered. Either add a `wp-env` + `WP_UnitTestCase` suite for rows, or rely on targeted e2e coverage in `tests/e2e/specs/data-view-block.spec.js` until that suite exists. Once real database coverage exists, the shim should stay limited to tests that only need cheap post lookup behavior.

### Universal document model follow-ups

<a id="td-option-migration-per-row"></a>

**Option migrations rewrite postmeta one row at a time.**

**What.** `FieldsController::migrate_rows` loops over every row whose select / multiselect value matches the source token and calls `delete_post_meta` + `add_post_meta` (or `update_post_meta`) per row. That is ~2 SQL statements per row plus hooks. `migrate_many_rows` p95 ≈ 1s at 50 collections with ~5000 SQL queries for what is conceptually a single update on a meta_key + meta_value pair.

**Where.** `FieldsController::migrate_rows` in `includes/Rest/FieldsController.php`; `migrate_1000_rows` and `migrate_many_rows` scenarios in `includes/CLI/PerfBench.php`.

**Solution.** Replace the loop with a single statement per branch: `UPDATE wp_postmeta SET meta_value = %s WHERE meta_key = %s AND meta_value = %s` for `action = 'replace'` on single-value fields, `DELETE FROM wp_postmeta WHERE ...` for `action = 'clear'`. Pre-fetch the affected row ids so the meta cache and sidecar reindex can be invalidated in batch afterwards. Multiselect `replace` is harder because of the "already has target" case; query the conflict set first, then run two statements (a `DELETE` for the duplicates, an `UPDATE` for the rest).

<a id="td-register-field-meta-cache-warmup"></a>

**`register_field_meta` warms postmeta one field at a time.**

**What.** `Document::register_field_meta` runs on every `init` and iterates every `crtxt_field` post calling `get_post_meta($field_id, 'type', true)`. Each call triggers a single-post meta cache load, which is one extra SELECT per field. On the bench dataset (~540 fields) that is ~540 unnecessary SELECTs on every REST request before any handler runs.

**Where.** `Document::register_field_meta` in `includes/PostType/Document.php`.

**Solution.** Call `update_meta_cache( 'post', $field_ids )` once before the foreach so the subsequent `get_post_meta` calls are cache hits. The field-id list is already in memory from the preceding `get_posts`, so the warmup is a one-liner.
<a id="td-formula-materialized-values"></a>

**Formula values materialize synchronously.**

**What.** Formula output is stored in the same `field-<id>` row meta as normal fields. That keeps rows, exports, filters, sorts, and the field-value index reading one canonical value, but it means Cortext has to keep that stored value fresh. In v0, it does that synchronously: all formulas on a row after row writes and editor reads of the row, visible rows after editor list reads, and every row in the collection after a formula is created or edited. Volatile formulas such as `now()` get one extra refresh only when a request sorts, groups or filters by that volatile formula, because SQL and the sidecar index read the materialized meta. Public reads (`context=view`), of a list or of a single row, never store anything: they calculate volatile formulas on the fly, and read linked documents as the relation column shows them to the reader: none from a collection they can't list, and no draft or archived ones. When a public view sorts, groups or filters by such a formula, the server calculates it for every row the reader can see, in chunks of 500 with the documents they link to, and orders, groups or filters by those values: about 50 ms for 1500 rows and 0.3 to 0.7 s for 11000. Each page request calculates them again, so a board that loads every page of a large collection pays that once per page.

Formulas that read a relation or a rollup are volatile too, since the documents they link to change without the row changing. Until a list read refreshes them, their stored values (in exports, rollups and the index) can be out of date, and each refresh reads every linked document, once per rollup they read. Changing a rollup compiles again the formulas of its own collection that read it, but not those of other collections that read it through a relation (`current.prop("Rollup")`): they keep the type they were compiled with, and read as empty when the rollup no longer gives one value. A rollup reads nothing when the current user can't open the related collection, so the value a formula stores from it depends on who triggered the refresh, while a formula that reads the same documents through `prop("Relation")` doesn't check access at all. Formulas need one rule for what they read of documents the reader can't open. They read the linked documents' stored values, so two formulas that read each other through relations, in one collection or two, only settle after some reads, or keep changing.

This is fine while collections are small and formulas are few. It becomes the wrong shape for large tables with several dependent formulas, or for sorting thousands of rows by something like `dateBetween(now(), field("Created"), "days")` or `prop("Tasks").map(current.prop("Hours")).sum()`. The code stores dependency ids already, but it does not yet use them as a dirty graph or background job plan.

Archived rows remain part of these collection-wide passes because relations and rollups still include their values. As an archive grows, formula edits and volatile sort or filter requests therefore spend more time updating rows that regular collection views do not show.

A collection-wide pass loads its rows and the documents they link to in chunks of 500 before calculating them. If someone edits one of those documents while its chunk is being calculated, the pass can store a value calculated from what the document held before the edit, over the time a chunk takes rather than the time one row takes. The next read or save calculates it again.

**Where.** `includes/Formula/Materializer.php`, formula refresh calls in `includes/PostType/Document.php`, `includes/Rest/RowsController.php`, and `includes/Rest/FieldsController.php`, plus formula indexing in `includes/FieldValues/FieldValueIndex.php`.

**Solution.** For non-volatile formulas, keep materialized row meta as the source of truth and make refresh narrower. Row writes should recompute only formulas that depend on the changed field, in dependency order. Formula create/update can mark affected rows dirty and process them in batches instead of blocking the request on the whole collection.

For volatile formulas, treat materialized meta as a cache rather than the source of truth. Define explicit refresh points, with view load as the obvious baseline, and document the staleness contract. Once that exists, collection-wide recompute calls can shrink to those refresh points plus repair tools and migrations.
