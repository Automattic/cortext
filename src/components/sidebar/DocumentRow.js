import { __, sprintf } from '@wordpress/i18n';
import { Button, Dropdown, MenuGroup, MenuItem } from '@wordpress/components';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import {
	backup,
	box as archiveIcon,
	chevronRight,
	copy,
	home as homeIcon,
	lock,
	moreHorizontal,
	moreVertical,
	moveTo,
	page,
	pencil,
	people as peopleIcon,
	plus,
	starEmpty,
	starFilled,
	trash as trashIcon,
	unlock,
} from '@wordpress/icons';
import { useDndMonitor, useDraggable, useDroppable } from '@dnd-kit/core';

import { collectionIcon } from '../cortextIcons';
import FrozenBadge from '../FrozenBadge';
import { openDocumentVisibility } from '../DocumentVisibilityHost';
import { useDocumentActions, useDocumentRecord } from '../../documents';
import { openHistory } from '../../hooks/historyRequest';
import { useSurfaceFocusIntent } from '../SurfaceFocusContext';
import { isComposingEvent } from '../../utils/keyboard';
import { isPressAndHold } from './dragSensors';

/**
 * The copy of a sidebar row that follows the pointer or the keyboard while
 * the row is dragged: the row's icon and title at the row's width and depth.
 *
 * @param {Object}  props
 * @param {Object}  props.record  Raw document record.
 * @param {number}  props.depth   Nesting depth of the dragged row.
 * @param {Object=} props.copyRef Takes the copy's row, so a drop can move its
 *                                content to the depth it lands at.
 */
export function DocumentRowDragCopy( { record, depth, copyRef } ) {
	const { title, icon } = useDocumentRecord( record );
	// The library measures the outer box to place the copy and to find what
	// it's over, so only the inner one can be drawn off the place.
	return (
		<div className="cortext-sidebar__drag-box">
			<div className="cortext-drag-lift cortext-sidebar__drag-lift cortext-sidebar__drag-lift--aside">
				<div
					ref={ copyRef }
					className="cortext-sidebar__row cortext-sidebar__drag-copy"
					style={ { '--cortext-depth': depth } }
				>
					<span
						className="cortext-sidebar__chevron cortext-sidebar__chevron--placeholder"
						aria-hidden="true"
					/>
					<span className="cortext-sidebar__icon" aria-hidden="true">
						{ icon }
					</span>
					<span className="cortext-sidebar__drag-copy-title">
						{ title }
					</span>
				</div>
			</div>
		</div>
	);
}

/**
 * Sidebar row shared by pages and collections. The document layer tells it
 * which controls to show: tree controls, child rows, drop zones, and the
 * add-child button.
 *
 * `record` is the raw entity. `childNodes` comes from the page tree when the
 * row can have children; descendants render through this same component.
 *
 * `isFavorite`, `isHome`, and `isSelected` can be predicates. Sidebar owns
 * those checks, so the row does not need to know which list or route id to
 * inspect for each kind.
 *
 * @param {Object}                            props
 * @param {Object}                            props.record                      Raw document record.
 * @param {Array}                             [props.childNodes]                Child tree nodes (hierarchy only).
 * @param {Object}                            [props.childBranch]               Lazy-loaded child branch state.
 * @param {number}                            [props.depth]                     Nesting depth, 0 at the root.
 * @param {Set<number>}                       props.expandedIds                 Currently expanded row ids.
 * @param {?number}                           [props.draggedId]                 Id of the row being dragged.
 * @param {?{zone: string, targetId: number}} [props.activeDrop]                Active drop target metadata.
 * @param {boolean}                           [props.isHidden]                  True when an ancestor is collapsed.
 * @param {Function|boolean}                  props.isSelected                  Selection predicate or flag.
 * @param {Function}                          props.onSelect                    Called with the record on title click.
 * @param {Function}                          props.onToggleExpand              Called with the record id on chevron click.
 * @param {Function}                          props.onLoadMore                  Called with the parent id from a branch Show more button.
 * @param {Function}                          props.onCreateChild               Called with the parent id from the add-child button.
 * @param {Function}                          [props.onCreateBlankChild]        Called with the parent id to create a blank child page.
 * @param {Array}                             [props.pageTemplates]             Page templates available for child creation.
 * @param {Function}                          [props.onCreateChildFromTemplate] Called with parent id and template.
 * @param {?Function}                         [props.onChooseChildTemplate]     Called with the parent id to pick from every page template, when `pageTemplates` leaves some out.
 * @param {Function}                          [props.onCreateChildCollection]   Called with the parent id to create a child collection.
 * @param {Function|boolean}                  props.isFavorite                  Favorite predicate or flag.
 * @param {boolean}                           [props.isFavoriteDisabled]        Disable favorite toggling.
 * @param {Function}                          props.onToggleFavorite            Called with the record from the menu.
 * @param {Function|boolean}                  props.isHome                      Home predicate or flag.
 * @param {Function}                          props.onSetHome                   Called with the record from the menu.
 * @param {boolean}                           [props.isHomeUpdating]            Disable set-as-home while a save is in flight.
 * @param {Function}                          [props.onMoveTo]                  Called with the record to pick a place to move it to.
 * @param {?number}                           [props.autoRenameId]              Row id that should immediately enter rename mode.
 * @param {Function}                          props.onAutoRenameConsumed        Called once rename mode has opened.
 */
