import {
	Button,
	Dropdown,
	DropdownMenu,
	MenuGroup,
	MenuItem,
	SelectControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalDropdownContentWrapper as DropdownContentWrapper,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useRef } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { moreVertical, plus } from '@wordpress/icons';

import { sortIcon } from './cortextIcons';
import { MANUAL_SORT_ID } from './dataViewColumns';
import { GROUP_BUCKET_PREFIX } from '../utils/groupBuckets';
import { MAX_SORTS, sortFromList, sortList } from '../utils/viewSorts';
import './SortSettings.scss';

export function isSortableField( field ) {
	return (
		field.enableSorting !== false &&
		! field.id.startsWith( GROUP_BUCKET_PREFIX )
	);
}

function moved( sorts, from, to ) {
	const next = [ ...sorts ];
	next.splice( to, 0, ...next.splice( from, 1 ) );
	return next;
}

// The properties a view sorts by, in order: each one orders the documents
// the ones above it leave tied.
export default function SortSettings( { fields, sort, onChange } ) {
	const panelRef = useRef( null );
	const sortFields = fields.filter( isSortableField );
	if ( sortFields.length === 0 ) {
		return null;
	}
	const byId = new Map( sortFields.map( ( field ) => [ field.id, field ] ) );
	const sorts = sortList( sort ).filter(
		( entry ) => entry.field !== MANUAL_SORT_ID && byId.has( entry.field )
	);
	const used = new Set( sorts.map( ( entry ) => entry.field ) );
	const unused = sortFields.filter( ( field ) => ! used.has( field.id ) );
	const save = ( next ) => onChange( sortFromList( next ) );
	const update = ( index, changes ) =>
		save(
			sorts.map( ( entry, at ) =>
				at === index ? { ...entry, ...changes } : entry
			)
		);
	// A removed row takes the focus with it, so it goes to what's left.
	const remove = ( index ) => {
		save( sorts.filter( ( _entry, at ) => at !== index ) );
		panelRef.current
			?.querySelector( '.cortext-sort-settings__add' )
			?.focus();
	};

	return (
		<Dropdown
			popoverProps={ {
				placement: 'bottom-end',
				offset: 9,
				shift: true,
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					size="compact"
					icon={ sortIcon }
					label={
						sorts.length > 0
							? sprintf(
									/* translators: %s: the properties a view sorts by, like "Status, Due date" */
									__( 'Sort: %s', 'cortext' ),
									sorts
										.map(
											( entry ) =>
												byId.get( entry.field ).label
										)
										.join( ', ' )
							  )
							: __( 'Sort', 'cortext' )
					}
					className={ sorts.length > 0 ? 'is-pressed' : undefined }
					aria-expanded={ isOpen }
					onClick={ onToggle }
				/>
			) }
			renderContent={ () => (
				<DropdownContentWrapper
					paddingSize="medium"
					className="cortext-sort-settings"
				>
					<VStack spacing={ 2 } ref={ panelRef }>
						{ sorts.map( ( entry, index ) => {
							const { label } = byId.get( entry.field );
							return (
								<HStack
									key={ index }
									spacing={ 2 }
									role="group"
									aria-label={ sprintf(
										/* translators: %d: position of a sort in the list */
										__( 'Sort %d', 'cortext' ),
										index + 1
									) }
								>
									<SelectControl
										__next40pxDefaultSize
										__nextHasNoMarginBottom
										hideLabelFromVision
										className="cortext-sort-settings__field"
										label={ __( 'Property', 'cortext' ) }
										value={ entry.field }
										options={ sortFields
											.filter(
												( field ) =>
													field.id === entry.field ||
													! used.has( field.id )
											)
											.map( ( field ) => ( {
												value: field.id,
												label: field.label,
											} ) ) }
										onChange={ ( field ) =>
											update( index, { field } )
										}
									/>
									<SelectControl
										__next40pxDefaultSize
										__nextHasNoMarginBottom
										hideLabelFromVision
										className="cortext-sort-settings__direction"
										label={ __( 'Order', 'cortext' ) }
										value={ entry.direction }
										options={ [
											{
												value: 'asc',
												label: __(
													'Ascending',
													'cortext'
												),
											},
											{
												value: 'desc',
												label: __(
													'Descending',
													'cortext'
												),
											},
										] }
										onChange={ ( direction ) =>
											update( index, { direction } )
										}
									/>
									<DropdownMenu
										icon={ moreVertical }
										label={ sprintf(
											/* translators: %s: property name */
											__(
												'Actions for sort by %s',
												'cortext'
											),
											label
										) }
										toggleProps={ { size: 'compact' } }
									>
										{ ( { onClose } ) => (
											<MenuGroup>
												<MenuItem
													disabled={ index === 0 }
													accessibleWhenDisabled
													onClick={ () => {
														save(
															moved(
																sorts,
																index,
																index - 1
															)
														);
														onClose();
													} }
												>
													{ __(
														'Move up',
														'cortext'
													) }
												</MenuItem>
												<MenuItem
													disabled={
														index ===
														sorts.length - 1
													}
													accessibleWhenDisabled
													onClick={ () => {
														save(
															moved(
																sorts,
																index,
																index + 1
															)
														);
														onClose();
													} }
												>
													{ __(
														'Move down',
														'cortext'
													) }
												</MenuItem>
												<MenuItem
													isDestructive
													onClick={ () => {
														onClose();
														remove( index );
													} }
												>
													{ __(
														'Remove',
														'cortext'
													) }
												</MenuItem>
											</MenuGroup>
										) }
									</DropdownMenu>
								</HStack>
							);
						} ) }
						<Button
							className="cortext-sort-settings__add"
							size="compact"
							icon={ plus }
							disabled={
								unused.length === 0 || sorts.length >= MAX_SORTS
							}
							accessibleWhenDisabled
							onClick={ () =>
								save( [
									...sorts,
									{ field: unused[ 0 ].id, direction: 'asc' },
								] )
							}
						>
							{ __( 'Add sort', 'cortext' ) }
						</Button>
						{ sorts.length > 1 ? (
							<p className="cortext-sort-settings__help">
								{ __(
									'Each sort orders the documents the ones above leave tied.',
									'cortext'
								) }
							</p>
						) : null }
					</VStack>
				</DropdownContentWrapper>
			) }
		/>
	);
}