export default function DocumentRow( {
	record,
	childNodes = [],
	childBranch = null,
	depth = 0,
	expandedIds,
	draggedId = null,
	activeDrop = null,
	isHidden = false,
	isSelected,
	onSelect,
	onToggleExpand,
	onLoadMore,
	onCreateChild,
	onCreateBlankChild,
	pageTemplates = [],
	onCreateChildFromTemplate,
	onChooseChildTemplate = null,
	onCreateChildCollection,
	isFavorite,
	isFavoriteDisabled = false,
	onToggleFavorite,
	isHome,
	onSetHome,
	isHomeUpdating = false,
	onMoveTo,
	autoRenameId = null,
	onAutoRenameConsumed,
} ) {
	const { requestFromActivation, requestForDocument } =
		useSurfaceFocusIntent();
	const { title, icon, features } = useDocumentRecord( record );
	const { rename, duplicate, archive, trash, freeze, unfreeze } =
		useDocumentActions();
	const isFrozen = Boolean( record.cortext_frozen );
	// The sidebar doesn't list what's under a row, so it adds nothing there.
	const canAddInside = features.hierarchy && features.canCreateChild;

	const recordId = record.id;
	const hasLoadedChildren = features.hierarchy && childNodes.length > 0;
	const hasServerChildren = record.cortext_has_tree_children === true;
	const hasMoreChildren =
		childBranch?.hasResolved &&
		childBranch.totalPages > 0 &&
		childBranch.page < childBranch.totalPages;
	const branchKnownEmpty =
		childBranch?.hasResolved &&
		! childBranch?.isLoading &&
		! childBranch?.error &&
		! hasLoadedChildren &&
		! hasMoreChildren;
	const canExpand =
		features.hierarchy &&
		! branchKnownEmpty &&
		( hasLoadedChildren ||
			hasServerChildren ||
			childBranch?.isLoading ||
			childBranch?.error );
	const isExpanded = expandedIds?.has( recordId ) ?? false;
	const rowIsSelected =
		typeof isSelected === 'function' ? isSelected( record ) : !! isSelected;
	const rowIsFavorite =
		typeof isFavorite === 'function' ? isFavorite( record ) : !! isFavorite;
	const rowIsHome =
		typeof isHome === 'function' ? isHome( record ) : !! isHome;
	const isBeingDragged = draggedId === recordId;
	const isDropTarget = activeDrop && activeDrop.targetId === recordId;
	const hasTemplateActions = typeof onCreateBlankChild === 'function';

	const [ isRenaming, setIsRenaming ] = useState( false );
	const [ draftTitle, setDraftTitle ] = useState( '' );
	const renameInputRef = useRef( null );
	const isNamingNewRef = useRef( false );

	// The parent sets `autoRenameId` after create or duplicate so this row
	// opens its title editor as soon as it renders.
	useEffect( () => {
		if ( autoRenameId === recordId ) {
			setDraftTitle( record.title?.raw ?? record.title?.rendered ?? '' );
			setIsRenaming( true );
			isNamingNewRef.current = true;
			onAutoRenameConsumed?.();
		}
	}, [
		autoRenameId,
		recordId,
		record.title?.raw,
		record.title?.rendered,
		onAutoRenameConsumed,
	] );

	useEffect( () => {
		if ( isRenaming ) {
			renameInputRef.current?.focus();
			renameInputRef.current?.select();
		}
	}, [ isRenaming ] );

	function commitRename() {
		const next = draftTitle.trim();
		const previous = record.title?.raw ?? record.title?.rendered ?? '';
		if ( next && next !== previous ) {
			rename( record, next ).catch( () => {} );
		}
		setIsRenaming( false );
	}

	function cancelRename() {
		setIsRenaming( false );
	}

	function startRename() {
		setDraftTitle( record.title?.raw ?? record.title?.rendered ?? '' );
		setIsRenaming( true );
		isNamingNewRef.current = false;
	}

	const [ isMenuOpen, setIsMenuOpen ] = useState( false );
	const [ menuAnchor, setMenuAnchor ] = useState( null );

	const openMenuAt = useCallback( ( x, y ) => {
		setMenuAnchor( {
			getBoundingClientRect: () => new window.DOMRect( x, y, 0, 0 ),
		} );
		setIsMenuOpen( true );
	}, [] );

	// Right-click opens the actions menu at the cursor. The rename input
	// keeps the browser menu for copy, paste and spellcheck. The menu is
	// portaled but still bubbles through React, so right-clicks inside it
	// are swallowed instead of moving it.
	function openMenuAtPointer( event ) {
		if ( ! event.currentTarget.contains( event.target ) ) {
			event.preventDefault();
			return;
		}
		if ( isRenaming ) {
			return;
		}
		event.preventDefault();
		// A finger that holds a row may be about to move it, so its menu waits
		// until it lets go.
		if ( event.nativeEvent.pointerType !== 'touch' ) {
			openMenuAt( event.clientX, event.clientY );
		}
	}

	useDndMonitor( {
		onDragEnd( event ) {
			if (
				event.active.data.current?.pageId === recordId &&
				isPressAndHold( event )
			) {
				const { clientX, clientY } = event.activatorEvent.touches[ 0 ];
				openMenuAt( clientX, clientY );
			}
		},
	} );

	// Drag source. The existing DnD hook still expects page:/collection:
	// prefixes, so keep that id shape while the row itself stays shared.
	// Only a key pressed on the row itself picks it up, not one on its
	// buttons or its menu.
	const { attributes, listeners, setNodeRef, setActivatorNodeRef } =
		useDraggable( {
			id: `${ features.hierarchy ? 'page' : 'collection' }:${ recordId }`,
			data: { pageId: recordId },
		} );
	const setDragRef = useCallback(
		( node ) => {
			setNodeRef( node );
			setActivatorNodeRef( node );
		},
		[ setNodeRef, setActivatorNodeRef ]
	);

	// Hierarchical rows accept before/inside/after drops. Leaves only accept
	// before/after, matching what the REST guard allows.
	const dropBefore = useDroppable( {
		id: `before:${ recordId }`,
		data: { zone: 'before', pageId: recordId },
		disabled: isHidden,
	} );
	const dropInside = useDroppable( {
		id: `inside:${ recordId }`,
		data: { zone: 'inside', pageId: recordId },
		disabled: isHidden || ! features.hierarchy,
	} );
	const dropAfter = useDroppable( {
		id: `after:${ recordId }`,
		data: { zone: 'after', pageId: recordId },
		disabled: isHidden,
	} );

	const rowClasses = [ 'cortext-sidebar__row' ];
	if ( rowIsSelected ) {
		rowClasses.push( 'is-selected' );
	}
	if ( isBeingDragged ) {
		rowClasses.push( 'is-dragging', 'cortext-drop-placeholder' );
	}
	if ( isDropTarget ) {
		rowClasses.push( `is-drop-${ activeDrop.zone }` );
	}

	return (
		<li
			className="cortext-sidebar__node"
			data-cortext-document-id={ recordId }
			style={ { '--cortext-depth': depth } }
		>
			<div className="cortext-sidebar__row-wrapper">
				<div
					ref={ setDragRef }
					className={ rowClasses.join( ' ' ) }
					{ ...attributes }
					{ ...listeners }
					onContextMenu={ openMenuAtPointer }
				>
					{ canExpand ? (
						<Button
							className={
								'cortext-sidebar__chevron' +
								( isExpanded ? ' is-expanded' : '' )
							}
							icon={ chevronRight }
							size="small"
							label={
								isExpanded
									? __( 'Collapse', 'cortext' )
									: __( 'Expand', 'cortext' )
							}
							onClick={ ( e ) => {
								e.stopPropagation();
								onToggleExpand( recordId );
							} }
							onPointerDown={ ( e ) => e.stopPropagation() }
						/>
					) : (
						<span
							className="cortext-sidebar__chevron cortext-sidebar__chevron--placeholder"
							aria-hidden="true"
						/>
					) }

					<span className="cortext-sidebar__icon" aria-hidden="true">
						{ icon }
					</span>

					{ isRenaming ? (
						<div className="cortext-sidebar__rename">
							<input
								ref={ renameInputRef }
								type="text"
								aria-label={ __( 'Document title', 'cortext' ) }
								value={ draftTitle }
								onChange={ ( e ) =>
									setDraftTitle( e.target.value )
								}
								onBlur={ commitRename }
								onKeyDown={ ( e ) => {
									e.stopPropagation();
									if ( isComposingEvent( e ) ) {
										return;
									}
									if ( e.key === 'Enter' ) {
										e.preventDefault();
										commitRename();
										// A new document is open next to its
										// name: carry on writing in it.
										if ( isNamingNewRef.current ) {
											requestForDocument(
												recordId,
												draftTitle.trim()
											);
										}
									} else if ( e.key === 'Escape' ) {
										e.preventDefault();
										cancelRename();
									}
								} }
								onPointerDown={ ( e ) => e.stopPropagation() }
								onTouchStart={ ( e ) => e.stopPropagation() }
							/>
						</div>
					) : (
						<Button
							className="cortext-sidebar__title"
							size="compact"
							onKeyDown={ ( event ) => {
								if (
									event.key === 'Enter' ||
									event.key === ' '
								) {
									event.stopPropagation();
								}
							} }
							onClick={ ( event ) => {
								requestFromActivation( event, record.id );
								onSelect( record );
							} }
							aria-current={ rowIsSelected ? 'page' : undefined }
						>
							{ title }
						</Button>
					) }

					<FrozenBadge frozen={ record.cortext_frozen } />

					{ canAddInside && (
						<Button
							className="cortext-sidebar__add-child"
							icon={ plus }
							size="small"
							label={ sprintf(
								/* translators: %s: parent document title */
								__( 'New document inside “%s”', 'cortext' ),
								title
							) }
							onClick={ ( e ) => {
								e.stopPropagation();
								onCreateChild( recordId );
							} }
							onPointerDown={ ( e ) => e.stopPropagation() }
						/>
					) }

					<Dropdown
						open={ isMenuOpen }
						onToggle={ setIsMenuOpen }
						popoverProps={
							menuAnchor
								? {
										placement: 'bottom-start',
										anchor: menuAnchor,
								  }
								: { placement: 'bottom-end' }
						}
						renderToggle={ ( { isOpen, onToggle } ) => (
							<Button
								className="cortext-sidebar__menu"
								icon={ moreVertical }
								size="small"
								label={ sprintf(
									/* translators: %s: document title */
									__( 'Actions for %s', 'cortext' ),
									title
								) }
								onClick={ () => {
									setMenuAnchor( null );
									onToggle();
								} }
								isPressed={ isOpen }
								aria-expanded={ isOpen }
								onPointerDown={ ( e ) => e.stopPropagation() }
							/>
						) }
						renderContent={ ( { onClose } ) => (
							<>
								{ canAddInside && (
									<MenuGroup>
										{ hasTemplateActions ? (
											<>
												{ pageTemplates.map(
													( template ) => (
														<MenuItem
															key={ template.id }
															icon={ page }
															onClick={ () => {
																onCreateChildFromTemplate?.(
																	recordId,
																	template
																);
																onClose();
															} }
														>
															{ sprintf(
																/* translators: %s: template title */
																__(
																	'Add document from “%s”',
																	'cortext'
																),
																template.title ||
																	__(
																		'Untitled template',
																		'cortext'
																	)
															) }
														</MenuItem>
													)
												) }
												{ onChooseChildTemplate ? (
													<MenuItem
														icon={ moreHorizontal }
														onClick={ () => {
															onChooseChildTemplate(
																recordId
															);
															onClose();
														} }
													>
														{ __(
															'More templates…',
															'cortext'
														) }
													</MenuItem>
												) : null }
												<MenuItem
													icon={ page }
													onClick={ () => {
														onCreateBlankChild(
															recordId
														);
														onClose();
													} }
												>
													{ __(
														'Add blank document',
														'cortext'
													) }
												</MenuItem>
											</>
										) : null }
										<MenuItem
											icon={ collectionIcon }
											onClick={ () => {
												onCreateChildCollection?.(
													recordId
												);
												onClose();
											} }
										>
											{ __(
												'Add collection inside',
												'cortext'
											) }
										</MenuItem>
									</MenuGroup>
								) }
								<MenuGroup>
									<MenuItem
										icon={
											rowIsFavorite
												? starFilled
												: starEmpty
										}
										disabled={ isFavoriteDisabled }
										onClick={ () => {
											onToggleFavorite?.( record );
											onClose();
										} }
									>
										{ rowIsFavorite
											? __(
													'Remove from favorites',
													'cortext'
											  )
											: __(
													'Add to favorites',
													'cortext'
											  ) }
									</MenuItem>
									<MenuItem
										icon={ homeIcon }
										disabled={ rowIsHome || isHomeUpdating }
										onClick={ () => {
											onSetHome( record );
											onClose();
										} }
									>
										{ rowIsHome
											? __( 'Home', 'cortext' )
											: __( 'Set as home', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon={ pencil }
										disabled={ isFrozen }
										onClick={ () => {
											startRename();
											onClose();
										} }
									>
										{ __( 'Rename', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon={ isFrozen ? unlock : lock }
										onClick={ () => {
											( isFrozen ? unfreeze : freeze )(
												record
											).catch( () => {} );
											onClose();
										} }
									>
										{ isFrozen
											? __( 'Unlock', 'cortext' )
											: __( 'Lock', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon={ copy }
										onClick={ () => {
											duplicate( record ).catch(
												() => {}
											);
											onClose();
										} }
									>
										{ __( 'Duplicate', 'cortext' ) }
									</MenuItem>
									{ onMoveTo ? (
										<MenuItem
											icon={ moveTo }
											onClick={ () => {
												onMoveTo( record );
												onClose();
											} }
										>
											{ __( 'Move to…', 'cortext' ) }
										</MenuItem>
									) : null }
									<MenuItem
										icon={ backup }
										onClick={ () => {
											onSelect( record );
											openHistory( recordId );
											onClose();
										} }
									>
										{ __( 'History', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon={ peopleIcon }
										onClick={ () => {
											openDocumentVisibility( recordId );
											onClose();
										} }
									>
										{ __(
											'Who can see this document?',
											'cortext'
										) }
									</MenuItem>
									<MenuItem
										icon={ archiveIcon }
										onClick={ () => {
											archive( record ).catch( () => {} );
											onClose();
										} }
									>
										{ __( 'Archive', 'cortext' ) }
									</MenuItem>
									<MenuItem
										icon={ trashIcon }
										isDestructive
										onClick={ () => {
											trash( record ).catch( () => {} );
											onClose();
										} }
									>
										{ __( 'Move to Trash', 'cortext' ) }
									</MenuItem>
								</MenuGroup>
							</>
						) }
					/>
					{ /* Drop zones overlay the row. pointer-events are off
					     so they don't block clicks when idle. */ }
					<div
						ref={ dropBefore.setNodeRef }
						className={
							'cortext-sidebar__drop-zone cortext-sidebar__drop-zone--before' +
							( features.hierarchy
								? ''
								: ' cortext-sidebar__drop-zone--half' )
						}
						aria-hidden="true"
					/>
					{ features.hierarchy && (
						<div
							ref={ dropInside.setNodeRef }
							className="cortext-sidebar__drop-zone cortext-sidebar__drop-zone--inside"
							aria-hidden="true"
						/>
					) }
					<div
						ref={ dropAfter.setNodeRef }
						className={
							'cortext-sidebar__drop-zone cortext-sidebar__drop-zone--after' +
							( features.hierarchy
								? ''
								: ' cortext-sidebar__drop-zone--half' )
						}
						aria-hidden="true"
					/>
				</div>
			</div>

			{ canExpand && (
				<div
					className={
						'cortext-sidebar__children-wrapper' +
						( isExpanded ? ' is-expanded' : '' )
					}
					{ ...( isExpanded ? {} : { inert: '' } ) }
				>
					<ul className="cortext-sidebar__children">
						{ childNodes.map( ( childNode ) => (
							<DocumentRow
								key={ childNode.page.id }
								record={ childNode.page }
								childNodes={ childNode.children }
								childBranch={ childNode.branch }
								depth={ depth + 1 }
								expandedIds={ expandedIds }
								draggedId={ draggedId }
								activeDrop={ activeDrop }
								isHidden={ isHidden || ! isExpanded }
								isSelected={ isSelected }
								onSelect={ onSelect }
								onToggleExpand={ onToggleExpand }
								onLoadMore={ onLoadMore }
								onCreateChild={ onCreateChild }
								onCreateBlankChild={ onCreateBlankChild }
								pageTemplates={ pageTemplates }
								onCreateChildFromTemplate={
									onCreateChildFromTemplate
								}
								onChooseChildTemplate={ onChooseChildTemplate }
								onCreateChildCollection={
									onCreateChildCollection
								}
								isFavorite={ isFavorite }
								isFavoriteDisabled={ isFavoriteDisabled }
								onToggleFavorite={ onToggleFavorite }
								isHome={ isHome }
								onSetHome={ onSetHome }
								isHomeUpdating={ isHomeUpdating }
								onMoveTo={ onMoveTo }
								autoRenameId={ autoRenameId }
								onAutoRenameConsumed={ onAutoRenameConsumed }
							/>
						) ) }
						{ childBranch?.error && (
							<li className="cortext-sidebar__node">
								<p
									className="cortext-sidebar__row-error"
									role="alert"
								>
									{ __(
										"Couldn't load these documents.",
										'cortext'
									) }
								</p>
							</li>
						) }
						{ hasMoreChildren && (
							<li
								className="cortext-sidebar__node cortext-sidebar__load-more-node"
								style={ { '--cortext-depth': depth + 1 } }
							>
								<Button
									className="cortext-sidebar__load-more"
									size="compact"
									isBusy={ childBranch.isLoading }
									disabled={ childBranch.isLoading }
									onClick={ ( e ) => {
										e.stopPropagation();
										onLoadMore?.( recordId );
									} }
									onPointerDown={ ( e ) =>
										e.stopPropagation()
									}
								>
									{ __( 'Show more', 'cortext' ) }
								</Button>
							</li>
						) }
					</ul>
				</div>
			) }
		</li>
	);
}
